//! Puts a WebView2 instance to "sleep" while its window is minimised.
//!
//! - `SetIsVisible(false)` stops Chromium compositing/painting for that webview and lets it
//!   throttle timers and rAF, so a minimised Studio window costs ~0% CPU / GPU.
//! - `MemoryUsageTargetLevel::Low` asks the renderer to trim caches and decoded resources
//!   (can free a few hundred MB on the Studio window); it is restored to Normal on wake.

use std::sync::atomic::{AtomicBool, Ordering};

/// Browser arguments for EVERY webview window. They all share one WebView2 environment, so the
/// arguments must be identical (a window built with different ones fails to create); the `main`
/// window from `tauri.conf.json` carries the same string (`additionalBrowserArgs`, checked by a
/// test below).
///
/// - The `--disable-features` list is wry's default, kept because setting any argument replaces it.
/// - `--expose-gc` lets the pages run a full "last-resort" GC once they are idle
///   (`frontend/src/services/memoryJanitor.ts`). Chromium otherwise collects garbage only when a
///   heap reaches its growth limit, so the style/animation garbage of a few page switches stayed
///   resident: measured 535 -> 400 MB after one sweep, and run-to-run swings of ~150 MB.
pub const WEBVIEW_BROWSER_ARGS: &str =
    "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --js-flags=--expose-gc";

use tauri::{Runtime, WebviewWindow};

static MAIN_DORMANT: AtomicBool = AtomicBool::new(false);

/// Idempotent: only touches WebView2 when the dormant state actually changes.
pub fn set_main_dormant<R: Runtime>(window: &WebviewWindow<R>, dormant: bool) {
    if MAIN_DORMANT.swap(dormant, Ordering::SeqCst) == dormant {
        return;
    }
    set_dormant(window, dormant);
}

/// Puts any webview (e.g. the hidden, parked Dynamic Island) to sleep or wakes it.
pub fn set_webview_dormant<R: Runtime>(window: &WebviewWindow<R>, dormant: bool) {
    set_dormant(window, dormant);
}

pub fn reset_main_dormant_flag() {
    MAIN_DORMANT.store(false, Ordering::SeqCst);
}

pub fn is_main_dormant() -> bool {
    MAIN_DORMANT.load(Ordering::Relaxed)
}

#[cfg(target_os = "windows")]
fn set_dormant<R: Runtime>(window: &WebviewWindow<R>, dormant: bool) {
    let result = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{
            ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW,
            COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
        };
        use windows::core::Interface;

        let controller = webview.controller();
        let _ = controller.SetIsVisible(!dormant);
        if let Ok(core) = controller.CoreWebView2() {
            if let Ok(core19) = core.cast::<ICoreWebView2_19>() {
                let level = if dormant {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW
                } else {
                    COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL
                };
                let _ = core19.SetMemoryUsageTargetLevel(level);
            }
        }
    });
    if let Err(err) = result {
        tracing::debug!("webview dormant toggle failed: {err}");
    }
}

#[cfg(not(target_os = "windows"))]
fn set_dormant<R: Runtime>(_window: &WebviewWindow<R>, _dormant: bool) {}

#[cfg(test)]
mod tests {
    use super::WEBVIEW_BROWSER_ARGS;

    #[test]
    fn main_window_config_uses_the_shared_browser_args() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../../tauri.conf.json")).expect("tauri.conf.json");
        let main = conf["app"]["windows"]
            .as_array()
            .and_then(|w| w.iter().find(|w| w["label"] == "main"))
            .expect("main window in tauri.conf.json");
        assert_eq!(main["additionalBrowserArgs"].as_str(), Some(WEBVIEW_BROWSER_ARGS));
    }
}
