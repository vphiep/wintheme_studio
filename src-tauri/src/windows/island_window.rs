//! Compatibility facade delegating Dynamic Island window lifecycle, bounds, region,
//! hit-testing, and multi-monitor/DPI management to [`crate::windows::dynamic_window_manager`].

pub use crate::windows::dynamic_window_manager::{
    DynamicWindowDiagnostics, DynamicWindowManager, GeometryTransitionEntry, HitTestDecision,
    IslandWindowState, RoundedHitRect, DYNAMIC_ISLAND_LABEL, ISLAND_EXIT_CANCEL_EVENT,
    ISLAND_EXIT_EVENT, ISLAND_FULLSCREEN_HIDE_EVENT, ISLAND_FULLSCREEN_SHOW_EVENT,
    ISLAND_TEMP_RESTORE_EVENT, ISLAND_UNPARK_EVENT, OVERLAY_PAD_BOTTOM, OVERLAY_PAD_X,
};

pub type IslandWindowManager = DynamicWindowManager;
