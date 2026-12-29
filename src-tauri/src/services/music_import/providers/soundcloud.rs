//! SoundCloud playlists ("sets") via the official API (`/resolve`, `/playlists/{urn}/tracks`).
//!
//! SoundCloud treats every client as confidential: both the Client Credentials grant and the
//! Authorization Code + PKCE exchange require the client secret. A secret cannot be protected
//! inside a distributed desktop binary, so this build never ships one. Import works when the
//! user supplies credentials of *their own* SoundCloud app (stored DPAPI-encrypted); a
//! developer-operated token service would be the path to zero-configuration access.

use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

use serde_json::Value;

use super::{parse_json, str_field, unexpected_status, ImportContext, MusicProvider, MAX_TRACKS_PER_IMPORT};
use crate::platform::winhttp::{base64_encode, form_encode, percent_encode};
use crate::services::music_import::credentials::ProviderCredentialManager;
use crate::services::music_import::error::{ImportError, ImportErrorCode, ImportResult};
use crate::services::music_import::http::HttpRequest;
use crate::services::music_import::model::{
    AccessState, ImportPhase, PlaylistMetadata, ProviderAccess, ProviderCapabilities, ProviderKind,
    RawTrack, ResourceKind, ResourceRef, TrackAvailability, TrackFetchResult,
};
use crate::services::music_import::url::{is_allowed_cdn, parse_url, ParsedUrl};

const WEB_HOSTS: &[&str] = &["soundcloud.com", "www.soundcloud.com", "m.soundcloud.com", "on.soundcloud.com"];
const API_HOSTS: &[&str] = &["api.soundcloud.com"];
const TOKEN_HOSTS: &[&str] = &["secure.soundcloud.com"];
const TOKEN_URL: &str = "https://secure.soundcloud.com/oauth/token";
const ARTWORK_HOSTS: &[&str] = &["sndcdn.com"];
const PAGE_SIZE: u32 = 200;

/// First path segments that are SoundCloud pages, not user permalinks.
const RESERVED: &[&str] = &[
    "discover", "stream", "search", "you", "upload", "charts", "pages", "settings", "messages",
    "notifications", "people", "tags", "popular", "terms-of-use", "jobs", "imprint", "mobile",
    "pro", "artists", "feed", "library", "signin", "logout", "connect", "home", "creators",
];
const PROFILE_TABS: &[&str] = &[
    "likes", "tracks", "albums", "reposts", "popular-tracks", "following", "followers", "comments",
    "spotlight", "sets",
];

#[derive(Debug, Clone)]
struct CachedToken {
    /// Credential fingerprint the token was issued for (client id).
    client_id: String,
    access_token: String,
    refresh_token: Option<String>,
    expires_at_ms: u64,
}

pub struct SoundcloudProvider {
    credentials: Arc<ProviderCredentialManager>,
    token: Mutex<Option<CachedToken>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn err(code: ImportErrorCode, msg: impl Into<String>) -> ImportError {
    ImportError::new(code, msg).for_provider(ProviderKind::Soundcloud)
}

fn valid_slug(s: &str) -> bool {
    !s.is_empty() && s.len() <= 255 && s.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

/// `-large.jpg` (100×100) → `-t500x500.jpg`, SoundCloud's documented artwork size variants.
fn upscale_artwork(url: &str) -> String {
    url.replacen("-large.", "-t500x500.", 1)
}

fn artwork(v: &Value) -> Option<String> {
    str_field(v, "artwork_url")
        .map(|u| upscale_artwork(&u))
        .filter(|u| is_allowed_cdn(u, ARTWORK_HOSTS))
}

fn permalink(v: &Value) -> Option<String> {
    let url = str_field(v, "permalink_url")?;
    let parsed = parse_url(&url).ok()?;
    (url.starts_with("https://") && parsed.host_is(&["soundcloud.com", "www.soundcloud.com"])).then_some(url)
}

pub(crate) fn parse_track(v: &Value) -> Option<RawTrack> {
    let resource_id = str_field(v, "urn").or_else(|| v["id"].as_u64().map(|id| format!("soundcloud:tracks:{id}")))?;
    let availability = match v["access"].as_str() {
        Some("playable") => TrackAvailability::Available,
        Some("preview") => TrackAvailability::Preview,
        Some("blocked") => TrackAvailability::Unavailable,
        _ if v["streamable"].as_bool() == Some(false) => TrackAvailability::Unavailable,
        _ => TrackAvailability::Available,
    };
    Some(RawTrack {
        source_url: permalink(v).unwrap_or_default(),
        resource_id,
        title: str_field(v, "title").unwrap_or_default(),
        artist: str_field(&v["user"], "username").unwrap_or_default(),
        album: None,
        artwork_url: artwork(v),
        duration_ms: v["duration"].as_u64().filter(|d| *d > 0),
        availability,
    })
}

impl SoundcloudProvider {
    pub fn new(credentials: Arc<ProviderCredentialManager>) -> Self {
        Self {
            credentials,
            token: Mutex::new(None),
        }
    }

    fn client(&self) -> ImportResult<(String, String)> {
        self.credentials.soundcloud_client().ok_or_else(|| {
            err(
                ImportErrorCode::NotConfigured,
                "SoundCloud requires app credentials with a client secret, which can't be shipped inside a desktop app. Add your own SoundCloud app credentials under Provider credentials.",
            )
        })
    }

    fn request_token(&self, ctx: &ImportContext<'_>, body: String, client: &(String, String)) -> ImportResult<CachedToken> {
        let basic = base64_encode(format!("{}:{}", client.0, client.1).as_bytes());
        let req = HttpRequest {
            method: "POST",
            url: TOKEN_URL.into(),
            headers: vec![
                ("Accept".into(), "application/json; charset=utf-8".into()),
                ("Content-Type".into(), "application/x-www-form-urlencoded".into()),
                ("Authorization".into(), format!("Basic {basic}")),
            ],
            body: Some(body.into_bytes()),
        };
        let resp = ctx.http.execute(req, TOKEN_HOSTS, ctx.cancel)?;
        match resp.status {
            200 => {}
            400 | 401 | 403 => {
                return Err(err(
                    ImportErrorCode::AuthExpired,
                    "SoundCloud rejected the app credentials. Check the Client ID and Client Secret.",
                ))
            }
            s => return Err(unexpected_status(ProviderKind::Soundcloud, s)),
        }
        let v = parse_json(&resp.body, ProviderKind::Soundcloud)?;
        let access_token = str_field(&v, "access_token")
            .ok_or_else(|| err(ImportErrorCode::Provider, "SoundCloud returned no access token"))?;
        Ok(CachedToken {
            client_id: client.0.clone(),
            access_token,
            refresh_token: str_field(&v, "refresh_token"),
            expires_at_ms: now_ms().saturating_add(v["expires_in"].as_u64().unwrap_or(3600) * 1000),
        })
    }

    /// Reuses the cached app token; refreshes it (single-use refresh tokens) or performs a new
    /// client_credentials grant only when needed — SoundCloud caps new grants per app and IP.
    fn access_token(&self, ctx: &ImportContext<'_>, force_new: bool) -> ImportResult<String> {
        let client = self.client()?;
        let cached = self.token.lock().ok().and_then(|g| g.clone());
        if let Some(tok) = cached.as_ref().filter(|t| t.client_id == client.0) {
            if !force_new && now_ms().saturating_add(60_000) < tok.expires_at_ms {
                return Ok(tok.access_token.clone());
            }
        }
        let refreshed = match cached
            .as_ref()
            .filter(|t| t.client_id == client.0)
            .and_then(|t| t.refresh_token.clone())
        {
            Some(rt) => self
                .request_token(
                    ctx,
                    form_encode(&[("grant_type", "refresh_token"), ("refresh_token", &rt)]),
                    &client,
                )
                .ok(),
            None => None,
        };
        let token = match refreshed {
            Some(t) => t,
            None => self.request_token(ctx, form_encode(&[("grant_type", "client_credentials")]), &client)?,
        };
        if let Ok(mut g) = self.token.lock() {
            *g = Some(token.clone());
        }
        Ok(token.access_token)
    }

    /// GET with `Authorization: OAuth …`, retrying once with a fresh token on 401.
    fn get(&self, ctx: &ImportContext<'_>, url: &str) -> ImportResult<(u16, Vec<u8>)> {
        let mut token = self.access_token(ctx, false)?;
        for attempt in 0..2 {
            let req = HttpRequest::get(url)
                .header("Accept", "application/json; charset=utf-8")
                .header("Authorization", format!("OAuth {token}"));
            let resp = ctx.http.execute(req, API_HOSTS, ctx.cancel)?;
            if resp.status == 401 && attempt == 0 {
                token = self.access_token(ctx, true)?;
                continue;
            }
            if resp.status == 401 {
                return Err(err(ImportErrorCode::AuthExpired, "SoundCloud rejected the app token."));
            }
            return Ok((resp.status, resp.body));
        }
        unreachable!("loop returns on the second attempt")
    }
}

impl MusicProvider for SoundcloudProvider {
    fn kind(&self) -> ProviderKind {
        ProviderKind::Soundcloud
    }

    fn can_handle(&self, url: &ParsedUrl) -> bool {
        url.host_is(WEB_HOSTS)
    }

    fn extract_resource_id(&self, url: &ParsedUrl) -> ImportResult<ResourceRef> {
        if url.host == "on.soundcloud.com" {
            return Err(err(
                ImportErrorCode::UnsupportedUrl,
                "SoundCloud short links can't be resolved without visiting them. Open the link and copy the full soundcloud.com address.",
            ));
        }
        let segs = url.segments();
        let unsupported = || err(ImportErrorCode::UnsupportedUrl, "This SoundCloud link doesn't point to a playlist");
        let Some(user) = segs.first() else {
            return Err(unsupported());
        };
        if user == "discover" && segs.get(1).map(String::as_str) == Some("sets") {
            // Personalised "system playlists" — generated per listener.
            return Ok(ResourceRef {
                provider: ProviderKind::Soundcloud,
                kind: ResourceKind::Mix,
                id: segs.join("/"),
                canonical_url: format!("https://soundcloud.com/{}", segs.join("/")),
                prefer_music_links: false,
            });
        }
        if RESERVED.contains(&user.as_str()) || segs.iter().any(|s| !valid_slug(s)) {
            return Err(unsupported());
        }
        let kind = match (segs.get(1).map(String::as_str), segs.len()) {
            (None, _) => ResourceKind::Profile,
            (Some("sets"), 2) => ResourceKind::Profile,
            (Some("sets"), 3) => ResourceKind::Playlist,
            (Some("sets"), 4) if segs[3].starts_with("s-") => ResourceKind::Playlist,
            (Some(tab), 2) if PROFILE_TABS.contains(&tab) => ResourceKind::Profile,
            (Some(_), 2) => ResourceKind::Track,
            (Some(_), 3) if segs[2].starts_with("s-") => ResourceKind::Track,
            _ => return Err(unsupported()),
        };
        let id = segs.join("/");
        Ok(ResourceRef {
            provider: ProviderKind::Soundcloud,
            kind,
            canonical_url: format!("https://soundcloud.com/{id}"),
            id,
            prefer_music_links: false,
        })
    }

    fn search_track_artwork(&self, ctx: &ImportContext<'_>, query: &str) -> ImportResult<Vec<String>> {
        if self.credentials.soundcloud_client().is_none() {
            return Ok(Vec::new());
        }
        let url = format!("https://api.soundcloud.com/tracks?limit=10&q={}", percent_encode(query));
        let (status, body) = self.get(ctx, &url)?;
        if status != 200 {
            return Err(unexpected_status(ProviderKind::Soundcloud, status));
        }
        let v = parse_json(&body, ProviderKind::Soundcloud)?;
        // A plain array, or `{ collection }` when the API paginates.
        let items = v.as_array().or_else(|| v["collection"].as_array());
        Ok(items.map(|tracks| tracks.iter().filter_map(artwork).collect()).unwrap_or_default())
    }

    fn validate_access(&self) -> ProviderAccess {
        if self.credentials.soundcloud_client().is_some() {
            ProviderAccess::ready()
        } else {
            ProviderAccess::with(
                AccessState::NotConfigured,
                "SoundCloud needs app credentials with a client secret. Add your own under Provider credentials.",
            )
        }
    }

    fn get_capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            provider: ProviderKind::Soundcloud,
            import_public_playlists: true,
            import_private_playlists: false,
            requires_user_sign_in: false,
            max_tracks_per_import: MAX_TRACKS_PER_IMPORT,
            open_in_provider: true,
            in_app_playback: false,
            limitations: vec![
                "soundcloud_app_credentials".into(),
                "soundcloud_public_sets_only".into(),
                "no_in_app_playback".into(),
            ],
        }
    }

    fn fetch_playlist_metadata(&self, ctx: &ImportContext<'_>, res: &ResourceRef) -> ImportResult<PlaylistMetadata> {
        (ctx.progress)(ImportPhase::Resolving, 0, None);
        let (status, body) = self.get(
            ctx,
            &format!(
                "https://api.soundcloud.com/resolve?url={}",
                percent_encode(&res.canonical_url)
            ),
        )?;
        match status {
            200 => {}
            403 => return Err(err(ImportErrorCode::AccessDenied, "SoundCloud doesn't allow access to this playlist.")),
            404 => {
                return Err(err(
                    ImportErrorCode::NotFound,
                    "SoundCloud couldn't find this playlist. It may be private or deleted.",
                ))
            }
            s => return Err(unexpected_status(ProviderKind::Soundcloud, s)),
        }
        let v = parse_json(&body, ProviderKind::Soundcloud)?;
        if v["kind"].as_str() != Some("playlist") {
            return Err(err(ImportErrorCode::UnsupportedResource, "This SoundCloud link isn't a playlist."));
        }
        let resource_id = str_field(&v, "urn")
            .or_else(|| v["id"].as_u64().map(|id| format!("soundcloud:playlists:{id}")))
            .ok_or_else(|| err(ImportErrorCode::Provider, "SoundCloud returned a playlist without an id"))?;
        Ok(PlaylistMetadata {
            resource_id,
            title: str_field(&v, "title").unwrap_or_default(),
            description: str_field(&v, "description"),
            artwork_url: artwork(&v),
            owner: str_field(&v["user"], "username"),
            source_url: permalink(&v).unwrap_or_else(|| res.canonical_url.clone()),
            reported_total: v["track_count"].as_u64().map(|n| n as u32),
        })
    }

    fn fetch_playlist_tracks(
        &self,
        ctx: &ImportContext<'_>,
        res: &ResourceRef,
        meta: &PlaylistMetadata,
    ) -> ImportResult<TrackFetchResult> {
        let mut out = TrackFetchResult::default();
        let secret = res.id.rsplit('/').next().filter(|s| s.starts_with("s-"));
        let mut url = format!(
            "https://api.soundcloud.com/playlists/{}/tracks?linked_partitioning=true&limit={PAGE_SIZE}&access=playable%2Cpreview%2Cblocked",
            percent_encode(&meta.resource_id)
        );
        if let Some(s) = secret {
            url.push_str("&secret_token=");
            url.push_str(&percent_encode(s));
        }
        let mut next = Some(url);
        while let Some(url) = next.take() {
            ctx.cancel.check()?;
            let (status, body) = self.get(ctx, &url)?;
            match status {
                200 => {}
                403 => return Err(err(ImportErrorCode::AccessDenied, "SoundCloud doesn't allow access to this playlist's tracks.")),
                404 => return Err(err(ImportErrorCode::NotFound, "SoundCloud couldn't find this playlist's tracks.")),
                s => return Err(unexpected_status(ProviderKind::Soundcloud, s)),
            }
            let v = parse_json(&body, ProviderKind::Soundcloud)?;
            for item in v["collection"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
                if out.tracks.len() as u32 >= MAX_TRACKS_PER_IMPORT {
                    out.truncated = true;
                    break;
                }
                match parse_track(item) {
                    Some(t) => out.tracks.push(t),
                    None => out.skipped_without_id += 1,
                }
            }
            (ctx.progress)(
                ImportPhase::Tracks,
                out.tracks.len() as u32 + out.skipped_without_id,
                meta.reported_total,
            );
            if out.truncated {
                break;
            }
            next = str_field(&v, "next_href");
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
    use crate::services::music_import::credentials::StoredCredentials;
    use crate::services::music_import::http::testing::*;
    use crate::services::music_import::http::CancelToken;

    fn provider(configured: bool) -> SoundcloudProvider {
        let creds = if configured {
            StoredCredentials {
                soundcloud_client_id: Some("abcdefghijklmnop1234".into()),
                soundcloud_client_secret: Some("sc_secret_value_0123456789".into()),
                ..StoredCredentials::default()
            }
        } else {
            StoredCredentials::default()
        };
        SoundcloudProvider::new(Arc::new(ProviderCredentialManager::in_memory(creds, None)))
    }

    fn extract(url: &str) -> ImportResult<ResourceRef> {
        provider(true).extract_resource_id(&parse_url(url).unwrap())
    }

    #[test]
    fn classifies_soundcloud_urls() {
        let r = extract("https://soundcloud.com/artist-name/sets/my-set?si=1&utm_source=x").unwrap();
        assert_eq!(r.kind, ResourceKind::Playlist);
        assert_eq!(r.canonical_url, "https://soundcloud.com/artist-name/sets/my-set");
        assert_eq!(extract("https://m.soundcloud.com/a/sets/b/s-SeCrEt").unwrap().kind, ResourceKind::Playlist);
        assert_eq!(extract("https://soundcloud.com/a/track-name").unwrap().kind, ResourceKind::Track);
        assert_eq!(extract("https://soundcloud.com/a/track-name/s-abc").unwrap().kind, ResourceKind::Track);
        assert_eq!(extract("https://soundcloud.com/a").unwrap().kind, ResourceKind::Profile);
        assert_eq!(extract("https://soundcloud.com/a/likes").unwrap().kind, ResourceKind::Profile);
        assert_eq!(extract("https://soundcloud.com/a/sets").unwrap().kind, ResourceKind::Profile);
        assert_eq!(extract("https://soundcloud.com/discover/sets/weekly::me").unwrap().kind, ResourceKind::Mix);
        assert_eq!(extract("https://soundcloud.com/search?q=x").unwrap_err().code, ImportErrorCode::UnsupportedUrl);
        assert_eq!(extract("https://on.soundcloud.com/AbCd").unwrap_err().code, ImportErrorCode::UnsupportedUrl);
        assert_eq!(extract("https://soundcloud.com/a/b/c/d/e").unwrap_err().code, ImportErrorCode::UnsupportedUrl);
    }

    #[test]
    fn not_configured_without_user_credentials() {
        let p = provider(false);
        assert_eq!(p.validate_access().state, AccessState::NotConfigured);
        let t = MockTransport::new(vec![]);
        let (c, _) = client(t.clone());
        let cancel = CancelToken::new();
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let res = extract("https://soundcloud.com/a/sets/b").unwrap();
        assert_eq!(p.fetch_playlist_metadata(&ctx, &res).unwrap_err().code, ImportErrorCode::NotConfigured);
        assert!(t.urls().is_empty());
    }

    #[test]
    fn resolves_via_redirect_paginates_and_maps_access_levels() {
        let token = r#"{"access_token":"APP_TOKEN","refresh_token":"R1","expires_in":3599}"#;
        let playlist = r#"{"kind":"playlist","urn":"soundcloud:playlists:42","title":"Set","track_count":3,
            "user":{"username":"DJ"},"artwork_url":"https://i1.sndcdn.com/artworks-x-large.jpg",
            "permalink_url":"https://soundcloud.com/a/sets/b"}"#;
        let page1 = r#"{"collection":[
            {"urn":"soundcloud:tracks:1","title":"One","duration":1000,"access":"playable","user":{"username":"DJ"},"permalink_url":"https://soundcloud.com/a/one"},
            {"urn":"soundcloud:tracks:2","title":"Two","duration":2000,"access":"preview","user":{"username":"DJ"},"permalink_url":"https://evil.example.com/two"}
        ],"next_href":"https://api.soundcloud.com/playlists/soundcloud:playlists:42/tracks?cursor=abc"}"#;
        let page2 = r#"{"collection":[{"id":3,"title":"Three","access":"blocked","user":{"username":"X"}}]}"#;
        let t = MockTransport::new(vec![
            ("/oauth/token", json(200, token)),
            ("/resolve?", redirect("https://api.soundcloud.com/playlists/soundcloud:playlists:42")),
            ("/playlists/soundcloud:playlists:42", json(200, playlist)),
            ("cursor=abc", json(200, page2)),
            ("/tracks?linked_partitioning=true", json(200, page1)),
        ]);
        let (c, _) = client(t.clone());
        let cancel = CancelToken::new();
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let p = provider(true);
        let res = extract("https://soundcloud.com/a/sets/b").unwrap();
        let meta = p.fetch_playlist_metadata(&ctx, &res).unwrap();
        assert_eq!(meta.resource_id, "soundcloud:playlists:42");
        assert_eq!(meta.artwork_url.as_deref(), Some("https://i1.sndcdn.com/artworks-x-t500x500.jpg"));
        let out = p.fetch_playlist_tracks(&ctx, &res, &meta).unwrap();
        let avail: Vec<_> = out.tracks.iter().map(|t| t.availability).collect();
        assert_eq!(avail, vec![TrackAvailability::Available, TrackAvailability::Preview, TrackAvailability::Unavailable]);
        assert_eq!(out.tracks[1].source_url, "", "off-site permalinks are dropped");
        assert_eq!(out.tracks[2].resource_id, "soundcloud:tracks:3");

        let seen = t.seen.lock().unwrap();
        // Token request: Basic auth, secret never in the body or URL.
        let tok = &seen[0];
        assert_eq!(tok.url, TOKEN_URL);
        assert!(tok.headers.iter().any(|(k, v)| k == "Authorization" && v.starts_with("Basic ")));
        assert!(!String::from_utf8_lossy(tok.body.as_deref().unwrap()).contains("sc_secret"));
        assert!(seen[1..].iter().all(|r| r.headers.iter().any(|(k, v)| k == "Authorization" && v == "OAuth APP_TOKEN")));
        // Only one token grant for the whole import.
        assert_eq!(seen.iter().filter(|r| r.url == TOKEN_URL).count(), 1);
    }

    #[test]
    fn invalid_credentials_and_non_playlist_resolution() {
        let cancel = CancelToken::new();
        let res = extract("https://soundcloud.com/a/sets/b").unwrap();

        let t = MockTransport::new(vec![("/oauth/token", json(401, r#"{"error":"invalid_client"}"#))]);
        let (c, _) = client(t);
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        assert_eq!(provider(true).fetch_playlist_metadata(&ctx, &res).unwrap_err().code, ImportErrorCode::AuthExpired);

        let t = MockTransport::new(vec![
            ("/oauth/token", json(200, r#"{"access_token":"T","expires_in":3600}"#)),
            ("/resolve?", json(200, r#"{"kind":"track","urn":"soundcloud:tracks:1"}"#)),
        ]);
        let (c, _) = client(t);
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        assert_eq!(
            provider(true).fetch_playlist_metadata(&ctx, &res).unwrap_err().code,
            ImportErrorCode::UnsupportedResource
        );
    }
}
