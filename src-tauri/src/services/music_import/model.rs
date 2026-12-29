//! Provider-independent data model for playlist import and the Music Library.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ProviderKind {
    Youtube,
    Spotify,
    Soundcloud,
}

impl ProviderKind {
    pub const ALL: [ProviderKind; 3] = [Self::Youtube, Self::Spotify, Self::Soundcloud];

    pub fn as_str(self) -> &'static str {
        match self {
            Self::Youtube => "youtube",
            Self::Spotify => "spotify",
            Self::Soundcloud => "soundcloud",
        }
    }

    pub fn parse(value: &str) -> Option<Self> {
        match value {
            "youtube" => Some(Self::Youtube),
            "spotify" => Some(Self::Spotify),
            "soundcloud" => Some(Self::Soundcloud),
            _ => None,
        }
    }

    pub fn display_name(self) -> &'static str {
        match self {
            Self::Youtube => "YouTube",
            Self::Spotify => "Spotify",
            Self::Soundcloud => "SoundCloud",
        }
    }
}

/// What a recognised URL points at. Only `Playlist` and `TrackList` are importable; the rest are recognised so
/// the UI can explain why they can't be imported instead of failing with "unsupported URL".
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ResourceKind {
    Playlist,
    /// Several song links pasted together, imported as one playlist.
    TrackList,
    Track,
    Album,
    Profile,
    /// Viewer-specific, generated lists (YouTube Mix `RD…`) — not exposed by the official API.
    Mix,
    /// Account-private lists (YouTube Watch Later / Liked videos).
    PersonalList,
}

/// A provider resource extracted from a URL (no network access involved).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResourceRef {
    pub provider: ProviderKind,
    pub kind: ResourceKind,
    /// Provider-native identifier (YouTube list id, Spotify base62 id, SoundCloud permalink path).
    pub id: String,
    /// Canonical https URL rebuilt from the parsed parts (never the raw user input).
    pub canonical_url: String,
    /// Track links should point at YouTube Music when the playlist came from music.youtube.com.
    pub prefer_music_links: bool,
}

/// Result of URL detection returned to the UI.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct DetectedResource {
    pub provider: ProviderKind,
    pub provider_name: String,
    pub kind: ResourceKind,
    pub resource_id: String,
    pub canonical_url: String,
    pub importable: bool,
    pub access: ProviderAccess,
    /// Songs in a pasted list (`TrackList` only).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub track_count: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum AccessState {
    /// Credentials are present; requests can be made.
    Ready,
    /// The user has to sign in (Spotify) before import.
    NeedsSignIn,
    /// The user is signed in but must sign in again to grant a newly required permission.
    NeedsReconsent,
    /// This build has no credentials for the provider and none were supplied by the user.
    NotConfigured,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ProviderAccess {
    pub state: AccessState,
    /// Short, user-facing reason (English; the UI localises by `state`).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
}

impl ProviderAccess {
    pub fn ready() -> Self {
        Self {
            state: AccessState::Ready,
            message: None,
        }
    }

    pub fn with(state: AccessState, message: impl Into<String>) -> Self {
        Self {
            state,
            message: Some(message.into()),
        }
    }
}

/// Explicit per-provider capability disclosure. Metadata import never implies in-app playback.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ProviderCapabilities {
    pub provider: ProviderKind,
    pub import_public_playlists: bool,
    pub import_private_playlists: bool,
    pub requires_user_sign_in: bool,
    pub max_tracks_per_import: u32,
    /// Imported tracks open in the provider's own app/site; WinTheme follows playback through
    /// Windows media controls (GSMTC) and the Dynamic Island.
    pub open_in_provider: bool,
    /// WinTheme never streams or downloads provider audio.
    pub in_app_playback: bool,
    /// Stable limitation codes; the UI renders localised explanations.
    pub limitations: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TrackAvailability {
    Available,
    /// SoundCloud `access = preview`: only a snippet is playable.
    Preview,
    RegionRestricted,
    Private,
    Deleted,
    /// SoundCloud `access = blocked`, Spotify local files, or otherwise not playable.
    Unavailable,
}

impl TrackAvailability {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Available => "available",
            Self::Preview => "preview",
            Self::RegionRestricted => "region_restricted",
            Self::Private => "private",
            Self::Deleted => "deleted",
            Self::Unavailable => "unavailable",
        }
    }

    pub fn parse(value: &str) -> Self {
        match value {
            "available" => Self::Available,
            "preview" => Self::Preview,
            "region_restricted" => Self::RegionRestricted,
            "private" => Self::Private,
            "deleted" => Self::Deleted,
            _ => Self::Unavailable,
        }
    }

    pub fn is_playable(self) -> bool {
        matches!(self, Self::Available | Self::Preview)
    }
}

/// A playlist in the signed-in user's own library at the provider, offered for import.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AccountPlaylist {
    pub id: String,
    pub title: String,
    pub owner: Option<String>,
    pub artwork_url: Option<String>,
    pub total_tracks: Option<u32>,
    pub source_url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ImportedPlaylist {
    pub id: String,
    pub provider: ProviderKind,
    pub provider_resource_id: String,
    pub source_url: String,
    pub title: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artwork_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub owner: Option<String>,
    pub total_tracks: u32,
    pub available_tracks: u32,
    /// RFC 3339.
    pub imported_at: String,
    /// RFC 3339.
    pub last_synced_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ImportedTrack {
    /// Stable identity `"{provider}:{provider_resource_id}"` (same track in two playlists → same id).
    pub id: String,
    pub provider: ProviderKind,
    pub provider_resource_id: String,
    pub source_url: String,
    pub title: String,
    pub artist: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub artwork_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u64>,
    pub availability: TrackAvailability,
    pub position: u32,
}

/// Playlist-level metadata as returned by a provider (before normalisation).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlaylistMetadata {
    pub resource_id: String,
    pub title: String,
    pub description: Option<String>,
    pub artwork_url: Option<String>,
    pub owner: Option<String>,
    pub source_url: String,
    /// Track count the provider reports (may include items the API won't return).
    pub reported_total: Option<u32>,
}

/// One playlist entry as returned by a provider (before normalisation).
#[derive(Debug, Clone, PartialEq)]
pub struct RawTrack {
    pub resource_id: String,
    pub source_url: String,
    pub title: String,
    pub artist: String,
    pub album: Option<String>,
    pub artwork_url: Option<String>,
    pub duration_ms: Option<u64>,
    pub availability: TrackAvailability,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct TrackFetchResult {
    pub tracks: Vec<RawTrack>,
    /// Entries the API returned without any identifier (e.g. Spotify `item: null`).
    pub skipped_without_id: u32,
    /// The playlist exceeded the per-import cap and was cut short.
    pub truncated: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct ImportStats {
    pub fetched: u32,
    pub available: u32,
    pub unavailable: u32,
    pub duplicates_skipped: u32,
    pub skipped_without_id: u32,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ImportPreview {
    pub job_id: String,
    pub playlist: ImportedPlaylist,
    /// Set when this provider resource is already in the library (re-import updates it).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub existing_playlist_id: Option<String>,
    /// First tracks only; the full list is persisted on commit and paged from the library.
    pub tracks_sample: Vec<ImportedTrack>,
    pub stats: ImportStats,
    /// Stable warning codes (`partial`, `truncated`, `count_mismatch`).
    pub warnings: Vec<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportPhase {
    Resolving,
    Metadata,
    Tracks,
    Enriching,
    Ready,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct ImportProgress {
    pub job_id: String,
    pub phase: ImportPhase,
    pub fetched: u32,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub total: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum LibrarySort {
    #[default]
    RecentlyImported,
    RecentlySynced,
    Title,
    TrackCount,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct LibraryQuery {
    pub search: Option<String>,
    pub provider: Option<ProviderKind>,
    pub sort: LibrarySort,
}
