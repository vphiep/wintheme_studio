use tauri::{AppHandle, Emitter};

use crate::models::liquid_glass::{AudioSpectrumFrame, DynamicIslandState, SystemTelemetry};

pub const EVENT_ISLAND_STATE: &str = "island:state-changed";
pub const EVENT_TELEMETRY_UPDATE: &str = "system:telemetry";
pub const EVENT_AUDIO_SPECTRUM: &str = "audio:spectrum";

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
