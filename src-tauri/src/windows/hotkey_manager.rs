use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager};

use crate::models::liquid_glass::DynamicIslandMode;
use crate::services::app_state_manager::ApplicationStateManager;
use crate::windows::island_window::IslandWindowManager;
use crate::AppState;

const HOTKEY_ID: i32 = 0x4449; // "DI"
const WM_APP_RECONFIGURE: u32 = 0x8000 + 11;
const WM_APP_QUIT: u32 = 0x8000 + 12;

static STARTED: AtomicBool = AtomicBool::new(false);
static THREAD_ID: AtomicU32 = AtomicU32::new(0);
static DESIRED_HOTKEY: Mutex<(bool, String, String)> = Mutex::new((false, String::new(), String::new()));

/// Parses a human-readable shortcut string such as `"alt+shift+i"` or `"ctrl+alt+space"`
/// into Win32 `(modifier_mask, virtual_key)` values compatible with `RegisterHotKey`.
pub fn parse_hotkey_spec(spec: &str) -> Option<(u32, u32)> {
    const MOD_ALT: u32 = 0x0001;
    const MOD_CONTROL: u32 = 0x0002;
    const MOD_SHIFT: u32 = 0x0004;
    const MOD_WIN: u32 = 0x0008;

    let mut mods: u32 = 0;
    let mut vk: Option<u32> = None;

    for raw in spec.split('+') {
        let token = raw.trim().to_ascii_lowercase();
        if token.is_empty() {
            continue;
        }
        match token.as_str() {
            "alt" => mods |= MOD_ALT,
            "ctrl" | "control" => mods |= MOD_CONTROL,
            "shift" => mods |= MOD_SHIFT,
            "win" | "super" | "meta" => mods |= MOD_WIN,
            "space" => vk = Some(0x20),
            "enter" | "return" => vk = Some(0x0D),
            "tab" => vk = Some(0x09),
            "esc" | "escape" => vk = Some(0x1B),
            s if s.starts_with('f') && s.len() >= 2 => {
                if let Ok(num) = s[1..].parse::<u32>() {
                    if (1..=12).contains(&num) {
                        vk = Some(0x70 + (num - 1));
                    }
                }
            }
            s if s.len() == 1 => {
                let ch = s.as_bytes()[0];
                if ch.is_ascii_alphanumeric() {
                    vk = Some(ch.to_ascii_uppercase() as u32);
                }
            }
            _ => return None,
        }
    }

    if mods == 0 {
        return None;
    }
    vk.map(|key| (mods, key))
}

fn trigger_hotkey_action(app: &AppHandle, action: &str) {
    // While the island is temporarily dismissed, the island hotkey is the manual restore.
    if IslandWindowManager::is_temporarily_hidden() {
        if let Err(err) = IslandWindowManager::restore_temporary(app, "manual") {
            tracing::warn!("Manual restore of the temporarily hidden island failed: {}", err);
        }
        return;
    }
    if action == "toggle_visibility" {
        if let Err(err) = ApplicationStateManager::toggle_dynamic_island(app) {
            tracing::warn!("Global hotkey toggle visibility failed: {}", err);
        }
        return;
    }

    let Some(st) = app.try_state::<AppState>() else {
        return;
    };
    let Ok(snap) = st.island.snapshot() else {
        return;
    };

    if !(snap.config.enabled && snap.config.overlay_window_open) {
        if let Ok(true) = ApplicationStateManager::toggle_dynamic_island(app) {
            let _ = IslandWindowManager::set_fullscreen_suppressed(app, false);
            let _ = st.island.set_mode(app, DynamicIslandMode::Expanded);
        }
        return;
    }

    let next_mode = if snap.mode == DynamicIslandMode::Expanded {
        DynamicIslandMode::Compact
    } else {
        let _ = IslandWindowManager::set_fullscreen_suppressed(app, false);
        DynamicIslandMode::Expanded
    };
    let _ = st.island.set_mode(app, next_mode);
}

/// Manages a system-wide Win32 `RegisterHotKey` message loop without hooking every keystroke.
pub struct GlobalHotkeyManager;

impl GlobalHotkeyManager {
    pub fn start(app: AppHandle, enabled: bool, shortcut: &str, action: &str) {
        if let Ok(mut guard) = DESIRED_HOTKEY.lock() {
            *guard = (enabled, shortcut.to_string(), action.to_string());
        }
        if STARTED.swap(true, Ordering::SeqCst) {
            Self::configure(enabled, shortcut, action);
            return;
        }

        #[cfg(target_os = "windows")]
        {
            std::thread::Builder::new()
                .name("global-hotkey-loop".into())
                .spawn(move || windows_impl::run_loop(app))
                .ok();
        }
        #[cfg(not(target_os = "windows"))]
        let _ = app;
    }

    pub fn configure(enabled: bool, shortcut: &str, action: &str) {
        if let Ok(mut guard) = DESIRED_HOTKEY.lock() {
            *guard = (enabled, shortcut.to_string(), action.to_string());
        }
        #[cfg(target_os = "windows")]
        {
            let tid = THREAD_ID.load(Ordering::Relaxed);
            if tid != 0 {
                windows_impl::post_thread_msg(tid, WM_APP_RECONFIGURE);
            }
        }
    }

    pub fn shutdown() {
        STARTED.store(false, Ordering::SeqCst);
        #[cfg(target_os = "windows")]
        {
            let tid = THREAD_ID.swap(0, Ordering::Relaxed);
            if tid != 0 {
                windows_impl::post_thread_msg(tid, WM_APP_QUIT);
            }
        }
    }
}

#[cfg(target_os = "windows")]
mod windows_impl {
    use std::sync::atomic::Ordering;
    use tauri::AppHandle;
    use windows::Win32::Foundation::{LPARAM, WPARAM};
    use windows::Win32::System::Threading::GetCurrentThreadId;
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, MOD_NOREPEAT,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetMessageW, PeekMessageW, PostThreadMessageW, MSG, PM_NOREMOVE, WM_HOTKEY,
    };

    use super::{
        parse_hotkey_spec, trigger_hotkey_action, DESIRED_HOTKEY, HOTKEY_ID, THREAD_ID,
        WM_APP_QUIT, WM_APP_RECONFIGURE,
    };

    pub fn post_thread_msg(tid: u32, msg: u32) {
        unsafe {
            let _ = PostThreadMessageW(tid, msg, WPARAM(0), LPARAM(0));
        }
    }

    fn apply_registration() {
        unsafe {
            let _ = UnregisterHotKey(None, HOTKEY_ID);
        }
        let (enabled, shortcut) = DESIRED_HOTKEY
            .lock()
            .map(|g| (g.0, g.1.clone()))
            .unwrap_or((false, String::new()));

        if !enabled {
            return;
        }
        let Some((mods, vk)) = parse_hotkey_spec(&shortcut) else {
            tracing::warn!("Unsupported global hotkey specification: '{}'", shortcut);
            return;
        };

        unsafe {
            if let Err(err) = RegisterHotKey(
                None,
                HOTKEY_ID,
                HOT_KEY_MODIFIERS(mods | MOD_NOREPEAT.0),
                vk,
            ) {
                tracing::warn!(
                    "Could not register global hotkey '{}': {}",
                    shortcut,
                    err
                );
            }
        }
    }

    pub fn run_loop(app: AppHandle) {
        unsafe {
            let tid = GetCurrentThreadId();
            let mut msg = MSG::default();
            // Ensure Windows allocates a message queue before storing THREAD_ID.
            let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
            THREAD_ID.store(tid, Ordering::Relaxed);

            apply_registration();

            while GetMessageW(&mut msg, None, 0, 0).as_bool() {
                if msg.message == WM_APP_QUIT {
                    break;
                }
                if msg.message == WM_APP_RECONFIGURE {
                    apply_registration();
                    continue;
                }
                if msg.message == WM_HOTKEY && msg.wParam.0 as i32 == HOTKEY_ID {
                    let action = DESIRED_HOTKEY
                        .lock()
                        .map(|g| g.2.clone())
                        .unwrap_or_else(|_| "toggle_expand".to_string());
                    trigger_hotkey_action(&app, &action);
                }
            }

            let _ = UnregisterHotKey(None, HOTKEY_ID);
            THREAD_ID.store(0, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::parse_hotkey_spec;

    #[test]
    fn parses_supported_global_hotkey_combinations() {
        assert_eq!(parse_hotkey_spec("alt+shift+i"), Some((0x0001 | 0x0004, b'I' as u32)));
        assert_eq!(parse_hotkey_spec("Ctrl + Shift + I"), Some((0x0002 | 0x0004, b'I' as u32)));
        assert_eq!(parse_hotkey_spec("ctrl+alt+space"), Some((0x0002 | 0x0001, 0x20)));
        assert_eq!(parse_hotkey_spec("alt+space"), Some((0x0001, 0x20)));
        assert_eq!(parse_hotkey_spec("space"), None);
        assert_eq!(parse_hotkey_spec("alt+invalidkey"), None);
    }
}
