//! Provider interface + registry. Providers are pure Rust (no Tauri/frontend coupling) and use
//! only official, documented APIs through the guarded [`ApiClient`].

pub mod soundcloud;
pub mod spotify;
pub mod youtube;

use std::sync::Arc;

use serde_json::Value;

use super::error::{ImportError, ImportErrorCode, ImportResult};
use super::http::{ApiClient, CancelToken};
use super::model::{
    AccountPlaylist, ImportPhase, PlaylistMetadata, ProviderAccess, ProviderCapabilities, ProviderKind, ResourceRef,
    TrackFetchResult,
};
use super::url::ParsedUrl;

/// Hard cap per import (Spotify playlists max out at 10,000 items; YouTube at 5,000).
pub const MAX_TRACKS_PER_IMPORT: u32 = 10_000;

/// Per-job execution context handed to providers.
pub struct ImportContext<'a> {
    pub http: &'a ApiClient,
    pub cancel: &'a CancelToken,
    /// ISO 3166-1 alpha-2 region of the user (for region-restriction checks), when known.
    pub region: Option<&'a str>,
    pub progress: &'a (dyn Fn(ImportPhase, u32, Option<u32>) + Sync),
}

pub trait MusicProvider: Send + Sync {
    fn kind(&self) -> ProviderKind;

    /// Cheap host check: does this URL belong to the provider at all?
    fn can_handle(&self, url: &ParsedUrl) -> bool;

    /// Classifies the URL and extracts the provider resource id (no network).
    fn extract_resource_id(&self, url: &ParsedUrl) -> ImportResult<ResourceRef>;

    /// Whether requests can be made right now (credentials / sign-in), without network.
    fn validate_access(&self) -> ProviderAccess;

    fn get_capabilities(&self) -> ProviderCapabilities;

    fn fetch_playlist_metadata(
        &self,
        ctx: &ImportContext<'_>,
        resource: &ResourceRef,
    ) -> ImportResult<PlaylistMetadata>;

    fn fetch_playlist_tracks(
        &self,
        ctx: &ImportContext<'_>,
        resource: &ResourceRef,
        metadata: &PlaylistMetadata,
    ) -> ImportResult<TrackFetchResult>;

    /// Covers of tracks matching a free-text search, best match first. Providers without a
    /// usable search (or without credentials) return nothing.
    fn search_track_artwork(&self, _ctx: &ImportContext<'_>, _query: &str) -> ImportResult<Vec<String>> {
        Ok(Vec::new())
    }

    /// Playlists in the signed-in user's library. Providers without a user session have none.
    fn list_account_playlists(&self, _ctx: &ImportContext<'_>) -> ImportResult<Vec<AccountPlaylist>> {
        Ok(Vec::new())
    }

    /// CDN host suffixes accepted for artwork URLs (anything else is dropped).
    fn artwork_hosts(&self) -> &'static [&'static str];
}

#[derive(Clone, Default)]
pub struct MusicProviderRegistry {
    providers: Vec<Arc<dyn MusicProvider>>,
}

impl MusicProviderRegistry {
    pub fn new(providers: Vec<Arc<dyn MusicProvider>>) -> Self {
        Self { providers }
    }

    pub fn find(&self, url: &ParsedUrl) -> Option<Arc<dyn MusicProvider>> {
        self.providers.iter().find(|p| p.can_handle(url)).cloned()
    }

    pub fn get(&self, kind: ProviderKind) -> Option<Arc<dyn MusicProvider>> {
        self.providers.iter().find(|p| p.kind() == kind).cloned()
    }

    pub fn all(&self) -> &[Arc<dyn MusicProvider>] {
        &self.providers
    }
}

pub(crate) fn parse_json(body: &[u8], provider: ProviderKind) -> ImportResult<Value> {
    serde_json::from_slice(body).map_err(|_| {
        ImportError::new(
            ImportErrorCode::Provider,
            format!("{} returned an unreadable response", provider.display_name()),
        )
        .for_provider(provider)
    })
}

pub(crate) fn str_field(v: &Value, key: &str) -> Option<String> {
    v.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

pub(crate) fn unexpected_status(provider: ProviderKind, status: u16) -> ImportError {
    ImportError::new(
        ImportErrorCode::Provider,
        if status >= 500 {
            format!("{} is having problems right now (HTTP {status}). Try again later.", provider.display_name())
        } else {
            format!("{} returned an unexpected response (HTTP {status})", provider.display_name())
        },
    )
    .for_provider(provider)
}
