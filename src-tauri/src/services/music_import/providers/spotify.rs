//! Spotify playlists via the official Web API (`GET /v1/playlists/{id}` and
//! `GET /v1/playlists/{id}/items`, the February 2026 replacement for `/tracks`).
//!
//! Authentication reuses the app's existing Spotify PKCE session (`SpotifyQueueProvider`):
//! one sign-in serves both Up Next and playlist import. Tokens stay in Rust.
//!
//! Spotify restrictions surfaced to users rather than worked around:
//! - Every Web API call needs a user token (Client Credentials would require a secret).
//! - Apps in the Personal tier serve only the owner + up to 5 allowlisted users.
//! - `/items` is only readable for playlists the user owns or collaborates on; others are 403.
//! - The contents of Spotify-owned editorial/algorithmic playlists are not available.
//!
//! Without any sign-in, a pasted list of song links can be imported: Spotify's public oEmbed
//! endpoint names each song and its cover (but not the artist or the length).

use std::collections::HashSet;
use std::sync::Arc;

use serde_json::Value;

use super::{parse_json, str_field, unexpected_status, ImportContext, MusicProvider, MAX_TRACKS_PER_IMPORT};
use crate::services::external_queue::spotify::{SpotifyAccessSummary, SpotifyQueueProvider};
use crate::services::music_import::error::{ImportError, ImportErrorCode, ImportResult};
use crate::services::music_import::http::HttpRequest;
use crate::services::music_import::model::{
    AccessState, AccountPlaylist, ImportPhase, PlaylistMetadata, ProviderAccess, ProviderCapabilities, ProviderKind,
    RawTrack, ResourceKind, ResourceRef, TrackAvailability, TrackFetchResult,
};
use crate::services::music_import::url::{is_allowed_cdn, link_tokens, parse_url, ParsedUrl};
use crate::storage::database::Database;

const WEB_HOSTS: &[&str] = &["open.spotify.com", "play.spotify.com", "spotify.link", "spoti.fi"];
const API_HOSTS: &[&str] = &["api.spotify.com"];
const API_BASE: &str = "https://api.spotify.com/v1";
pub(crate) const ARTWORK_HOSTS: &[&str] = &["scdn.co", "spotifycdn.com"];
const OEMBED_HOSTS: &[&str] = &["open.spotify.com"];
/// Songs per pasted list: each one costs a request of its own.
pub const MAX_LISTED_TRACKS: usize = 500;
/// Longest pasted text searched for song links.
const MAX_LIST_INPUT: usize = 512 * 1024;
/// Marks library entries made from a pasted list; Spotify's own ids never contain a dash.
const TRACK_LIST_PREFIX: &str = "tracks-";
/// Upper bound for the "pick from your library" list (10 requests).
const MAX_ACCOUNT_PLAYLISTS: usize = 500;

/// Access to the shared Spotify session. The token never leaves Rust.
pub trait SpotifyTokenSource: Send + Sync {
    fn summary(&self) -> SpotifyAccessSummary;
    /// `Ok(None)` when not signed in (or access was revoked).
    fn access_token(&self, force_refresh: bool) -> ImportResult<Option<String>>;
}

pub struct SharedSpotifySession {
    provider: Arc<SpotifyQueueProvider>,
    db: Database,
}

impl SharedSpotifySession {
    pub fn new(provider: Arc<SpotifyQueueProvider>, db: Database) -> Self {
        Self { provider, db }
    }
}

impl SpotifyTokenSource for SharedSpotifySession {
    fn summary(&self) -> SpotifyAccessSummary {
        self.provider.access_summary()
    }

    fn access_token(&self, force_refresh: bool) -> ImportResult<Option<String>> {
        self.provider
            .access_token_blocking(&self.db, force_refresh)
            .map_err(|e| {
                // Refresh failures carry Spotify's error text, never the token.
                ImportError::new(ImportErrorCode::AuthExpired, format!("Spotify sign-in could not be refreshed: {e}"))
                    .for_provider(ProviderKind::Spotify)
            })
    }
}

pub struct SpotifyProvider {
    tokens: Arc<dyn SpotifyTokenSource>,
}

/// `spotify:playlist:ID` → `https://open.spotify.com/playlist/ID`.
pub fn spotify_uri_to_url(input: &str) -> Option<String> {
    let rest = input.trim().strip_prefix("spotify:")?;
    let mut parts = rest.split(':');
    let kind = parts.next()?;
    let id = parts.next()?;
    if parts.next().is_some() && kind != "user" {
        return None;
    }
    if !kind.chars().all(|c| c.is_ascii_lowercase()) || id.is_empty() {
        return None;
    }
    Some(format!("https://open.spotify.com/{kind}/{id}"))
}

fn valid_id(id: &str) -> bool {
    id.len() == 22 && id.chars().all(|c| c.is_ascii_alphanumeric())
}

/// Classifies an `open.spotify.com` address and rebuilds it from its validated parts.
fn parse_resource(url: &ParsedUrl) -> ImportResult<ResourceRef> {
    if url.host == "spotify.link" || url.host == "spoti.fi" {
        return Err(err(
            ImportErrorCode::UnsupportedUrl,
            "Spotify short links can't be resolved without visiting them. Open the link and copy the full open.spotify.com address.",
        ));
    }
    let mut segs = url.segments();
    if segs.first().map(|s| s.starts_with("intl-")).unwrap_or(false) {
        segs.remove(0);
    }
    if segs.first().map(String::as_str) == Some("embed") {
        segs.remove(0);
    }
    let (kind_str, id) = match (segs.first(), segs.get(1)) {
        (Some(k), Some(id)) => (k.as_str(), id.clone()),
        _ => return Err(err(ImportErrorCode::UnsupportedUrl, "This Spotify link doesn't point to a playlist")),
    };
    let kind = match kind_str {
        "playlist" => ResourceKind::Playlist,
        "track" | "episode" => ResourceKind::Track,
        "album" | "show" => ResourceKind::Album,
        "artist" | "user" => ResourceKind::Profile,
        _ => return Err(err(ImportErrorCode::UnsupportedUrl, "This Spotify link doesn't point to a playlist")),
    };
    if kind != ResourceKind::Profile && !valid_id(&id) {
        return Err(err(ImportErrorCode::InvalidUrl, "This Spotify link has an invalid id"));
    }
    Ok(ResourceRef {
        provider: ProviderKind::Spotify,
        kind,
        canonical_url: format!("https://open.spotify.com/{kind_str}/{id}"),
        id,
        prefer_music_links: false,
    })
}

/// The songs of a pasted list, in order, repeats included: what copying selected songs in the
/// Spotify app puts on the clipboard. `None` unless there are two different songs or more; a
/// playlist link in the text wins, because it says more than the songs do.
pub fn parse_track_list(input: &str) -> Option<Vec<ResourceRef>> {
    if input.len() > MAX_LIST_INPUT {
        return None;
    }
    let mut tracks: Vec<ResourceRef> = Vec::new();
    for token in link_tokens(input) {
        let from_uri = spotify_uri_to_url(token);
        let Ok(parsed) = parse_url(from_uri.as_deref().unwrap_or(token)) else { continue };
        if !parsed.host_is(WEB_HOSTS) {
            continue;
        }
        match parse_resource(&parsed) {
            Ok(r) if r.kind == ResourceKind::Playlist => return None,
            Ok(r) if r.kind == ResourceKind::Track => tracks.push(r),
            // Files on the user's own disk (`/local/…`) and anything else have no song page.
            _ => {}
        }
    }
    (count_distinct(&tracks) > 1).then_some(tracks)
}

pub fn count_distinct(tracks: &[ResourceRef]) -> usize {
    tracks.iter().map(|t| t.id.as_str()).collect::<HashSet<_>>().len()
}

/// Library id of a pasted list: the same songs in the same order are the same playlist.
pub fn track_list_id(tracks: &[ResourceRef]) -> String {
    // FNV-1a; this only has to tell the user's own lists apart.
    let hash = tracks
        .iter()
        .flat_map(|t| t.id.bytes().chain([b' ']))
        .fold(0xcbf2_9ce4_8422_2325_u64, |h, b| (h ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3));
    format!("{TRACK_LIST_PREFIX}{hash:016x}")
}

pub fn is_track_list_id(resource_id: &str) -> bool {
    resource_id.starts_with(TRACK_LIST_PREFIX)
}

/// Title and cover of every listed song from the public oEmbed endpoint (no sign-in).
/// <https://developer.spotify.com/documentation/embeds/reference/oembed>
pub fn fetch_listed_tracks(ctx: &ImportContext<'_>, tracks: &[ResourceRef]) -> ImportResult<TrackFetchResult> {
    let mut out = TrackFetchResult::default();
    let mut seen = HashSet::new();
    let total = count_distinct(tracks).min(MAX_LISTED_TRACKS) as u32;
    for track in tracks {
        let mut raw = RawTrack {
            resource_id: track.id.clone(),
            source_url: track.canonical_url.clone(),
            title: String::new(),
            artist: String::new(),
            album: None,
            artwork_url: None,
            duration_ms: None,
            availability: TrackAvailability::Available,
        };
        if seen.contains(track.id.as_str()) {
            // Dropped (and counted) by the normaliser; no need to ask Spotify twice.
            out.tracks.push(raw);
            continue;
        }
        if seen.len() == MAX_LISTED_TRACKS {
            out.truncated = true;
            break;
        }
        seen.insert(track.id.as_str());
        ctx.cancel.check()?;
        let target = track.canonical_url.replace(':', "%3A").replace('/', "%2F");
        let resp = ctx.http.execute(
            HttpRequest::get(format!("https://open.spotify.com/oembed?url={target}")),
            OEMBED_HOSTS,
            ctx.cancel,
        )?;
        match resp.status {
            200 => {
                let v = parse_json(&resp.body, ProviderKind::Spotify)?;
                raw.title = str_field(&v, "title").unwrap_or_default();
                raw.artwork_url = str_field(&v, "thumbnail_url").filter(|u| is_allowed_cdn(u, ARTWORK_HOSTS));
            }
            400 | 404 => raw.availability = TrackAvailability::Deleted,
            s => return Err(unexpected_status(ProviderKind::Spotify, s)),
        }
        out.tracks.push(raw);
        (ctx.progress)(ImportPhase::Tracks, seen.len() as u32, Some(total));
    }
    if !out.tracks.iter().any(|t| t.availability == TrackAvailability::Available && !t.title.is_empty()) {
        return Err(err(ImportErrorCode::NotFound, "Spotify doesn't know any of these songs."));
    }
    Ok(out)
}

fn err(code: ImportErrorCode, msg: impl Into<String>) -> ImportError {
    ImportError::new(code, msg).for_provider(ProviderKind::Spotify)
}

fn spotify_error_message(body: &[u8]) -> String {
    serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| v["error"]["message"].as_str().map(str::to_string))
        .unwrap_or_default()
}

fn forbidden(body: &[u8], reading_items: bool) -> ImportError {
    let detail = spotify_error_message(body).to_ascii_lowercase();
    if detail.contains("registered") || detail.contains("allowlist") || detail.contains("development") {
        return err(
            ImportErrorCode::AccessDenied,
            "Your Spotify account isn't on this app's allowlist. Spotify limits apps without extended access to a few approved users.",
        );
    }
    if reading_items {
        err(
            ImportErrorCode::AccessDenied,
            "Spotify won't share this playlist's tracks. Other people's playlists have to be public, and playlists made by Spotify itself aren't available to apps.",
        )
    } else {
        err(ImportErrorCode::AccessDenied, "Spotify refused access to this playlist.")
    }
}

/// One entry of `/me/playlists`. Playlists made by Spotify are left out: their contents are not
/// available to third-party apps, so offering them would only lead to an error.
fn parse_account_playlist(v: &Value) -> Option<AccountPlaylist> {
    let id = str_field(v, "id").filter(|id| valid_id(id))?;
    if v["owner"]["id"].as_str() == Some("spotify") {
        return None;
    }
    Some(AccountPlaylist {
        title: str_field(v, "name").unwrap_or_default(),
        owner: str_field(&v["owner"], "display_name").or_else(|| str_field(&v["owner"], "id")),
        artwork_url: pick_image(&v["images"], 300).filter(|u| is_allowed_cdn(u, ARTWORK_HOSTS)),
        total_tracks: v["items"]["total"]
            .as_u64()
            .or_else(|| v["tracks"]["total"].as_u64())
            .map(|n| n as u32),
        source_url: format!("https://open.spotify.com/playlist/{id}"),
        id,
    })
}

/// Picks the smallest image at least `min` px wide (Spotify lists images largest-first).
fn pick_image(images: &Value, min: u64) -> Option<String> {
    let arr = images.as_array()?;
    let mut candidates: Vec<(u64, String)> = arr
        .iter()
        .filter_map(|img| {
            let url = str_field(img, "url")?;
            Some((img["width"].as_u64().unwrap_or(0), url))
        })
        .collect();
    candidates.sort_by_key(|(w, _)| *w);
    candidates
        .iter()
        .find(|(w, _)| *w >= min)
        .or_else(|| candidates.last())
        .map(|(_, u)| u.clone())
}

/// Spotify playlist descriptions are HTML-escaped and may contain `<a>` tags.
pub(crate) fn plain_text_description(input: &str) -> String {
    let mut no_tags = String::with_capacity(input.len());
    let mut in_tag = false;
    for c in input.chars() {
        match c {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => no_tags.push(c),
            _ => {}
        }
    }
    no_tags
        .replace("&quot;", "\"")
        .replace("&#x27;", "'")
        .replace("&#39;", "'")
        .replace("&#x2F;", "/")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&amp;", "&")
}

/// Parses one `/items` entry. Returns `None` for `item: null` (removed / unavailable content).
pub(crate) fn parse_playlist_entry(entry: &Value) -> Option<RawTrack> {
    // Feb 2026: `track` → `item` (keep `track` as a fallback for older payloads).
    let item = match &entry["item"] {
        Value::Null => &entry["track"],
        v => v,
    };
    if !item.is_object() {
        return None;
    }
    let is_local = entry["is_local"].as_bool().unwrap_or(false) || item["is_local"].as_bool().unwrap_or(false);
    let kind = item["type"].as_str().unwrap_or("track");
    let id = str_field(item, "id").filter(|id| valid_id(id));
    let resource_id = match (&id, str_field(item, "uri")) {
        (Some(id), _) => id.clone(),
        (None, Some(uri)) if is_local => uri,
        _ => return None,
    };
    let source_url = match id {
        Some(ref id) => format!("https://open.spotify.com/{}/{id}", if kind == "episode" { "episode" } else { "track" }),
        None => String::new(),
    };
    let (artist, album, artwork) = if kind == "episode" {
        let show = &item["show"];
        (
            str_field(show, "name").unwrap_or_default(),
            None,
            pick_image(&item["images"], 200).or_else(|| pick_image(&show["images"], 200)),
        )
    } else {
        let artists = item["artists"]
            .as_array()
            .map(|a| a.iter().filter_map(|x| str_field(x, "name")).collect::<Vec<_>>().join(", "))
            .unwrap_or_default();
        (
            artists,
            str_field(&item["album"], "name"),
            pick_image(&item["album"]["images"], 200),
        )
    };
    let availability = if is_local {
        TrackAvailability::Unavailable
    } else if item["is_playable"].as_bool() == Some(false) {
        TrackAvailability::RegionRestricted
    } else {
        TrackAvailability::Available
    };
    Some(RawTrack {
        resource_id,
        source_url,
        title: str_field(item, "name").unwrap_or_default(),
        artist,
        album,
        artwork_url: artwork.filter(|u| is_allowed_cdn(u, ARTWORK_HOSTS)),
        duration_ms: item["duration_ms"].as_u64().filter(|d| *d > 0),
        availability,
    })
}

impl SpotifyProvider {
    pub fn new(tokens: Arc<dyn SpotifyTokenSource>) -> Self {
        Self { tokens }
    }

    fn token(&self, force: bool) -> ImportResult<String> {
        self.tokens.access_token(force)?.ok_or_else(|| {
            err(ImportErrorCode::AuthRequired, "Sign in with Spotify to import Spotify playlists.")
        })
    }

    /// GET with one transparent token refresh on 401.
    fn get(&self, ctx: &ImportContext<'_>, url: &str) -> ImportResult<(u16, Vec<u8>)> {
        let mut token = self.token(false)?;
        for attempt in 0..2 {
            let req = HttpRequest::get(url).header("Authorization", format!("Bearer {token}"));
            let resp = ctx.http.execute(req, API_HOSTS, ctx.cancel)?;
            if resp.status == 401 && attempt == 0 {
                token = self.token(true)?;
                continue;
            }
            if resp.status == 401 {
                return Err(err(
                    ImportErrorCode::AuthExpired,
                    "Spotify sign-in expired or was revoked. Sign in again.",
                ));
            }
            return Ok((resp.status, resp.body));
        }
        unreachable!("loop returns on the second attempt")
    }
}

impl MusicProvider for SpotifyProvider {
    fn kind(&self) -> ProviderKind {
        ProviderKind::Spotify
    }

    fn can_handle(&self, url: &ParsedUrl) -> bool {
        url.host_is(WEB_HOSTS)
    }

    fn extract_resource_id(&self, url: &ParsedUrl) -> ImportResult<ResourceRef> {
        parse_resource(url)
    }

    fn validate_access(&self) -> ProviderAccess {
        let s = self.tokens.summary();
        if !s.client_configured {
            ProviderAccess::with(
                AccessState::NotConfigured,
                "Spotify sign-in isn't configured in this build.",
            )
        } else if s.authenticating {
            ProviderAccess::with(AccessState::NeedsSignIn, "Finish signing in to Spotify in your browser.")
        } else if !s.connected {
            ProviderAccess::with(AccessState::NeedsSignIn, "Sign in with Spotify to import Spotify playlists.")
        } else if !s.has_playlist_scope {
            ProviderAccess::with(
                AccessState::NeedsReconsent,
                "Sign in with Spotify again to allow playlist access.",
            )
        } else {
            ProviderAccess::ready()
        }
    }

    fn get_capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            provider: ProviderKind::Spotify,
            import_public_playlists: true,
            import_private_playlists: true,
            requires_user_sign_in: true,
            max_tracks_per_import: MAX_TRACKS_PER_IMPORT,
            open_in_provider: true,
            in_app_playback: false,
            limitations: vec![
                "spotify_sign_in".into(),
                "spotify_visible_playlists_only".into(),
                "spotify_allowlist".into(),
                "spotify_no_editorial".into(),
                "no_in_app_playback".into(),
            ],
        }
    }

    fn fetch_playlist_metadata(&self, ctx: &ImportContext<'_>, res: &ResourceRef) -> ImportResult<PlaylistMetadata> {
        let (status, body) = self.get(
            ctx,
            &format!("{API_BASE}/playlists/{}?market=from_token&additional_types=track%2Cepisode", res.id),
        )?;
        match status {
            200 => {}
            403 => return Err(forbidden(&body, false)),
            404 => {
                return Err(err(
                    ImportErrorCode::NotFound,
                    "Spotify couldn't find this playlist. It may be private, deleted, or a Spotify-made editorial/algorithmic playlist, which Spotify no longer shares with third-party apps.",
                ))
            }
            s => return Err(unexpected_status(ProviderKind::Spotify, s)),
        }
        let v = parse_json(&body, ProviderKind::Spotify)?;
        let total = v["items"]["total"]
            .as_u64()
            .or_else(|| v["tracks"]["total"].as_u64())
            .map(|n| n as u32);
        Ok(PlaylistMetadata {
            resource_id: res.id.clone(),
            title: str_field(&v, "name").unwrap_or_default(),
            description: str_field(&v, "description").map(|d| plain_text_description(&d)),
            artwork_url: pick_image(&v["images"], 300),
            owner: str_field(&v["owner"], "display_name").or_else(|| str_field(&v["owner"], "id")),
            source_url: res.canonical_url.clone(),
            reported_total: total,
        })
    }

    fn fetch_playlist_tracks(
        &self,
        ctx: &ImportContext<'_>,
        res: &ResourceRef,
        meta: &PlaylistMetadata,
    ) -> ImportResult<TrackFetchResult> {
        let mut out = TrackFetchResult::default();
        let mut next = Some(format!(
            "{API_BASE}/playlists/{}/items?limit=100&offset=0&market=from_token&additional_types=track%2Cepisode",
            res.id
        ));
        let mut seen_entries: u32 = 0;
        while let Some(url) = next.take() {
            ctx.cancel.check()?;
            let (status, body) = self.get(ctx, &url)?;
            match status {
                200 => {}
                403 => return Err(forbidden(&body, true)),
                404 => return Err(err(ImportErrorCode::NotFound, "Spotify couldn't find this playlist's tracks.")),
                s => return Err(unexpected_status(ProviderKind::Spotify, s)),
            }
            let v = parse_json(&body, ProviderKind::Spotify)?;
            let total = v["total"].as_u64().map(|n| n as u32).or(meta.reported_total);
            for entry in v["items"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
                if out.tracks.len() as u32 >= MAX_TRACKS_PER_IMPORT {
                    out.truncated = true;
                    break;
                }
                seen_entries += 1;
                match parse_playlist_entry(entry) {
                    Some(t) => out.tracks.push(t),
                    None => out.skipped_without_id += 1,
                }
            }
            (ctx.progress)(ImportPhase::Tracks, seen_entries, total);
            if out.truncated {
                break;
            }
            // `next` is a full URL; ApiClient re-validates it against the allowlist.
            next = str_field(&v, "next");
        }
        Ok(out)
    }

    fn list_account_playlists(&self, ctx: &ImportContext<'_>) -> ImportResult<Vec<AccountPlaylist>> {
        let mut out = Vec::new();
        let mut next = Some(format!("{API_BASE}/me/playlists?limit=50&offset=0"));
        while let Some(url) = next.take() {
            ctx.cancel.check()?;
            let (status, body) = self.get(ctx, &url)?;
            match status {
                200 => {}
                403 => return Err(forbidden(&body, false)),
                s => return Err(unexpected_status(ProviderKind::Spotify, s)),
            }
            let v = parse_json(&body, ProviderKind::Spotify)?;
            let page = v["items"].as_array().map(Vec::as_slice).unwrap_or(&[]);
            out.extend(page.iter().filter_map(parse_account_playlist));
            if out.len() >= MAX_ACCOUNT_PLAYLISTS {
                out.truncate(MAX_ACCOUNT_PLAYLISTS);
                break;
            }
            next = str_field(&v, "next");
        }
        Ok(out)
    }

    fn artwork_hosts(&self) -> &'static [&'static str] {
        ARTWORK_HOSTS
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::music_import::http::testing::*;
    use crate::services::music_import::http::CancelToken;
    use crate::services::music_import::url::parse_url;
    use std::sync::Mutex;

    struct FakeTokens {
        summary: SpotifyAccessSummary,
        tokens: Mutex<Vec<Option<String>>>,
        refreshes: Mutex<u32>,
    }

    impl SpotifyTokenSource for FakeTokens {
        fn summary(&self) -> SpotifyAccessSummary {
            self.summary.clone()
        }
        fn access_token(&self, force: bool) -> ImportResult<Option<String>> {
            if force {
                *self.refreshes.lock().unwrap() += 1;
            }
            let mut t = self.tokens.lock().unwrap();
            Ok(if t.len() > 1 { t.remove(0) } else { t[0].clone() })
        }
    }

    fn connected(tokens: Vec<Option<&str>>) -> Arc<FakeTokens> {
        Arc::new(FakeTokens {
            summary: SpotifyAccessSummary {
                client_configured: true,
                connected: true,
                has_playlist_scope: true,
                authenticating: false,
            },
            tokens: Mutex::new(tokens.into_iter().map(|t| t.map(str::to_string)).collect()),
            refreshes: Mutex::new(0),
        })
    }

    fn extract(url: &str) -> ImportResult<ResourceRef> {
        SpotifyProvider::new(connected(vec![Some("t")])).extract_resource_id(&parse_url(url).unwrap())
    }

    const PID: &str = "37i9dQZF1DXcBWIGoYBM5M";

    #[test]
    fn detects_spotify_urls_and_uris() {
        for url in [
            format!("https://open.spotify.com/playlist/{PID}?si=abc"),
            format!("https://open.spotify.com/intl-vi/playlist/{PID}"),
            format!("https://open.spotify.com/embed/playlist/{PID}"),
            spotify_uri_to_url(&format!("spotify:playlist:{PID}")).unwrap(),
        ] {
            let r = extract(&url).unwrap();
            assert_eq!(r.kind, ResourceKind::Playlist, "{url}");
            assert_eq!(r.id, PID);
            assert_eq!(r.canonical_url, format!("https://open.spotify.com/playlist/{PID}"));
        }
        assert_eq!(extract(&format!("https://open.spotify.com/track/{PID}")).unwrap().kind, ResourceKind::Track);
        assert_eq!(extract(&format!("https://open.spotify.com/album/{PID}")).unwrap().kind, ResourceKind::Album);
        assert_eq!(extract("https://open.spotify.com/user/someone").unwrap().kind, ResourceKind::Profile);
        assert_eq!(extract("https://open.spotify.com/playlist/short").unwrap_err().code, ImportErrorCode::InvalidUrl);
        assert_eq!(extract("https://spotify.link/AbCdEf").unwrap_err().code, ImportErrorCode::UnsupportedUrl);
        assert_eq!(spotify_uri_to_url("spotify:playlist"), None);
    }

    #[test]
    fn finds_song_lists_in_pasted_text() {
        const B: &str = "4iV5W9uYEdYUVa79Axb7Rh";
        let ids = |s: &str| parse_track_list(s).map(|l| l.into_iter().map(|t| t.id).collect::<Vec<_>>());
        let song = |id: &str| format!("https://open.spotify.com/track/{id}?si=abc");
        assert_eq!(ids(&format!("{}\r\n{}", song(PID), song(B))).unwrap(), [PID, B]);
        assert_eq!(ids(&format!("spotify:track:{PID} spotify:episode:{B}")).unwrap(), [PID, B]);
        // Local files and foreign links are passed over.
        let mixed = format!("{} https://open.spotify.com/local/a/b/c/1 https://example.com/track/{B} {}", song(PID), song(B));
        assert_eq!(ids(&mixed).unwrap().len(), 2);
        // One song, one song twice, or a playlist link: not a list.
        assert_eq!(ids(&song(PID)), None);
        assert_eq!(ids(&format!("{} {}", song(PID), song(PID))), None);
        assert_eq!(ids(&format!("https://open.spotify.com/playlist/{PID} {} {}", song(PID), song(B))), None);

        let list = |a: &str, b: &str| track_list_id(&parse_track_list(&format!("{} {}", song(a), song(b))).unwrap());
        assert_eq!(list(PID, B), list(PID, B));
        assert_ne!(list(PID, B), list(B, PID));
        assert!(is_track_list_id(&list(PID, B)) && !is_track_list_id(PID));
    }

    #[test]
    fn long_song_lists_are_cut_at_the_limit() {
        let tracks: Vec<ResourceRef> = (0..=MAX_LISTED_TRACKS)
            .map(|i| extract(&format!("https://open.spotify.com/track/{i:022}")).unwrap())
            .collect();
        let t = MockTransport::new(
            (0..MAX_LISTED_TRACKS).map(|_| ("/oembed?", json(200, r#"{"title":"S"}"#))).collect(),
        );
        let (c, _) = client(t.clone());
        let cancel = CancelToken::new();
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let out = fetch_listed_tracks(&ctx, &tracks).unwrap();
        assert_eq!((out.tracks.len(), out.truncated), (MAX_LISTED_TRACKS, true));
        assert_eq!(t.urls().len(), MAX_LISTED_TRACKS);
    }

    #[test]
    fn access_states_follow_the_session() {
        let mut s = SpotifyAccessSummary::default();
        let make = |s: &SpotifyAccessSummary| {
            SpotifyProvider::new(Arc::new(FakeTokens {
                summary: s.clone(),
                tokens: Mutex::new(vec![None]),
                refreshes: Mutex::new(0),
            }))
            .validate_access()
            .state
        };
        assert_eq!(make(&s), AccessState::NotConfigured);
        s.client_configured = true;
        assert_eq!(make(&s), AccessState::NeedsSignIn);
        s.connected = true;
        assert_eq!(make(&s), AccessState::NeedsReconsent);
        s.has_playlist_scope = true;
        assert_eq!(make(&s), AccessState::Ready);
    }

    #[test]
    fn parses_items_and_legacy_track_fields() {
        let entry: Value = serde_json::from_str(&format!(
            r#"{{"is_local":false,"item":{{"type":"track","id":"{PID}","name":"Song","duration_ms":201000,
                "artists":[{{"name":"A"}},{{"name":"B"}}],
                "album":{{"name":"Album","images":[{{"url":"https://i.scdn.co/image/big","width":640}},{{"url":"https://i.scdn.co/image/mid","width":300}},{{"url":"https://i.scdn.co/image/small","width":64}}]}}}}}}"#
        ))
        .unwrap();
        let t = parse_playlist_entry(&entry).unwrap();
        assert_eq!(t.artist, "A, B");
        assert_eq!(t.album.as_deref(), Some("Album"));
        assert_eq!(t.artwork_url.as_deref(), Some("https://i.scdn.co/image/mid"));
        assert_eq!(t.source_url, format!("https://open.spotify.com/track/{PID}"));

        let legacy: Value = serde_json::from_str(&format!(
            r#"{{"track":{{"type":"episode","id":"{PID}","name":"Ep","duration_ms":1000,"is_playable":false,
                "show":{{"name":"Podcast"}},"images":[{{"url":"https://evil.example.com/x.jpg","width":640}}]}}}}"#
        ))
        .unwrap();
        let e = parse_playlist_entry(&legacy).unwrap();
        assert_eq!(e.artist, "Podcast");
        assert_eq!(e.availability, TrackAvailability::RegionRestricted);
        assert_eq!(e.artwork_url, None, "non-Spotify CDN artwork must be dropped");
        assert_eq!(e.source_url, format!("https://open.spotify.com/episode/{PID}"));

        let local: Value = serde_json::from_str(
            r#"{"is_local":true,"item":{"type":"track","id":null,"uri":"spotify:local:a:b:c:180","name":"Local"}}"#,
        )
        .unwrap();
        assert_eq!(parse_playlist_entry(&local).unwrap().availability, TrackAvailability::Unavailable);
        assert!(parse_playlist_entry(&serde_json::json!({"item": null})).is_none());
    }

    #[test]
    fn description_is_plain_text() {
        assert_eq!(
            plain_text_description(r#"Rock &amp; roll &#x27;n&#x27; <a href="spotify:x">more</a>"#),
            "Rock & roll 'n' more"
        );
    }

    fn entry(id: &str) -> String {
        format!(r#"{{"item":{{"type":"track","id":"{id}","name":"N{id}","duration_ms":1000,"artists":[{{"name":"A"}}],"album":{{"name":"Al","images":[]}}}}}}"#)
    }

    #[test]
    fn paginates_with_next_refreshes_on_401_and_counts_null_items() {
        let a = "a".repeat(22);
        let b = "b".repeat(22);
        let page1 = format!(
            r#"{{"total":3,"next":"https://api.spotify.com/v1/playlists/{PID}/items?offset=100&limit=100","items":[{},{{"item":null}}]}}"#,
            entry(&a)
        );
        let page2 = format!(r#"{{"total":3,"next":null,"items":[{}]}}"#, entry(&b));
        let t = MockTransport::new(vec![
            (&format!("/playlists/{PID}?"), json(200, r#"{"name":"Mine","owner":{"display_name":"Me"},"items":{"total":3},"images":[]}"#)),
            ("offset=0", json(401, r#"{"error":{"status":401,"message":"The access token expired"}}"#)),
            ("offset=0", json(200, &page1)),
            ("offset=100", json(200, &page2)),
        ]);
        let tokens = connected(vec![Some("old"), Some("old"), Some("new")]);
        let p = SpotifyProvider::new(tokens.clone());
        let (c, _) = client(t.clone());
        let cancel = CancelToken::new();
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let res = extract(&format!("https://open.spotify.com/playlist/{PID}")).unwrap();
        let meta = p.fetch_playlist_metadata(&ctx, &res).unwrap();
        assert_eq!(meta.owner.as_deref(), Some("Me"));
        assert_eq!(meta.reported_total, Some(3));
        let out = p.fetch_playlist_tracks(&ctx, &res, &meta).unwrap();
        assert_eq!(out.tracks.len(), 2);
        assert_eq!(out.skipped_without_id, 1);
        assert_eq!(*tokens.refreshes.lock().unwrap(), 1);
        let seen = t.seen.lock().unwrap();
        let auth = |i: usize| seen[i].headers.iter().find(|(k, _)| k == "Authorization").unwrap().1.clone();
        assert_eq!(auth(1), "Bearer old");
        assert_eq!(auth(2), "Bearer new");
    }

    #[test]
    fn lists_the_users_playlists_without_the_ones_made_by_spotify() {
        let entry = |id: &str, owner: &str| {
            format!(
                r#"{{"id":"{id}","name":"P{owner}","owner":{{"id":"{owner}","display_name":"{owner}"}},"images":[{{"url":"https://i.scdn.co/image/x","width":640}}],"items":{{"total":7}}}}"#
            )
        };
        let (a, b, c_id) = ("a".repeat(22), "b".repeat(22), "c".repeat(22));
        let page1 = format!(
            r#"{{"next":"https://api.spotify.com/v1/me/playlists?limit=50&offset=50","items":[{},{},null]}}"#,
            entry(&a, "me"),
            entry(&b, "spotify")
        );
        // An older response shape: `tracks` instead of `items`, no images.
        let page2 = format!(
            r#"{{"next":null,"items":[{{"id":"{c_id}","name":"Old","owner":{{"id":"friend"}},"images":null,"tracks":{{"total":3}}}}]}}"#
        );
        let t = MockTransport::new(vec![
            ("/me/playlists?limit=50&offset=0", json(200, &page1)),
            ("/me/playlists?limit=50&offset=50", json(200, &page2)),
        ]);
        let p = SpotifyProvider::new(connected(vec![Some("tok"), Some("tok")]));
        let (c, _) = client(t);
        let cancel = CancelToken::new();
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let list = p.list_account_playlists(&ctx).unwrap();
        assert_eq!(list.len(), 2);
        assert_eq!(list[0].title, "Pme");
        assert_eq!(list[0].total_tracks, Some(7));
        assert_eq!(list[0].source_url, format!("https://open.spotify.com/playlist/{a}"));
        assert_eq!(list[0].artwork_url.as_deref(), Some("https://i.scdn.co/image/x"));
        assert_eq!((list[1].owner.as_deref(), list[1].total_tracks), (Some("friend"), Some(3)));
        assert_eq!(list[1].artwork_url, None);
    }

    #[test]
    fn maps_forbidden_not_found_and_signed_out() {
        let cancel = CancelToken::new();
        let res = extract(&format!("https://open.spotify.com/playlist/{PID}")).unwrap();

        let t = MockTransport::new(vec![("/items?", json(403, r#"{"error":{"status":403,"message":"Forbidden"}}"#))]);
        let (c, _) = client(t);
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let e = SpotifyProvider::new(connected(vec![Some("t")]))
            .fetch_playlist_tracks(&ctx, &res, &PlaylistMetadata::default())
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::AccessDenied);
        assert!(e.message.contains("have to be public"));

        let t = MockTransport::new(vec![(
            "/playlists/",
            json(403, r#"{"error":{"status":403,"message":"User not registered in the Developer Dashboard"}}"#),
        )]);
        let (c, _) = client(t);
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let e = SpotifyProvider::new(connected(vec![Some("t")]))
            .fetch_playlist_metadata(&ctx, &res)
            .unwrap_err();
        assert!(e.message.contains("allowlist"));

        let t = MockTransport::new(vec![("/playlists/", json(404, "{}"))]);
        let (c, _) = client(t);
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let e = SpotifyProvider::new(connected(vec![Some("t")]))
            .fetch_playlist_metadata(&ctx, &res)
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::NotFound);

        let t = MockTransport::new(vec![]);
        let (c, _) = client(t.clone());
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let e = SpotifyProvider::new(connected(vec![None]))
            .fetch_playlist_metadata(&ctx, &res)
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::AuthRequired);
        assert!(t.urls().is_empty());
    }

    #[test]
    fn persistent_401_after_refresh_is_auth_expired() {
        let t = MockTransport::new(vec![("/playlists/", json(401, "{}")), ("/playlists/", json(401, "{}"))]);
        let (c, _) = client(t);
        let cancel = CancelToken::new();
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let res = extract(&format!("https://open.spotify.com/playlist/{PID}")).unwrap();
        let e = SpotifyProvider::new(connected(vec![Some("a")]))
            .fetch_playlist_metadata(&ctx, &res)
            .unwrap_err();
        assert_eq!(e.code, ImportErrorCode::AuthExpired);
    }
}
