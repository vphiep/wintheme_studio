//! YouTube / YouTube Music via the official YouTube Data API v3 (`playlists`, `playlistItems`,
//! `videos`). No page scraping. Requires an API key (see `credentials.rs`).

use std::collections::HashMap;
use std::sync::Arc;

use serde_json::Value;

use super::{parse_json, str_field, unexpected_status, ImportContext, MusicProvider, MAX_TRACKS_PER_IMPORT};
use crate::platform::winhttp::percent_encode;
use crate::services::music_import::credentials::ProviderCredentialManager;
use crate::services::music_import::error::{ImportError, ImportErrorCode, ImportResult};
use crate::services::music_import::http::HttpRequest;
use crate::services::music_import::model::{
    AccessState, ImportPhase, PlaylistMetadata, ProviderAccess, ProviderCapabilities, ProviderKind,
    RawTrack, ResourceKind, ResourceRef, TrackAvailability, TrackFetchResult,
};
use crate::services::music_import::url::ParsedUrl;

const WEB_HOSTS: &[&str] = &[
    "youtube.com",
    "www.youtube.com",
    "m.youtube.com",
    "music.youtube.com",
    "youtu.be",
];
const API_HOSTS: &[&str] = &["www.googleapis.com"];
const API_BASE: &str = "https://www.googleapis.com/youtube/v3";
const ARTWORK_HOSTS: &[&str] = &["ytimg.com", "ggpht.com", "googleusercontent.com"];
const PAGE_SIZE: u32 = 50;

pub struct YoutubeProvider {
    credentials: Arc<ProviderCredentialManager>,
}

impl YoutubeProvider {
    pub fn new(credentials: Arc<ProviderCredentialManager>) -> Self {
        Self { credentials }
    }

    fn key(&self) -> ImportResult<String> {
        self.credentials.youtube_api_key().ok_or_else(|| {
            ImportError::new(
                ImportErrorCode::NotConfigured,
                "YouTube import needs a YouTube Data API key, and this build doesn't include one.",
            )
            .for_provider(ProviderKind::Youtube)
        })
    }

    fn get(&self, ctx: &ImportContext<'_>, url: String) -> ImportResult<Value> {
        let resp = ctx.http.execute(HttpRequest::get(url), API_HOSTS, ctx.cancel)?;
        if resp.status == 200 {
            return parse_json(&resp.body, ProviderKind::Youtube);
        }
        Err(map_api_error(resp.status, &resp.body))
    }
}

fn valid_id(id: &str) -> bool {
    (2..=128).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn unsupported(msg: &str) -> ImportError {
    ImportError::new(ImportErrorCode::UnsupportedUrl, msg).for_provider(ProviderKind::Youtube)
}

/// Maps a YouTube Data API error (`error.errors[].reason`) to an actionable import error.
pub(crate) fn map_api_error(status: u16, body: &[u8]) -> ImportError {
    let reason = serde_json::from_slice::<Value>(body)
        .ok()
        .and_then(|v| {
            v["error"]["errors"][0]["reason"]
                .as_str()
                .map(str::to_string)
        })
        .unwrap_or_default();
    let (code, msg) = match (status, reason.as_str()) {
        (_, "quotaExceeded" | "dailyLimitExceeded") => (
            ImportErrorCode::QuotaExceeded,
            "The YouTube API daily quota for this app is used up. Try again after midnight Pacific Time.",
        ),
        (_, "rateLimitExceeded" | "userRateLimitExceeded") => {
            return ImportError::rate_limited(None).for_provider(ProviderKind::Youtube)
        }
        (_, "keyInvalid" | "keyExpired" | "ipRefererBlocked" | "accessNotConfigured")
        | (400, "badRequest") => (
            ImportErrorCode::AuthExpired,
            "The YouTube API key was rejected (invalid, expired, restricted or the API isn't enabled).",
        ),
        (_, "playlistNotFound") | (404, _) => (
            ImportErrorCode::NotFound,
            "This YouTube playlist doesn't exist or is private.",
        ),
        (_, "playlistItemsNotAccessible") | (403, _) => (
            ImportErrorCode::AccessDenied,
            "YouTube doesn't allow access to this playlist. Only public and unlisted playlists can be imported.",
        ),
        _ => return unexpected_status(ProviderKind::Youtube, status),
    };
    ImportError::new(code, msg).for_provider(ProviderKind::Youtube)
}

/// ISO-8601 duration (`PT1H2M3S`, `P1DT2H`) → milliseconds. `None` for zero (live/upcoming) or malformed.
pub(crate) fn parse_iso8601_duration(input: &str) -> Option<u64> {
    let rest = input.strip_prefix('P')?;
    let (date, time) = match rest.split_once('T') {
        Some((d, t)) => (d, t),
        None => (rest, ""),
    };
    let mut total: u64 = 0;
    let mut parse_part = |part: &str, units: &[(char, u64)]| -> Option<()> {
        let mut num = String::new();
        for c in part.chars() {
            if c.is_ascii_digit() || c == '.' {
                num.push(c);
                continue;
            }
            let mult = units.iter().find(|(u, _)| *u == c)?.1;
            let value: f64 = num.parse().ok()?;
            total = total.saturating_add((value * mult as f64) as u64);
            num.clear();
        }
        if num.is_empty() {
            Some(())
        } else {
            None
        }
    };
    parse_part(date, &[('W', 604_800_000), ('D', 86_400_000)])?;
    parse_part(time, &[('H', 3_600_000), ('M', 60_000), ('S', 1_000)])?;
    (total > 0).then_some(total)
}

/// Prefers a 16:9-ish medium size suitable for list rows over the giant maxres frame.
fn best_thumbnail(thumbnails: &Value) -> Option<String> {
    ["high", "medium", "standard", "maxres", "default"]
        .iter()
        .find_map(|k| str_field(&thumbnails[*k], "url"))
}

/// Auto-generated YouTube Music artist channels are named "Artist - Topic".
fn clean_channel(name: &str) -> String {
    name.trim().trim_end_matches(" - Topic").trim().to_string()
}

fn region_restricted(region_restriction: &Value, region: Option<&str>) -> bool {
    let Some(region) = region else {
        return false;
    };
    let contains = |key: &str| {
        region_restriction[key]
            .as_array()
            .map(|a| a.iter().any(|r| r.as_str().map(|s| s.eq_ignore_ascii_case(region)) == Some(true)))
    };
    if let Some(allowed) = contains("allowed") {
        if !allowed {
            return true;
        }
    }
    contains("blocked").unwrap_or(false)
}

impl MusicProvider for YoutubeProvider {
    fn kind(&self) -> ProviderKind {
        ProviderKind::Youtube
    }

    fn can_handle(&self, url: &ParsedUrl) -> bool {
        url.host_is(WEB_HOSTS)
    }

    fn extract_resource_id(&self, url: &ParsedUrl) -> ImportResult<ResourceRef> {
        let music = url.host == "music.youtube.com";
        let segs = url.segments();
        let list = url.query_value("list").map(str::to_string);
        let first = segs.first().map(String::as_str).unwrap_or("");

        let (kind, id) = if url.host == "youtu.be" {
            match (list, segs.first()) {
                (Some(l), _) => (ResourceKind::Playlist, l),
                (None, Some(v)) => (ResourceKind::Track, v.clone()),
                (None, None) => return Err(unsupported("This YouTube link doesn't point to a playlist")),
            }
        } else {
            match first {
                "playlist" => match list {
                    Some(l) => (ResourceKind::Playlist, l),
                    None => return Err(unsupported("This playlist link is missing its list id")),
                },
                "watch" | "embed" => match (list, url.query_value("v")) {
                    (Some(l), _) => (ResourceKind::Playlist, l),
                    (None, Some(v)) => (ResourceKind::Track, v.to_string()),
                    (None, None) => match segs.get(1) {
                        Some(v) if first == "embed" && v != "videoseries" => (ResourceKind::Track, v.clone()),
                        _ => return Err(unsupported("This YouTube link doesn't point to a playlist")),
                    },
                },
                "browse" => match segs.get(1).and_then(|b| b.strip_prefix("VL")) {
                    Some(l) => (ResourceKind::Playlist, l.to_string()),
                    None => (ResourceKind::Profile, segs.get(1).cloned().unwrap_or_default()),
                },
                "shorts" | "live" => (ResourceKind::Track, segs.get(1).cloned().unwrap_or_default()),
                "channel" | "c" | "user" => (ResourceKind::Profile, segs.get(1).cloned().unwrap_or_default()),
                f if f.starts_with('@') => (ResourceKind::Profile, f.to_string()),
                _ => match list {
                    Some(l) => (ResourceKind::Playlist, l),
                    None => return Err(unsupported("This YouTube link doesn't point to a playlist")),
                },
            }
        };
        if !valid_id(&id) && !(kind == ResourceKind::Profile && id.starts_with('@')) {
            return Err(ImportError::new(ImportErrorCode::InvalidUrl, "This YouTube link has an invalid id")
                .for_provider(ProviderKind::Youtube));
        }
        let kind = if kind == ResourceKind::Playlist && id.starts_with("RD") {
            ResourceKind::Mix
        } else if kind == ResourceKind::Playlist && matches!(id.as_str(), "WL" | "LL" | "LM") {
            ResourceKind::PersonalList
        } else {
            kind
        };
        let canonical_url = match kind {
            ResourceKind::Playlist | ResourceKind::Mix | ResourceKind::PersonalList => format!(
                "https://{}/playlist?list={}",
                if music { "music.youtube.com" } else { "www.youtube.com" },
                id
            ),
            ResourceKind::Track => format!("https://www.youtube.com/watch?v={id}"),
            _ => format!("https://www.youtube.com/{id}"),
        };
        Ok(ResourceRef {
            provider: ProviderKind::Youtube,
            kind,
            id,
            canonical_url,
            prefer_music_links: music,
        })
    }

    fn validate_access(&self) -> ProviderAccess {
        if self.credentials.youtube_api_key().is_some() {
            ProviderAccess::ready()
        } else {
            ProviderAccess::with(
                AccessState::NotConfigured,
                "This build has no YouTube Data API key. Add one under Provider credentials.",
            )
        }
    }

    fn get_capabilities(&self) -> ProviderCapabilities {
        ProviderCapabilities {
            provider: ProviderKind::Youtube,
            import_public_playlists: true,
            import_private_playlists: false,
            requires_user_sign_in: false,
            max_tracks_per_import: MAX_TRACKS_PER_IMPORT,
            open_in_provider: true,
            in_app_playback: false,
            limitations: vec![
                "youtube_api_key".into(),
                "youtube_public_unlisted_only".into(),
                "youtube_no_mixes".into(),
                "no_in_app_playback".into(),
            ],
        }
    }

    fn fetch_playlist_metadata(&self, ctx: &ImportContext<'_>, res: &ResourceRef) -> ImportResult<PlaylistMetadata> {
        let key = self.key()?;
        let v = self.get(
            ctx,
            format!(
                "{API_BASE}/playlists?part=snippet%2CcontentDetails&maxResults=1&id={}&key={}",
                percent_encode(&res.id),
                percent_encode(&key)
            ),
        )?;
        let Some(item) = v["items"].as_array().and_then(|a| a.first()) else {
            return Err(ImportError::new(
                ImportErrorCode::NotFound,
                "This YouTube playlist doesn't exist or is private.",
            )
            .for_provider(ProviderKind::Youtube));
        };
        let snippet = &item["snippet"];
        Ok(PlaylistMetadata {
            resource_id: res.id.clone(),
            title: str_field(snippet, "title").unwrap_or_default(),
            description: str_field(snippet, "description"),
            artwork_url: best_thumbnail(&snippet["thumbnails"]),
            owner: str_field(snippet, "channelTitle").map(|c| clean_channel(&c)),
            source_url: res.canonical_url.clone(),
            reported_total: item["contentDetails"]["itemCount"].as_u64().map(|n| n as u32),
        })
    }

    fn fetch_playlist_tracks(
        &self,
        ctx: &ImportContext<'_>,
        res: &ResourceRef,
        meta: &PlaylistMetadata,
    ) -> ImportResult<TrackFetchResult> {
        let key = self.key()?;
        let mut out = TrackFetchResult::default();
        // (video id, privacy status from playlistItems)
        let mut privacy: Vec<String> = Vec::new();
        let mut page_token: Option<String> = None;
        let watch_host = if res.prefer_music_links { "music.youtube.com" } else { "www.youtube.com" };

        loop {
            ctx.cancel.check()?;
            let mut url = format!(
                "{API_BASE}/playlistItems?part=snippet%2CcontentDetails%2Cstatus&maxResults={PAGE_SIZE}&playlistId={}&key={}",
                percent_encode(&res.id),
                percent_encode(&key)
            );
            if let Some(tok) = &page_token {
                url.push_str("&pageToken=");
                url.push_str(&percent_encode(tok));
            }
            let v = self.get(ctx, url)?;
            let total = v["pageInfo"]["totalResults"]
                .as_u64()
                .map(|n| n as u32)
                .or(meta.reported_total);
            for item in v["items"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
                if out.tracks.len() as u32 >= MAX_TRACKS_PER_IMPORT {
                    out.truncated = true;
                    break;
                }
                let snippet = &item["snippet"];
                let Some(video_id) = str_field(&item["contentDetails"], "videoId")
                    .or_else(|| str_field(&snippet["resourceId"], "videoId"))
                    .filter(|id| valid_id(id))
                else {
                    out.skipped_without_id += 1;
                    continue;
                };
                let status = str_field(&item["status"], "privacyStatus").unwrap_or_default();
                out.tracks.push(RawTrack {
                    source_url: format!(
                        "https://{watch_host}/watch?v={video_id}&list={}",
                        percent_encode(&res.id)
                    ),
                    resource_id: video_id,
                    title: str_field(snippet, "title").unwrap_or_default(),
                    artist: str_field(snippet, "videoOwnerChannelTitle")
                        .map(|c| clean_channel(&c))
                        .unwrap_or_default(),
                    album: None,
                    artwork_url: best_thumbnail(&snippet["thumbnails"]),
                    duration_ms: None,
                    availability: if status == "private" {
                        TrackAvailability::Private
                    } else {
                        TrackAvailability::Available
                    },
                });
                privacy.push(status);
            }
            (ctx.progress)(ImportPhase::Tracks, out.tracks.len() as u32, total);
            page_token = str_field(&v, "nextPageToken");
            if page_token.is_none() || out.truncated {
                break;
            }
        }

        // Enrichment: durations, region restrictions and which videos still exist.
        let ids: Vec<String> = out.tracks.iter().map(|t| t.resource_id.clone()).collect();
        let mut details: HashMap<String, Value> = HashMap::with_capacity(ids.len());
        let mut unique: Vec<&String> = Vec::with_capacity(ids.len());
        {
            let mut seen = std::collections::HashSet::new();
            for id in &ids {
                if seen.insert(id) {
                    unique.push(id);
                }
            }
        }
        for (i, chunk) in unique.chunks(PAGE_SIZE as usize).enumerate() {
            ctx.cancel.check()?;
            let joined = chunk.iter().map(|s| s.as_str()).collect::<Vec<_>>().join(",");
            let v = self.get(
                ctx,
                format!(
                    "{API_BASE}/videos?part=contentDetails%2Cstatus&maxResults={PAGE_SIZE}&id={}&key={}",
                    percent_encode(&joined),
                    percent_encode(&key)
                ),
            )?;
            for item in v["items"].as_array().map(Vec::as_slice).unwrap_or(&[]) {
                if let Some(id) = str_field(item, "id") {
                    details.insert(id, item.clone());
                }
            }
            (ctx.progress)(
                ImportPhase::Enriching,
                ((i + 1) * PAGE_SIZE as usize).min(unique.len()) as u32,
                Some(unique.len() as u32),
            );
        }
        for (track, status) in out.tracks.iter_mut().zip(privacy.iter()) {
            match details.get(&track.resource_id) {
                Some(d) => {
                    track.duration_ms = d["contentDetails"]["duration"]
                        .as_str()
                        .and_then(parse_iso8601_duration);
                    if str_field(&d["status"], "privacyStatus").as_deref() == Some("private") {
                        track.availability = TrackAvailability::Private;
                    } else if region_restricted(&d["contentDetails"]["regionRestriction"], ctx.region) {
                        track.availability = TrackAvailability::RegionRestricted;
                    }
                }
                // videos.list omits videos that were deleted or made private.
                None => {
                    track.availability = if status == "private" {
                        TrackAvailability::Private
                    } else {
                        TrackAvailability::Deleted
                    };
                }
            }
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
    use crate::services::music_import::url::parse_url;

    const KEY: &str = "AIzaTEST_key_0123456789abcdefghijklmn";

    fn provider(with_key: bool) -> YoutubeProvider {
        YoutubeProvider::new(Arc::new(ProviderCredentialManager::in_memory(
            StoredCredentials::default(),
            with_key.then_some(KEY),
        )))
    }

    fn extract(url: &str) -> ImportResult<ResourceRef> {
        provider(true).extract_resource_id(&parse_url(url).unwrap())
    }

    #[test]
    fn detects_playlist_url_formats() {
        for (url, id, music) in [
            ("https://www.youtube.com/playlist?list=PLabc_DEF-123", "PLabc_DEF-123", false),
            ("https://youtube.com/playlist?list=PLx1&si=share", "PLx1", false),
            ("https://m.youtube.com/playlist?list=PLx2", "PLx2", false),
            ("https://music.youtube.com/playlist?list=OLAK5uy_abc", "OLAK5uy_abc", true),
            ("https://music.youtube.com/browse/VLPLmusic9", "PLmusic9", true),
            ("https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLw1&index=3", "PLw1", false),
            ("https://youtu.be/dQw4w9WgXcQ?list=PLshort", "PLshort", false),
            ("https://www.youtube.com/embed/videoseries?list=PLembed", "PLembed", false),
        ] {
            let r = extract(url).unwrap();
            assert_eq!(r.kind, ResourceKind::Playlist, "{url}");
            assert_eq!(r.id, id, "{url}");
            assert_eq!(r.prefer_music_links, music, "{url}");
        }
        assert_eq!(
            extract("https://music.youtube.com/playlist?list=PLm").unwrap().canonical_url,
            "https://music.youtube.com/playlist?list=PLm"
        );
    }

    #[test]
    fn classifies_non_playlist_youtube_links() {
        assert_eq!(extract("https://youtu.be/dQw4w9WgXcQ").unwrap().kind, ResourceKind::Track);
        assert_eq!(extract("https://www.youtube.com/watch?v=dQw4w9WgXcQ").unwrap().kind, ResourceKind::Track);
        assert_eq!(extract("https://www.youtube.com/shorts/abcdefghijk").unwrap().kind, ResourceKind::Track);
        assert_eq!(extract("https://www.youtube.com/@SomeChannel").unwrap().kind, ResourceKind::Profile);
        assert_eq!(
            extract("https://www.youtube.com/watch?v=x1&list=RDx1").unwrap().kind,
            ResourceKind::Mix
        );
        assert_eq!(extract("https://www.youtube.com/playlist?list=WL").unwrap().kind, ResourceKind::PersonalList);
        assert_eq!(extract("https://www.youtube.com/playlist?list=LL").unwrap().kind, ResourceKind::PersonalList);
        assert_eq!(extract("https://www.youtube.com/playlist").unwrap_err().code, ImportErrorCode::UnsupportedUrl);
        assert_eq!(extract("https://www.youtube.com/feed/trending").unwrap_err().code, ImportErrorCode::UnsupportedUrl);
        assert_eq!(
            extract("https://www.youtube.com/playlist?list=PL<script>").unwrap_err().code,
            ImportErrorCode::InvalidUrl
        );
    }

    #[test]
    fn parses_iso8601_durations() {
        assert_eq!(parse_iso8601_duration("PT3M21S"), Some(201_000));
        assert_eq!(parse_iso8601_duration("PT1H2M3S"), Some(3_723_000));
        assert_eq!(parse_iso8601_duration("P1DT1S"), Some(86_401_000));
        assert_eq!(parse_iso8601_duration("PT45S"), Some(45_000));
        assert_eq!(parse_iso8601_duration("P0D"), None);
        assert_eq!(parse_iso8601_duration("PT0S"), None);
        assert_eq!(parse_iso8601_duration("garbage"), None);
        assert_eq!(parse_iso8601_duration("PT5X"), None);
    }

    #[test]
    fn maps_api_errors() {
        let body = |reason: &str| format!(r#"{{"error":{{"errors":[{{"reason":"{reason}"}}]}}}}"#);
        assert_eq!(map_api_error(403, body("quotaExceeded").as_bytes()).code, ImportErrorCode::QuotaExceeded);
        assert_eq!(map_api_error(400, body("keyInvalid").as_bytes()).code, ImportErrorCode::AuthExpired);
        assert_eq!(map_api_error(404, body("playlistNotFound").as_bytes()).code, ImportErrorCode::NotFound);
        assert_eq!(
            map_api_error(403, body("playlistItemsNotAccessible").as_bytes()).code,
            ImportErrorCode::AccessDenied
        );
        assert_eq!(map_api_error(403, body("rateLimitExceeded").as_bytes()).code, ImportErrorCode::RateLimited);
        assert_eq!(map_api_error(500, b"").code, ImportErrorCode::Provider);
    }

    #[test]
    fn missing_key_is_reported_before_any_request() {
        let p = provider(false);
        assert_eq!(p.validate_access().state, AccessState::NotConfigured);
        let t = MockTransport::new(vec![]);
        let (c, _) = client(t.clone());
        let cancel = CancelToken::new();
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let res = extract("https://www.youtube.com/playlist?list=PL1").unwrap();
        assert_eq!(p.fetch_playlist_metadata(&ctx, &res).unwrap_err().code, ImportErrorCode::NotConfigured);
        assert!(t.urls().is_empty());
    }

    fn item(video: &str, title: &str, privacy: &str, channel: Option<&str>) -> String {
        let channel = channel
            .map(|c| format!(r#","videoOwnerChannelTitle":"{c}""#))
            .unwrap_or_default();
        format!(
            r#"{{"snippet":{{"title":"{title}","thumbnails":{{"medium":{{"url":"https://i.ytimg.com/vi/{video}/mqdefault.jpg"}}}}{channel}}},"contentDetails":{{"videoId":"{video}"}},"status":{{"privacyStatus":"{privacy}"}}}}"#
        )
    }

    #[test]
    fn paginates_enriches_and_flags_unavailable_videos() {
        let page1 = format!(
            r#"{{"nextPageToken":"TOKEN2","pageInfo":{{"totalResults":4}},"items":[{},{}]}}"#,
            item("vid_aaaaaa1", "Song One", "public", Some("Artist A - Topic")),
            item("vid_aaaaaa2", "Private video", "private", None)
        );
        let page2 = format!(
            r#"{{"pageInfo":{{"totalResults":4}},"items":[{},{}]}}"#,
            item("vid_aaaaaa3", "Deleted video", "privacyStatusUnspecified", None),
            item("vid_aaaaaa4", "Blocked Here", "public", Some("Label"))
        );
        let videos = r#"{"items":[
            {"id":"vid_aaaaaa1","contentDetails":{"duration":"PT3M5S"},"status":{"privacyStatus":"public"}},
            {"id":"vid_aaaaaa4","contentDetails":{"duration":"PT1M","regionRestriction":{"blocked":["VN","DE"]}},"status":{"privacyStatus":"public"}}
        ]}"#;
        let t = MockTransport::new(vec![
            ("/playlists?", json(200, r#"{"items":[{"snippet":{"title":"Mix","channelTitle":"Curator","thumbnails":{"high":{"url":"https://i.ytimg.com/vi/x/hqdefault.jpg"}}},"contentDetails":{"itemCount":4}}]}"#)),
            ("pageToken=TOKEN2", json(200, &page2)),
            ("/playlistItems?", json(200, &page1)),
            ("/videos?", json(200, videos)),
        ]);
        let (c, _) = client(t.clone());
        let cancel = CancelToken::new();
        let progress = std::sync::Mutex::new(Vec::new());
        let ctx = ImportContext {
            http: &c,
            cancel: &cancel,
            region: Some("VN"),
            progress: &|phase, n, total| progress.lock().unwrap().push((phase, n, total)),
        };
        let p = provider(true);
        let res = extract("https://music.youtube.com/playlist?list=PLtest").unwrap();
        let meta = p.fetch_playlist_metadata(&ctx, &res).unwrap();
        assert_eq!(meta.title, "Mix");
        assert_eq!(meta.reported_total, Some(4));
        let out = p.fetch_playlist_tracks(&ctx, &res, &meta).unwrap();

        let avail: Vec<_> = out.tracks.iter().map(|t| t.availability).collect();
        assert_eq!(
            avail,
            vec![
                TrackAvailability::Available,
                TrackAvailability::Private,
                TrackAvailability::Deleted,
                TrackAvailability::RegionRestricted
            ]
        );
        assert_eq!(out.tracks[0].artist, "Artist A");
        assert_eq!(out.tracks[0].duration_ms, Some(185_000));
        assert_eq!(out.tracks[0].source_url, "https://music.youtube.com/watch?v=vid_aaaaaa1&list=PLtest");
        assert!(progress.lock().unwrap().contains(&(ImportPhase::Tracks, 4, Some(4))));
        // The API key is sent only to googleapis.com and never appears in errors/logs (see url tests).
        assert!(t.urls().iter().all(|u| u.starts_with("https://www.googleapis.com/youtube/v3/")));
        let video_call = t.urls().into_iter().find(|u| u.contains("/videos?")).unwrap();
        assert!(video_call.contains("vid_aaaaaa1%2Cvid_aaaaaa2"));
    }

    #[test]
    fn cancellation_mid_pagination_stops_further_requests() {
        let page1 = format!(
            r#"{{"nextPageToken":"T2","pageInfo":{{"totalResults":200}},"items":[{}]}}"#,
            item("vid_aaaaaa1", "One", "public", None)
        );
        let t = MockTransport::new(vec![("/playlistItems?", json(200, &page1))]);
        let cancel = CancelToken::new();
        *t.cancel_after.lock().unwrap() = Some((1, cancel.clone()));
        let (c, _) = client(t.clone());
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let p = provider(true);
        let res = extract("https://www.youtube.com/playlist?list=PL1").unwrap();
        let err = p.fetch_playlist_tracks(&ctx, &res, &PlaylistMetadata::default()).unwrap_err();
        assert_eq!(err.code, ImportErrorCode::Cancelled);
        assert_eq!(t.urls().len(), 1);
    }

    #[test]
    fn empty_metadata_response_means_private_or_missing() {
        let t = MockTransport::new(vec![("/playlists?", json(200, r#"{"items":[]}"#))]);
        let (c, _) = client(t);
        let cancel = CancelToken::new();
        let ctx = ImportContext { http: &c, cancel: &cancel, region: None, progress: &|_, _, _| {} };
        let res = extract("https://www.youtube.com/playlist?list=PLgone").unwrap();
        assert_eq!(
            provider(true).fetch_playlist_metadata(&ctx, &res).unwrap_err().code,
            ImportErrorCode::NotFound
        );
    }
}
