//! Sharp cover art for the playing track.
//!
//! Windows media sessions carry small thumbnails: Spotify sends 300 px, SoundCloud 100 px and
//! Chromium browsers 150 px, which turn to mush on a full-screen player. This resolves the same
//! cover at up to 1000 px, once per track, from (in this order):
//!
//! 1. the cover address the page itself published (browser extension) or its YouTube video id;
//! 2. the local file, for WinTheme's own player;
//! 3. the user's connected Spotify session, or their own SoundCloud app credentials;
//! 4. the public iTunes Search and Deezer search APIs (official, no key, title + artist only).
//!
//! A result found by *searching* is only accepted when it shows the same picture as the thumbnail
//! Windows gave us ([`ImageProbe::same_picture`]), so a wrong cover is never displayed. Ordinary
//! browser videos are never searched for: their titles stay on this computer.

use std::collections::VecDeque;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde_json::Value;

use crate::platform::image_probe::{mime_of, probe, ImageProbe};
use crate::platform::winhttp::{http_request_ex, percent_encode, HttpOptions};
use crate::services::music_import::http::{
    ApiClient, CancelToken, HttpRequest, RetryPolicy, ThreadSleeper, WinHttpTransport,
};
use crate::services::music_import::url::{is_allowed_cdn, parse_url};

/// Longest side asked from providers that can scale their covers.
const TARGET_PX: u32 = 1000;
/// Thumbnails already this large are used as they are.
const SHARP_ENOUGH_PX: u32 = 640;
const MAX_CACHED: usize = 8;
/// A failed lookup is tried again after this long (offline, provider hiccup).
const MISS_TTL: Duration = Duration::from_secs(10 * 60);
/// Search results checked against the thumbnail, per provider.
const MAX_CANDIDATES: usize = 6;
const IMAGE_TIMEOUT_MS: i32 = 7000;

/// CDNs covers may be downloaded from (host suffixes).
const IMAGE_HOSTS: &[&str] = &[
    "mzstatic.com",
    "dzcdn.net",
    "scdn.co",
    "spotifycdn.com",
    "sndcdn.com",
    "ytimg.com",
    "ggpht.com",
    "googleusercontent.com",
];

/// Everything known about the playing track that can lead to its cover.
#[derive(Debug, Clone, Default)]
pub struct ArtworkQuery {
    pub track_id: String,
    pub title: String,
    pub artist: String,
    /// Encoded thumbnail from the media session (absent when it was only the browser's own icon).
    pub thumbnail: Option<Vec<u8>>,
    /// Addresses that belong to this exact track; tried in order, no comparison needed.
    pub direct_urls: Vec<String>,
    /// Addresses found by a signed-in provider's search: compared with the thumbnail.
    pub provider_urls: Vec<String>,
    /// Encoded cover read from the local file being played.
    pub local_image: Option<Vec<u8>>,
    /// Whether title + artist may be sent to the public search APIs.
    pub allow_search: bool,
    pub region: Option<String>,
}

/// One cover offered by a search: a small version to compare and the large one to show.
#[derive(Debug, Clone, PartialEq, Eq)]
struct Candidate {
    small: String,
    large: String,
    exact_text: bool,
}

struct CacheEntry {
    key: String,
    image: Option<Arc<Vec<u8>>>,
    at: Instant,
}

pub struct HiResArtworkService {
    http: ApiClient,
    cache: Mutex<VecDeque<CacheEntry>>,
    /// One lookup at a time: the island and the fullscreen player ask for the same track together.
    lookup: Mutex<()>,
}

impl Default for HiResArtworkService {
    fn default() -> Self {
        Self::new()
    }
}

impl HiResArtworkService {
    pub fn new() -> Self {
        let policy = RetryPolicy {
            max_attempts: 2,
            base_backoff_ms: 300,
            max_backoff_ms: 600,
            max_retry_after_secs: 0,
            timeout_ms: 5000,
            max_redirects: 1,
            ..RetryPolicy::default()
        };
        Self {
            http: ApiClient::new(Arc::new(WinHttpTransport), Arc::new(ThreadSleeper), policy),
            cache: Mutex::new(VecDeque::new()),
            lookup: Mutex::new(()),
        }
    }

    /// The track's cover at full resolution, or `None` when the thumbnail is the best there is.
    /// Blocking (network); `query` is only built when the answer is not cached.
    pub fn resolve(&self, key: &str, query: impl FnOnce() -> ArtworkQuery) -> Option<Arc<Vec<u8>>> {
        if let Some(hit) = self.cached(key) {
            return hit;
        }
        let _one_at_a_time = self.lookup.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(hit) = self.cached(key) {
            return hit;
        }
        let found = self.find(&query()).map(Arc::new);
        if let Ok(mut cache) = self.cache.lock() {
            cache.retain(|e| e.key != key);
            cache.push_front(CacheEntry { key: key.to_string(), image: found.clone(), at: Instant::now() });
            cache.truncate(MAX_CACHED);
        }
        found
    }

    fn cached(&self, key: &str) -> Option<Option<Arc<Vec<u8>>>> {
        let mut cache = self.cache.lock().ok()?;
        let i = cache.iter().position(|e| e.key == key)?;
        if cache[i].image.is_none() && cache[i].at.elapsed() > MISS_TTL {
            cache.remove(i);
            return None;
        }
        let entry = cache.remove(i)?;
        let image = entry.image.clone();
        cache.push_front(entry);
        Some(image)
    }

    fn find(&self, q: &ArtworkQuery) -> Option<Vec<u8>> {
        let thumb = q.thumbnail.as_deref().and_then(probe);
        let have = thumb.as_ref().map_or(0, ImageProbe::short_side);
        if have >= SHARP_ENOUGH_PX {
            return None;
        }
        let better = |bytes: &[u8]| probe(bytes).filter(|p| p.short_side() > have + have / 4);

        if let Some(bytes) = q.local_image.as_ref().filter(|b| better(b).is_some()) {
            return Some(bytes.clone());
        }
        for url in &q.direct_urls {
            if let Some(bytes) = download(url).filter(|b| better(b).is_some()) {
                return Some(bytes);
            }
        }
        // From here on the picture has to match what Windows shows for this track.
        let matches = |bytes: &[u8]| match (&thumb, probe(bytes)) {
            (Some(t), Some(p)) => t.same_picture(&p),
            _ => false,
        };
        for url in q.provider_urls.iter().take(MAX_CANDIDATES) {
            if let Some(bytes) = download(url).filter(|b| better(b).is_some() && matches(b)) {
                return Some(bytes);
            }
        }
        if !q.allow_search || q.title.trim().is_empty() || q.artist.trim().is_empty() {
            return None;
        }
        for search in [Self::search_itunes, Self::search_deezer] {
            for c in search(self, q).into_iter().take(MAX_CANDIDATES) {
                // Without a thumbnail to compare, only the exact title by the exact artist will do.
                let accepted = match &thumb {
                    Some(_) => download(&c.small).is_some_and(|b| matches(&b)),
                    None => c.exact_text,
                };
                if accepted {
                    if let Some(bytes) = download(&c.large).filter(|b| better(b).is_some()) {
                        return Some(bytes);
                    }
                }
            }
        }
        None
    }

    fn get_json(&self, url: String, host: &str) -> Option<Value> {
        let resp = self.http.execute(HttpRequest::get(url), &[host], &CancelToken::new()).ok()?;
        (resp.status == 200).then(|| serde_json::from_slice(&resp.body).ok())?
    }

    fn search_itunes(&self, q: &ArtworkQuery) -> Vec<Candidate> {
        let country = q.region.as_deref().filter(|r| r.len() == 2).unwrap_or("US");
        let url = format!(
            "https://itunes.apple.com/search?media=music&entity=song&limit=12&country={country}&term={}",
            percent_encode(&search_text(&q.title, &q.artist))
        );
        self.get_json(url, "itunes.apple.com").map(|v| parse_itunes(&v, q)).unwrap_or_default()
    }

    fn search_deezer(&self, q: &ArtworkQuery) -> Vec<Candidate> {
        let url = format!(
            "https://api.deezer.com/search?limit=12&q={}",
            percent_encode(&search_text(&q.title, &q.artist))
        );
        self.get_json(url, "api.deezer.com").map(|v| parse_deezer(&v, q)).unwrap_or_default()
    }
}

fn download(url: &str) -> Option<Vec<u8>> {
    if !is_allowed_cdn(url, IMAGE_HOSTS) {
        return None;
    }
    let options = HttpOptions { timeout_ms: IMAGE_TIMEOUT_MS, follow_redirects: false };
    let resp = http_request_ex("GET", url, &[("Accept", "image/*")], None, options).ok()?;
    (resp.status == 200 && mime_of(&resp.body).is_some()).then_some(resp.body)
}

/// Exact text matches first, one entry per cover, in the provider's own order otherwise.
fn ranked(mut found: Vec<Candidate>) -> Vec<Candidate> {
    let mut seen: Vec<String> = Vec::new();
    found.retain(|c| {
        let new = !seen.contains(&c.large);
        if new {
            seen.push(c.large.clone());
        }
        new
    });
    found.sort_by_key(|c| !c.exact_text);
    found
}

fn parse_itunes(v: &Value, q: &ArtworkQuery) -> Vec<Candidate> {
    let results = v["results"].as_array().map(Vec::as_slice).unwrap_or_default();
    ranked(
        results
            .iter()
            .filter_map(|r| {
                let small = r["artworkUrl100"].as_str()?;
                // The size is part of the file name: `…/100x100bb.jpg`.
                let (base, name) = small.rsplit_once('/')?;
                let suffix = name.strip_prefix("100x100")?;
                Some(Candidate {
                    small: small.to_string(),
                    large: format!("{base}/{TARGET_PX}x{TARGET_PX}{suffix}"),
                    exact_text: same_track(q, r["trackName"].as_str()?, r["artistName"].as_str()?),
                })
            })
            .collect(),
    )
}

fn parse_deezer(v: &Value, q: &ArtworkQuery) -> Vec<Candidate> {
    let results = v["data"].as_array().map(Vec::as_slice).unwrap_or_default();
    ranked(
        results
            .iter()
            .filter_map(|r| {
                Some(Candidate {
                    small: r["album"]["cover_medium"].as_str()?.to_string(),
                    large: r["album"]["cover_xl"].as_str()?.to_string(),
                    exact_text: same_track(q, r["title"].as_str()?, r["artist"]["name"].as_str()?),
                })
            })
            .collect(),
    )
}

fn same_track(q: &ArtworkQuery, title: &str, artist: &str) -> bool {
    let (qa, a) = (comparable(&q.artist), comparable(artist));
    comparable(&core_title(&q.title)) == comparable(&core_title(title))
        && !a.is_empty()
        && (qa.contains(&a) || a.contains(&qa))
}

fn comparable(s: &str) -> String {
    s.chars().filter(|c| c.is_alphanumeric()).flat_map(char::to_lowercase).collect()
}

/// Title without the parts stores write differently: "(feat. …)", "[Official Video]",
/// " - Remastered 2011".
fn core_title(title: &str) -> String {
    let mut out = String::with_capacity(title.len());
    let mut depth = 0usize;
    for c in title.chars() {
        match c {
            '(' | '[' => depth += 1,
            ')' | ']' => depth = depth.saturating_sub(1),
            _ if depth == 0 => out.push(c),
            _ => {}
        }
    }
    let out = out.split(" - ").next().unwrap_or("").trim().to_string();
    if out.is_empty() { title.trim().to_string() } else { out }
}

fn search_text(title: &str, artist: &str) -> String {
    let lead = artist.split([',', ';']).next().unwrap_or(artist).trim();
    format!("{} {}", core_title(title), lead).chars().take(160).collect()
}

/// Sources whose tracks may be looked up by title and artist: music apps, and music sites in a
/// browser. Any other browser page is private browsing data.
pub fn is_music_source(source_app_id: &str, site_id: Option<&str>) -> bool {
    if crate::platform::media_site::is_browser_aumid(source_app_id) {
        return matches!(site_id, Some("youtube_music" | "spotify" | "soundcloud" | "apple_music" | "deezer" | "tidal"));
    }
    let id = source_app_id.to_ascii_lowercase();
    ["spotify", "soundcloud", "applemusic", "itunes", "deezer", "tidal", "zune", "mediaplayer", "foobar", "musicbee", "winamp", "aimp"]
        .iter()
        .any(|app| id.contains(app))
}

/// Cover addresses for a browser session: the page's own, then the video's still.
pub fn browser_artwork_urls(artwork_url: Option<&str>, page_url: &str) -> Vec<String> {
    let mut urls: Vec<String> = artwork_url
        .filter(|u| is_allowed_cdn(u, IMAGE_HOSTS))
        .map(str::to_string)
        .into_iter()
        .collect();
    if let Some(id) = youtube_video_id(page_url) {
        urls.extend(["maxresdefault", "hq720", "sddefault"].map(|n| format!("https://i.ytimg.com/vi/{id}/{n}.jpg")));
    }
    urls
}

fn youtube_video_id(page_url: &str) -> Option<String> {
    let url = parse_url(page_url).ok()?;
    let id = if url.host == "youtu.be" {
        url.segments().first().cloned()?
    } else if url.host == "youtube.com" || url.host.ends_with(".youtube.com") {
        match url.query_value("v") {
            Some(v) => v.to_string(),
            None => {
                let s = url.segments();
                (matches!(s.first().map(String::as_str), Some("shorts" | "live"))).then(|| s.get(1).cloned())??
            }
        }
    } else {
        return None;
    };
    (id.len() == 11 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')).then_some(id)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn query(title: &str, artist: &str) -> ArtworkQuery {
        ArtworkQuery { title: title.into(), artist: artist.into(), ..Default::default() }
    }

    #[test]
    fn itunes_results_are_enlarged_deduplicated_and_ranked_by_text() {
        let v = serde_json::json!({"results": [
            {"trackName": "Other Song", "artistName": "Artist", "artworkUrl100": "https://is1-ssl.mzstatic.com/a/1.jpg/100x100bb.jpg"},
            {"trackName": "Song (Live)", "artistName": "Artist", "artworkUrl100": "https://is1-ssl.mzstatic.com/a/2.jpg/100x100bb.jpg"},
            {"trackName": "Song", "artistName": "Artist", "artworkUrl100": "https://is1-ssl.mzstatic.com/a/2.jpg/100x100bb.jpg"},
            {"trackName": "No cover", "artistName": "Artist"}
        ]});
        let c = parse_itunes(&v, &query("Song (feat. Someone)", "Artist, Someone"));
        assert_eq!(c.len(), 2);
        assert!(c[0].exact_text);
        assert_eq!(c[0].large, "https://is1-ssl.mzstatic.com/a/2.jpg/1000x1000bb.jpg");
    }

    #[test]
    fn titles_are_compared_and_searched_without_store_decorations() {
        assert_eq!(core_title("Song (feat. X) [Official] - Remastered 2011"), "Song");
        assert_eq!(core_title("(Intro)"), "(Intro)");
        assert_eq!(search_text("Song (feat. X)", "A, B"), "Song A");
        assert!(same_track(&query("Đi Về Nhà", "Đen, JustaTee"), "đi về nhà", "Đen"));
        assert!(!same_track(&query("Song", "Artist"), "Song", "Tribute Band"));
    }

    #[test]
    fn only_music_sources_are_searched() {
        assert!(is_music_source("Spotify.exe", None));
        assert!(is_music_source("SoundcloudLtd.SoundCloud-MusicAudio_2xc!App", None));
        assert!(is_music_source("Brave", Some("youtube_music")));
        assert!(!is_music_source("Brave", Some("youtube")));
        assert!(!is_music_source("Chrome", None));
        assert!(!is_music_source("vlc.exe", None));
    }

    #[test]
    fn browser_urls_accept_known_cdns_and_real_video_ids_only() {
        let urls = browser_artwork_urls(
            Some("https://i1.sndcdn.com/artworks-x-t500x500.jpg"),
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=1",
        );
        assert_eq!(urls[0], "https://i1.sndcdn.com/artworks-x-t500x500.jpg");
        assert_eq!(urls[1], "https://i.ytimg.com/vi/dQw4w9WgXcQ/maxresdefault.jpg");
        assert!(browser_artwork_urls(Some("https://evil.example/x.jpg"), "https://example.com/watch?v=dQw4w9WgXcQ").is_empty());
        assert!(youtube_video_id("https://www.youtube.com/watch?v=../../etc").is_none());
    }

    #[test]
    fn answers_are_cached_per_track() {
        let svc = HiResArtworkService::new();
        let mut asked = 0;
        for _ in 0..2 {
            let r = svc.resolve("k", || {
                asked += 1;
                ArtworkQuery::default()
            });
            assert!(r.is_none());
        }
        assert_eq!(asked, 1);
    }

    /// Live check of both public APIs with a well-known track: `cargo test hires -- --ignored`.
    #[test]
    #[ignore = "network"]
    fn live_lookup_finds_a_large_cover_and_verifies_it() {
        let svc = HiResArtworkService::new();
        let q = query("Blinding Lights", "The Weeknd");
        for found in [svc.search_itunes(&q), svc.search_deezer(&q)] {
            let best = found.first().expect("a result");
            let small = download(&best.small).expect("small cover");
            let large = download(&best.large).expect("large cover");
            let (s, l) = (probe(&small).unwrap(), probe(&large).unwrap());
            println!("{}x{} -> {}x{}", s.width, s.height, l.width, l.height);
            assert!(l.short_side() >= 900 && s.same_picture(&l));
        }
        let small = download(&svc.search_itunes(&q)[0].small);
        let got = svc.resolve("live", || ArtworkQuery { thumbnail: small, allow_search: true, ..q.clone() });
        assert!(probe(&got.expect("hi-res")).unwrap().short_side() >= 900);
    }
}
