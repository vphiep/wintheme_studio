//! Smart Island: occlusion-aware positioning and fullscreen auto-hide for the Dynamic Island.
//!
//! * `geometry`, `classify`, `collision`, `profiles`, `policy`: pure logic, unit-tested without
//!   Win32.
//! * `runtime`: the single worker that observes the foreground window
//!   (`platform::window_observer`, `platform::ui_automation`) and drives
//!   `IslandWindowManager` (the one positioning engine) through it.

pub mod classify;
pub mod collision;
pub mod geometry;
pub mod policy;
pub mod profiles;
pub mod runtime;

pub use runtime::{
    before_restore, is_active, notify, recenter, report_footprint, shutdown, start, status,
};
