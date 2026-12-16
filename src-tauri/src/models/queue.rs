use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QueueSourceKind {
    LocalFile,
    Playlist,
    Album,
    ExternalApp,
    Streaming,
}

impl Default for QueueSourceKind {
    fn default() -> Self {
        Self::LocalFile
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum QueueRepeatMode {
    #[default]
    None,
    List,
    Track,
}

impl QueueRepeatMode {
    pub fn next(self) -> Self {
        match self {
            Self::None => Self::List,
            Self::List => Self::Track,
            Self::Track => Self::None,
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::None => "none",
            Self::List => "list",
            Self::Track => "track",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum QueuePlaybackMode {
    #[default]
    Idle,
    Internal,
    External,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ExternalQueueOrigin {
    #[default]
    InternalQueue,
    ExternalQueue,
    ExternalQueueUnavailable,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ExternalQueueAvailability {
    #[default]
    NotApplicable,
    Disconnected,
    Authenticating,
    Loading,
    Available,
    PremiumRequired,
    NoActiveDevice,
    RateLimited,
    Error,
}

/// Safe public view of Spotify OAuth configuration & session health (never exposes tokens).
#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct SpotifyAuthStatus {
    pub configured_client_id: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub client_id_preview: Option<String>,
    pub connected: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub account_name: Option<String>,
    pub has_playback_scope: bool,
    /// `playlist-read-private` granted (needed to import playlist items).
    pub has_playlist_scope: bool,
    /// Where the Client ID comes from: `built_in` (developer build config), `user`, or `none`.
    pub client_id_source: String,
    pub availability: ExternalQueueAvailability,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status_message: Option<String>,
    pub redirect_uri: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum QueueSection {
    Queue,
    Context,
}

/// Lightweight track descriptor stored in memory & SQLite (no embedded artwork bytes or audio buffers).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct QueueTrack {
    pub id: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_seconds: f64,
    pub source_kind: QueueSourceKind,
    pub source_label: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub file_path: Option<String>,
    /// Lazy artwork lookup handle (file path hash or external session track id); resolved on demand.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artwork_key: Option<String>,
    pub available: bool,
    pub added_at_ms: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub played_at_ms: Option<u64>,
}

impl Default for QueueTrack {
    fn default() -> Self {
        Self {
            id: String::new(),
            title: String::new(),
            artist: String::new(),
            album: String::new(),
            duration_seconds: 0.0,
            source_kind: QueueSourceKind::LocalFile,
            source_label: "Local File".into(),
            file_path: None,
            artwork_key: None,
            available: true,
            added_at_ms: 0,
            played_at_ms: None,
        }
    }
}

/// Explicit capability disclosure: WinTheme controls its own queue directly, whereas external
/// GSMTC sessions only support transport commands exposed by the external application.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct QueueCapabilities {
    pub mode: QueuePlaybackMode,
    #[serde(default)]
    pub queue_source_kind: ExternalQueueOrigin,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider_id: Option<String>,
    #[serde(default)]
    pub provider_status: ExternalQueueAvailability,
    pub can_control_queue: bool,
    pub can_play_pause: bool,
    pub can_skip_previous: bool,
    pub can_skip_next: bool,
    pub can_shuffle: bool,
    pub can_repeat: bool,
    pub can_seek: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_app_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_limitation_note: Option<String>,
}

impl Default for QueueCapabilities {
    fn default() -> Self {
        Self {
            mode: QueuePlaybackMode::Idle,
            queue_source_kind: ExternalQueueOrigin::InternalQueue,
            provider_id: None,
            provider_status: ExternalQueueAvailability::NotApplicable,
            can_control_queue: true,
            can_play_pause: false,
            can_skip_previous: false,
            can_skip_next: false,
            can_shuffle: true,
            can_repeat: true,
            can_seek: false,
            external_app_name: None,
            external_limitation_note: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct PersistedQueueState {
    pub current: Option<QueueTrack>,
    pub next_in_queue: Vec<QueueTrack>,
    pub next_from_context: Vec<QueueTrack>,
    pub unshuffled_context: Vec<QueueTrack>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_label: Option<String>,
    pub recently_played: Vec<QueueTrack>,
    pub shuffle: bool,
    pub repeat: QueueRepeatMode,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(default)]
pub struct PlaybackQueueSnapshot {
    pub active_source: QueuePlaybackMode,
    pub current: Option<QueueTrack>,
    pub is_playing: bool,
    pub position_seconds: f64,
    pub duration_seconds: f64,
    pub next_in_queue: Vec<QueueTrack>,
    pub next_from_context: Vec<QueueTrack>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub context_label: Option<String>,
    pub recently_played: Vec<QueueTrack>,
    pub shuffle: bool,
    pub repeat: QueueRepeatMode,
    pub capabilities: QueueCapabilities,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub last_error: Option<String>,
    pub total_upcoming: usize,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub external_queue_synced_at_ms: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spotify_status: Option<SpotifyAuthStatus>,
}
