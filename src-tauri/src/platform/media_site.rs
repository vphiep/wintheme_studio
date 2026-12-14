//! Website brand & fallback-icon detection for browser GSMTC media sessions.
//!
//! Combines two layers:
//! 1. Native Windows detection (zero extension required): SMTC metadata + matching the active
//!    browser's window titles (`EnumWindows`) + comparing SMTC's square PNG thumbnail against the
//!    browser executable's own icon (`png` 16x16 RGBA fingerprint) to catch browser-injected icons
//!    such as Brave's lion logo on Netflix.
//! 2. Browser extension telemetry (`BrowserMediaContext`): authoritative domain, explicit
//!    `has_media_artwork`, and cached website favicon data URL.

use std::collections::HashMap;
use std::io::Cursor;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use crate::models::liquid_glass::BrowserMediaContext;

const MAX_FAVICON_DATA_URL_LEN: usize = 128_000;
const WINDOW_SCAN_TTL: Duration = Duration::from_millis(1500);
const ICON_SIG_DIM: usize = 16;
const BROWSER_ICON_MAE_THRESHOLD: f32 = 0.16;
const MAX_TRACK_SITE_CACHE: usize = 64;

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ResolvedMediaSite {
    pub site_id: Option<String>,
    pub site_name: Option<String>,
    pub site_icon_data_url: Option<String>,
    pub artwork_is_browser_fallback: bool,
}

#[derive(Debug, Clone)]
struct TrackSiteCacheEntry {
    site_id: String,
    site_name: String,
    site_icon_data_url: Option<String>,
    has_media_artwork: Option<bool>,
    last_seen: Instant,
}

#[derive(Debug, Clone)]
struct BrowserWindowSample {
    aumid_key: String,
    sampled_at: Instant,
    exe_path: Option<String>,
    titles: Vec<String>,
}

static WINDOW_SAMPLE_CACHE: OnceLock<Mutex<Option<BrowserWindowSample>>> = OnceLock::new();
static BROWSER_EXE_SIG_CACHE: OnceLock<Mutex<HashMap<String, Option<Vec<u8>>>>> = OnceLock::new();
static TRACK_SITE_CACHE: OnceLock<Mutex<HashMap<String, TrackSiteCacheEntry>>> = OnceLock::new();

pub fn is_browser_aumid(aumid: &str) -> bool {
    let lower = aumid.to_ascii_lowercase();
    lower.contains("chrome")
        || lower.contains("msedge")
        || lower.contains("edge")
        || lower.contains("firefox")
        || lower.contains("brave")
        || lower.contains("opera")
        || lower.contains("vivaldi")
        || lower.contains("arc")
}

fn browser_key_from_aumid(aumid: &str) -> &'static str {
    let lower = aumid.to_ascii_lowercase();
    if lower.contains("brave") {
        "brave"
    } else if lower.contains("msedge") || lower.contains("edge") {
        "msedge"
    } else if lower.contains("firefox") {
        "firefox"
    } else if lower.contains("opera") {
        "opera"
    } else if lower.contains("vivaldi") {
        "vivaldi"
    } else if lower.contains("arc") {
        "arc"
    } else if lower.contains("chrome") {
        "chrome"
    } else {
        ""
    }
}

pub fn browser_process_matches_aumid(exe_name_or_path: &str, aumid: &str) -> bool {
    let key = browser_key_from_aumid(aumid);
    if key.is_empty() {
        return false;
    }
    let file = exe_name_or_path
        .rsplit(['\\', '/'])
        .next()
        .unwrap_or(exe_name_or_path)
        .to_ascii_lowercase();
    let stem = file.strip_suffix(".exe").unwrap_or(&file);
    match key {
        "brave" => stem == "brave",
        "msedge" => stem == "msedge",
        "chrome" => stem == "chrome" || stem.starts_with("chrome_"),
        "firefox" => stem == "firefox",
        "opera" => stem == "opera" || stem == "opera_gx",
        "vivaldi" => stem == "vivaldi",
        "arc" => stem == "arc",
        _ => false,
    }
}

/// Validates safe inline favicon data URLs supplied by the local browser extension.
pub fn sanitize_favicon_data_url(url: Option<&str>) -> Option<String> {
    let raw = url?.trim();
    if raw.is_empty() || raw.len() > MAX_FAVICON_DATA_URL_LEN {
        return None;
    }
    let lower = raw.to_ascii_lowercase();
    let allowed = [
        "data:image/png;base64,",
        "data:image/jpeg;base64,",
        "data:image/jpg;base64,",
        "data:image/webp;base64,",
        "data:image/x-icon;base64,",
        "data:image/vnd.microsoft.icon;base64,",
        "data:image/gif;base64,",
        "data:image/svg+xml;base64,",
    ];
    if allowed.iter().any(|p| lower.starts_with(p)) {
        Some(raw.to_string())
    } else {
        None
    }
}

fn known_host_match(host: &str) -> Option<(&'static str, &'static str)> {
    let h = host.trim().to_ascii_lowercase();
    if h.is_empty() {
        return None;
    }
    let exact_or_sub = |domain: &str| h == domain || h.ends_with(&format!(".{domain}"));
    if exact_or_sub("netflix.com") {
        Some(("netflix", "Netflix"))
    } else if exact_or_sub("music.youtube.com") {
        Some(("youtube_music", "YouTube Music"))
    } else if exact_or_sub("youtube.com") || h == "youtu.be" {
        Some(("youtube", "YouTube"))
    } else if exact_or_sub("twitch.tv") {
        Some(("twitch", "Twitch"))
    } else if exact_or_sub("disneyplus.com") {
        Some(("disney_plus", "Disney+"))
    } else if exact_or_sub("primevideo.com") {
        Some(("prime_video", "Prime Video"))
    } else if exact_or_sub("open.spotify.com") || exact_or_sub("spotify.com") {
        Some(("spotify", "Spotify"))
    } else if exact_or_sub("soundcloud.com") {
        Some(("soundcloud", "SoundCloud"))
    } else if exact_or_sub("music.apple.com") {
        Some(("apple_music", "Apple Music"))
    } else if exact_or_sub("kick.com") {
        Some(("kick", "Kick"))
    } else if exact_or_sub("bilibili.com") {
        Some(("bilibili", "Bilibili"))
    } else if exact_or_sub("vimeo.com") {
        Some(("vimeo", "Vimeo"))
    } else {
        None
    }
}

fn extract_host_from_url(url: &str) -> Option<String> {
    let trimmed = url.trim();
    let after_scheme = trimmed
        .split_once("://")
        .map(|(_, rest)| rest)
        .unwrap_or(trimmed);
    let authority = after_scheme.split(['/', '?', '#']).next()?.trim();
    let host = authority.split(':').next()?.trim().to_ascii_lowercase();
    if host.is_empty() || !host.contains('.') {
        None
    } else {
        Some(host)
    }
}

fn capitalize_brand(raw: &str) -> String {
    let mut chars = raw.chars();
    match chars.next() {
        Some(first) => format!("{}{}", first.to_uppercase(), chars.as_str()),
        None => String::new(),
    }
}

/// Resolves `(site_id, site_name)` from a `BrowserMediaContext` host / URL / adapter hint.
pub fn resolve_site_from_context(ctx: &BrowserMediaContext) -> Option<(String, String)> {
    let host = if !ctx.host.trim().is_empty() {
        ctx.host.trim().to_ascii_lowercase()
    } else {
        extract_host_from_url(&ctx.page_url)?
    };
    if let Some((id, label)) = known_host_match(&host) {
        return Some((id.to_string(), label.to_string()));
    }
    let clean = host
        .strip_prefix("www.")
        .or_else(|| host.strip_prefix("m."))
        .or_else(|| host.strip_prefix("watch."))
        .unwrap_or(&host)
        .to_string();
    let name = if !ctx.site_name.trim().is_empty() {
        ctx.site_name.trim().to_string()
    } else {
        let root = clean.split('.').next().unwrap_or(&clean);
        capitalize_brand(root)
    };
    Some((format!("site:{clean}"), name))
}

/// Resolves `(site_id, site_name)` directly from SMTC metadata when DRM/web players advertise their brand.
pub fn resolve_site_from_smtc_metadata(
    title: &str,
    artist: &str,
    album: &str,
) -> Option<(String, String)> {
    for candidate in [title, album, artist] {
        let norm = candidate.trim().to_ascii_lowercase();
        if norm.is_empty() {
            continue;
        }
        match norm.as_str() {
            "netflix" => return Some(("netflix".into(), "Netflix".into())),
            "youtube music" => return Some(("youtube_music".into(), "YouTube Music".into())),
            "youtube" => return Some(("youtube".into(), "YouTube".into())),
            "twitch" => return Some(("twitch".into(), "Twitch".into())),
            "disney+" | "disney plus" => return Some(("disney_plus".into(), "Disney+".into())),
            "prime video" | "amazon prime video" => {
                return Some(("prime_video".into(), "Prime Video".into()))
            }
            "spotify" | "spotify web player" | "spotify - web player" => {
                return Some(("spotify".into(), "Spotify".into()))
            }
            "soundcloud" => return Some(("soundcloud".into(), "SoundCloud".into())),
            "apple music" => return Some(("apple_music".into(), "Apple Music".into())),
            "kick" => return Some(("kick".into(), "Kick".into())),
            "bilibili" => return Some(("bilibili".into(), "Bilibili".into())),
            "vimeo" => return Some(("vimeo".into(), "Vimeo".into())),
            _ => {}
        }
    }
    None
}

fn strip_browser_window_suffix(raw_title: &str) -> &str {
    const BROWSER_SUFFIXES: &[&str] = &[
        " - Brave",
        " - Google Chrome",
        " - Microsoft Edge",
        " - Microsoft\u{200B} Edge",
        " \u{2014} Mozilla Firefox",
        " - Mozilla Firefox",
        " - Opera",
        " - Opera GX",
        " - Vivaldi",
        " - Arc",
    ];
    let mut trimmed = raw_title.trim();
    for suffix in BROWSER_SUFFIXES {
        if let Some(prefix) = trimmed.strip_suffix(suffix) {
            trimmed = prefix.trim();
            break;
        }
    }
    // Strip Chromium profile suffix like " - Person 1" if present? Browser suffix comes last, so
    // also do a case-insensitive fallback for common browser suffixes.
    trimmed
}

/// Resolves `(site_id, site_name)` from a browser window title such as
/// `"Big Buck Bunny - YouTube - Brave"` or `"Stranger Things | Netflix - Google Chrome"`.
pub fn resolve_site_from_window_title(window_title: &str) -> Option<(String, String)> {
    let tab_title = strip_browser_window_suffix(window_title);
    if tab_title.is_empty() {
        return None;
    }
    let lower = tab_title.to_ascii_lowercase();

    let suffix_map: &[(&[&str], &str, &str)] = &[
        (
            &[" - youtube music", " | youtube music"],
            "youtube_music",
            "YouTube Music",
        ),
        (&[" - youtube", " | youtube"], "youtube", "YouTube"),
        (&[" - netflix", " | netflix"], "netflix", "Netflix"),
        (&[" - twitch", " | twitch"], "twitch", "Twitch"),
        (&[" - disney+", " | disney+"], "disney_plus", "Disney+"),
        (
            &[" - prime video", " | prime video"],
            "prime_video",
            "Prime Video",
        ),
        (&[" - bilibili", " | bilibili"], "bilibili", "Bilibili"),
        (&[" - kick", " | kick"], "kick", "Kick"),
        (&[" - vimeo", " | vimeo"], "vimeo", "Vimeo"),
        (
            &[" - soundcloud", " | soundcloud"],
            "soundcloud",
            "SoundCloud",
        ),
        (
            &[" - apple music", " | apple music"],
            "apple_music",
            "Apple Music",
        ),
        (
            &[" - spotify", " | spotify", " \u{2022} spotify"],
            "spotify",
            "Spotify",
        ),
    ];

    for (patterns, id, label) in suffix_map {
        if patterns.iter().any(|p| lower.ends_with(p)) {
            return Some(((*id).to_string(), (*label).to_string()));
        }
    }

    // Exact match for site home / player title (e.g. "Netflix", "YouTube", "Home - Netflix")
    match lower.as_str() {
        "netflix" => Some(("netflix".into(), "Netflix".into())),
        "youtube music" => Some(("youtube_music".into(), "YouTube Music".into())),
        "youtube" => Some(("youtube".into(), "YouTube".into())),
        "twitch" => Some(("twitch".into(), "Twitch".into())),
        "disney+" | "disney plus" => Some(("disney_plus".into(), "Disney+".into())),
        "prime video" | "amazon prime video" => Some(("prime_video".into(), "Prime Video".into())),
        "soundcloud" => Some(("soundcloud".into(), "SoundCloud".into())),
        _ => None,
    }
}

pub fn titles_roughly_agree(a: &str, b: &str) -> bool {
    let x = a.trim().to_ascii_lowercase();
    let y = b.trim().to_ascii_lowercase();
    if x.is_empty() || y.is_empty() {
        return false;
    }
    x == y || x.contains(&y) || y.contains(&x)
}

/// Checks whether a browser extension snapshot belongs to the active/pinned SMTC session.
/// Never binds an unrelated background or newly focused tab to a different playing session.
pub fn browser_context_matches_session(
    ctx: &BrowserMediaContext,
    smtc_title: &str,
    _smtc_artist: &str,
) -> bool {
    let title = smtc_title.trim();
    if title.is_empty() {
        return false;
    }
    if !ctx.title.trim().is_empty() && titles_roughly_agree(&ctx.title, title) {
        return true;
    }
    if !ctx.site_name.trim().is_empty()
        && resolve_site_from_smtc_metadata(title, "", "").is_some()
        && titles_roughly_agree(&ctx.site_name, title)
    {
        return true;
    }
    false
}

/// Picks a site match across browser window titles ONLY when that window's tab title agrees
/// with the playing SMTC media title (never hijacks a background media session when switching tabs).
pub fn pick_site_from_window_titles(
    window_titles: &[String],
    smtc_title: &str,
) -> Option<(String, String)> {
    for win_title in window_titles {
        if let Some((id, name)) = resolve_site_from_window_title(win_title) {
            let tab = strip_browser_window_suffix(win_title);
            if titles_roughly_agree(tab, smtc_title) {
                return Some((id, name));
            }
        }
    }
    None
}

/// Decodes a PNG buffer into `(width, height, rgba16x16)` using the `png` crate.
pub fn downsample_png_16x16_rgba(bytes: &[u8]) -> Option<(u32, u32, Vec<u8>)> {
    if !bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        return None;
    }
    let mut decoder = png::Decoder::new(Cursor::new(bytes));
    decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut reader = decoder.read_info().ok()?;
    let (width, height, color_type) = {
        let info = reader.info();
        (info.width, info.height, info.color_type)
    };
    if width == 0 || height == 0 || width > 2048 || height > 2048 {
        return None;
    }
    let mut buf = vec![0u8; reader.output_buffer_size()?];
    let frame = reader.next_frame(&mut buf).ok()?;
    let data = &buf[..frame.buffer_size()];
    let w = width as usize;
    let h = height as usize;

    let channels = match color_type {
        png::ColorType::Rgba => 4usize,
        png::ColorType::Rgb => 3usize,
        png::ColorType::GrayscaleAlpha => 2usize,
        png::ColorType::Grayscale => 1usize,
        png::ColorType::Indexed => return None, // EXPAND transforms Indexed -> Rgb/Rgba
    };
    if data.len() < w * h * channels {
        return None;
    }

    let mut out = vec![0u8; ICON_SIG_DIM * ICON_SIG_DIM * 4];
    for gy in 0..ICON_SIG_DIM {
        let y0 = (gy * h) / ICON_SIG_DIM;
        let y1 = (((gy + 1) * h) / ICON_SIG_DIM).max(y0 + 1).min(h);
        for gx in 0..ICON_SIG_DIM {
            let x0 = (gx * w) / ICON_SIG_DIM;
            let x1 = (((gx + 1) * w) / ICON_SIG_DIM).max(x0 + 1).min(w);

            let mut r_sum = 0u64;
            let mut g_sum = 0u64;
            let mut b_sum = 0u64;
            let mut a_sum = 0u64;
            let mut count = 0u64;

            for y in y0..y1 {
                for x in x0..x1 {
                    let idx = (y * w + x) * channels;
                    let (r, g, b, a) = match channels {
                        4 => (data[idx], data[idx + 1], data[idx + 2], data[idx + 3]),
                        3 => (data[idx], data[idx + 1], data[idx + 2], 255),
                        2 => (data[idx], data[idx], data[idx], data[idx + 1]),
                        _ => (data[idx], data[idx], data[idx], 255),
                    };
                    r_sum += r as u64;
                    g_sum += g as u64;
                    b_sum += b as u64;
                    a_sum += a as u64;
                    count += 1;
                }
            }

            let dst = (gy * ICON_SIG_DIM + gx) * 4;
            out[dst] = (r_sum / count) as u8;
            out[dst + 1] = (g_sum / count) as u8;
            out[dst + 2] = (b_sum / count) as u8;
            out[dst + 3] = (a_sum / count) as u8;
        }
    }

    Some((width, height, out))
}

pub fn rgba_16x16_mae(a: &[u8], b: &[u8]) -> f32 {
    if a.len() != ICON_SIG_DIM * ICON_SIG_DIM * 4 || b.len() != a.len() {
        return 1.0;
    }
    let mut diff_sum: u64 = 0;
    for (pa, pb) in a.iter().zip(b.iter()) {
        diff_sum += (*pa).abs_diff(*pb) as u64;
    }
    (diff_sum as f32) / ((a.len() as f32) * 255.0)
}

#[cfg(target_os = "windows")]
fn sample_browser_windows_and_exe(aumid: &str) -> (Option<String>, Vec<String>) {
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetWindowTextLengthW, GetWindowTextW, GetWindowThreadProcessId,
        IsWindowVisible,
    };

    let key = browser_key_from_aumid(aumid);
    if key.is_empty() {
        return (None, Vec::new());
    }

    let cache = WINDOW_SAMPLE_CACHE.get_or_init(|| Mutex::new(None));
    if let Ok(g) = cache.lock() {
        if let Some(ref sample) = *g {
            if sample.aumid_key == key && sample.sampled_at.elapsed() < WINDOW_SCAN_TTL {
                return (sample.exe_path.clone(), sample.titles.clone());
            }
        }
    }

    struct CollectState<'a> {
        aumid: &'a str,
        exe_path: Option<String>,
        titles: Vec<String>,
        pid_exe_cache: HashMap<u32, Option<String>>,
    }

    unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> windows::core::BOOL {
        let state = &mut *(lparam.0 as *mut CollectState<'_>);
        if !IsWindowVisible(hwnd).as_bool() {
            return true.into();
        }
        let title_len = GetWindowTextLengthW(hwnd);
        if title_len <= 0 {
            return true.into();
        }
        let mut pid: u32 = 0;
        let _ = GetWindowThreadProcessId(hwnd, Some(&mut pid));
        if pid == 0 {
            return true.into();
        }

        let exe_opt = if let Some(cached) = state.pid_exe_cache.get(&pid) {
            cached.clone()
        } else {
            let mut found = None;
            if let Ok(proc_handle) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) {
                let mut buf = [0u16; 512];
                let mut len = buf.len() as u32;
                if QueryFullProcessImageNameW(
                    proc_handle,
                    PROCESS_NAME_WIN32,
                    windows::core::PWSTR(buf.as_mut_ptr()),
                    &mut len,
                )
                .is_ok()
                {
                    found = Some(String::from_utf16_lossy(&buf[..len as usize]));
                }
                let _ = CloseHandle(proc_handle);
            }
            state.pid_exe_cache.insert(pid, found.clone());
            found
        };

        let Some(exe) = exe_opt else {
            return true.into();
        };
        if !browser_process_matches_aumid(&exe, state.aumid) {
            return true.into();
        }
        if state.exe_path.is_none() {
            state.exe_path = Some(exe);
        }

        let mut title_buf = vec![0u16; (title_len as usize) + 1];
        let copied = GetWindowTextW(hwnd, &mut title_buf);
        if copied > 0 {
            let title = String::from_utf16_lossy(&title_buf[..copied as usize]);
            if !title.trim().is_empty() {
                state.titles.push(title);
            }
        }
        true.into()
    }

    let mut state = CollectState {
        aumid,
        exe_path: None,
        titles: Vec::new(),
        pid_exe_cache: HashMap::new(),
    };
    unsafe {
        let ptr = &mut state as *mut CollectState<'_> as isize;
        let _ = EnumWindows(Some(enum_proc), LPARAM(ptr));
    }

    if let Ok(mut g) = cache.lock() {
        *g = Some(BrowserWindowSample {
            aumid_key: key.to_string(),
            sampled_at: Instant::now(),
            exe_path: state.exe_path.clone(),
            titles: state.titles.clone(),
        });
    }

    (state.exe_path, state.titles)
}

#[cfg(not(target_os = "windows"))]
fn sample_browser_windows_and_exe(_aumid: &str) -> (Option<String>, Vec<String>) {
    (None, Vec::new())
}

#[cfg(target_os = "windows")]
fn cached_browser_exe_signature(exe_path: &str) -> Option<Vec<u8>> {
    use crate::models::app_identity::IconSourceDescriptor;
    use crate::platform::app_discovery::extract_icon_png;

    let cache = BROWSER_EXE_SIG_CACHE.get_or_init(|| Mutex::new(HashMap::new()));
    if let Ok(g) = cache.lock() {
        if let Some(existing) = g.get(exe_path) {
            return existing.clone();
        }
    }

    let sig = extract_icon_png(
        &IconSourceDescriptor::Executable {
            path: exe_path.to_string(),
            icon_index: 0,
        },
        64,
    )
    .ok()
    .and_then(|bytes| downsample_png_16x16_rgba(&bytes).map(|(_, _, rgba)| rgba));

    if let Ok(mut g) = cache.lock() {
        g.insert(exe_path.to_string(), sig.clone());
    }
    sig
}

#[cfg(not(target_os = "windows"))]
fn cached_browser_exe_signature(_exe_path: &str) -> Option<Vec<u8>> {
    None
}

/// Evaluates whether the SMTC thumbnail bytes represent the browser's own fallback icon
/// rather than genuine track/video artwork. Pure logic separated for deterministic unit testing.
pub fn evaluate_browser_fallback_thumbnail(
    thumbnail_bytes: Option<&[u8]>,
    browser_exe_sig_16x16: Option<&[u8]>,
    ctx_has_media_artwork: Option<bool>,
    site_id: Option<&str>,
    smtc_title: &str,
    smtc_artist: &str,
    smtc_album: &str,
) -> bool {
    let Some(bytes) = thumbnail_bytes else {
        return false;
    };
    if let Some(has_art) = ctx_has_media_artwork {
        return !has_art;
    }

    // JPEGs are never browser application icons on Windows.
    if bytes.starts_with(&[0xFF, 0xD8]) {
        return false;
    }

    if let Some((w, h, thumb_sig)) = downsample_png_16x16_rgba(bytes) {
        let is_square = w.abs_diff(h) <= 2 && w <= 512;
        if is_square {
            if let Some(browser_sig) = browser_exe_sig_16x16 {
                if rgba_16x16_mae(&thumb_sig, browser_sig) <= BROWSER_ICON_MAE_THRESHOLD {
                    return true;
                }
            }
            // DRM sites (Netflix, Disney+, Prime Video) that report only their platform title
            // and omit artist/album metadata emit browser app icons as square PNG thumbnails.
            if let Some(sid) = site_id {
                let is_drm_generic = matches!(sid, "netflix" | "disney_plus" | "prime_video")
                    && smtc_artist.trim().is_empty()
                    && smtc_album.trim().is_empty()
                    && resolve_site_from_smtc_metadata(smtc_title, "", "").is_some();
                if is_drm_generic {
                    return true;
                }
            }
        }
    }

    false
}

fn track_site_cache_key(
    source_app_id: &str,
    smtc_title: &str,
    smtc_artist: &str,
) -> Option<String> {
    let title = smtc_title.trim().to_ascii_lowercase();
    if title.is_empty() {
        return None;
    }
    let browser_key = browser_key_from_aumid(source_app_id);
    if browser_key.is_empty() {
        return None;
    }
    Some(format!(
        "{browser_key}::{title}::{}",
        smtc_artist.trim().to_ascii_lowercase()
    ))
}

fn resolve_media_site_with_windows(
    source_app_id: &str,
    smtc_title: &str,
    smtc_artist: &str,
    smtc_album: &str,
    browser_context: Option<&BrowserMediaContext>,
    thumbnail_bytes: Option<&[u8]>,
    exe_path: Option<&str>,
    win_titles: &[String],
) -> ResolvedMediaSite {
    if !is_browser_aumid(source_app_id) {
        return ResolvedMediaSite::default();
    }

    let matched_ctx =
        browser_context.filter(|ctx| browser_context_matches_session(ctx, smtc_title, smtc_artist));

    let mut site = matched_ctx.and_then(resolve_site_from_context);
    let mut site_icon_data_url =
        matched_ctx.and_then(|ctx| sanitize_favicon_data_url(ctx.favicon_data_url.as_deref()));
    let mut ctx_has_art = matched_ctx.and_then(|ctx| ctx.has_media_artwork);

    if site.is_none() {
        site = resolve_site_from_smtc_metadata(smtc_title, smtc_artist, smtc_album);
    }

    if site.is_none() {
        site = pick_site_from_window_titles(win_titles, smtc_title);
    }

    let cache_key = track_site_cache_key(source_app_id, smtc_title, smtc_artist);
    let cache = TRACK_SITE_CACHE.get_or_init(|| Mutex::new(HashMap::new()));

    if let Some((ref id, ref name)) = site {
        if let Some(ref key) = cache_key {
            if let Ok(mut g) = cache.lock() {
                if let Some(prev) = g.get(key) {
                    if prev.site_id == *id {
                        if site_icon_data_url.is_none() {
                            site_icon_data_url = prev.site_icon_data_url.clone();
                        }
                        if ctx_has_art.is_none() {
                            ctx_has_art = prev.has_media_artwork;
                        }
                    }
                }
                if g.len() >= MAX_TRACK_SITE_CACHE && !g.contains_key(key) {
                    if let Some(oldest_key) = g
                        .iter()
                        .min_by_key(|(_, v)| v.last_seen)
                        .map(|(k, _)| k.clone())
                    {
                        g.remove(&oldest_key);
                    }
                }
                g.insert(
                    key.clone(),
                    TrackSiteCacheEntry {
                        site_id: id.clone(),
                        site_name: name.clone(),
                        site_icon_data_url: site_icon_data_url.clone(),
                        has_media_artwork: ctx_has_art,
                        last_seen: Instant::now(),
                    },
                );
            }
        }
    } else if let Some(ref key) = cache_key {
        // User switched to another tab while this media track keeps playing in the background:
        // preserve the previously confirmed website identity & icon for this playing track.
        if let Ok(mut g) = cache.lock() {
            if let Some(entry) = g.get_mut(key) {
                entry.last_seen = Instant::now();
                site = Some((entry.site_id.clone(), entry.site_name.clone()));
                if site_icon_data_url.is_none() {
                    site_icon_data_url = entry.site_icon_data_url.clone();
                }
                if ctx_has_art.is_none() {
                    ctx_has_art = entry.has_media_artwork;
                }
            }
        }
    }

    let (site_id, site_name) = match site {
        Some((id, name)) => (Some(id), Some(name)),
        None => (None, None),
    };

    if site_id.is_none() {
        site_icon_data_url = None;
    }

    let browser_sig = exe_path.and_then(cached_browser_exe_signature);
    let artwork_is_browser_fallback = evaluate_browser_fallback_thumbnail(
        thumbnail_bytes,
        browser_sig.as_deref(),
        ctx_has_art,
        site_id.as_deref(),
        smtc_title,
        smtc_artist,
        smtc_album,
    );

    ResolvedMediaSite {
        site_id,
        site_name,
        site_icon_data_url,
        artwork_is_browser_fallback,
    }
}

/// Resolves website identity, optional favicon data URL, and whether the SMTC thumbnail is a
/// browser fallback icon for any GSMTC media session.
pub fn resolve_media_site(
    source_app_id: &str,
    smtc_title: &str,
    smtc_artist: &str,
    smtc_album: &str,
    browser_context: Option<&BrowserMediaContext>,
    thumbnail_bytes: Option<&[u8]>,
) -> ResolvedMediaSite {
    if !is_browser_aumid(source_app_id) {
        return ResolvedMediaSite::default();
    }
    let (exe_path, win_titles) = sample_browser_windows_and_exe(source_app_id);
    resolve_media_site_with_windows(
        source_app_id,
        smtc_title,
        smtc_artist,
        smtc_album,
        browser_context,
        thumbnail_bytes,
        exe_path.as_deref(),
        &win_titles,
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn solid_png(width: u32, height: u32, rgba: [u8; 4]) -> Vec<u8> {
        let mut buf = Vec::new();
        {
            let mut encoder = png::Encoder::new(&mut buf, width, height);
            encoder.set_color(png::ColorType::Rgba);
            encoder.set_depth(png::BitDepth::Eight);
            let mut writer = encoder.write_header().unwrap();
            let pixels = rgba.repeat((width * height) as usize);
            writer.write_image_data(&pixels).unwrap();
        }
        buf
    }

    #[test]
    fn resolves_sites_from_browser_window_titles() {
        assert_eq!(
            resolve_site_from_window_title("Big Buck Bunny - YouTube - Brave"),
            Some(("youtube".into(), "YouTube".into()))
        );
        assert_eq!(
            resolve_site_from_window_title("Arcane | Netflix - Google Chrome"),
            Some(("netflix".into(), "Netflix".into()))
        );
        assert_eq!(
            resolve_site_from_window_title("Netflix - Microsoft Edge"),
            Some(("netflix".into(), "Netflix".into()))
        );
        assert_eq!(
            resolve_site_from_window_title("Lofi Beats - YouTube Music \u{2014} Mozilla Firefox"),
            Some(("youtube_music".into(), "YouTube Music".into()))
        );
        assert_eq!(
            resolve_site_from_window_title("GitHub - Dashboard - Brave"),
            None
        );
    }

    #[test]
    fn resolves_sites_from_context_hosts_and_sanitizes_favicons() {
        let netflix_ctx = BrowserMediaContext {
            host: "www.netflix.com".into(),
            favicon_data_url: Some("data:image/png;base64,iVBORw0KGgo=".into()),
            has_media_artwork: Some(false),
            ..BrowserMediaContext::default()
        };
        assert_eq!(
            resolve_site_from_context(&netflix_ctx),
            Some(("netflix".into(), "Netflix".into()))
        );
        assert!(sanitize_favicon_data_url(netflix_ctx.favicon_data_url.as_deref()).is_some());
        assert_eq!(sanitize_favicon_data_url(Some("javascript:alert(1)")), None);

        let generic_ctx = BrowserMediaContext {
            host: "fptplay.vn".into(),
            site_name: "FPT Play".into(),
            ..BrowserMediaContext::default()
        };
        assert_eq!(
            resolve_site_from_context(&generic_ctx),
            Some(("site:fptplay.vn".into(), "FPT Play".into()))
        );
    }

    #[test]
    fn detects_browser_fallback_artwork_via_signature_extension_and_drm_guard() {
        let orange_icon = solid_png(64, 64, [242, 92, 25, 255]);
        let (_, _, browser_sig) = downsample_png_16x16_rgba(&orange_icon).unwrap();
        let (_, _, different_sig) =
            downsample_png_16x16_rgba(&solid_png(64, 64, [20, 120, 220, 255])).unwrap();

        // Extension explicitly marks missing page artwork -> true
        assert!(evaluate_browser_fallback_thumbnail(
            Some(&orange_icon),
            None,
            Some(false),
            Some("youtube"),
            "Some Video",
            "Author",
            ""
        ));
        // Extension confirms real page artwork -> false even if anything else looks suspicious
        assert!(!evaluate_browser_fallback_thumbnail(
            Some(&orange_icon),
            Some(&browser_sig),
            Some(true),
            Some("youtube"),
            "Some Video",
            "Author",
            ""
        ));
        // Matching 16x16 browser exe icon signature -> true
        assert!(evaluate_browser_fallback_thumbnail(
            Some(&orange_icon),
            Some(&browser_sig),
            None,
            Some("youtube"),
            "Cool Video",
            "Creator",
            ""
        ));
        // Non-matching real cover -> false
        assert!(!evaluate_browser_fallback_thumbnail(
            Some(&orange_icon),
            Some(&different_sig),
            None,
            Some("youtube"),
            "Cool Video",
            "Creator",
            ""
        ));
        // JPEG artwork is never a browser app icon
        assert!(!evaluate_browser_fallback_thumbnail(
            Some(&[0xFF, 0xD8, 0xFF, 0xE0]),
            Some(&browser_sig),
            None,
            Some("netflix"),
            "Netflix",
            "",
            ""
        ));
        // Netflix DRM generic title guard without exe signature -> true
        assert!(evaluate_browser_fallback_thumbnail(
            Some(&orange_icon),
            None,
            None,
            Some("netflix"),
            "Netflix",
            "",
            ""
        ));
    }

    #[test]
    fn non_browser_sessions_keep_native_artwork_untouched() {
        let icon = solid_png(64, 64, [30, 215, 96, 255]);
        let resolved = resolve_media_site(
            "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify",
            "Song A",
            "Artist",
            "Album",
            None,
            Some(&icon),
        );
        assert_eq!(resolved, ResolvedMediaSite::default());
    }

    #[test]
    fn switching_to_another_tab_never_hijacks_playing_youtube_site_or_icon() {
        // 1. User is actively watching YouTube tab: site + favicon resolved and cached for track.
        let yt_favicon = "data:image/png;base64,YOUTUBE_FAV";
        let yt_ctx = BrowserMediaContext {
            host: "www.youtube.com".into(),
            title: "Lo-fi Coding Session".into(),
            site_name: "YouTube".into(),
            favicon_data_url: Some(yt_favicon.into()),
            has_media_artwork: Some(true),
            is_audible: Some(true),
            ..BrowserMediaContext::default()
        };
        let initial = resolve_media_site_with_windows(
            "Brave",
            "Lo-fi Coding Session",
            "ChillBeats",
            "",
            Some(&yt_ctx),
            None,
            None,
            &["Lo-fi Coding Session - YouTube - Brave".to_string()],
        );
        assert_eq!(initial.site_id.as_deref(), Some("youtube"));
        assert_eq!(initial.site_icon_data_url.as_deref(), Some(yt_favicon));

        // 2. User switches to a different tab (e.g. Twitch or Netflix preview), while YouTube keeps playing.
        let twitch_ctx = BrowserMediaContext {
            host: "www.twitch.tv".into(),
            title: "Some Streamer".into(),
            site_name: "Twitch".into(),
            favicon_data_url: Some("data:image/png;base64,TWITCH_FAV".into()),
            is_audible: Some(false),
            ..BrowserMediaContext::default()
        };
        let after_tab_switch = resolve_media_site_with_windows(
            "Brave",
            "Lo-fi Coding Session",
            "ChillBeats",
            "",
            Some(&twitch_ctx),
            None,
            None,
            &["Some Streamer - Twitch - Brave".to_string()],
        );
        assert_eq!(after_tab_switch.site_id.as_deref(), Some("youtube"));
        assert_eq!(after_tab_switch.site_name.as_deref(), Some("YouTube"));
        assert_eq!(
            after_tab_switch.site_icon_data_url.as_deref(),
            Some(yt_favicon)
        );

        // 3. Unrelated single window title must never resolve when SMTC title does not agree.
        assert_eq!(
            pick_site_from_window_titles(
                &["Unrelated Stream - Twitch - Brave".to_string()],
                "Brand New Podcast"
            ),
            None
        );
    }
}
