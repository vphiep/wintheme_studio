//! Universal Music Importer — imports public playlist *metadata* from YouTube / YouTube Music,
//! Spotify and SoundCloud into the Music Library using only official provider APIs.
//!
//! Component map:
//! - `UniversalMusicImporter` (this file): facade + PlaylistImportService (prepare → preview → commit).
//! - `MusicUrlDetector`: [`UniversalMusicImporter::detect`] over `url.rs` parsing + the registry.
//! - `MusicProviderRegistry` / `MusicProvider`: `providers/`.
//! - `PlaylistNormalizer` / `PlaylistValidator`: `normalizer.rs`.
//! - `ImportProgressManager`: `jobs.rs` (cancellation + prepared previews).
//! - `ProviderCredentialManager`: `credentials.rs`.
//! - Guarded HTTP (allowlists, redirects, retries, rate limits): `http.rs`.
//! - Persistence: `storage/music_library.rs` (same SQLite database as the rest of the app).
//!
//! Import is deliberately separate from playback: nothing here streams or downloads audio.

pub mod credentials;
pub mod error;
pub mod http;
pub mod jobs;
pub mod model;
pub mod normalizer;
pub mod providers;
pub mod url;

use std::sync::Arc;

use serde::Serialize;

use crate::services::external_queue::spotify::SpotifyQueueProvider;
use crate::storage::database::Database;

use credentials::ProviderCredentialManager;
use error::{ImportError, ImportErrorCode, ImportResult};
use http::ApiClient;
use jobs::{ImportJobs, PreparedImport};
use model::{
    AccessState, AccountPlaylist, DetectedResource, ImportPhase, ImportPreview, ImportProgress, ImportedPlaylist,
    PlaylistMetadata, ProviderAccess, ProviderCapabilities, ProviderKind, ResourceKind, ResourceRef, TrackFetchResult,
};
use providers::{spotify, ImportContext, MusicProvider, MusicProviderRegistry};

/// Tracks included in the preview payload; the full list is saved on commit.
const PREVIEW_SAMPLE: usize = 100;
/// Name of a pasted list until the user gives it one.
const TRACK_LIST_TITLE: &str = "Spotify songs";

#[derive(Debug, Clone, Serialize)]
pub struct ProviderOverview {
    pub provider: ProviderKind,
    pub display_name: String,
    pub access: ProviderAccess,
    pub capabilities: ProviderCapabilities,
}

pub struct UniversalMusicImporter {
    registry: MusicProviderRegistry,
    http: ApiClient,
    credentials: Arc<ProviderCredentialManager>,
    jobs: ImportJobs,
    region: Option<String>,
}

fn non_playlist_message(kind: ResourceKind, provider: ProviderKind) -> &'static str {
    match (kind, provider) {
        (ResourceKind::Track, ProviderKind::Spotify) => {
            "This links to a single track. Paste a playlist link, or select several songs in Spotify and copy them together."
        }
        (ResourceKind::Track, _) => "This links to a single track. Paste a playlist link instead.",
        (ResourceKind::Album, _) => "Album links aren't supported. Paste a playlist link instead.",
        (ResourceKind::Profile, _) => {
            "This is a profile or channel. Open one of its playlists and paste that link."
        }
        (ResourceKind::Mix, ProviderKind::Soundcloud) => {
            "This is a personalised SoundCloud mix. It's generated for each listener and isn't available through the official API."
        }
        (ResourceKind::Mix, _) => {
            "YouTube Mixes are generated for each viewer and aren't available through the official API. Save the songs to a playlist and import that."
        }
        (ResourceKind::PersonalList, _) => {
            "Watch Later and Liked videos are private to your account and can't be imported."
        }
        (ResourceKind::Playlist | ResourceKind::TrackList, _) => "",
    }
}

/// ISO 3166-1 alpha-2 region from Windows regional settings (for region-restriction checks).
#[cfg(target_os = "windows")]
fn user_region() -> Option<String> {
    let mut buf = [0u16; 16];
    let len = unsafe { windows::Win32::Globalization::GetUserDefaultGeoName(&mut buf) };
    if len <= 1 {
        return None;
    }
    let s = String::from_utf16_lossy(&buf[..(len as usize - 1)]);
    (s.len() == 2 && s.chars().all(|c| c.is_ascii_alphabetic())).then(|| s.to_ascii_uppercase())
}

#[cfg(not(target_os = "windows"))]
fn user_region() -> Option<String> {
    None
}

impl UniversalMusicImporter {
    pub fn new(db: &Database, spotify: Arc<SpotifyQueueProvider>) -> Self {
        let credentials = Arc::new(ProviderCredentialManager::load(db));
        let registry = MusicProviderRegistry::new(vec![
            Arc::new(providers::youtube::YoutubeProvider::new(credentials.clone())),
            Arc::new(providers::spotify::SpotifyProvider::new(Arc::new(
                providers::spotify::SharedSpotifySession::new(spotify, db.clone()),
            ))),
            Arc::new(providers::soundcloud::SoundcloudProvider::new(credentials.clone())),
        ]);
        Self::from_parts(registry, ApiClient::production(), credentials, user_region())
    }

    pub fn from_parts(
        registry: MusicProviderRegistry,
        http: ApiClient,
        credentials: Arc<ProviderCredentialManager>,
        region: Option<String>,
    ) -> Self {
        Self {
            registry,
            http,
            credentials,
            jobs: ImportJobs::default(),
            region,
        }
    }

    pub fn credentials(&self) -> &ProviderCredentialManager {
        &self.credentials
    }

    /// Cover addresses for a track search in one provider (empty without credentials).
    pub fn search_track_artwork(&self, kind: ProviderKind, query: &str) -> Vec<String> {
        let ctx = ImportContext {
            http: &self.http,
            cancel: &http::CancelToken::new(),
            region: self.region.as_deref(),
            progress: &|_, _, _| {},
        };
        self.registry
            .get(kind)
            .and_then(|p| p.search_track_artwork(&ctx, query).ok())
            .unwrap_or_default()
    }

    /// Playlists in the signed-in user's library at `kind`, to pick from instead of pasting a link.
    /// Blocking; run on a worker thread.
    pub fn account_playlists(&self, kind: ProviderKind) -> ImportResult<Vec<AccountPlaylist>> {
        let Some(provider) = self.registry.get(kind) else {
            return Ok(Vec::new());
        };
        provider.list_account_playlists(&ImportContext {
            http: &self.http,
            cancel: &http::CancelToken::new(),
            region: self.region.as_deref(),
            progress: &|_, _, _| {},
        })
    }

    /// ISO 3166-1 alpha-2 region of the user, when Windows knows it.
    pub fn region(&self) -> Option<&str> {
        self.region.as_deref()
    }

    /// MusicUrlDetector: free text / URL / `spotify:` URI → provider + resource (no network).
    pub fn resolve(&self, input: &str) -> ImportResult<(ResourceRef, Arc<dyn MusicProvider>)> {
        let candidate = url::extract_candidate(input).ok_or_else(|| {
            ImportError::new(ImportErrorCode::InvalidUrl, "Paste a playlist link from YouTube, Spotify or SoundCloud")
        })?;
        let candidate = if candidate.to_ascii_lowercase().starts_with("spotify:") {
            providers::spotify::spotify_uri_to_url(&candidate).ok_or_else(|| {
                ImportError::new(ImportErrorCode::InvalidUrl, "This Spotify URI isn't valid")
                    .for_provider(ProviderKind::Spotify)
            })?
        } else {
            candidate
        };
        let parsed = url::parse_url(&candidate)?;
        let provider = self.registry.find(&parsed).ok_or_else(|| {
            ImportError::new(
                ImportErrorCode::UnsupportedUrl,
                "This link isn't from a supported service. Paste a YouTube, YouTube Music, Spotify or SoundCloud playlist link.",
            )
        })?;
        let resource = provider.extract_resource_id(&parsed)?;
        Ok((resource, provider))
    }

    pub fn detect(&self, input: &str) -> ImportResult<DetectedResource> {
        if let Some(tracks) = spotify::parse_track_list(input) {
            return Ok(DetectedResource {
                provider: ProviderKind::Spotify,
                provider_name: ProviderKind::Spotify.display_name().into(),
                kind: ResourceKind::TrackList,
                resource_id: spotify::track_list_id(&tracks),
                canonical_url: String::new(),
                importable: true,
                access: ProviderAccess::ready(),
                track_count: Some(spotify::count_distinct(&tracks) as u32),
            });
        }
        let (res, provider) = self.resolve(input)?;
        let importable = res.kind == ResourceKind::Playlist;
        let access = if importable {
            provider.validate_access()
        } else {
            ProviderAccess::with(AccessState::Ready, non_playlist_message(res.kind, res.provider))
        };
        Ok(DetectedResource {
            provider: res.provider,
            provider_name: res.provider.display_name().into(),
            kind: res.kind,
            resource_id: res.id,
            canonical_url: res.canonical_url,
            importable,
            access,
            track_count: None,
        })
    }

    pub fn provider_overview(&self) -> Vec<ProviderOverview> {
        self.registry
            .all()
            .iter()
            .map(|p| ProviderOverview {
                provider: p.kind(),
                display_name: p.kind().display_name().into(),
                access: p.validate_access(),
                capabilities: p.get_capabilities(),
            })
            .collect()
    }

    /// PlaylistImportService, step 1: fetch + normalise + validate, keep the result for commit.
    /// Blocking; run on a worker thread. `emit` receives progress for this job.
    pub fn prepare(
        &self,
        db: &Database,
        job_id: &str,
        input: &str,
        emit: &(dyn Fn(ImportProgress) + Sync),
    ) -> ImportResult<ImportPreview> {
        let cancel = self.jobs.start(job_id)?;
        let outcome = self.prepare_inner(db, job_id, input, emit, &cancel);
        match outcome {
            Ok((preview, prepared)) => {
                if cancel.is_cancelled() {
                    self.jobs.finish(job_id, None);
                    return Err(ImportError::cancelled());
                }
                self.jobs.finish(job_id, Some(prepared));
                Ok(preview)
            }
            Err(err) => {
                self.jobs.finish(job_id, None);
                if err.code != ImportErrorCode::Cancelled {
                    tracing::info!("music import {job_id} failed: {:?}", err.code);
                }
                Err(err)
            }
        }
    }

    fn prepare_inner(
        &self,
        db: &Database,
        job_id: &str,
        input: &str,
        emit: &(dyn Fn(ImportProgress) + Sync),
        cancel: &http::CancelToken,
    ) -> ImportResult<(ImportPreview, PreparedImport)> {
        let send = |phase: ImportPhase, fetched: u32, total: Option<u32>| {
            emit(ImportProgress {
                job_id: job_id.to_string(),
                phase,
                fetched,
                total,
            })
        };
        let ctx = ImportContext {
            http: &self.http,
            cancel,
            region: self.region.as_deref(),
            progress: &send,
        };
        let (kind, artwork_hosts, meta, fetched) = match spotify::parse_track_list(input) {
            Some(tracks) => {
                let kind = ProviderKind::Spotify;
                let meta = PlaylistMetadata {
                    resource_id: spotify::track_list_id(&tracks),
                    title: TRACK_LIST_TITLE.into(),
                    ..PlaylistMetadata::default()
                };
                let fetched = spotify::fetch_listed_tracks(&ctx, &tracks).map_err(|e| e.for_provider(kind))?;
                (kind, spotify::ARTWORK_HOSTS, meta, fetched)
            }
            None => self.fetch_playlist(&ctx, input)?,
        };
        cancel.check()?;

        let existing = db.find_imported_playlist(kind, &meta.resource_id)?;
        let playlist_id = existing
            .as_ref()
            .map(|p| p.id.clone())
            .unwrap_or_else(|| uuid::Uuid::new_v4().to_string());
        let now = chrono::Utc::now().to_rfc3339();
        let normalized = normalizer::normalize(kind, artwork_hosts, &meta, fetched, playlist_id, &now);
        let warnings = normalizer::validate(&normalized, meta.reported_total)?;
        let mut playlist = normalized.playlist;
        if let Some(prev) = &existing {
            playlist.imported_at = prev.imported_at.clone();
            if spotify::is_track_list_id(&meta.resource_id) {
                playlist.title = prev.title.clone();
            }
        }
        send(ImportPhase::Ready, normalized.tracks.len() as u32, Some(normalized.tracks.len() as u32));

        let preview = ImportPreview {
            job_id: job_id.to_string(),
            playlist: playlist.clone(),
            existing_playlist_id: existing.map(|p| p.id),
            tracks_sample: normalized.tracks.iter().take(PREVIEW_SAMPLE).cloned().collect(),
            stats: normalized.stats.clone(),
            warnings,
        };
        Ok((
            preview,
            PreparedImport {
                playlist,
                tracks: normalized.tracks,
                stats: normalized.stats,
            },
        ))
    }

    /// Metadata and tracks of the playlist `input` links to, through its provider's API.
    fn fetch_playlist(
        &self,
        ctx: &ImportContext<'_>,
        input: &str,
    ) -> ImportResult<(ProviderKind, &'static [&'static str], PlaylistMetadata, TrackFetchResult)> {
        let (res, provider) = self.resolve(input)?;
        let kind = res.provider;
        if res.kind != ResourceKind::Playlist {
            return Err(ImportError::new(
                ImportErrorCode::UnsupportedResource,
                non_playlist_message(res.kind, kind),
            )
            .for_provider(kind));
        }
        let access = provider.validate_access();
        let access_message = access.message.clone().unwrap_or_default();
        match access.state {
            AccessState::Ready => {}
            AccessState::NotConfigured => {
                return Err(ImportError::new(ImportErrorCode::NotConfigured, access_message).for_provider(kind))
            }
            AccessState::NeedsSignIn | AccessState::NeedsReconsent => {
                return Err(ImportError::new(ImportErrorCode::AuthRequired, access_message).for_provider(kind))
            }
        }

        (ctx.progress)(ImportPhase::Metadata, 0, None);
        let meta = provider
            .fetch_playlist_metadata(ctx, &res)
            .map_err(|e| e.for_provider(kind))?;
        ctx.cancel.check()?;
        (ctx.progress)(ImportPhase::Tracks, 0, meta.reported_total);
        let fetched = provider
            .fetch_playlist_tracks(ctx, &res, &meta)
            .map_err(|e| e.for_provider(kind))?;
        Ok((kind, provider.artwork_hosts(), meta, fetched))
    }

    /// PlaylistImportService, step 2: persist a prepared preview (insert or update). `title`
    /// names a pasted song list; a real playlist keeps the name its provider gave it.
    pub fn commit(&self, db: &Database, job_id: &str, title: Option<&str>) -> ImportResult<ImportedPlaylist> {
        let mut prepared = self.jobs.take_prepared(job_id)?;
        if spotify::is_track_list_id(&prepared.playlist.provider_resource_id) {
            let title = normalizer::clean_text(title.unwrap_or_default(), normalizer::MAX_TITLE);
            if !title.is_empty() {
                prepared.playlist.title = title;
            }
        }
        match db.upsert_imported_playlist(&prepared.playlist, &prepared.tracks) {
            Ok(saved) => Ok(saved),
            Err(err) => {
                tracing::warn!("music import: saving playlist failed: {err}");
                self.jobs.restore(job_id, prepared);
                Err(ImportError::new(ImportErrorCode::Storage, "Couldn't save the playlist to the library."))
            }
        }
    }

    pub fn cancel(&self, job_id: &str) -> bool {
        self.jobs.cancel(job_id)
    }
}

#[cfg(test)]
mod tests {
    use super::credentials::StoredCredentials;
    use super::http::testing::*;
    use super::model::{LibraryQuery, TrackAvailability};
    use super::providers::spotify::{SpotifyProvider, SpotifyTokenSource};
    use super::*;
    use crate::services::external_queue::spotify::SpotifyAccessSummary;
    use std::sync::Mutex;

    const KEY: &str = "AIzaTEST_key_0123456789abcdefghijklmn";

    struct SignedOut;
    impl SpotifyTokenSource for SignedOut {
        fn summary(&self) -> SpotifyAccessSummary {
            SpotifyAccessSummary {
                client_configured: true,
                ..SpotifyAccessSummary::default()
            }
        }
        fn access_token(&self, _: bool) -> ImportResult<Option<String>> {
            Ok(None)
        }
    }

    fn importer(transport: Arc<MockTransport>, youtube_key: bool) -> UniversalMusicImporter {
        let creds = Arc::new(ProviderCredentialManager::in_memory(
            StoredCredentials::default(),
            youtube_key.then_some(KEY),
        ));
        let registry = MusicProviderRegistry::new(vec![
            Arc::new(providers::youtube::YoutubeProvider::new(creds.clone())),
            Arc::new(SpotifyProvider::new(Arc::new(SignedOut))),
            Arc::new(providers::soundcloud::SoundcloudProvider::new(creds.clone())),
        ]);
        let (client, _) = client(transport);
        UniversalMusicImporter::from_parts(registry, client, creds, Some("US".into()))
    }

    fn youtube_script(title: &str, videos: &[&str]) -> Vec<(&'static str, Scripted)> {
        let items: Vec<String> = videos
            .iter()
            .map(|v| {
                format!(
                    r#"{{"snippet":{{"title":"T {v}","videoOwnerChannelTitle":"Ch"}},"contentDetails":{{"videoId":"{v}"}},"status":{{"privacyStatus":"public"}}}}"#
                )
            })
            .collect();
        let details: Vec<String> = videos
            .iter()
            .map(|v| format!(r#"{{"id":"{v}","contentDetails":{{"duration":"PT1M"}},"status":{{"privacyStatus":"public"}}}}"#))
            .collect();
        vec![
            ("/playlists?", json(200, &format!(r#"{{"items":[{{"snippet":{{"title":"{title}"}},"contentDetails":{{"itemCount":{}}}}}]}}"#, videos.len()))),
            ("/playlistItems?", json(200, &format!(r#"{{"items":[{}]}}"#, items.join(",")))),
            ("/videos?", json(200, &format!(r#"{{"items":[{}]}}"#, details.join(",")))),
        ]
    }

    #[test]
    fn detects_provider_automatically_from_urls_text_and_uris() {
        let imp = importer(MockTransport::new(vec![]), true);
        let d = imp.detect("check https://music.youtube.com/playlist?list=PLabc ok").unwrap();
        assert_eq!(d.provider, ProviderKind::Youtube);
        assert!(d.importable);
        assert_eq!(d.access.state, AccessState::Ready);

        let d = imp.detect("spotify:playlist:37i9dQZF1DXcBWIGoYBM5M").unwrap();
        assert_eq!(d.provider, ProviderKind::Spotify);
        assert_eq!(d.access.state, AccessState::NeedsSignIn);

        let d = imp.detect("https://soundcloud.com/a/sets/b").unwrap();
        assert_eq!(d.provider, ProviderKind::Soundcloud);
        assert_eq!(d.access.state, AccessState::NotConfigured);

        let d = imp.detect("https://youtu.be/dQw4w9WgXcQ").unwrap();
        assert!(!d.importable);
        assert!(d.access.message.unwrap().contains("single track"));

        assert_eq!(imp.detect("https://example.com/playlist/1").unwrap_err().code, ImportErrorCode::UnsupportedUrl);
        assert_eq!(imp.detect("not a link").unwrap_err().code, ImportErrorCode::InvalidUrl);
        assert_eq!(imp.detect("https://evil.com@www.youtube.com/playlist?list=PL1").unwrap_err().code, ImportErrorCode::InvalidUrl);
    }

    const SONG_A: &str = "11dFghVXANMlKmJXsNCbNl";
    const SONG_B: &str = "4iV5W9uYEdYUVa79Axb7Rh";

    fn oembed(title: &str) -> Scripted {
        json(200, &format!(r#"{{"title":"{title}","thumbnail_url":"https://image-cdn-ak.spotifycdn.com/image/x"}}"#))
    }

    #[test]
    fn copied_spotify_songs_become_a_named_playlist_without_sign_in() {
        let db = Database::open_in_memory().unwrap();
        let pasted = format!(
            "https://open.spotify.com/track/{SONG_A}?si=1\nhttps://open.spotify.com/track/{SONG_B}\nhttps://open.spotify.com/track/{SONG_A}"
        );
        let t = MockTransport::new(vec![(SONG_A, oembed("One")), (SONG_B, oembed("Two"))]);
        let imp = importer(t.clone(), false);

        let d = imp.detect(&pasted).unwrap();
        assert_eq!((d.kind, d.track_count, d.importable), (ResourceKind::TrackList, Some(2), true));
        assert_eq!(d.access.state, AccessState::Ready);

        let preview = imp.prepare(&db, "job-list-0001", &pasted, &|_| {}).unwrap();
        assert_eq!(preview.playlist.title, TRACK_LIST_TITLE);
        assert_eq!(preview.stats.duplicates_skipped, 1);
        let titles: Vec<_> = preview.tracks_sample.iter().map(|t| t.title.as_str()).collect();
        assert_eq!(titles, ["One", "Two"]);
        assert_eq!(preview.tracks_sample[0].source_url, format!("https://open.spotify.com/track/{SONG_A}"));
        assert!(preview.playlist.artwork_url.is_some());
        assert_eq!(t.urls().len(), 2, "a repeated song is asked for once");
        assert!(t.urls()[0].starts_with("https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F"));
        assert!(t.seen.lock().unwrap().iter().all(|r| r.headers.iter().all(|(k, _)| k != "Authorization")));

        let saved = imp.commit(&db, "job-list-0001", Some("  Thiên Hạ\nNghe Gì ")).unwrap();
        assert_eq!(saved.title, "Thiên Hạ Nghe Gì");
        assert!(saved.source_url.is_empty());

        // The same songs again: same entry, and the name given by the user stays.
        let again = importer(MockTransport::new(vec![(SONG_A, oembed("One")), (SONG_B, oembed("Two"))]), false);
        let preview = again.prepare(&db, "job-list-0002", &pasted, &|_| {}).unwrap();
        assert_eq!(preview.existing_playlist_id.as_deref(), Some(saved.id.as_str()));
        assert_eq!(again.commit(&db, "job-list-0002", None).unwrap().title, "Thiên Hạ Nghe Gì");
        assert_eq!(db.list_imported_playlists(&LibraryQuery::default()).unwrap().len(), 1);
    }

    #[test]
    fn missing_songs_are_marked_and_a_list_of_only_missing_songs_is_refused() {
        let db = Database::open_in_memory().unwrap();
        let pasted = format!("spotify:track:{SONG_A} spotify:track:{SONG_B}");
        let t = MockTransport::new(vec![(SONG_A, json(404, "")), (SONG_B, oembed("Two"))]);
        let preview = importer(t, false).prepare(&db, "job-list-0003", &pasted, &|_| {}).unwrap();
        assert_eq!((preview.stats.available, preview.stats.unavailable), (1, 1));
        assert_eq!(preview.tracks_sample[0].availability, TrackAvailability::Deleted);

        let t = MockTransport::new(vec![(SONG_A, json(404, "")), (SONG_B, json(404, ""))]);
        let e = importer(t, false).prepare(&db, "job-list-0004", &pasted, &|_| {}).unwrap_err();
        assert_eq!(e.code, ImportErrorCode::NotFound);
    }

    /// Real request to Spotify's public endpoint: `cargo test --lib real_spotify -- --ignored`.
    #[test]
    #[ignore = "needs the network"]
    fn real_spotify_songs_have_titles_and_covers() {
        let db = Database::open_in_memory().unwrap();
        let creds = Arc::new(ProviderCredentialManager::in_memory(StoredCredentials::default(), None));
        let registry = MusicProviderRegistry::new(vec![Arc::new(SpotifyProvider::new(Arc::new(SignedOut)))]);
        let imp = UniversalMusicImporter::from_parts(registry, ApiClient::production(), creds, None);
        let pasted = format!("https://open.spotify.com/track/{SONG_A}\nhttps://open.spotify.com/track/{SONG_B}");
        let preview = imp.prepare(&db, "job-list-real", &pasted, &|_| {}).unwrap();
        assert!(preview.tracks_sample.iter().all(|t| !t.title.is_empty() && t.artwork_url.is_some()));
    }

    #[test]
    fn auth_is_requested_only_when_the_provider_needs_it() {
        let t = MockTransport::new(vec![]);
        let imp = importer(t.clone(), true);
        let db = Database::open_in_memory().unwrap();
        let e = imp
            .prepare(&db, "job-spotify-1", "https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M", &|_| {})
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::AuthRequired);
        assert_eq!(e.provider, Some(ProviderKind::Spotify));
        assert!(t.urls().is_empty(), "no network calls before sign-in");
    }

    #[test]
    fn preview_commit_reimport_and_duplicate_handling() {
        let db = Database::open_in_memory().unwrap();
        let t = MockTransport::new(youtube_script("First", &["vid_aaaaaa1", "vid_aaaaaa2", "vid_aaaaaa1"]));
        let imp = importer(t, true);
        let progress = Mutex::new(Vec::new());
        let preview = imp
            .prepare(&db, "job-0000000001", "https://www.youtube.com/playlist?list=PLdup", &|p| {
                progress.lock().unwrap().push(p.phase)
            })
            .unwrap();
        assert_eq!(preview.existing_playlist_id, None);
        assert_eq!(preview.stats.duplicates_skipped, 1);
        assert_eq!(preview.tracks_sample.len(), 2);
        assert!(preview.warnings.contains(&"duplicates".to_string()));
        assert_eq!(progress.lock().unwrap().last(), Some(&ImportPhase::Ready));
        assert!(db.list_imported_playlists(&LibraryQuery::default()).unwrap().is_empty(), "nothing saved before confirm");

        let saved = imp.commit(&db, "job-0000000001", None).unwrap();
        assert_eq!(saved.total_tracks, 2);
        assert_eq!(imp.commit(&db, "job-0000000001", None).unwrap_err().code, ImportErrorCode::JobNotFound);

        // Re-import the same playlist (now with different content): same library entry.
        let t2 = MockTransport::new(youtube_script("Renamed", &["vid_aaaaaa3"]));
        let imp2 = importer(t2, true);
        let preview2 = imp2
            .prepare(&db, "job-0000000002", "https://youtube.com/watch?v=x&list=PLdup", &|_| {})
            .unwrap();
        assert_eq!(preview2.existing_playlist_id.as_deref(), Some(saved.id.as_str()));
        assert_eq!(preview2.playlist.id, saved.id);
        let updated = imp2.commit(&db, "job-0000000002", None).unwrap();
        assert_eq!(updated.id, saved.id);
        assert_eq!(updated.imported_at, saved.imported_at);
        assert_eq!(updated.title, "Renamed");
        let all = db.list_imported_playlists(&LibraryQuery::default()).unwrap();
        assert_eq!(all.len(), 1);
        let tracks = db.list_imported_tracks(&saved.id, 0, 10).unwrap();
        assert_eq!(tracks.len(), 1);
        assert_eq!(tracks[0].availability, TrackAvailability::Available);
    }

    #[test]
    fn cancellation_discards_the_job() {
        let db = Database::open_in_memory().unwrap();
        let t = MockTransport::new(youtube_script("X", &["vid_aaaaaa1"]));
        let imp = importer(t.clone(), true);
        // The user presses Cancel as soon as loading starts.
        let e = imp
            .prepare(&db, "job-cancel-01", "https://www.youtube.com/playlist?list=PLc", &|p| {
                if p.phase == ImportPhase::Metadata {
                    imp.cancel("job-cancel-01");
                }
            })
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::Cancelled);
        assert!(t.urls().is_empty());
        assert_eq!(imp.commit(&db, "job-cancel-01", None).unwrap_err().code, ImportErrorCode::JobNotFound);
    }

    #[test]
    fn partial_import_keeps_available_tracks_and_reports_the_rest() {
        let db = Database::open_in_memory().unwrap();
        let t = MockTransport::new(vec![
            ("/playlists?", json(200, r#"{"items":[{"snippet":{"title":"P"},"contentDetails":{"itemCount":3}}]}"#)),
            ("/playlistItems?", json(200, r#"{"items":[
                {"snippet":{"title":"Ok"},"contentDetails":{"videoId":"vid_aaaaaa1"},"status":{"privacyStatus":"public"}},
                {"snippet":{"title":"Deleted video"},"contentDetails":{"videoId":"vid_aaaaaa2"},"status":{"privacyStatus":"privacyStatusUnspecified"}},
                {"snippet":{"title":"Private video"},"contentDetails":{"videoId":"vid_aaaaaa3"},"status":{"privacyStatus":"private"}}
            ]}"#)),
            ("/videos?", json(200, r#"{"items":[{"id":"vid_aaaaaa1","contentDetails":{"duration":"PT2M"},"status":{"privacyStatus":"public"}}]}"#)),
        ]);
        let imp = importer(t, true);
        let preview = imp
            .prepare(&db, "job-partial-1", "https://www.youtube.com/playlist?list=PLp", &|_| {})
            .unwrap();
        assert_eq!(preview.stats.available, 1);
        assert_eq!(preview.stats.unavailable, 2);
        assert_eq!(preview.warnings, vec!["partial"]);
        assert_eq!(preview.tracks_sample[1].title, "");
        assert_eq!(preview.tracks_sample[1].availability, TrackAvailability::Deleted);
        let saved = imp.commit(&db, "job-partial-1", None).unwrap();
        assert_eq!((saved.total_tracks, saved.available_tracks), (3, 1));
    }

    #[test]
    fn provider_errors_are_tagged_and_rate_limits_surface() {
        let db = Database::open_in_memory().unwrap();
        let t = MockTransport::new(vec![("/playlists?", with_retry_after(429, 600))]);
        let imp = importer(t, true);
        let e = imp
            .prepare(&db, "job-ratelim-1", "https://www.youtube.com/playlist?list=PLr", &|_| {})
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::RateLimited);
        assert_eq!(e.provider, Some(ProviderKind::Youtube));
        assert_eq!(e.retry_after_secs, Some(600));

        let imp = importer(MockTransport::new(vec![]), false);
        let e = imp
            .prepare(&db, "job-nokey-001", "https://www.youtube.com/playlist?list=PLr", &|_| {})
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::NotConfigured);

        let e = imp
            .prepare(&db, "job-mix-00001", "https://www.youtube.com/watch?v=a&list=RDabc", &|_| {})
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::UnsupportedResource);
    }

    #[test]
    fn overview_lists_every_provider_without_secrets() {
        let imp = importer(MockTransport::new(vec![]), true);
        let overview = imp.provider_overview();
        assert_eq!(
            overview.iter().map(|o| o.provider).collect::<Vec<_>>(),
            vec![ProviderKind::Youtube, ProviderKind::Spotify, ProviderKind::Soundcloud]
        );
        assert!(overview.iter().all(|o| !o.capabilities.in_app_playback));
        let json = serde_json::to_string(&overview).unwrap();
        assert!(!json.contains(KEY));
    }
}
