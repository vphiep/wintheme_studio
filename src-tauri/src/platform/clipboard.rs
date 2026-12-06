//! Native Win32 clipboard: Unicode-safe read/write (Vietnamese etc. survive round trips, unlike
//! `clip.exe`), file-list (CF_HDROP) reading, and a lightweight change watcher that emits
//! `clipboard:changed` so the notch clipboard history fills itself.

use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub const EVENT_CLIPBOARD_CHANGED: &str = "clipboard:changed";
const MAX_TEXT_CHARS: usize = 20_000;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ClipboardEntry {
    /// "text" | "files"
    pub kind: String,
    pub text: String,
    pub files: Vec<String>,
}

#[cfg(target_os = "windows")]
mod imp {
    use super::{ClipboardEntry, MAX_TEXT_CHARS};
    use windows::Win32::Foundation::{GlobalFree, HANDLE, HGLOBAL};
    use windows::Win32::System::DataExchange::{
        CloseClipboard, EmptyClipboard, GetClipboardData, GetClipboardSequenceNumber,
        IsClipboardFormatAvailable, OpenClipboard, SetClipboardData,
    };
    use windows::Win32::System::Memory::{GlobalAlloc, GlobalLock, GlobalSize, GlobalUnlock, GMEM_MOVEABLE};
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};

    const CF_UNICODETEXT: u32 = 13;
    const CF_HDROP: u32 = 15;

    /// Another app may hold the clipboard for a moment; retry briefly.
    fn open() -> bool {
        for _ in 0..8 {
            if unsafe { OpenClipboard(None) }.is_ok() {
                return true;
            }
            std::thread::sleep(std::time::Duration::from_millis(15));
        }
        false
    }

    pub fn sequence() -> u32 {
        unsafe { GetClipboardSequenceNumber() }
    }

    pub fn read() -> Option<ClipboardEntry> {
        if !open() {
            return None;
        }
        let entry = unsafe {
            if IsClipboardFormatAvailable(CF_HDROP).is_ok() {
                read_files().map(|files| ClipboardEntry {
                    kind: "files".into(),
                    text: String::new(),
                    files,
                })
            } else if IsClipboardFormatAvailable(CF_UNICODETEXT).is_ok() {
                read_text().map(|text| ClipboardEntry {
                    kind: "text".into(),
                    text,
                    files: Vec::new(),
                })
            } else {
                None
            }
        };
        unsafe {
            let _ = CloseClipboard();
        }
        entry
    }

    unsafe fn read_text() -> Option<String> {
        let handle = GetClipboardData(CF_UNICODETEXT).ok()?;
        let hglobal = HGLOBAL(handle.0);
        let ptr = GlobalLock(hglobal) as *const u16;
        if ptr.is_null() {
            return None;
        }
        let max_units = GlobalSize(hglobal) / 2;
        let mut len = 0usize;
        while len < max_units && *ptr.add(len) != 0 {
            len += 1;
        }
        let text = String::from_utf16_lossy(std::slice::from_raw_parts(ptr, len));
        let _ = GlobalUnlock(hglobal);
        let text: String = text.chars().take(MAX_TEXT_CHARS).collect();
        (!text.trim().is_empty()).then_some(text)
    }

    unsafe fn read_files() -> Option<Vec<String>> {
        let handle = GetClipboardData(CF_HDROP).ok()?;
        let hdrop = HDROP(handle.0);
        let count = DragQueryFileW(hdrop, u32::MAX, None);
        let mut files = Vec::new();
        for i in 0..count.min(200) {
            let len = DragQueryFileW(hdrop, i, None) as usize;
            let mut buf = vec![0u16; len + 1];
            let written = DragQueryFileW(hdrop, i, Some(&mut buf)) as usize;
            files.push(String::from_utf16_lossy(&buf[..written]));
        }
        (!files.is_empty()).then_some(files)
    }

    pub fn write_text(text: &str) -> Result<(), String> {
        let wide: Vec<u16> = text.encode_utf16().chain(std::iter::once(0)).collect();
        unsafe {
            let hglobal = GlobalAlloc(GMEM_MOVEABLE, wide.len() * 2).map_err(|e| e.to_string())?;
            let dst = GlobalLock(hglobal) as *mut u16;
            if dst.is_null() {
                let _ = GlobalFree(Some(hglobal));
                return Err("GlobalLock failed".into());
            }
            std::ptr::copy_nonoverlapping(wide.as_ptr(), dst, wide.len());
            let _ = GlobalUnlock(hglobal);

            if !open() {
                let _ = GlobalFree(Some(hglobal));
                return Err("Clipboard is busy".into());
            }
            let _ = EmptyClipboard();
            let result = SetClipboardData(CF_UNICODETEXT, Some(HANDLE(hglobal.0)));
            let _ = CloseClipboard();
            match result {
                // On success the system owns the memory.
                Ok(_) => Ok(()),
                Err(e) => {
                    let _ = GlobalFree(Some(hglobal));
                    Err(e.to_string())
                }
            }
        }
    }
}

#[cfg(target_os = "windows")]
pub fn read_entry() -> Option<ClipboardEntry> {
    imp::read()
}

#[cfg(target_os = "windows")]
pub fn write_text(text: &str) -> Result<(), String> {
    imp::write_text(text)
}

#[cfg(not(target_os = "windows"))]
pub fn read_entry() -> Option<ClipboardEntry> {
    None
}

#[cfg(not(target_os = "windows"))]
pub fn write_text(_text: &str) -> Result<(), String> {
    Ok(())
}

/// Polls the clipboard *sequence number* (a cheap counter, no clipboard access) and only opens
/// the clipboard when it changes.
pub fn start_watcher(app: AppHandle) {
    #[cfg(target_os = "windows")]
    {
        std::thread::Builder::new()
            .name("clipboard-watcher".into())
            .spawn(move || {
                let mut last_seq = imp::sequence();
                let mut last_entry: Option<ClipboardEntry> = None;
                loop {
                    std::thread::sleep(std::time::Duration::from_millis(600));
                    let seq = imp::sequence();
                    if seq == last_seq {
                        continue;
                    }
                    last_seq = seq;
                    if let Some(entry) = imp::read() {
                        if last_entry.as_ref() != Some(&entry) {
                            let _ = app.emit(EVENT_CLIPBOARD_CHANGED, &entry);
                            last_entry = Some(entry);
                        }
                    }
                }
            })
            .ok();
    }
    #[cfg(not(target_os = "windows"))]
    let _ = app;
}
