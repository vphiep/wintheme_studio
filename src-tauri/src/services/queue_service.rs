//! Single-source-of-truth Spotify-style Playback Queue manager.
//!
//! Architecture split:
//! 1) Internal Queue (`LocalAudioEngine`): full control over Currently Playing, Next in Queue,
//!    Next from Playlist/Album, Recently Played, shuffle, repeat, drag-and-drop, and auto-advance.
//! 2) External Session (`MediaSessionPlatform` via Windows GSMTC): honest read-only observation of
//!    Spotify / Chrome / Apple Music / VLC etc., recording real track changes into Recently Played
//!    and exposing only the GSMTC transport controls that external app actually supports.

use std::path::Path;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

use crate::errors::{AppError, AppResult};
use crate::models::liquid_glass::MediaSessionInfo;
use crate::models::queue::{
    ExternalQueueAvailability, ExternalQueueOrigin, PersistedQueueState, PlaybackQueueSnapshot,
    QueueCapabilities, QueuePlaybackMode, QueueRepeatMode, QueueSection, QueueSourceKind,
    QueueTrack, SpotifyAuthStatus,
};
use crate::platform::local_player::{
    cache_artwork, collect_tracks_from_inputs, resolve_track_artwork, LocalAudioEngine,
};
use crate::services::external_queue::{
    ExternalProviderSnapshot, ExternalQueueProvider, ProviderMatch, SpotifyQueueProvider,
};
use crate::storage::database::Database;
use crate::AppState;

pub const EVENT_QUEUE_CHANGED: &str = "media:queue-changed";
pub const INTERNAL_SESSION_ID: &str = "studio.wintheme.player#0";
pub const INTERNAL_APP_ID: &str = "studio.wintheme.player";
pub const INTERNAL_APP_NAME: &str = "WinTheme Player";

const MAX_RECENTLY_PLAYED: usize = 50;
const MAX_QUEUE_TRACKS: usize = 500;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QueueInsertTarget {
    Queue,
    Next,
    Context,
    PlayNow,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn track_identity(t: &QueueTrack) -> String {
    if let Some(ref p) = t.file_path {
        format!("path:{}", p.to_ascii_lowercase())
    } else {
        format!(
            "meta:{}::{}::{}",
            t.title.to_ascii_lowercase(),
            t.artist.to_ascii_lowercase(),
            t.album.to_ascii_lowercase()
        )
    }
}

fn shuffle_tracks_deterministic(items: &[QueueTrack], seed: u64) -> Vec<QueueTrack> {
    let mut out = items.to_vec();
    let n = out.len();
    if n < 2 {
        return out;
    }
    let mut s = seed ^ 0x9e37_79b9_7f4a_7c15;
    for i in (1..n).rev() {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        let j = (s as usize) % (i + 1);
        out.swap(i, j);
    }
    out
}

/// Pure in-memory queue state machine (shared cleanly between runtime & unit tests).
#[derive(Debug, Clone, Default)]
pub struct QueueCore {
    pub internal_current: Option<QueueTrack>,
    pub internal_playing: bool,
    pub next_in_queue: Vec<QueueTrack>,
    pub next_from_context: Vec<QueueTrack>,
    pub unshuffled_context: Vec<QueueTrack>,
    pub context_label: Option<String>,
    pub recently_played: Vec<QueueTrack>,
    pub shuffle: bool,
    pub repeat: QueueRepeatMode,
    pub last_error: Option<String>,

    // Observed external GSMTC session state (never fabricated).
    pub external_current: Option<QueueTrack>,
    pub external_track_key: Option<String>,
    pub external_is_playing: bool,
    pub external_pos_s: f64,
    pub external_dur_s: f64,
    pub external_caps: Option<QueueCapabilities>,
    pub external_shuffle: bool,
    pub external_repeat: QueueRepeatMode,
    pub last_gsmtc: Option<MediaSessionInfo>,
    pub external_provider: Option<ExternalProviderSnapshot>,
}

impl QueueCore {
    pub fn from_persisted(p: PersistedQueueState) -> Self {
        let mut core = Self {
            internal_current: p.current,
            next_in_queue: p.next_in_queue,
            next_from_context: p.next_from_context,
            unshuffled_context: p.unshuffled_context,
            context_label: p.context_label,
            recently_played: p.recently_played,
            shuffle: p.shuffle,
            repeat: p.repeat,
            ..Self::default()
        };
        core.refresh_availability();
        core
    }

    pub fn to_persisted(&self) -> PersistedQueueState {
        PersistedQueueState {
            current: self.internal_current.clone(),
            next_in_queue: self.next_in_queue.clone(),
            next_from_context: self.next_from_context.clone(),
            unshuffled_context: self.unshuffled_context.clone(),
            context_label: self.context_label.clone(),
            recently_played: self.recently_played.clone(),
            shuffle: self.shuffle,
            repeat: self.repeat,
        }
    }

    fn push_history(&mut self, mut track: QueueTrack) {
        track.played_at_ms = Some(now_ms());
        let id = track_identity(&track);
        // Deduplicate immediate back-to-back repeats while preserving reverse chronological order.
        if self
            .recently_played
            .first()
            .map(track_identity)
            .as_deref()
            == Some(id.as_str())
        {
            self.recently_played[0].played_at_ms = track.played_at_ms;
            return;
        }
        self.recently_played.insert(0, track);
        if self.recently_played.len() > MAX_RECENTLY_PLAYED {
            self.recently_played.truncate(MAX_RECENTLY_PLAYED);
        }
    }

    pub fn refresh_availability(&mut self) {
        let mark = |list: &mut Vec<QueueTrack>| {
            for t in list.iter_mut() {
                if let Some(ref fp) = t.file_path {
                    t.available = Path::new(fp).is_file();
                }
            }
        };
        if let Some(ref mut cur) = self.internal_current {
            if let Some(ref fp) = cur.file_path {
                cur.available = Path::new(fp).is_file();
            }
        }
        mark(&mut self.next_in_queue);
        mark(&mut self.next_from_context);
        mark(&mut self.unshuffled_context);
        mark(&mut self.recently_played);
    }

    fn has_duplicate(&self, candidate: &QueueTrack) -> bool {
        let id = track_identity(candidate);
        self.internal_current.as_ref().map(track_identity).as_deref() == Some(id.as_str())
            || self.next_in_queue.iter().any(|t| track_identity(t) == id)
    }

    /// Inserts tracks into `Queue`, `Next` (front of queue), `Context`, or plays first immediately.
    /// Returns `Some(track)` when a track should begin playing right away.
    pub fn enqueue(
        &mut self,
        tracks: Vec<QueueTrack>,
        target: QueueInsertTarget,
        context_label: Option<String>,
        allow_duplicates: bool,
    ) -> Option<QueueTrack> {
        self.last_error = None;
        if tracks.is_empty() {
            return None;
        }
        let filtered: Vec<QueueTrack> = if allow_duplicates || matches!(target, QueueInsertTarget::Context | QueueInsertTarget::PlayNow) {
            tracks
        } else {
            let mut seen = std::collections::HashSet::new();
            tracks
                .into_iter()
                .filter(|t| {
                    let key = track_identity(t);
                    !self.has_duplicate(t) && seen.insert(key)
                })
                .collect()
        };

        if filtered.is_empty() {
            return None;
        }

        match target {
            QueueInsertTarget::Queue => {
                let room = MAX_QUEUE_TRACKS.saturating_sub(self.next_in_queue.len());
                self.next_in_queue.extend(filtered.into_iter().take(room));
                None
            }
            QueueInsertTarget::Next => {
                let room = MAX_QUEUE_TRACKS.saturating_sub(self.next_in_queue.len());
                for track in filtered.into_iter().take(room).rev() {
                    self.next_in_queue.insert(0, track);
                }
                None
            }
            QueueInsertTarget::Context => {
                self.context_label = context_label.or(self.context_label.clone());
                self.unshuffled_context = filtered.into_iter().take(MAX_QUEUE_TRACKS).collect();
                self.next_from_context = if self.shuffle {
                    shuffle_tracks_deterministic(&self.unshuffled_context, now_ms())
                } else {
                    self.unshuffled_context.clone()
                };
                None
            }
            QueueInsertTarget::PlayNow => {
                if let Some(prev) = self.internal_current.take() {
                    self.push_history(prev);
                }
                let mut iter = filtered.into_iter();
                let first = iter.next();
                let rest: Vec<QueueTrack> = iter.take(MAX_QUEUE_TRACKS).collect();
                if !rest.is_empty() {
                    if context_label.is_some() {
                        self.context_label = context_label;
                    }
                    self.unshuffled_context = rest;
                    self.next_from_context = if self.shuffle {
                        shuffle_tracks_deterministic(&self.unshuffled_context, now_ms())
                    } else {
                        self.unshuffled_context.clone()
                    };
                }
                self.internal_current = first.clone();
                first
            }
        }
    }

    pub fn remove(&mut self, section: QueueSection, track_id: &str) -> bool {
        match section {
            QueueSection::Queue => {
                let before = self.next_in_queue.len();
                self.next_in_queue.retain(|t| t.id != track_id);
                before != self.next_in_queue.len()
            }
            QueueSection::Context => {
                let before = self.next_from_context.len();
                self.next_from_context.retain(|t| t.id != track_id);
                self.unshuffled_context.retain(|t| t.id != track_id);
                before != self.next_from_context.len()
            }
        }
    }

    pub fn clear(&mut self, include_context: bool) {
        self.next_in_queue.clear();
        if include_context {
            self.next_from_context.clear();
            self.unshuffled_context.clear();
            self.context_label = None;
        }
    }

    pub fn reorder(&mut self, section: QueueSection, from_index: usize, to_index: usize) -> bool {
        let list = match section {
            QueueSection::Queue => &mut self.next_in_queue,
            QueueSection::Context => &mut self.next_from_context,
        };
        if from_index >= list.len() || to_index >= list.len() || from_index == to_index {
            return false;
        }
        let item = list.remove(from_index);
        list.insert(to_index, item);
        if section == QueueSection::Context && !self.shuffle {
            self.unshuffled_context = self.next_from_context.clone();
        }
        true
    }

    pub fn play_track_id(&mut self, track_id: &str) -> Option<QueueTrack> {
        self.last_error = None;
        if let Some(cur) = self.internal_current.as_ref() {
            if cur.id == track_id {
                return Some(cur.clone());
            }
        }

        if let Some(pos) = self.next_in_queue.iter().position(|t| t.id == track_id) {
            let chosen = self.next_in_queue.remove(pos);
            if let Some(prev) = self.internal_current.take() {
                self.push_history(prev);
            }
            self.internal_current = Some(chosen.clone());
            return Some(chosen);
        }

        if let Some(pos) = self.next_from_context.iter().position(|t| t.id == track_id) {
            let chosen = self.next_from_context.remove(pos);
            self.unshuffled_context.retain(|t| t.id != track_id);
            if let Some(prev) = self.internal_current.take() {
                self.push_history(prev);
            }
            self.internal_current = Some(chosen.clone());
            return Some(chosen);
        }

        if let Some(existing) = self.recently_played.iter().find(|t| t.id == track_id).cloned() {
            if existing.file_path.is_some() {
                if let Some(prev) = self.internal_current.take() {
                    self.push_history(prev);
                }
                let mut cloned = existing;
                cloned.played_at_ms = None;
                self.internal_current = Some(cloned.clone());
                return Some(cloned);
            }
        }
        None
    }

    /// Advances to the next playable item: `next_in_queue` always takes priority over `next_from_context`.
    pub fn advance_next(&mut self, auto_ended: bool) -> Option<QueueTrack> {
        self.last_error = None;
        if auto_ended && self.repeat == QueueRepeatMode::Track {
            if let Some(cur) = self.internal_current.clone() {
                return Some(cur);
            }
        }

        if let Some(prev) = self.internal_current.take() {
            let wrap_candidate = prev.clone();
            self.push_history(prev);
            if self.repeat == QueueRepeatMode::List && wrap_candidate.file_path.is_some() {
                // In repeat-list mode, keep completed context tracks available at the tail if context runs out.
                if !self
                    .unshuffled_context
                    .iter()
                    .any(|t| track_identity(t) == track_identity(&wrap_candidate))
                    && self.next_from_context.is_empty()
                {
                    self.unshuffled_context.push(wrap_candidate);
                }
            }
        }

        while !self.next_in_queue.is_empty() {
            let mut next = self.next_in_queue.remove(0);
            if let Some(ref fp) = next.file_path {
                next.available = Path::new(fp).is_file();
                if !next.available {
                    self.last_error = Some(format!("Skipped unavailable file: {}", next.title));
                    continue;
                }
            }
            self.internal_current = Some(next.clone());
            return Some(next);
        }

        if self.next_from_context.is_empty()
            && self.repeat == QueueRepeatMode::List
            && !self.unshuffled_context.is_empty()
        {
            self.next_from_context = if self.shuffle {
                shuffle_tracks_deterministic(&self.unshuffled_context, now_ms())
            } else {
                self.unshuffled_context.clone()
            };
        }

        while !self.next_from_context.is_empty() {
            let mut next = self.next_from_context.remove(0);
            if let Some(ref fp) = next.file_path {
                next.available = Path::new(fp).is_file();
                if !next.available {
                    self.last_error = Some(format!("Skipped unavailable file: {}", next.title));
                    continue;
                }
            }
            self.internal_current = Some(next.clone());
            return Some(next);
        }

        self.internal_playing = false;
        None
    }

    pub fn step_previous(&mut self) -> Option<QueueTrack> {
        let idx = self
            .recently_played
            .iter()
            .position(|t| t.file_path.as_deref().map(|fp| Path::new(fp).is_file()).unwrap_or(false))?;
        let mut prev_track = self.recently_played.remove(idx);
        prev_track.played_at_ms = None;
        if let Some(cur) = self.internal_current.take() {
            self.next_in_queue.insert(0, cur);
        }
        self.internal_current = Some(prev_track.clone());
        Some(prev_track)
    }

    pub fn toggle_shuffle(&mut self) -> bool {
        self.shuffle = !self.shuffle;
        if self.shuffle {
            if self.unshuffled_context.is_empty() && !self.next_from_context.is_empty() {
                self.unshuffled_context = self.next_from_context.clone();
            }
            self.next_from_context = shuffle_tracks_deterministic(&self.next_from_context, now_ms());
        } else if !self.unshuffled_context.is_empty() {
            let remaining: std::collections::HashSet<String> = self
                .next_from_context
                .iter()
                .map(|t| t.id.clone())
                .collect();
            self.next_from_context = self
                .unshuffled_context
                .iter()
                .filter(|t| remaining.contains(&t.id))
                .cloned()
                .collect();
        }
        self.shuffle
    }

    pub fn cycle_repeat(&mut self) -> QueueRepeatMode {
        self.repeat = self.repeat.next();
        self.repeat
    }

    pub fn observe_external(&mut self, gsmtc: &MediaSessionInfo) -> bool {
        if !gsmtc.has_session {
            let changed = self.external_current.is_some();
            if let Some(prev) = self.external_current.take() {
                self.push_history(prev);
            }
            self.external_track_key = None;
            self.external_is_playing = false;
            self.external_caps = None;
            return changed;
        }

        let app_label = if !gsmtc.source_app_name.is_empty() {
            gsmtc.source_app_name.clone()
        } else {
            "External Player".into()
        };
        let is_browser = matches!(
            app_label.as_str(),
            "Google Chrome" | "Microsoft Edge" | "Firefox" | "Brave" | "Opera"
        );
        let source_kind = if is_browser || app_label == "Spotify" || app_label == "Apple Music" || app_label == "TIDAL" || app_label == "Deezer" {
            QueueSourceKind::Streaming
        } else {
            QueueSourceKind::ExternalApp
        };
        let source_label = if let Some(ref b) = gsmtc.browser_context {
            if !b.host.is_empty() {
                format!("{app_label} · {}", b.host.trim_start_matches("www."))
            } else {
                app_label.clone()
            }
        } else {
            app_label.clone()
        };

        let track_key = if gsmtc.track_id.is_empty() {
            format!("{}::{}::{}", app_label, gsmtc.title, gsmtc.artist)
        } else {
            gsmtc.track_id.clone()
        };
        let art_key = format!("ext:{track_key}");
        if let Some(ref art) = gsmtc.artwork_data_url {
            cache_artwork(&art_key, Some(art.clone()));
        }

        let track_changed = self.external_track_key.as_deref() != Some(track_key.as_str());
        if track_changed {
            if let Some(prev) = self.external_current.take() {
                self.push_history(prev);
            }
        }

        self.external_track_key = Some(track_key.clone());
        self.external_current = Some(QueueTrack {
            id: track_key,
            title: gsmtc.title.clone(),
            artist: gsmtc.artist.clone(),
            album: gsmtc.album.clone(),
            duration_seconds: if gsmtc.duration_precise_seconds > 0.0 {
                gsmtc.duration_precise_seconds
            } else {
                gsmtc.duration_seconds as f64
            },
            source_kind,
            source_label,
            file_path: None,
            artwork_key: Some(art_key),
            available: true,
            added_at_ms: now_ms(),
            played_at_ms: None,
        });
        let prev_playing = self.external_is_playing;
        self.external_is_playing = gsmtc.is_playing;
        self.external_pos_s = gsmtc.position_seconds;
        self.external_dur_s = if gsmtc.duration_precise_seconds > 0.0 {
            gsmtc.duration_precise_seconds
        } else {
            gsmtc.duration_seconds as f64
        };
        self.external_shuffle = gsmtc.shuffle_active;
        self.external_repeat = match gsmtc.repeat_mode.as_str() {
            "track" => QueueRepeatMode::Track,
            "list" => QueueRepeatMode::List,
            _ => QueueRepeatMode::None,
        };
        let note = format!(
            "{app_label} queue is managed inside {app_label}. Windows GSMTC only exposes the active track and supported transport controls."
        );
        self.external_caps = Some(QueueCapabilities {
            mode: QueuePlaybackMode::External,
            queue_source_kind: ExternalQueueOrigin::ExternalQueueUnavailable,
            provider_id: None,
            provider_status: ExternalQueueAvailability::NotApplicable,
            can_control_queue: false,
            can_play_pause: gsmtc.can_play_pause,
            can_skip_previous: gsmtc.can_skip_previous,
            can_skip_next: gsmtc.can_skip_next,
            can_shuffle: gsmtc.can_shuffle,
            can_repeat: gsmtc.can_repeat,
            can_seek: gsmtc.can_seek,
            external_app_name: Some(app_label),
            external_limitation_note: Some(note),
        });
        self.last_gsmtc = Some(gsmtc.clone());

        track_changed || prev_playing != self.external_is_playing
    }
}

pub struct QueueService {
    core: Arc<Mutex<QueueCore>>,
    engine: Arc<LocalAudioEngine>,
    spotify: Arc<SpotifyQueueProvider>,
}

impl QueueService {
    pub fn new(db: &Database) -> Self {
        let persisted = db.get_playback_queue().unwrap_or_default();
        let core = Arc::new(Mutex::new(QueueCore::from_persisted(persisted)));
        let engine = Arc::new(LocalAudioEngine::new());
        let spotify = Arc::new(SpotifyQueueProvider::load_from_db(db));
        Self {
            core,
            engine,
            spotify,
        }
    }

    pub fn bind_app(&self, app: AppHandle) {
        let app_end = app.clone();
        let app_fail = app.clone();
        let _ = self.engine.attach_callbacks(
            Arc::new(move || {
                if let Some(st) = app_end.try_state::<AppState>() {
                    let _ = st.queue.handle_track_ended(&app_end, &st.db);
                }
            }),
            Arc::new(move |err| {
                if let Some(st) = app_fail.try_state::<AppState>() {
                    let _ = st.queue.handle_playback_error(&app_fail, &st.db, err);
                }
            }),
        );
    }

    fn persist_and_emit(&self, app: Option<&AppHandle>, db: Option<&Database>, guard: &QueueCore) {
        if let Some(db) = db {
            let _ = db.save_playback_queue(&guard.to_persisted());
        }
        if let Some(app) = app {
            let snap = self.build_snapshot(guard);
            let _ = app.emit(EVENT_QUEUE_CHANGED, &snap);
        }
    }

    fn build_snapshot(&self, guard: &QueueCore) -> PlaybackQueueSnapshot {
        let local_tel = self.engine.snapshot();
        let use_internal = guard.internal_current.is_some()
            && (local_tel.has_loaded_media
                || guard.internal_playing
                || !guard.external_is_playing && guard.external_current.is_none());

        if use_internal {
            let dur = if local_tel.duration_seconds > 0.0 {
                local_tel.duration_seconds
            } else {
                guard.internal_current.as_ref().map(|t| t.duration_seconds).unwrap_or(0.0)
            };
            let has_cur = guard.internal_current.is_some();
            return PlaybackQueueSnapshot {
                active_source: QueuePlaybackMode::Internal,
                current: guard.internal_current.clone(),
                is_playing: local_tel.is_playing || guard.internal_playing,
                position_seconds: local_tel.position_seconds,
                duration_seconds: dur,
                next_in_queue: guard.next_in_queue.clone(),
                next_from_context: guard.next_from_context.clone(),
                context_label: guard.context_label.clone(),
                recently_played: guard.recently_played.clone(),
                shuffle: guard.shuffle,
                repeat: guard.repeat,
                capabilities: QueueCapabilities {
                    mode: QueuePlaybackMode::Internal,
                    queue_source_kind: ExternalQueueOrigin::InternalQueue,
                    provider_id: None,
                    provider_status: ExternalQueueAvailability::NotApplicable,
                    can_control_queue: true,
                    can_play_pause: has_cur,
                    can_skip_previous: has_cur,
                    can_skip_next: !guard.next_in_queue.is_empty()
                        || !guard.next_from_context.is_empty()
                        || guard.repeat == QueueRepeatMode::List,
                    can_shuffle: true,
                    can_repeat: true,
                    can_seek: dur > 0.0,
                    external_app_name: None,
                    external_limitation_note: None,
                },
                last_error: guard.last_error.clone(),
                total_upcoming: guard.next_in_queue.len() + guard.next_from_context.len(),
                external_queue_synced_at_ms: None,
                spotify_status: Some(self.spotify.status()),
            };
        }

        if let Some(ref ext) = guard.external_current {
            let mut caps = guard.external_caps.clone().unwrap_or(QueueCapabilities {
                mode: QueuePlaybackMode::External,
                queue_source_kind: ExternalQueueOrigin::ExternalQueueUnavailable,
                ..QueueCapabilities::default()
            });
            let mut current = ext.clone();
            let mut upcoming = Vec::new();
            let mut context_label: Option<String> = None;
            let mut synced_at_ms: Option<u64> = None;

            if let Some(ref prov) = guard.external_provider {
                let is_relevant = prov.availability != ExternalQueueAvailability::NotApplicable;
                if is_relevant {
                    caps.provider_id = Some(prov.provider_id.clone());
                    caps.provider_status = prov.availability;
                    if let Some(ref note) = prov.limitation_note {
                        caps.external_limitation_note = Some(note.clone());
                    }
                }
                if prov.availability == ExternalQueueAvailability::Available {
                    caps.queue_source_kind = ExternalQueueOrigin::ExternalQueue;
                    caps.external_app_name = Some(prov.provider_name.clone());
                    upcoming = prov.upcoming.clone();
                    context_label = Some("Spotify Queue".into());
                    synced_at_ms = Some(prov.synced_at_ms);
                    if let Some(ref prov_cur) = prov.currently_playing {
                        if current.album.is_empty() && !prov_cur.album.is_empty() {
                            current.album = prov_cur.album.clone();
                        }
                        if current.duration_seconds <= 0.0 && prov_cur.duration_seconds > 0.0 {
                            current.duration_seconds = prov_cur.duration_seconds;
                        }
                        if prov_cur.artwork_key.is_some() {
                            // Prefer lazy Spotify CDN artwork if GSMTC didn't expose one.
                            if current
                                .artwork_key
                                .as_deref()
                                .and_then(crate::platform::local_player::get_cached_artwork)
                                .flatten()
                                .is_none()
                            {
                                current.artwork_key = prov_cur.artwork_key.clone();
                            }
                        }
                        current.source_kind = QueueSourceKind::Streaming;
                    }
                } else {
                    caps.queue_source_kind = ExternalQueueOrigin::ExternalQueueUnavailable;
                }
            } else {
                caps.queue_source_kind = ExternalQueueOrigin::ExternalQueueUnavailable;
            }

            let total_upcoming = upcoming.len();
            return PlaybackQueueSnapshot {
                active_source: QueuePlaybackMode::External,
                current: Some(current),
                is_playing: guard.external_is_playing,
                position_seconds: guard.external_pos_s,
                duration_seconds: guard.external_dur_s,
                // Isolate External mode cleanly: never expose Internal queue or substitute Recently Played.
                next_in_queue: upcoming,
                next_from_context: Vec::new(),
                context_label,
                recently_played: guard.recently_played.clone(),
                shuffle: guard.external_shuffle,
                repeat: guard.external_repeat,
                capabilities: caps,
                last_error: guard.last_error.clone(),
                total_upcoming,
                external_queue_synced_at_ms: synced_at_ms,
                spotify_status: Some(self.spotify.status()),
            };
        }

        PlaybackQueueSnapshot {
            active_source: QueuePlaybackMode::Idle,
            current: guard.internal_current.clone(),
            is_playing: false,
            position_seconds: 0.0,
            duration_seconds: 0.0,
            next_in_queue: guard.next_in_queue.clone(),
            next_from_context: guard.next_from_context.clone(),
            context_label: guard.context_label.clone(),
            recently_played: guard.recently_played.clone(),
            shuffle: guard.shuffle,
            repeat: guard.repeat,
            capabilities: QueueCapabilities::default(),
            last_error: guard.last_error.clone(),
            total_upcoming: guard.next_in_queue.len() + guard.next_from_context.len(),
            external_queue_synced_at_ms: None,
            spotify_status: Some(self.spotify.status()),
        }
    }

    pub fn snapshot(&self) -> AppResult<PlaybackQueueSnapshot> {
        let guard = self
            .core
            .lock()
            .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
        Ok(self.build_snapshot(&guard))
    }

    /// Bridges active internal playback cleanly into Dynamic Island's `MediaSessionInfo`
    /// when WinTheme Player is actively loaded/selected.
    pub fn as_island_media_overlay(&self, selected_session_id: Option<&str>) -> Option<MediaSessionInfo> {
        let guard = self.core.lock().ok()?;
        let cur = guard.internal_current.as_ref()?;
        let tel = self.engine.snapshot();
        let active_internal = tel.has_loaded_media || guard.internal_playing;
        let explicitly_selected = selected_session_id == Some(INTERNAL_SESSION_ID);
        if !active_internal && !explicitly_selected {
            return None;
        }
        let dur = if tel.duration_seconds > 0.0 {
            tel.duration_seconds
        } else {
            cur.duration_seconds
        };
        let art = cur
            .artwork_key
            .as_deref()
            .and_then(|k| resolve_track_artwork(k, cur.file_path.as_deref()));
        let now_ms = crate::platform::media_session::monotonic_now_ms();

        Some(MediaSessionInfo {
            has_session: true,
            is_playing: tel.is_playing,
            is_paused: !tel.is_playing,
            track_id: format!("{}::{}", cur.id, cur.title),
            active_session_id: INTERNAL_SESSION_ID.into(),
            source_app_id: INTERNAL_APP_ID.into(),
            source_app_name: INTERNAL_APP_NAME.into(),
            playback_type_hint: crate::models::liquid_glass::SmtcPlaybackType::Music,
            can_play_pause: true,
            can_seek: dur > 0.0,
            can_skip_next: !guard.next_in_queue.is_empty()
                || !guard.next_from_context.is_empty()
                || guard.repeat == QueueRepeatMode::List,
            can_skip_previous: true,
            can_shuffle: true,
            can_repeat: true,
            shuffle_active: guard.shuffle,
            repeat_mode: guard.repeat.as_str().into(),
            min_seek_seconds: 0.0,
            max_seek_seconds: dur,
            timeline_available: dur > 0.0,
            title: cur.title.clone(),
            artist: cur.artist.clone(),
            album: cur.album.clone(),
            artwork_data_url: art,
            progress_seconds: tel.position_seconds.round().max(0.0) as u32,
            duration_seconds: dur.round().max(0.0) as u32,
            position_seconds: tel.position_seconds,
            duration_precise_seconds: dur,
            playback_rate: 1.0,
            position_updated_ms: now_ms,
            timestamp_ms: now_ms,
            snapshot_seq: 0,
            sessions: Vec::new(),
            selected_session_id: selected_session_id.map(str::to_string),
            browser_context: None,
            ..MediaSessionInfo::default()
        })
    }

    pub fn is_internal_playing(&self) -> bool {
        let tel = self.engine.snapshot();
        if tel.is_playing {
            return true;
        }
        self.core.lock().map(|g| g.internal_playing).unwrap_or(false)
    }

    pub fn session_summary(&self) -> Option<crate::models::liquid_glass::MediaSessionSummary> {
        let guard = self.core.lock().ok()?;
        let cur = guard.internal_current.as_ref()?;
        let tel = self.engine.snapshot();
        Some(crate::models::liquid_glass::MediaSessionSummary {
            session_id: INTERNAL_SESSION_ID.into(),
            source_app_id: INTERNAL_APP_ID.into(),
            source_app_name: INTERNAL_APP_NAME.into(),
            title: cur.title.clone(),
            artist: cur.artist.clone(),
            album: cur.album.clone(),
            is_playing: tel.is_playing || guard.internal_playing,
            playback_type_hint: crate::models::liquid_glass::SmtcPlaybackType::Music,
            has_artwork: cur.artwork_key.is_some(),
        })
    }

    pub fn observe_gsmtc(&self, app: &AppHandle, gsmtc: &MediaSessionInfo) {
        let (changed, should_refresh) = {
            let mut guard = match self.core.lock() {
                Ok(g) => g,
                Err(_) => return,
            };
            let prev_key = guard.external_track_key.clone();
            let gsmtc_changed = guard.observe_external(gsmtc);
            let track_changed = prev_key != guard.external_track_key;
            let cached_prov = self.spotify.cached_snapshot(gsmtc);
            let prov_changed = guard.external_provider.as_ref().map(|p| (p.availability, p.upcoming.len()))
                != cached_prov.as_ref().map(|p| (p.availability, p.upcoming.len()));
            guard.external_provider = cached_prov;
            if !gsmtc.has_session {
                guard.external_provider = None;
            }
            if gsmtc_changed || prov_changed {
                let snap = self.build_snapshot(&guard);
                let _ = app.emit(EVENT_QUEUE_CHANGED, &snap);
            }
            (
                track_changed,
                gsmtc.has_session && self.spotify.should_background_refresh(gsmtc, track_changed),
            )
        };

        if should_refresh {
            let app_bg = app.clone();
            let gsmtc_bg = gsmtc.clone();
            let spotify = self.spotify.clone();
            tauri::async_runtime::spawn_blocking(move || {
                if let Some(st) = app_bg.try_state::<AppState>() {
                    if let Ok(prov_snap) = spotify.refresh_queue_blocking(&st.db, &gsmtc_bg, changed) {
                        st.queue.apply_provider_snapshot(&app_bg, prov_snap);
                    }
                }
            });
        }
    }

    pub fn apply_provider_snapshot(&self, app: &AppHandle, prov: ExternalProviderSnapshot) {
        let Ok(mut guard) = self.core.lock() else {
            return;
        };
        let active_matches = guard
            .last_gsmtc
            .as_ref()
            .map(|g| g.has_session && self.spotify.match_gsmtc(g) != ProviderMatch::None)
            .unwrap_or(false);
        if !active_matches {
            return;
        }
        guard.external_provider = Some(prov);
        let snap = self.build_snapshot(&guard);
        let _ = app.emit(EVENT_QUEUE_CHANGED, &snap);
    }

    pub fn spotify_status(&self) -> SpotifyAuthStatus {
        self.spotify.status()
    }

    /// File behind the track WinTheme's own player is on, when `track_id` is that track.
    pub fn local_file_for_track(&self, track_id: &str) -> Option<String> {
        let guard = self.core.lock().ok()?;
        let cur = guard.internal_current.as_ref()?;
        (format!("{}::{}", cur.id, cur.title) == track_id).then(|| cur.file_path.clone())?
    }

    /// Shared Spotify OAuth session (one sign-in serves both Up Next and playlist import).
    pub fn spotify_provider(&self) -> Arc<SpotifyQueueProvider> {
        self.spotify.clone()
    }

    pub fn set_spotify_client_id(
        &self,
        app: &AppHandle,
        db: &Database,
        client_id: String,
    ) -> AppResult<SpotifyAuthStatus> {
        let status = self.spotify.set_client_id(db, client_id)?;
        if let Ok(guard) = self.core.lock() {
            let snap = self.build_snapshot(&guard);
            let _ = app.emit(EVENT_QUEUE_CHANGED, &snap);
        }
        Ok(status)
    }

    pub fn connect_spotify_oauth(
        &self,
        app: &AppHandle,
        db: &Database,
    ) -> AppResult<SpotifyAuthStatus> {
        let status = self.spotify.connect_pkce_blocking(db)?;
        let _ = self.refresh_external_queue(app, db);
        Ok(status)
    }

    pub fn disconnect_spotify_oauth(
        &self,
        app: &AppHandle,
        db: &Database,
    ) -> AppResult<SpotifyAuthStatus> {
        let status = self.spotify.disconnect(db)?;
        if let Ok(mut guard) = self.core.lock() {
            if let Some(ref gsmtc) = guard.last_gsmtc.clone() {
                guard.external_provider = self.spotify.cached_snapshot(gsmtc);
            } else {
                guard.external_provider = None;
            }
            let snap = self.build_snapshot(&guard);
            let _ = app.emit(EVENT_QUEUE_CHANGED, &snap);
        }
        Ok(status)
    }

    pub fn refresh_external_queue(
        &self,
        app: &AppHandle,
        db: &Database,
    ) -> AppResult<PlaybackQueueSnapshot> {
        let gsmtc = self
            .core
            .lock()
            .ok()
            .and_then(|g| g.last_gsmtc.clone())
            .unwrap_or_default();
        if gsmtc.has_session {
            if let Ok(prov_snap) = self.spotify.refresh_queue_blocking(db, &gsmtc, true) {
                if let Ok(mut guard) = self.core.lock() {
                    guard.external_provider = Some(prov_snap);
                }
            }
        }
        let guard = self
            .core
            .lock()
            .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
        let snap = self.build_snapshot(&guard);
        let _ = app.emit(EVENT_QUEUE_CHANGED, &snap);
        Ok(snap)
    }

    pub fn add_paths(
        &self,
        app: &AppHandle,
        db: &Database,
        paths: Vec<String>,
        target: QueueInsertTarget,
        context_label: Option<String>,
        allow_duplicates: bool,
    ) -> AppResult<PlaybackQueueSnapshot> {
        let (tracks, detected_ctx) =
            collect_tracks_from_inputs(&paths, QueueSourceKind::LocalFile, now_ms());
        if tracks.is_empty() {
            return Err(AppError::Validation(
                "No supported local audio files or .m3u/.m3u8 playlists found".into(),
            ));
        }

        let start_track = {
            let mut guard = self
                .core
                .lock()
                .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
            let maybe_play = guard.enqueue(
                tracks,
                target,
                context_label.or(detected_ctx),
                allow_duplicates,
            );
            if target != QueueInsertTarget::PlayNow {
                self.persist_and_emit(Some(app), Some(db), &guard);
                return Ok(self.build_snapshot(&guard));
            }
            maybe_play
        };

        if let Some(track) = start_track {
            self.start_internal_track(app, db, track)?;
        }
        self.snapshot()
    }

    fn start_internal_track(
        &self,
        app: &AppHandle,
        db: &Database,
        track: QueueTrack,
    ) -> AppResult<()> {
        let Some(ref fp) = track.file_path else {
            return Err(AppError::Validation("Track has no local file path".into()));
        };
        match self.engine.play_file(fp) {
            Ok(()) => {
                let mut guard = self
                    .core
                    .lock()
                    .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
                guard.internal_current = Some(track);
                guard.internal_playing = true;
                guard.last_error = None;
                self.persist_and_emit(Some(app), Some(db), &guard);
                Ok(())
            }
            Err(err) => {
                let mut guard = self
                    .core
                    .lock()
                    .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
                guard.internal_playing = false;
                if let Some(ref mut cur) = guard.internal_current {
                    if cur.id == track.id {
                        cur.available = false;
                    }
                }
                guard.last_error = Some(err.to_string());
                self.persist_and_emit(Some(app), Some(db), &guard);
                Err(err)
            }
        }
    }

    pub fn play_now_id(
        &self,
        app: &AppHandle,
        db: &Database,
        track_id: &str,
    ) -> AppResult<PlaybackQueueSnapshot> {
        let track = {
            let mut guard = self
                .core
                .lock()
                .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
            guard.play_track_id(track_id).ok_or_else(|| {
                AppError::NotFound("Track no longer in queue or cannot be played directly".into())
            })?
        };
        self.start_internal_track(app, db, track)?;
        self.snapshot()
    }

    pub fn remove(
        &self,
        app: &AppHandle,
        db: &Database,
        section: QueueSection,
        track_id: &str,
    ) -> AppResult<PlaybackQueueSnapshot> {
        let mut guard = self
            .core
            .lock()
            .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
        guard.remove(section, track_id);
        self.persist_and_emit(Some(app), Some(db), &guard);
        Ok(self.build_snapshot(&guard))
    }

    pub fn clear(
        &self,
        app: &AppHandle,
        db: &Database,
        include_context: bool,
    ) -> AppResult<PlaybackQueueSnapshot> {
        let mut guard = self
            .core
            .lock()
            .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
        guard.clear(include_context);
        self.persist_and_emit(Some(app), Some(db), &guard);
        Ok(self.build_snapshot(&guard))
    }

    pub fn reorder(
        &self,
        app: &AppHandle,
        db: &Database,
        section: QueueSection,
        from_index: usize,
        to_index: usize,
    ) -> AppResult<PlaybackQueueSnapshot> {
        let mut guard = self
            .core
            .lock()
            .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
        guard.reorder(section, from_index, to_index);
        self.persist_and_emit(Some(app), Some(db), &guard);
        Ok(self.build_snapshot(&guard))
    }

    pub fn handle_track_ended(&self, app: &AppHandle, db: &Database) -> AppResult<()> {
        let next_track = {
            let mut guard = self
                .core
                .lock()
                .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
            let n = guard.advance_next(true);
            if n.is_none() {
                self.engine.stop_and_clear();
                self.persist_and_emit(Some(app), Some(db), &guard);
                return Ok(());
            }
            n
        };
        if let Some(track) = next_track {
            self.start_internal_track(app, db, track)?;
        }
        Ok(())
    }

    pub fn handle_playback_error(&self, app: &AppHandle, db: &Database, message: String) -> AppResult<()> {
        let next_track = {
            let mut guard = self
                .core
                .lock()
                .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
            if let Some(ref mut cur) = guard.internal_current {
                cur.available = false;
            }
            guard.last_error = Some(message);
            guard.advance_next(false)
        };
        if let Some(track) = next_track {
            self.start_internal_track(app, db, track)?;
        } else {
            let guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
            self.persist_and_emit(Some(app), Some(db), &guard);
        }
        Ok(())
    }

    pub fn refresh_availability(&self, app: &AppHandle, db: &Database) -> AppResult<PlaybackQueueSnapshot> {
        let mut guard = self
            .core
            .lock()
            .map_err(|e| AppError::Internal(format!("Queue lock poisoned: {e}")))?;
        guard.refresh_availability();
        self.persist_and_emit(Some(app), Some(db), &guard);
        Ok(self.build_snapshot(&guard))
    }

    pub fn transport(
        &self,
        app: &AppHandle,
        db: &Database,
        action: &str,
        position_seconds: Option<f64>,
    ) -> AppResult<PlaybackQueueSnapshot> {
        let snap = self.snapshot()?;
        if snap.active_source == QueuePlaybackMode::External {
            match action {
                "play" | "pause" | "toggle" | "next" | "previous" => {
                    let _ = crate::platform::media_session::MediaSessionPlatform::control_playback(action);
                }
                "shuffle" => {
                    let next_act = if snap.shuffle { "shuffle_off" } else { "shuffle_on" };
                    let _ = crate::platform::media_session::MediaSessionPlatform::control_playback(next_act);
                }
                "repeat" => {
                    let next_act = format!("repeat_{}", snap.repeat.next().as_str());
                    let _ = crate::platform::media_session::MediaSessionPlatform::control_playback(&next_act);
                }
                "seek" => {
                    if let Some(pos) = position_seconds {
                        let _ = crate::platform::media_session::MediaSessionPlatform::seek_playback(pos);
                    }
                }
                _ => {}
            }
            return self.snapshot();
        }

        match action {
            "play" => {
                let tel = self.engine.snapshot();
                if tel.has_loaded_media {
                    self.engine.play()?;
                    let mut guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                    guard.internal_playing = true;
                    self.persist_and_emit(Some(app), Some(db), &guard);
                } else {
                    let cur = {
                        let mut guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                        guard.internal_current.clone().or_else(|| guard.advance_next(false))
                    };
                    if let Some(track) = cur {
                        self.start_internal_track(app, db, track)?;
                    }
                }
            }
            "pause" => {
                self.engine.pause()?;
                let mut guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                guard.internal_playing = false;
                self.persist_and_emit(Some(app), Some(db), &guard);
            }
            "toggle" => {
                let tel = self.engine.snapshot();
                if tel.is_playing {
                    return self.transport(app, db, "pause", None);
                } else {
                    return self.transport(app, db, "play", None);
                }
            }
            "next" => {
                let next_track = {
                    let mut guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                    guard.advance_next(false)
                };
                if let Some(track) = next_track {
                    self.start_internal_track(app, db, track)?;
                } else {
                    self.engine.stop_and_clear();
                    let guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                    self.persist_and_emit(Some(app), Some(db), &guard);
                }
            }
            "previous" => {
                let tel = self.engine.snapshot();
                if tel.has_loaded_media && tel.position_seconds > 3.0 {
                    let _ = self.engine.seek(0.0);
                    let guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                    self.persist_and_emit(Some(app), Some(db), &guard);
                } else {
                    let prev_track = {
                        let mut guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                        guard.step_previous()
                    };
                    if let Some(track) = prev_track {
                        self.start_internal_track(app, db, track)?;
                    } else if tel.has_loaded_media {
                        let _ = self.engine.seek(0.0);
                    }
                }
            }
            "shuffle" | "shuffle_on" | "shuffle_off" => {
                let mut guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                let desired = match action {
                    "shuffle_on" => true,
                    "shuffle_off" => false,
                    _ => !guard.shuffle,
                };
                if guard.shuffle != desired {
                    guard.toggle_shuffle();
                }
                self.persist_and_emit(Some(app), Some(db), &guard);
            }
            "repeat" | "repeat_none" | "repeat_track" | "repeat_list" => {
                let mut guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                match action {
                    "repeat_none" => guard.repeat = QueueRepeatMode::None,
                    "repeat_track" => guard.repeat = QueueRepeatMode::Track,
                    "repeat_list" => guard.repeat = QueueRepeatMode::List,
                    _ => {
                        guard.cycle_repeat();
                    }
                }
                self.persist_and_emit(Some(app), Some(db), &guard);
            }
            "seek" => {
                if let Some(pos) = position_seconds {
                    let _ = self.engine.seek(pos)?;
                    let guard = self.core.lock().map_err(|e| AppError::Internal(e.to_string()))?;
                    self.persist_and_emit(Some(app), Some(db), &guard);
                }
            }
            _ => {}
        }

        self.snapshot()
    }

    pub fn track_artwork(&self, track_id: &str) -> Option<String> {
        let guard = self.core.lock().ok()?;
        let found = [guard.internal_current.as_ref(), guard.external_current.as_ref()]
            .into_iter()
            .flatten()
            .chain(
                guard
                    .external_provider
                    .as_ref()
                    .and_then(|p| p.currently_playing.as_ref()),
            )
            .find(|t| t.id == track_id || t.artwork_key.as_deref() == Some(track_id))
            .or_else(|| {
                guard
                    .next_in_queue
                    .iter()
                    .chain(guard.next_from_context.iter())
                    .chain(guard.recently_played.iter())
                    .chain(
                        guard
                            .external_provider
                            .iter()
                            .flat_map(|p| p.upcoming.iter()),
                    )
                    .find(|t| t.id == track_id || t.artwork_key.as_deref() == Some(track_id))
            })?
            .clone();
        drop(guard);
        let key = found.artwork_key?;
        if key.starts_with("spq:") {
            return self.spotify.resolve_artwork(&key);
        }
        resolve_track_artwork(&key, found.file_path.as_deref())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::models::liquid_glass::SmtcPlaybackType;

    fn sample_track(id: &str, title: &str) -> QueueTrack {
        QueueTrack {
            id: id.into(),
            title: title.into(),
            artist: "Test Artist".into(),
            album: "Test Album".into(),
            duration_seconds: 180.0,
            source_kind: QueueSourceKind::LocalFile,
            source_label: "Local File".into(),
            file_path: None,
            artwork_key: Some(format!("local:{id}")),
            available: true,
            added_at_ms: 1,
            played_at_ms: None,
        }
    }

    #[test]
    fn user_queue_takes_priority_over_context_and_records_history() {
        let mut q = QueueCore::default();
        q.enqueue(
            vec![sample_track("c1", "Ctx 1"), sample_track("c2", "Ctx 2")],
            QueueInsertTarget::Context,
            Some("Synth Mix".into()),
            false,
        );
        q.enqueue(vec![sample_track("now", "Now")], QueueInsertTarget::PlayNow, None, false);
        q.enqueue(vec![sample_track("q1", "Up Next 1")], QueueInsertTarget::Queue, None, false);
        q.enqueue(vec![sample_track("q0", "Play Next")], QueueInsertTarget::Next, None, false);

        assert_eq!(q.next_in_queue[0].id, "q0");
        assert_eq!(q.next_in_queue[1].id, "q1");

        let n1 = q.advance_next(true).expect("play next wins");
        assert_eq!(n1.id, "q0");
        assert_eq!(q.recently_played[0].id, "now");

        let n2 = q.advance_next(true).expect("second queue item");
        assert_eq!(n2.id, "q1");
        let n3 = q.advance_next(true).expect("falls back to context");
        assert_eq!(n3.id, "c1");
    }

    #[test]
    fn prevents_duplicate_queue_entries_unless_allowed_and_reorders_cleanly() {
        let mut q = QueueCore::default();
        let a = sample_track("a", "Alpha");
        let b = sample_track("b", "Beta");
        let dup_a = sample_track("a2", "Alpha");

        q.enqueue(vec![a.clone(), b.clone(), dup_a.clone()], QueueInsertTarget::Queue, None, false);
        assert_eq!(q.next_in_queue.len(), 2);

        q.enqueue(vec![dup_a], QueueInsertTarget::Queue, None, true);
        assert_eq!(q.next_in_queue.len(), 3);

        assert!(q.reorder(QueueSection::Queue, 2, 0));
        assert_eq!(q.next_in_queue[0].id, "a2");
    }

    #[test]
    fn shuffle_and_repeat_preserve_and_restore_context_order() {
        let mut q = QueueCore::default();
        let tracks = (1..=8)
            .map(|i| sample_track(&format!("t{i}"), &format!("Track {i}")))
            .collect();
        q.enqueue(tracks, QueueInsertTarget::Context, Some("Album".into()), false);
        assert_eq!(q.next_from_context[0].id, "t1");

        assert!(q.toggle_shuffle());
        assert_eq!(q.unshuffled_context.len(), 8);
        assert!(!q.toggle_shuffle());
        assert_eq!(
            q.next_from_context.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
            vec!["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"]
        );

        assert_eq!(q.cycle_repeat(), QueueRepeatMode::List);
        assert_eq!(q.cycle_repeat(), QueueRepeatMode::Track);
        assert_eq!(q.cycle_repeat(), QueueRepeatMode::None);
    }

    #[test]
    fn external_gsmtc_session_records_history_and_reports_limitation_honestly() {
        let mut q = QueueCore::default();
        let mut gsmtc = MediaSessionInfo {
            has_session: true,
            is_playing: true,
            track_id: "Spotify#0::Song A::Artist A::Album A".into(),
            source_app_name: "Spotify".into(),
            playback_type_hint: SmtcPlaybackType::Music,
            title: "Song A".into(),
            artist: "Artist A".into(),
            album: "Album A".into(),
            can_play_pause: true,
            can_skip_next: true,
            can_skip_previous: true,
            can_shuffle: true,
            can_repeat: false,
            ..MediaSessionInfo::default()
        };
        assert!(q.observe_external(&gsmtc));
        assert!(!q.external_caps.as_ref().unwrap().can_control_queue);
        assert!(q
            .external_caps
            .as_ref()
            .unwrap()
            .external_limitation_note
            .as_deref()
            .unwrap()
            .contains("GSMTC"));

        // External track advances -> Song A moves into Recently Played reverse chronologically.
        gsmtc.track_id = "Spotify#0::Song B::Artist B::Album B".into();
        gsmtc.title = "Song B".into();
        assert!(q.observe_external(&gsmtc));
        assert_eq!(q.recently_played.len(), 1);
        assert_eq!(q.recently_played[0].title, "Song A");
    }

    #[test]
    fn external_provider_isolation_never_leaks_or_overwrites_internal_queue() {
        let db = Database::open_in_memory().unwrap();
        let svc = QueueService::new(&db);

        // 1. Seed internal queue without starting internal playback
        {
            let mut g = svc.core.lock().unwrap();
            g.enqueue(
                vec![sample_track("local1", "Local Up Next")],
                QueueInsertTarget::Queue,
                None,
                false,
            );
            g.enqueue(
                vec![sample_track("localctx", "Local Album Track")],
                QueueInsertTarget::Context,
                Some("Local Mix".into()),
                false,
            );
        }
        let idle = svc.snapshot().unwrap();
        assert_eq!(idle.active_source, QueuePlaybackMode::Idle);
        assert_eq!(idle.capabilities.queue_source_kind, ExternalQueueOrigin::InternalQueue);
        assert_eq!(idle.next_in_queue.len(), 1);
        assert_eq!(idle.next_from_context.len(), 1);

        // 2. External Spotify GSMTC active WITHOUT provider data -> Unavailable & NEVER leaks internal tracks
        let gsmtc = MediaSessionInfo {
            has_session: true,
            is_playing: true,
            track_id: "Spotify#0::Playing Ext::Artist::Album".into(),
            source_app_name: "Spotify".into(),
            title: "Playing Ext".into(),
            artist: "Artist".into(),
            playback_type_hint: SmtcPlaybackType::Music,
            ..MediaSessionInfo::default()
        };
        {
            let mut g = svc.core.lock().unwrap();
            g.observe_external(&gsmtc);
        }
        let ext_unavail = svc.snapshot().unwrap();
        assert_eq!(ext_unavail.active_source, QueuePlaybackMode::External);
        assert_eq!(
            ext_unavail.capabilities.queue_source_kind,
            ExternalQueueOrigin::ExternalQueueUnavailable
        );
        assert!(ext_unavail.next_in_queue.is_empty());
        assert!(ext_unavail.next_from_context.is_empty());

        // 3. Attach Spotify external queue -> ExternalQueue shows Spotify items, internal state intact
        {
            let mut g = svc.core.lock().unwrap();
            g.external_provider = Some(ExternalProviderSnapshot {
                provider_id: "spotify".into(),
                provider_name: "Spotify".into(),
                availability: ExternalQueueAvailability::Available,
                currently_playing: None,
                upcoming: vec![sample_track("sp1", "Spotify Upcoming 1")],
                status_message: None,
                limitation_note: Some("Read-only Spotify queue".into()),
                synced_at_ms: 999,
                gsmtc_track_key: gsmtc.track_id.clone(),
            });
        }
        let ext_avail = svc.snapshot().unwrap();
        assert_eq!(
            ext_avail.capabilities.queue_source_kind,
            ExternalQueueOrigin::ExternalQueue
        );
        assert_eq!(ext_avail.capabilities.provider_id.as_deref(), Some("spotify"));
        assert!(!ext_avail.capabilities.can_control_queue);
        assert_eq!(ext_avail.next_in_queue.len(), 1);
        assert_eq!(ext_avail.next_in_queue[0].id, "sp1");

        // 4. External ends -> Internal queue was never overwritten
        {
            let mut g = svc.core.lock().unwrap();
            g.observe_external(&MediaSessionInfo::default());
            g.external_provider = None;
        }
        let restored_idle = svc.snapshot().unwrap();
        assert_eq!(restored_idle.next_in_queue.len(), 1);
        assert_eq!(restored_idle.next_in_queue[0].id, "local1");
        assert_eq!(restored_idle.next_from_context.len(), 1);
    }
}
