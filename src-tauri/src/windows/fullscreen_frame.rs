//! Keeps the fullscreen player exactly on its screen.
//!
//! Windows moves and resizes windows on its own: a new resolution or scale, a screen that goes to
//! sleep or is unplugged, Win+arrow keys, a window manager. The player corrects the *proposed*
//! rectangle (`WM_WINDOWPOSCHANGING`), before anything is drawn, so it never shows at a wrong size
//! and then jumps back.
//!
//! It remembers its home screen: when that one is gone the player waits on the nearest, and goes
//! home once the screen is back. Moving it on purpose (Win+Shift+arrow) gives it a new home.

type Rect = (i32, i32, i32, i32);

#[derive(Debug, Clone, PartialEq, Eq)]
struct Screen {
    /// Device name, e.g. `\\.\DISPLAY2`.
    name: String,
    rect: Rect,
}

/// The screen a rectangle is on: most covered, otherwise closest by centre.
fn screen_under(screens: &[Screen], r: Rect) -> Option<&Screen> {
    let overlap = |m: Rect| {
        i64::from((r.2.min(m.2) - r.0.max(m.0)).max(0))
            * i64::from((r.3.min(m.3) - r.1.max(m.1)).max(0))
    };
    let distance = |m: Rect| {
        let dx = i64::from(r.0) + i64::from(r.2) - i64::from(m.0) - i64::from(m.2);
        let dy = i64::from(r.1) + i64::from(r.3) - i64::from(m.1) - i64::from(m.3);
        dx * dx + dy * dy
    };
    screens
        .iter()
        .max_by_key(|s| (overlap(s.rect), std::cmp::Reverse(distance(s.rect))))
}

#[derive(Debug, Default)]
struct Frame {
    home: String,
    /// The screens when the player was last settled. Different now: Windows is rearranging, so a
    /// move is not the user's wish.
    known: Vec<Screen>,
}

impl Frame {
    /// Where a window that is about to go to `wanted` belongs.
    fn place(&mut self, screens: &[Screen], wanted: Rect) -> Option<Rect> {
        let home = screens.iter().find(|s| s.name == self.home);
        if screens != self.known.as_slice() {
            return home
                .or_else(|| screen_under(screens, wanted))
                .map(|s| s.rect);
        }
        let target = screen_under(screens, wanted)?;
        // While its home is away the player is only a guest where it is.
        if home.is_some() {
            self.home = target.name.clone();
        }
        Some(target.rect)
    }

    /// The screens have changed: home if it is there, else the nearest to `now`.
    fn settle(&mut self, screens: Vec<Screen>, now: Rect) -> Option<Rect> {
        let place = screens
            .iter()
            .find(|s| s.name == self.home)
            .or_else(|| screen_under(&screens, now))
            .map(|s| s.rect);
        self.known = screens;
        place
    }
}

#[cfg(target_os = "windows")]
pub use imp::attach;

#[cfg(target_os = "windows")]
mod imp {
    use std::sync::{Mutex, MutexGuard};

    use windows::core::BOOL;
    use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, RECT, WPARAM};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, HDC, HMONITOR, MONITORINFO, MONITORINFOEXW,
    };
    use windows::Win32::UI::Shell::{DefSubclassProc, RemoveWindowSubclass, SetWindowSubclass};
    use windows::Win32::UI::WindowsAndMessaging::{
        GetWindowRect, IsIconic, KillTimer, PostMessageW, SetTimer, SetWindowPos, SC_RESTORE,
        SIZE_MAXIMIZED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE, SWP_NOZORDER,
        WINDOWPOS, WM_DISPLAYCHANGE, WM_DPICHANGED, WM_NCDESTROY, WM_SIZE, WM_SYSCOMMAND, WM_TIMER,
        WM_WINDOWPOSCHANGING,
    };

    use super::{Frame, Rect, Screen};

    const SUBCLASS_ID: usize = 0x5754_4652;
    const SETTLE_TIMER: usize = 0x5754_4652;
    /// Screens report their final size a little after the first message.
    const SETTLE_MS: u32 = 600;
    /// Where Windows parks minimised windows.
    const PARKED: i32 = -32000;

    /// There is one player window.
    static FRAME: Mutex<Option<Frame>> = Mutex::new(None);

    /// Never held across a call that sends window messages: those come back in here.
    fn frame() -> MutexGuard<'static, Option<Frame>> {
        FRAME.lock().unwrap_or_else(|e| e.into_inner())
    }

    fn screens() -> Vec<Screen> {
        unsafe extern "system" fn add(
            monitor: HMONITOR,
            _: HDC,
            _: *mut RECT,
            list: LPARAM,
        ) -> BOOL {
            let mut info = MONITORINFOEXW::default();
            info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
            if GetMonitorInfoW(
                monitor,
                &mut info as *mut MONITORINFOEXW as *mut MONITORINFO,
            )
            .as_bool()
            {
                let r = info.monitorInfo.rcMonitor;
                let len = info
                    .szDevice
                    .iter()
                    .position(|&c| c == 0)
                    .unwrap_or(info.szDevice.len());
                (*(list.0 as *mut Vec<Screen>)).push(Screen {
                    name: String::from_utf16_lossy(&info.szDevice[..len]),
                    rect: (r.left, r.top, r.right, r.bottom),
                });
            }
            BOOL(1)
        }
        let mut list: Vec<Screen> = Vec::new();
        // SAFETY: `add` only runs during this call and `list` outlives it.
        unsafe {
            let _ =
                EnumDisplayMonitors(None, None, Some(add), LPARAM(&mut list as *mut _ as isize));
        }
        list
    }

    fn window_rect(hwnd: HWND) -> Rect {
        let mut r = RECT::default();
        // SAFETY: plain query; a dead handle leaves `r` empty.
        let _ = unsafe { GetWindowRect(hwnd, &mut r) };
        (r.left, r.top, r.right, r.bottom)
    }

    /// Puts the window where it belongs now; nothing happens when it is already there.
    fn settle(hwnd: HWND) {
        // SAFETY: plain query.
        if unsafe { IsIconic(hwnd) }.as_bool() {
            // Restoring it goes through `WM_WINDOWPOSCHANGING` again.
            if let Some(f) = frame().as_mut() {
                f.settle(screens(), (0, 0, 0, 0));
            }
            return;
        }
        let now = window_rect(hwnd);
        let place = frame().as_mut().and_then(|f| f.settle(screens(), now));
        if let Some(r) = place.filter(|r| *r != now) {
            // SAFETY: called on the window's own thread.
            unsafe {
                let _ = SetWindowPos(
                    hwnd,
                    None,
                    r.0,
                    r.1,
                    r.2 - r.0,
                    r.3 - r.1,
                    SWP_NOZORDER | SWP_NOOWNERZORDER | SWP_NOACTIVATE,
                );
            }
        }
    }

    /// Corrects a move or resize that is about to happen.
    unsafe fn correct(hwnd: HWND, pos: &mut WINDOWPOS) {
        if pos.flags.contains(SWP_NOMOVE | SWP_NOSIZE) || (pos.x == PARKED && pos.y == PARKED) {
            return;
        }
        let now = window_rect(hwnd);
        let (x, y) = if pos.flags.contains(SWP_NOMOVE) {
            (now.0, now.1)
        } else {
            (pos.x, pos.y)
        };
        let (w, h) = if pos.flags.contains(SWP_NOSIZE) {
            (now.2 - now.0, now.3 - now.1)
        } else {
            (pos.cx, pos.cy)
        };
        let place = frame()
            .as_mut()
            .and_then(|f| f.place(&screens(), (x, y, x + w, y + h)));
        if let Some(r) = place {
            (pos.x, pos.y, pos.cx, pos.cy) = (r.0, r.1, r.2 - r.0, r.3 - r.1);
            pos.flags &= !(SWP_NOMOVE | SWP_NOSIZE);
        }
    }

    unsafe extern "system" fn proc(
        hwnd: HWND,
        msg: u32,
        wparam: WPARAM,
        lparam: LPARAM,
        _id: usize,
        _data: usize,
    ) -> LRESULT {
        if msg == WM_TIMER && wparam.0 == SETTLE_TIMER {
            let _ = KillTimer(Some(hwnd), SETTLE_TIMER);
            settle(hwnd);
            return LRESULT(0);
        }
        if msg == WM_NCDESTROY {
            let _ = RemoveWindowSubclass(hwnd, Some(proc), SUBCLASS_ID);
            *frame() = None;
            return DefSubclassProc(hwnd, msg, wparam, lparam);
        }
        // Everybody else first: this has the last word on the rectangle.
        let result = DefSubclassProc(hwnd, msg, wparam, lparam);
        match msg {
            WM_WINDOWPOSCHANGING if lparam.0 != 0 => {
                correct(hwnd, &mut *(lparam.0 as *mut WINDOWPOS))
            }
            WM_DISPLAYCHANGE | WM_DPICHANGED => {
                settle(hwnd);
                let _ = SetTimer(Some(hwnd), SETTLE_TIMER, SETTLE_MS, None);
            }
            // A maximised window is inset by its (invisible) border and leaves room for the taskbar.
            WM_SIZE if wparam.0 == SIZE_MAXIMIZED as usize => {
                let _ = PostMessageW(
                    Some(hwnd),
                    WM_SYSCOMMAND,
                    WPARAM(SC_RESTORE as usize),
                    LPARAM(0),
                );
            }
            _ => {}
        }
        result
    }

    /// Takes over the frame of a new player window. `wanted`: the screen to open on, in pixels.
    /// Must run on the window's thread.
    pub fn attach(hwnd: isize, wanted: Option<(i32, i32, i32, i32)>) {
        let hwnd = HWND(hwnd as *mut std::ffi::c_void);
        let screens = screens();
        let home = super::screen_under(&screens, wanted.unwrap_or_else(|| window_rect(hwnd)))
            .map(|s| s.name.clone())
            .unwrap_or_default();
        *frame() = Some(Frame {
            home,
            known: screens,
        });
        // SAFETY: `proc` takes itself off again when the window goes.
        if !unsafe { SetWindowSubclass(hwnd, Some(proc), SUBCLASS_ID, 0) }.as_bool() {
            tracing::warn!("fullscreen player: cannot watch its window frame");
        }
        settle(hwnd);
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        use windows::core::w;
        use windows::Win32::UI::WindowsAndMessaging::{
            CreateWindowExW, DestroyWindow, SendMessageW, WINDOW_EX_STYLE, WS_POPUP,
        };

        /// A real (hidden) window on the real screens.
        #[test]
        fn a_real_window_stays_on_its_screen() {
            let all = screens();
            let Some(home) = all.first().map(|s| s.rect) else {
                return; // no screen on this machine
            };
            unsafe {
                let hwnd = CreateWindowExW(
                    WINDOW_EX_STYLE(0),
                    w!("STATIC"),
                    w!("frame test"),
                    WS_POPUP,
                    home.0 + 40,
                    home.1 + 40,
                    300,
                    200,
                    None,
                    None,
                    None,
                    None,
                )
                .unwrap();
                attach(hwnd.0 as isize, Some(home));
                assert_eq!(window_rect(hwnd), home, "opens on the whole screen");

                let quiet = SWP_NOZORDER | SWP_NOACTIVATE;
                let _ = SetWindowPos(hwnd, None, home.0 + 100, home.1 + 80, 640, 360, quiet);
                assert_eq!(window_rect(hwnd), home, "moved and resized from outside");
                let _ = SetWindowPos(hwnd, None, 0, 0, 640, 360, quiet | SWP_NOMOVE);
                assert_eq!(window_rect(hwnd), home, "resized only");

                SendMessageW(hwnd, WM_DISPLAYCHANGE, Some(WPARAM(32)), Some(LPARAM(0)));
                assert_eq!(window_rect(hwnd), home);
                // The rectangle Windows suggests for a new scale is kept off the screen as well.
                let hint = RECT {
                    left: home.0,
                    top: home.1,
                    right: home.0 + 500,
                    bottom: home.1 + 400,
                };
                SendMessageW(
                    hwnd,
                    WM_DPICHANGED,
                    Some(WPARAM(144 | (144 << 16))),
                    Some(LPARAM(&hint as *const RECT as isize)),
                );
                assert_eq!(window_rect(hwnd), home);
                DestroyWindow(hwnd).unwrap();
                assert!(frame().is_none(), "nothing left behind");
            }
        }
    }
}

#[cfg(not(target_os = "windows"))]
pub fn attach(_hwnd: isize, _wanted: Option<(i32, i32, i32, i32)>) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn screen(name: &str, rect: Rect) -> Screen {
        Screen {
            name: name.into(),
            rect,
        }
    }
    /// A 4K screen in the middle, a small one to its left, a portrait one to its right.
    fn desk() -> Vec<Screen> {
        vec![
            screen("main", (0, 0, 3840, 2160)),
            screen("left", (-1920, 200, 0, 1280)),
            screen("right", (3840, -400, 5280, 2160)),
        ]
    }
    fn at(home: &str) -> Frame {
        Frame {
            home: home.into(),
            known: desk(),
        }
    }

    #[test]
    fn any_size_on_a_screen_becomes_the_whole_screen() {
        let mut f = at("main");
        // Snapped to a half, leaving room for the taskbar, off by one from DPI rounding.
        for wanted in [
            (0, 0, 1920, 2160),
            (0, 0, 3840, 2112),
            (-1, -1, 3839, 2159),
            (900, 500, 1000, 600),
        ] {
            assert_eq!(
                f.place(&desk(), wanted),
                Some((0, 0, 3840, 2160)),
                "{wanted:?}"
            );
        }
        assert_eq!(f.home, "main");
    }

    #[test]
    fn moving_it_to_another_screen_makes_that_its_home() {
        let mut f = at("main");
        // Win+Shift+Left keeps the size of the old screen.
        assert_eq!(
            f.place(&desk(), (-2880, 0, 960, 2160)),
            Some((-1920, 200, 0, 1280))
        );
        assert_eq!(f.home, "left");
    }

    #[test]
    fn a_new_resolution_or_layout_keeps_it_on_the_same_screen() {
        let mut f = at("left");
        let mut now = desk();
        now[0].rect = (0, 0, 1920, 1080);
        now[1].rect = (-1280, 0, 0, 720);
        // Windows has pushed the window onto the main screen meanwhile.
        assert_eq!(f.place(&now, (0, 0, 1920, 1080)), Some((-1280, 0, 0, 720)));
        assert_eq!(f.settle(now, (0, 0, 1920, 1080)), Some((-1280, 0, 0, 720)));
        assert_eq!(f.home, "left");
    }

    #[test]
    fn an_unplugged_screen_sends_it_next_door_and_back_again() {
        let mut f = at("right");
        let without = vec![desk()[0].clone(), desk()[1].clone()];
        let right = desk()[2].rect;
        assert_eq!(f.place(&without, right), Some((0, 0, 3840, 2160)));
        assert_eq!(f.settle(without.clone(), right), Some((0, 0, 3840, 2160)));
        // Whatever happens there, it is still only visiting.
        assert_eq!(
            f.place(&without, (0, 0, 100, 100)),
            Some((0, 0, 3840, 2160))
        );
        assert_eq!(f.home, "right");
        assert_eq!(f.settle(desk(), (0, 0, 3840, 2160)), Some(right));
    }

    #[test]
    fn no_screen_at_all_leaves_the_window_alone() {
        let mut f = at("main");
        assert_eq!(f.place(&[], (0, 0, 10, 10)), None);
        assert_eq!(f.settle(Vec::new(), (0, 0, 10, 10)), None);
        assert_eq!(f.home, "main");
    }

    #[test]
    fn a_rectangle_off_every_screen_goes_to_the_nearest() {
        assert_eq!(
            screen_under(&desk(), (9000, 0, 9100, 100)).unwrap().name,
            "right"
        );
        assert_eq!(
            screen_under(&desk(), (-9000, 0, -8900, 100)).unwrap().name,
            "left"
        );
    }
}
