use tauri::{AppHandle, Emitter};

use crate::models::liquid_glass::{
    AudioSpectrumFrame, DynamicIslandState, IslandHudEvent, LiquidGlassWorkspace, SystemTelemetry,
};
use crate::models::settings::CurrentAppearanceSnapshot;

pub const EVENT_ISLAND_STATE: &str = "island:state-changed";
pub const EVENT_TELEMETRY_UPDATE: &str = "system:telemetry";
pub const EVENT_AUDIO_SPECTRUM: &str = "audio:spectrum";
pub const EVENT_WORKSPACE_UPDATED: &str = "workspace:changed";
pub const EVENT_APPEARANCE_UPDATED: &str = "appearance:changed";
pub const EVENT_ISLAND_HUD: &str = "island:hud";

pub fn emit_island_state(app: &AppHandle, state: &DynamicIslandState) {
    if let Err(err) = app.emit(EVENT_ISLAND_STATE, state) {
        tracing::warn!("Failed to emit {}: {}", EVENT_ISLAND_STATE, err);
    }
}

pub fn emit_telemetry(app: &AppHandle, telemetry: &SystemTelemetry) {
    if let Err(err) = app.emit(EVENT_TELEMETRY_UPDATE, telemetry) {
        tracing::warn!("Failed to emit {}: {}", EVENT_TELEMETRY_UPDATE, err);
    }
}

pub fn emit_audio_spectrum(app: &AppHandle, frame: &AudioSpectrumFrame) {
    if let Err(err) = app.emit(EVENT_AUDIO_SPECTRUM, frame) {
        tracing::warn!("Failed to emit {}: {}", EVENT_AUDIO_SPECTRUM, err);
    }
}

pub fn emit_workspace_updated(app: &AppHandle, workspace: &LiquidGlassWorkspace) {
    if let Err(err) = app.emit(EVENT_WORKSPACE_UPDATED, workspace) {
        tracing::warn!("Failed to emit {}: {}", EVENT_WORKSPACE_UPDATED, err);
    }
}

pub fn emit_appearance_updated(app: &AppHandle, snapshot: &CurrentAppearanceSnapshot) {
    if let Err(err) = app.emit(EVENT_APPEARANCE_UPDATED, snapshot) {
        tracing::warn!("Failed to emit {}: {}", EVENT_APPEARANCE_UPDATED, err);
    }
}

pub fn emit_island_hud(app: &AppHandle, hud: &IslandHudEvent) {
    if let Err(err) = app.emit(EVENT_ISLAND_HUD, hud) {
        tracing::warn!("Failed to emit {}: {}", EVENT_ISLAND_HUD, err);
    }
}
