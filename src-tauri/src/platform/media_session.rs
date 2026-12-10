use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use crate::models::liquid_glass::{
    BrowserMediaContext, MediaSessionInfo, MediaSessionSummary, SmtcPlaybackType,
};

static CACHED_ARTWORK: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);
static SELECTED_SESSION_ID: Mutex<Option<String>> = Mutex::new(None);
static IN_MEMORY_BROWSER_CTX: Mutex<Option<(BrowserMediaContext, f64)>> = Mutex::new(None);
static PROCESS_EPOCH: OnceLock<Instant> = OnceLock::new();

const BROWSER_CTX_STALE_MS: f64 = 14_000.0;


/// Longest a media-session (GSMTC) call may block its caller. WinRT `join()` waits forever, and a
/// browser's session can stop answering while it changes state (page load, video fullscreen): the
/// shared watcher thread then froze the island's fullscreen show/hide with it.
#[cfg(target_os = "windows")]
const GSMTC_CALL_TIMEOUT: std::time::Duration = std::time::Duration::from_millis(1500);

/// `join()` with [`GSMTC_CALL_TIMEOUT`]: on timeout the operation is cancelled and an error
/// returned, so callers fall back exactly as they do for a failed call.
#[cfg(target_os = "windows")]
fn join_timeout<T: windows::core::RuntimeType + 'static>(
    op: &windows_future::IAsyncOperation<T>,
) -> windows::core::Result<T> {
    let (tx, rx) = std::sync::mpsc::sync_channel::<()>(1);
    op.when(move |_| {
        let _ = tx.try_send(());
    })?;
    match rx.recv_timeout(GSMTC_CALL_TIMEOUT) {
        Ok(()) => op.GetResults(),
        Err(_) => {
            let _ = op.Cancel();
            tracing::warn!(
                "media session call did not answer within {} ms; skipped",
                GSMTC_CALL_TIMEOUT.as_millis()
            );
            Err(windows::Win32::Foundation::E_ABORT.into())
        }
    }
}

pub fn monotonic_now_ms() -> f64 {
    let origin = PROCESS_EPOCH.get_or_init(Instant::now);
    origin.elapsed().as_secs_f64() * 1000.0
}

fn browser_context_file_path() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA")
        .map(|base| PathBuf::from(base).join("WinThemeStudio").join("browser-media.json"))
}

pub fn set_browser_media_context(ctx: Option<BrowserMediaContext>) {
    if let Ok(mut g) = IN_MEMORY_BROWSER_CTX.lock() {
        *g = ctx.map(|mut c| {
            let now = monotonic_now_ms();
            if c.updated_at_ms <= 0.0 {
                c.updated_at_ms = now;
            }
            (c, now)
        });
    }
}

pub fn set_selected_session_id(session_id: Option<String>) {
    if let Ok(mut g) = SELECTED_SESSION_ID.lock() {
        *g = session_id.filter(|s| !s.trim().is_empty());
    }
}

pub fn get_selected_session_id() -> Option<String> {
    SELECTED_SESSION_ID.lock().ok().and_then(|g| g.clone())
}

/// Pinned media target `(session_id, source_app_id)`. While set, session selection prefers it
/// over the manual selection and the "currently playing" heuristic, and never silently swaps
/// it for another app: when it disappears the snapshot reports `pinned_session_available: false`.
static PINNED_TARGET: std::sync::Mutex<Option<(String, String)>> = std::sync::Mutex::new(None);

pub fn set_pinned_target(target: Option<(String, String)>) {
    if let Ok(mut g) = PINNED_TARGET.lock() {
        *g = target.filter(|(sid, aumid)| !sid.trim().is_empty() || !aumid.trim().is_empty());
    }
}

pub fn get_pinned_target() -> Option<(String, String)> {
    PINNED_TARGET.lock().ok().and_then(|g| g.clone())
}

/// Index of the session matching the pin: exact session id first, then the same app.
pub fn match_pinned_index<'a, I>(pin: &(String, String), sessions: I) -> Option<usize>
where
    I: IntoIterator<Item = (&'a str, &'a str)> + Clone,
{
    let (pin_sid, pin_aumid) = pin;
    sessions
        .clone()
        .into_iter()
        .position(|(sid, aumid)| sid == pin_sid && (pin_aumid.is_empty() || aumid == pin_aumid))
        .or_else(|| {
            if pin_aumid.is_empty() {
                None
            } else {
                sessions.into_iter().position(|(_, aumid)| aumid == pin_aumid)
            }
        })
}

fn pinned_availability(info: &MediaSessionInfo) -> Option<bool> {
    let pin = get_pinned_target()?;
    if info.sessions.is_empty() {
        // Single-session fallback path: compare against the active session itself.
        return Some(
            info.has_session
                && (info.active_session_id == pin.0 || (!pin.1.is_empty() && info.source_app_id == pin.1)),
        );
    }
    let found = match_pinned_index(
        &pin,
        info.sessions.iter().map(|s| (s.session_id.as_str(), s.source_app_id.as_str())),
    )
    .is_some();
    Some(found)
}

fn read_fresh_browser_context() -> Option<BrowserMediaContext> {
    let now = monotonic_now_ms();
    if let Ok(g) = IN_MEMORY_BROWSER_CTX.lock() {
        if let Some((ctx, recorded_at)) = g.as_ref() {
            if now - *recorded_at <= BROWSER_CTX_STALE_MS {
                return Some(ctx.clone());
            }
        }
    }

    let path = browser_context_file_path()?;
    let meta = std::fs::metadata(&path).ok()?;
    let modified = meta.modified().ok()?;
    let age_s = SystemTime::now()
        .duration_since(modified)
        .map(|d| d.as_secs_f64())
        .unwrap_or(9999.0);
    if age_s > (BROWSER_CTX_STALE_MS / 1000.0) {
        return None;
    }
    let raw = std::fs::read_to_string(&path).ok()?;
    let mut ctx: BrowserMediaContext = serde_json::from_str(&raw).ok()?;
    if ctx.source.is_empty() {
        ctx.source = "browser".into();
    }
    Some(ctx)
}

pub fn friendly_app_name(aumid: &str) -> String {
    let lower = aumid.to_ascii_lowercase();
    if lower.contains("spotify") {
        return "Spotify".into();
    }
    if lower.contains("applemusic") || lower.contains("itunes") {
        return "Apple Music".into();
    }
    if lower.contains("msedge") || lower.contains("edge") {
        return "Microsoft Edge".into();
    }
    if lower.contains("chrome") {
        return "Google Chrome".into();
    }
    if lower.contains("firefox") {
        return "Firefox".into();
    }
    if lower.contains("brave") {
        return "Brave".into();
    }
    if lower.contains("opera") {
        return "Opera".into();
    }
    if lower.contains("vlc") {
        return "VLC Media Player".into();
    }
    if lower.contains("zunevideo") || lower.contains("zunemusic") || lower.contains("mediaplayer") {
        return "Windows Media Player".into();
    }
    if lower.contains("potplayer") {
        return "PotPlayer".into();
    }
    if lower.contains("mpv") {
        return "mpv".into();
    }
    if lower.contains("foobar2000") {
        return "foobar2000".into();
    }
    if lower.contains("tidal") {
        return "TIDAL".into();
    }
    if lower.contains("deezer") {
        return "Deezer".into();
    }
    if lower.contains("musicbee") {
        return "MusicBee".into();
    }

    let trimmed = aumid.split('!').next().unwrap_or(aumid);
    let last = trimmed
        .rsplit(|c| c == '\\' || c == '/')
        .next()
        .unwrap_or(trimmed);
    let clean = last.strip_suffix(".exe").unwrap_or(last);
    if let Some((brand, _)) = clean.split_once('_') {
        return brand.rsplit('.').next().unwrap_or(brand).to_string();
    }
    if clean.is_empty() {
        "Windows Media Session".into()
    } else {
        clean.to_string()
    }
}

fn is_browser_aumid(aumid: &str) -> bool {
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

fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

pub struct MediaSessionPlatform;

impl MediaSessionPlatform {
    #[cfg(target_os = "windows")]
    fn collect_sessions() -> Option<(
        String,
        Vec<MediaSessionSummary>,
        windows::Media::Control::GlobalSystemMediaTransportControlsSession,
    )> {
        use windows::Media::Control::{
            GlobalSystemMediaTransportControlsSession,
            GlobalSystemMediaTransportControlsSessionManager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus,
        };

        let mgr = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| join_timeout(&op))
            .ok()?;

        let selected_pref = get_selected_session_id();
        let current_aumid = mgr
            .GetCurrentSession()
            .ok()
            .and_then(|s| s.SourceAppUserModelId().ok())
            .map(|h| h.to_string())
            .unwrap_or_default();

        let mut entries: Vec<(
            String,
            MediaSessionSummary,
            GlobalSystemMediaTransportControlsSession,
            bool,
        )> = Vec::new();

        if let Ok(sessions) = mgr.GetSessions() {
            let count = sessions.Size().unwrap_or(0);
            for idx in 0..count {
                let Ok(session) = sessions.GetAt(idx) else {
                    continue;
                };
                let Ok(props) = session.TryGetMediaPropertiesAsync().and_then(|op| join_timeout(&op)) else {
                    continue;
                };
                let title = props.Title().map(|h| h.to_string()).unwrap_or_default();
                if title.is_empty() {
                    continue;
                }
                let artist = props.Artist().map(|h| h.to_string()).unwrap_or_default();
                let album = props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default();
                let source_app_id = session
                    .SourceAppUserModelId()
                    .map(|h| h.to_string())
                    .unwrap_or_else(|_| format!("session-{idx}"));
                let session_id = format!("{source_app_id}#{idx}");
                let source_app_name = friendly_app_name(&source_app_id);

                let playback_info = session.GetPlaybackInfo().ok();
                let is_playing = playback_info
                    .as_ref()
                    .and_then(|info| info.PlaybackStatus().ok())
                    .map(|st| st == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
                    .unwrap_or(false);

                let playback_type_hint = Self::extract_playback_type(playback_info.as_ref());
                let has_artwork = props.Thumbnail().is_ok();

                let summary = MediaSessionSummary {
                    session_id: session_id.clone(),
                    source_app_id,
                    source_app_name,
                    title,
                    artist,
                    album,
                    is_playing,
                    playback_type_hint,
                    has_artwork,
                };
                entries.push((session_id, summary, session, is_playing));
            }
        }

        if entries.is_empty() {
            let fallback = mgr.GetCurrentSession().ok()?;
            let aumid = fallback
                .SourceAppUserModelId()
                .map(|h| h.to_string())
                .unwrap_or_else(|_| "current".into());
            return Some((format!("{aumid}#0"), Vec::new(), fallback));
        }

        let pinned = get_pinned_target();
        let pinned_idx = pinned.as_ref().and_then(|pin| {
            match_pinned_index(pin, entries.iter().map(|(sid, s, _, _)| (sid.as_str(), s.source_app_id.as_str())))
        });
        let chosen_idx = pinned_idx
            .or_else(|| selected_pref
            .as_deref()
            .and_then(|pref| {
                entries
                    .iter()
                    .position(|(sid, summary, _, _)| sid == pref || summary.source_app_id == pref)
            })
            .or_else(|| entries.iter().position(|(_, _, _, playing)| *playing))
            .or_else(|| {
                if current_aumid.is_empty() {
                    None
                } else {
                    entries
                        .iter()
                        .position(|(_, s, _, _)| s.source_app_id == current_aumid)
                }
            }))
            .unwrap_or(0);

        let summaries: Vec<MediaSessionSummary> =
            entries.iter().map(|(_, s, _, _)| s.clone()).collect();
        let (chosen_id, _, chosen_session, _) = entries.swap_remove(chosen_idx);
        Some((chosen_id, summaries, chosen_session))
    }

    #[cfg(target_os = "windows")]
    fn extract_playback_type(
        info: Option<&windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackInfo>,
    ) -> SmtcPlaybackType {
        let Some(pb) = info else {
            return SmtcPlaybackType::Unknown;
        };
        let Ok(pb_ref) = pb.PlaybackType() else {
            return SmtcPlaybackType::Unknown;
        };
        let Ok(val) = pb_ref.Value() else {
            return SmtcPlaybackType::Unknown;
        };
        // MediaPlaybackType enum integer mapping: Unknown = 0, Music = 1, Video = 2, Image = 3
        match val.0 {
            1 => SmtcPlaybackType::Music,
            2 => SmtcPlaybackType::Video,
            3 => SmtcPlaybackType::Image,
            _ => SmtcPlaybackType::Unknown,
        }
    }

    #[cfg(target_os = "windows")]
    fn pick_best_session() -> Option<windows::Media::Control::GlobalSystemMediaTransportControlsSession>
    {
        Self::collect_sessions().map(|(_, _, s)| s)
    }

    /// Active session snapshot plus pinned-session availability.
    pub fn read_active_session() -> MediaSessionInfo {
        let mut info = Self::read_active_session_raw();
        info.pinned_session_available = pinned_availability(&info);
        info
    }

    #[cfg(target_os = "windows")]
    fn read_active_session_raw() -> MediaSessionInfo {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionPlaybackStatus;
        use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};

        let Some((active_session_id, sessions, session)) = Self::collect_sessions() else {
            return MediaSessionInfo {
                selected_session_id: get_selected_session_id(),
                ..MediaSessionInfo::default()
            };
        };

        let props = match session.TryGetMediaPropertiesAsync().and_then(|op| join_timeout(&op)) {
            Ok(p) => p,
            Err(_) => {
                return MediaSessionInfo {
                    sessions,
                    selected_session_id: get_selected_session_id(),
                    ..MediaSessionInfo::default()
                };
            }
        };

        let title = props.Title().map(|h| h.to_string()).unwrap_or_default();
        if title.is_empty() {
            return MediaSessionInfo {
                sessions,
                selected_session_id: get_selected_session_id(),
                ..MediaSessionInfo::default()
            };
        }
        let artist = props.Artist().map(|h| h.to_string()).unwrap_or_default();
        let album = props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default();
        let source_app_id = session
            .SourceAppUserModelId()
            .map(|h| h.to_string())
            .unwrap_or_default();
        let source_app_name = friendly_app_name(&source_app_id);

        let playback_info = session.GetPlaybackInfo().ok();
        let status = playback_info
            .as_ref()
            .and_then(|info| info.PlaybackStatus().ok());
        let is_playing =
            status == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing);
        let is_paused =
            status == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Paused)
                || status == Some(GlobalSystemMediaTransportControlsSessionPlaybackStatus::Stopped);

        let playback_type_hint = Self::extract_playback_type(playback_info.as_ref());

        let (can_play_pause, can_seek, can_skip_next, can_skip_previous) = playback_info
            .as_ref()
            .and_then(|info| info.Controls().ok())
            .map(|c| {
                let pp = c.IsPlayEnabled().unwrap_or(true) || c.IsPauseEnabled().unwrap_or(true);
                let seek = c.IsPlaybackPositionEnabled().unwrap_or(false);
                let next = c.IsNextEnabled().unwrap_or(false);
                let prev = c.IsPreviousEnabled().unwrap_or(false);
                (pp, seek, next, prev)
            })
            .unwrap_or((true, false, false, false));

        let (can_shuffle, can_repeat) = playback_info
            .as_ref()
            .and_then(|info| info.Controls().ok())
            .map(|c| (c.IsShuffleEnabled().unwrap_or(false), c.IsRepeatEnabled().unwrap_or(false)))
            .unwrap_or((false, false));
        let shuffle_active = playback_info
            .as_ref()
            .and_then(|info| info.IsShuffleActive().ok())
            .and_then(|r| r.Value().ok())
            .unwrap_or(false);
        let repeat_mode = playback_info
            .as_ref()
            .and_then(|info| info.AutoRepeatMode().ok())
            .and_then(|r| r.Value().ok())
            .map(|m| match m {
                windows::Media::MediaPlaybackAutoRepeatMode::Track => "track",
                windows::Media::MediaPlaybackAutoRepeatMode::List => "list",
                _ => "none",
            })
            .unwrap_or("none")
            .to_string();

        let playback_rate = playback_info
            .as_ref()
            .and_then(|info| info.PlaybackRate().ok())
            .and_then(|r| r.GetDouble().ok())
            .filter(|r| *r > 0.05 && *r <= 4.0)
            .unwrap_or(1.0);

        let track_id = format!("{active_session_id}::{title}::{artist}::{album}");
        let cached_art = CACHED_ARTWORK.lock().ok().and_then(|g| {
            g.as_ref()
                .and_then(|(k, art)| if k == &track_id { Some(art.clone()) } else { None })
        });

        let artwork_data_url = match cached_art {
            Some(art) => art,
            None => {
                let extracted =
                    props
                        .Thumbnail()
                        .ok()
                        .and_then(|thumb_ref: IRandomAccessStreamReference| {
                            let stream = join_timeout(&thumb_ref.OpenReadAsync().ok()?).ok()?;
                            let size = stream.Size().ok()? as u32;
                            if size == 0 || size > 2_000_000 {
                                return None;
                            }
                            let input = stream.GetInputStreamAt(0).ok()?;
                            let reader = DataReader::CreateDataReader(&input).ok()?;
                            join_timeout(&reader.LoadAsync(size).ok()?).ok()?;
                            let mut bytes = vec![0u8; size as usize];
                            reader.ReadBytes(&mut bytes).ok()?;
                            let b64 = encode_base64(&bytes);
                            Some(format!("data:image/png;base64,{b64}"))
                        });
                if let Ok(mut g) = CACHED_ARTWORK.lock() {
                    *g = Some((track_id.clone(), extracted.clone()));
                }
                extracted
            }
        };

        const UNIX_EPOCH_IN_WINDOWS_100NS: i64 = 116_444_736_000_000_000;
        let now_windows_ticks: i64 = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| (d.as_nanos() / 100) as i64 + UNIX_EPOCH_IN_WINDOWS_100NS)
            .unwrap_or(0);

        let (position_seconds, duration_precise_seconds, min_seek_seconds, max_seek_seconds) =
            session
                .GetTimelineProperties()
                .map(|tl| {
                    let start_ticks = tl.StartTime().map(|d| d.Duration).unwrap_or(0);
                    let raw_pos_ticks = tl.Position().map(|d| d.Duration).unwrap_or(0);
                    let end_ticks = tl.EndTime().map(|d| d.Duration).unwrap_or(0);
                    let min_ticks = tl.MinSeekTime().map(|d| d.Duration).unwrap_or(start_ticks);
                    let max_ticks = tl.MaxSeekTime().map(|d| d.Duration).unwrap_or(end_ticks);

                    let duration_s = ((end_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);
                    let min_seek_s = ((min_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);
                    let max_seek_s = ((max_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);
                    let mut pos_s = ((raw_pos_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);

                    if is_playing {
                        if let Ok(last_updated) = tl.LastUpdatedTime() {
                            let last_ticks = last_updated.UniversalTime;
                            if last_ticks > UNIX_EPOCH_IN_WINDOWS_100NS
                                && now_windows_ticks > last_ticks
                            {
                                let elapsed_s = ((now_windows_ticks - last_ticks) as f64
                                    / 10_000_000.0)
                                    .clamp(0.0, 600.0);
                                pos_s += elapsed_s * playback_rate;
                            }
                        }
                    }

                    if duration_s > 0.0 {
                        pos_s = pos_s.clamp(0.0, duration_s);
                    }
                    (pos_s, duration_s, min_seek_s, max_seek_s)
                })
                .unwrap_or((0.0, 0.0, 0.0, 0.0));

        let browser_context = if is_browser_aumid(&source_app_id) {
            read_fresh_browser_context()
        } else {
            None
        };

        MediaSessionInfo {
            has_session: true,
            is_playing,
            is_paused,
            track_id,
            active_session_id,
            source_app_id,
            source_app_name,
            playback_type_hint,
            can_play_pause,
            can_seek: can_seek || (max_seek_seconds > min_seek_seconds && duration_precise_seconds > 0.0),
            can_skip_next,
            can_skip_previous,
            can_shuffle,
            can_repeat,
            shuffle_active,
            repeat_mode,
            min_seek_seconds,
            max_seek_seconds,
            title,
            artist,
            album,
            artwork_data_url,
            progress_seconds: position_seconds.round().max(0.0) as u32,
            duration_seconds: duration_precise_seconds.round().max(0.0) as u32,
            position_seconds,
            duration_precise_seconds,
            playback_rate,
            timestamp_ms: monotonic_now_ms(),
            sessions,
            selected_session_id: get_selected_session_id(),
            browser_context,
            pinned_session_available: None,
        }
    }

    #[cfg(not(target_os = "windows"))]
    fn read_active_session_raw() -> MediaSessionInfo {
        MediaSessionInfo {
            browser_context: read_fresh_browser_context(),
            selected_session_id: get_selected_session_id(),
            ..MediaSessionInfo::default()
        }
    }

    #[cfg(target_os = "windows")]
    pub fn seek_playback(position_seconds: f64) -> Option<f64> {
        let session = Self::pick_best_session()?;
        let tl = session.GetTimelineProperties().ok()?;
        let start_ticks = tl.StartTime().map(|d| d.Duration).unwrap_or(0);
        let end_ticks = tl.EndTime().map(|d| d.Duration).unwrap_or(0);
        let duration_s = ((end_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);

        let clamped_s = if duration_s > 0.0 {
            position_seconds.clamp(0.0, duration_s)
        } else {
            position_seconds.max(0.0)
        };
        let requested_ticks = start_ticks + (clamped_s * 10_000_000.0).round() as i64;
        let ok = session
            .TryChangePlaybackPositionAsync(requested_ticks)
            .and_then(|op| join_timeout(&op))
            .unwrap_or(false);
        if ok {
            Some(clamped_s)
        } else {
            None
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn seek_playback(_position_seconds: f64) -> Option<f64> {
        None
    }

    #[cfg(target_os = "windows")]
    pub fn control_playback(action: &str) -> bool {
        let Some(session) = Self::pick_best_session() else {
            return false;
        };

        match action {
            "play" => session.TryPlayAsync().and_then(|op| join_timeout(&op)).unwrap_or(false),
            "pause" => session.TryPauseAsync().and_then(|op| join_timeout(&op)).unwrap_or(false),
            "toggle" => session
                .TryTogglePlayPauseAsync()
                .and_then(|op| join_timeout(&op))
                .unwrap_or(false),
            "next" => session
                .TrySkipNextAsync()
                .and_then(|op| join_timeout(&op))
                .unwrap_or(false),
            "previous" => session
                .TrySkipPreviousAsync()
                .and_then(|op| join_timeout(&op))
                .unwrap_or(false),
            "shuffle_on" | "shuffle_off" => session
                .TryChangeShuffleActiveAsync(action == "shuffle_on")
                .and_then(|op| join_timeout(&op))
                .unwrap_or(false),
            "repeat_none" | "repeat_track" | "repeat_list" => {
                use windows::Media::MediaPlaybackAutoRepeatMode;
                let mode = match action {
                    "repeat_track" => MediaPlaybackAutoRepeatMode::Track,
                    "repeat_list" => MediaPlaybackAutoRepeatMode::List,
                    _ => MediaPlaybackAutoRepeatMode::None,
                };
                session
                    .TryChangeAutoRepeatModeAsync(mode)
                    .and_then(|op| join_timeout(&op))
                    .unwrap_or(false)
            }
            _ => false,
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn control_playback(_action: &str) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn maps_aumids_to_clean_display_names() {
        assert_eq!(
            friendly_app_name("SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify"),
            "Spotify"
        );
        assert_eq!(friendly_app_name("MSEdge"), "Microsoft Edge");
        assert_eq!(friendly_app_name("vlc.exe"), "VLC Media Player");
        assert_eq!(friendly_app_name("AppleInc.AppleMusicWin_nbev!App"), "Apple Music");
    }

    #[test]
    fn pinned_target_matches_exact_session_then_same_app() {
        let sessions = vec![("Spotify#0", "Spotify.exe"), ("chrome#1", "Chrome"), ("chrome#2", "Chrome")];
        let pin = ("chrome#2".to_string(), "Chrome".to_string());
        assert_eq!(match_pinned_index(&pin, sessions.iter().copied()), Some(2));
        // Index shifted (a tab closed): falls back to the same app, never to another app.
        let shifted = vec![("Spotify#0", "Spotify.exe"), ("chrome#1", "Chrome")];
        assert_eq!(match_pinned_index(&pin, shifted.iter().copied()), Some(1));
        let gone = vec![("Spotify#0", "Spotify.exe")];
        assert_eq!(match_pinned_index(&pin, gone.iter().copied()), None);
    }

    #[test]
    fn stores_selected_session_and_browser_context_in_memory() {
        set_selected_session_id(Some("SpotifyAB.SpotifyMusic#0".into()));
        assert_eq!(
            get_selected_session_id().as_deref(),
            Some("SpotifyAB.SpotifyMusic#0")
        );
        set_selected_session_id(None);
        assert_eq!(get_selected_session_id(), None);

        set_browser_media_context(Some(BrowserMediaContext {
            source: "browser".into(),
            host: "www.youtube.com".into(),
            page_url: "https://www.youtube.com/watch?v=test".into(),
            title: "Test Video".into(),
            artist: "Author".into(),
            has_video_element: true,
            video_width: 1920,
            video_height: 1080,
            duration_seconds: Some(120.0),
            duration_is_infinite: false,
            seekable_start: Some(0.0),
            seekable_end: Some(120.0),
            current_time: Some(12.0),
            paused: false,
            is_live_explicit: false,
            adapter_hint: "youtube-watch".into(),
            updated_at_ms: 0.0,
        }));
        let loaded = read_fresh_browser_context().expect("browser context cached");
        assert_eq!(loaded.host, "www.youtube.com");
        assert_eq!(loaded.video_width, 1920);
        set_browser_media_context(None);
    }
}
