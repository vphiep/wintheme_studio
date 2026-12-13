//! External Queue Provider abstraction + Spotify Web API implementation.
//!
//! Windows GSMTC remains responsible for real-time transport state, timeline progress,
//! and session switching. Supported external providers (e.g. Spotify Official Web API
//! `GET /v1/me/player/queue`) run independently without altering Internal Queue state.

pub mod spotify;

use crate::models::liquid_glass::MediaSessionInfo;
use crate::models::queue::{ExternalQueueAvailability, QueueTrack, SpotifyAuthStatus};

pub use spotify::SpotifyQueueProvider;

#[derive(Debug, Clone, Default)]
pub struct ExternalProviderSnapshot {
    pub provider_id: String,
    pub provider_name: String,
    pub availability: ExternalQueueAvailability,
    pub currently_playing: Option<QueueTrack>,
    pub upcoming: Vec<QueueTrack>,
    pub status_message: Option<String>,
    pub limitation_note: Option<String>,
    pub synced_at_ms: u64,
    pub gsmtc_track_key: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProviderMatch {
    /// Session explicitly belongs to this provider (e.g. Spotify desktop or open.spotify.com).
    Explicit,
    /// Browser session without host context; provider should check and reconcile active track.
    BrowserCandidate,
    /// Session belongs to an unrelated player or site.
    None,
}

pub trait ExternalQueueProvider: Send + Sync {
    fn id(&self) -> &'static str;
    fn display_name(&self) -> &'static str;
    fn match_gsmtc(&self, gsmtc: &MediaSessionInfo) -> ProviderMatch;
    fn cached_snapshot(&self, gsmtc: &MediaSessionInfo) -> Option<ExternalProviderSnapshot>;
    fn status(&self) -> SpotifyAuthStatus;
    fn resolve_artwork(&self, artwork_key: &str) -> Option<String>;
}
