use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use crate::models::liquid_glass::{
    BrowserMediaContext, MediaSessionInfo, MediaSessionSummary, SmtcPlaybackType,
};

/// Thumbnail of the current track, read once and reused until the track changes.
struct CachedThumbnail {
    track_id: String,
    bytes: Option<Vec<u8>>,
    data_url: Option<String>,
    first_seen: Instant,
}

static CACHED_ARTWORK: Mutex<Option<CachedThumbnail>> = Mutex::new(None);

/// Players publish the new title first and its cover a moment later (until then the session still
/// carries the previous cover, or none): re-read the thumbnail for this long after a change.
const THUMBNAIL_SETTLE: std::time::Duration = std::time::Duration::from_millis(4000);

/// Encoded thumbnail the media session gave for `track_id`, if that is still the current track.
pub fn thumbnail_bytes(track_id: &str) -> Option<Vec<u8>> {
    let guard = CACHED_ARTWORK.lock().ok()?;
    guard.as_ref().filter(|c| c.track_id == track_id)?.bytes.clone()
}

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

pub const UNIX_EPOCH_IN_WINDOWS_100NS: i64 = 116_444_736_000_000_000;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct GsmtcTimelineSample {
    pub position_seconds: f64,
    pub duration_seconds: f64,
    pub min_seek_seconds: f64,
    pub max_seek_seconds: f64,
    pub timeline_available: bool,
    pub position_updated_ms: f64,
    pub sample_monotonic_ms: f64,
}

/// Computes an authoritative monotonic timeline snapshot from Windows GSMTC properties.
/// Windows reports `Position` as of `LastUpdatedTime`; when playing, we extrapolate forward
/// strictly bounded by valid duration and playback rate rather than freezing on stale reports.
#[allow(clippy::too_many_arguments)]
pub fn compute_gsmtc_timeline(
    start_ticks: i64,
    raw_pos_ticks: i64,
    end_ticks: i64,
    min_ticks: i64,
    max_ticks: i64,
    last_updated_utc_ticks: Option<i64>,
    now_utc_ticks: i64,
    sample_monotonic_ms: f64,
    is_playing: bool,
    playback_rate: f64,
    can_seek: bool,
) -> GsmtcTimelineSample {
    let duration_s = ((end_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);
    let min_seek_s = ((min_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);
    let max_seek_s = ((max_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);
    let raw_pos_s = ((raw_pos_ticks - start_ticks) as f64 / 10_000_000.0).max(0.0);
    let rate = if playback_rate.is_finite() && playback_rate > 0.05 && playback_rate <= 4.0 {
        playback_rate
    } else {
        1.0
    };

    let timeline_available = duration_s > 0.0 || can_seek || raw_pos_ticks > start_ticks;
    if !timeline_available {
        return GsmtcTimelineSample {
            position_seconds: 0.0,
            duration_seconds: 0.0,
            min_seek_seconds: 0.0,
            max_seek_seconds: 0.0,
            timeline_available: false,
            position_updated_ms: sample_monotonic_ms,
            sample_monotonic_ms,
        };
    }

    let mut pos_s = raw_pos_s;
    let mut updated_ms = sample_monotonic_ms;

    if is_playing {
        if let Some(last_ticks) = last_updated_utc_ticks {
            if last_ticks > UNIX_EPOCH_IN_WINDOWS_100NS && now_utc_ticks > last_ticks {
                let max_extrap_s = if duration_s > 0.0 {
                    duration_s.max(600.0)
                } else {
                    600.0
                };
                let elapsed_s = ((now_utc_ticks - last_ticks) as f64 / 10_000_000.0)
                    .clamp(0.0, max_extrap_s);
                pos_s += elapsed_s * rate;
                updated_ms = (sample_monotonic_ms - elapsed_s * 1000.0).max(0.0);
            }
        }
    }

    if duration_s > 0.0 {
        pos_s = pos_s.clamp(0.0, duration_s);
    }

    GsmtcTimelineSample {
        position_seconds: pos_s,
        duration_seconds: duration_s,
        min_seek_seconds: min_seek_s,
        max_seek_seconds: max_seek_s,
        timeline_available: true,
        position_updated_ms: updated_ms,
        sample_monotonic_ms,
    }
}

/// Event-driven WinRT GSMTC wake pump so playback state, track switches, and seeks trigger
/// immediate watcher synchronization while keeping a calm periodic fallback interval.
pub struct GsmtcEventPump {
    wake_tx: std::sync::mpsc::SyncSender<()>,
    wake_rx: std::sync::mpsc::Receiver<()>,
    #[cfg(target_os = "windows")]
    mgr: Option<windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager>,
    #[cfg(target_os = "windows")]
    mgr_tokens: Vec<i64>,
    #[cfg(target_os = "windows")]
    session_key: String,
    #[cfg(target_os = "windows")]
    session: Option<windows::Media::Control::GlobalSystemMediaTransportControlsSession>,
    #[cfg(target_os = "windows")]
    session_tokens: (Option<i64>, Option<i64>, Option<i64>),
}

impl Default for GsmtcEventPump {
    fn default() -> Self {
        Self::new()
    }
}

impl GsmtcEventPump {
    pub fn new() -> Self {
        let (wake_tx, wake_rx) = std::sync::mpsc::sync_channel(1);
        Self {
            wake_tx,
            wake_rx,
            #[cfg(target_os = "windows")]
            mgr: None,
            #[cfg(target_os = "windows")]
            mgr_tokens: Vec::new(),
            #[cfg(target_os = "windows")]
            session_key: String::new(),
            #[cfg(target_os = "windows")]
            session: None,
            #[cfg(target_os = "windows")]
            session_tokens: (None, None, None),
        }
    }

    #[cfg(target_os = "windows")]
    fn refresh_subscriptions(&mut self, active_session_id: &str) {
        use windows::Foundation::TypedEventHandler;
        use windows::Media::Control::{
            CurrentSessionChangedEventArgs, GlobalSystemMediaTransportControlsSession,
            GlobalSystemMediaTransportControlsSessionManager, MediaPropertiesChangedEventArgs,
            PlaybackInfoChangedEventArgs, SessionsChangedEventArgs,
            TimelinePropertiesChangedEventArgs,
        };

        if self.mgr.is_none() {
            if let Ok(mgr) =
                GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
                    .and_then(|op| join_timeout(&op))
            {
                let tx1 = self.wake_tx.clone();
                if let Ok(tok1) = mgr.CurrentSessionChanged(&TypedEventHandler::<
                    GlobalSystemMediaTransportControlsSessionManager,
                    CurrentSessionChangedEventArgs,
                >::new(move |_, _| {
                    let _ = tx1.try_send(());
                    Ok(())
                })) {
                    self.mgr_tokens.push(tok1);
                }
                let tx2 = self.wake_tx.clone();
                if let Ok(tok2) = mgr.SessionsChanged(&TypedEventHandler::<
                    GlobalSystemMediaTransportControlsSessionManager,
                    SessionsChangedEventArgs,
                >::new(move |_, _| {
                    let _ = tx2.try_send(());
                    Ok(())
                })) {
                    self.mgr_tokens.push(tok2);
                }
                self.mgr = Some(mgr);
            }
        }

        if active_session_id == self.session_key && self.session.is_some() {
            return;
        }

        if let Some(old) = self.session.take() {
            if let Some(t) = self.session_tokens.0.take() {
                let _ = old.RemoveTimelinePropertiesChanged(t);
            }
            if let Some(t) = self.session_tokens.1.take() {
                let _ = old.RemovePlaybackInfoChanged(t);
            }
            if let Some(t) = self.session_tokens.2.take() {
                let _ = old.RemoveMediaPropertiesChanged(t);
            }
        }
        self.session_key = active_session_id.to_string();
        if active_session_id.is_empty() {
            return;
        }

        if let Some((_, _, next_session)) = MediaSessionPlatform::collect_sessions() {
            let tx_tl = self.wake_tx.clone();
            let t_tl = next_session
                .TimelinePropertiesChanged(&TypedEventHandler::<
                    GlobalSystemMediaTransportControlsSession,
                    TimelinePropertiesChangedEventArgs,
                >::new(move |_, _| {
                    let _ = tx_tl.try_send(());
                    Ok(())
                }))
                .ok();
            let tx_pb = self.wake_tx.clone();
            let t_pb = next_session
                .PlaybackInfoChanged(&TypedEventHandler::<
                    GlobalSystemMediaTransportControlsSession,
                    PlaybackInfoChangedEventArgs,
                >::new(move |_, _| {
                    let _ = tx_pb.try_send(());
                    Ok(())
                }))
                .ok();
            let tx_mp = self.wake_tx.clone();
            let t_mp = next_session
                .MediaPropertiesChanged(&TypedEventHandler::<
                    GlobalSystemMediaTransportControlsSession,
                    MediaPropertiesChangedEventArgs,
                >::new(move |_, _| {
                    let _ = tx_mp.try_send(());
                    Ok(())
                }))
                .ok();
            self.session = Some(next_session);
            self.session_tokens = (t_tl, t_pb, t_mp);
        }
    }

    pub fn wait_next(&mut self, active_session_id: &str, timeout: std::time::Duration) {
        #[cfg(target_os = "windows")]
        self.refresh_subscriptions(active_session_id);
        #[cfg(not(target_os = "windows"))]
        let _ = active_session_id;

        let _ = self.wake_rx.recv_timeout(timeout);
        while self.wake_rx.try_recv().is_ok() {}
    }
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

#[derive(serde::Deserialize)]
struct BrowserMediaDiskPayload {
    #[serde(flatten)]
    primary: BrowserMediaContext,
    #[serde(default)]
    tab_snapshots: Vec<BrowserMediaContext>,
}

fn read_fresh_browser_snapshots() -> Vec<BrowserMediaContext> {
    let now = monotonic_now_ms();
    if let Ok(g) = IN_MEMORY_BROWSER_CTX.lock() {
        if let Some((ctx, recorded_at)) = g.as_ref() {
            if now - *recorded_at <= BROWSER_CTX_STALE_MS {
                return vec![ctx.clone()];
            }
        }
    }

    let Some(path) = browser_context_file_path() else {
        return Vec::new();
    };
    let Ok(meta) = std::fs::metadata(&path) else {
        return Vec::new();
    };
    let Ok(modified) = meta.modified() else {
        return Vec::new();
    };
    let age_s = SystemTime::now()
        .duration_since(modified)
        .map(|d| d.as_secs_f64())
        .unwrap_or(9999.0);
    if age_s > (BROWSER_CTX_STALE_MS / 1000.0) {
        return Vec::new();
    }
    let Ok(raw) = std::fs::read_to_string(&path) else {
        return Vec::new();
    };
    let Ok(payload) = serde_json::from_str::<BrowserMediaDiskPayload>(&raw) else {
        return Vec::new();
    };

    let mut snapshots = Vec::with_capacity(1 + payload.tab_snapshots.len());
    let normalize = |mut c: BrowserMediaContext| {
        if c.source.is_empty() {
            c.source = "browser".into();
        }
        c
    };
    if !payload.tab_snapshots.is_empty() {
        for snap in payload.tab_snapshots {
            snapshots.push(normalize(snap));
        }
    } else {
        snapshots.push(normalize(payload.primary));
    }
    snapshots
}

pub fn pick_browser_context_for_session(
    snapshots: &[BrowserMediaContext],
    smtc_title: &str,
    smtc_artist: &str,
) -> Option<BrowserMediaContext> {
    let matching: Vec<&BrowserMediaContext> = snapshots
        .iter()
        .filter(|ctx| {
            crate::platform::media_site::browser_context_matches_session(
                ctx,
                smtc_title,
                smtc_artist,
            )
        })
        .collect();

    matching
        .iter()
        .find(|ctx| !ctx.paused && ctx.is_audible == Some(true))
        .or_else(|| matching.iter().find(|ctx| !ctx.paused))
        .or_else(|| matching.first())
        .map(|ctx| (*ctx).clone())
}

fn read_fresh_browser_context_for_session(
    smtc_title: &str,
    smtc_artist: &str,
) -> Option<BrowserMediaContext> {
    let snapshots = read_fresh_browser_snapshots();
    pick_browser_context_for_session(&snapshots, smtc_title, smtc_artist)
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
        let snapshots = read_fresh_browser_snapshots();
        let chosen_idx = pinned_idx
            .or_else(|| selected_pref
            .as_deref()
            .and_then(|pref| {
                entries
                    .iter()
                    .position(|(sid, summary, _, _)| sid == pref || summary.source_app_id == pref)
            })
            .or_else(|| {
                // Prioritize actively playing sessions backed by an audible browser tab over muted feeds.
                entries.iter().position(|(_, s, _, playing)| {
                    *playing
                        && crate::platform::media_site::is_browser_aumid(&s.source_app_id)
                        && pick_browser_context_for_session(&snapshots, &s.title, &s.artist)
                            .is_some_and(|ctx| !ctx.paused && ctx.is_audible == Some(true))
                })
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
        let previous = CACHED_ARTWORK.lock().ok().and_then(|g| {
            g.as_ref()
                .filter(|c| c.track_id == track_id)
                .map(|c| (c.bytes.clone(), c.data_url.clone(), c.first_seen))
        });
        let first_seen = previous.as_ref().map_or_else(Instant::now, |p| p.2);
        let cached_art = previous
            .filter(|_| first_seen.elapsed() >= THUMBNAIL_SETTLE)
            .map(|(bytes, art, _)| (bytes, art));

        let (raw_thumb_bytes, artwork_data_url) = match cached_art {
            Some((bytes, art)) => (bytes, art),
            None => {
                let extracted_bytes =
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
                            Some(bytes)
                        });
                let data_url = extracted_bytes.as_ref().map(|bytes| {
                    let mime = if bytes.starts_with(&[0xFF, 0xD8]) {
                        "image/jpeg"
                    } else if bytes.starts_with(b"RIFF") {
                        "image/webp"
                    } else {
                        "image/png"
                    };
                    let b64 = encode_base64(bytes);
                    format!("data:{mime};base64,{b64}")
                });
                if let Ok(mut g) = CACHED_ARTWORK.lock() {
                    *g = Some(CachedThumbnail {
                        track_id: track_id.clone(),
                        bytes: extracted_bytes.clone(),
                        data_url: data_url.clone(),
                        first_seen,
                    });
                }
                (extracted_bytes, data_url)
            }
        };

        let now_windows_ticks: i64 = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| (d.as_nanos() / 100) as i64 + UNIX_EPOCH_IN_WINDOWS_100NS)
            .unwrap_or(0);
        let sample_monotonic_ms = monotonic_now_ms();

        let timeline = session
            .GetTimelineProperties()
            .map(|tl| {
                let start_ticks = tl.StartTime().map(|d| d.Duration).unwrap_or(0);
                let raw_pos_ticks = tl.Position().map(|d| d.Duration).unwrap_or(0);
                let end_ticks = tl.EndTime().map(|d| d.Duration).unwrap_or(0);
                let min_ticks = tl.MinSeekTime().map(|d| d.Duration).unwrap_or(start_ticks);
                let max_ticks = tl.MaxSeekTime().map(|d| d.Duration).unwrap_or(end_ticks);
                let last_updated_utc_ticks = tl.LastUpdatedTime().ok().map(|dt| dt.UniversalTime);
                compute_gsmtc_timeline(
                    start_ticks,
                    raw_pos_ticks,
                    end_ticks,
                    min_ticks,
                    max_ticks,
                    last_updated_utc_ticks,
                    now_windows_ticks,
                    sample_monotonic_ms,
                    is_playing,
                    playback_rate,
                    can_seek,
                )
            })
            .unwrap_or(GsmtcTimelineSample {
                position_seconds: 0.0,
                duration_seconds: 0.0,
                min_seek_seconds: 0.0,
                max_seek_seconds: 0.0,
                timeline_available: false,
                position_updated_ms: sample_monotonic_ms,
                sample_monotonic_ms,
            });

        let position_seconds = timeline.position_seconds;
        let duration_precise_seconds = timeline.duration_seconds;
        let min_seek_seconds = timeline.min_seek_seconds;
        let max_seek_seconds = timeline.max_seek_seconds;

        let browser_context = if crate::platform::media_site::is_browser_aumid(&source_app_id) {
            read_fresh_browser_context_for_session(&title, &artist)
        } else {
            None
        };

        let resolved_site = crate::platform::media_site::resolve_media_site(
            &source_app_id,
            &title,
            &artist,
            &album,
            browser_context.as_ref(),
            raw_thumb_bytes.as_deref(),
        );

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
            can_seek: (can_seek || (max_seek_seconds > min_seek_seconds && duration_precise_seconds > 0.0))
                && timeline.timeline_available,
            can_skip_next,
            can_skip_previous,
            can_shuffle,
            can_repeat,
            shuffle_active,
            repeat_mode,
            min_seek_seconds,
            max_seek_seconds,
            timeline_available: timeline.timeline_available,
            title,
            artist,
            album,
            artwork_data_url,
            progress_seconds: position_seconds.round().max(0.0) as u32,
            duration_seconds: duration_precise_seconds.round().max(0.0) as u32,
            position_seconds,
            duration_precise_seconds,
            playback_rate,
            position_updated_ms: timeline.position_updated_ms,
            timestamp_ms: timeline.sample_monotonic_ms,
            snapshot_seq: 0,
            sessions,
            selected_session_id: get_selected_session_id(),
            browser_context,
            site_id: resolved_site.site_id,
            site_name: resolved_site.site_name,
            site_icon_data_url: resolved_site.site_icon_data_url,
            artwork_is_browser_fallback: resolved_site.artwork_is_browser_fallback,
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
            ..BrowserMediaContext::default()
        }));
        let loaded = read_fresh_browser_snapshots()
            .into_iter()
            .next()
            .expect("browser context cached");
        assert_eq!(loaded.host, "www.youtube.com");
        assert_eq!(loaded.video_width, 1920);
        set_browser_media_context(None);
    }

    #[test]
    fn compute_gsmtc_timeline_extrapolates_playing_freezes_paused_and_handles_unavailable() {
        let base_utc = UNIX_EPOCH_IN_WINDOWS_100NS + 1_700_000_000 * 10_000_000;
        let sec = 10_000_000_i64;

        // Playing at 16s reported 33s ago -> must extrapolate to 49s
        let playing = compute_gsmtc_timeline(
            0,
            16 * sec,
            301 * sec,
            0,
            301 * sec,
            Some(base_utc),
            base_utc + 33 * sec,
            50_000.0,
            true,
            1.0,
            true,
        );
        assert!(playing.timeline_available);
        assert!((playing.position_seconds - 49.0).abs() < 1e-6);
        assert!((playing.duration_seconds - 301.0).abs() < 1e-6);
        assert!((playing.position_updated_ms - 17_000.0).abs() < 1e-3);

        // Long track (> 600s) playing without updates for 900s -> must NOT stall at 600s
        let long_mix = compute_gsmtc_timeline(
            0,
            10 * sec,
            1800 * sec,
            0,
            1800 * sec,
            Some(base_utc),
            base_utc + 900 * sec,
            950_000.0,
            true,
            1.0,
            true,
        );
        assert!((long_mix.position_seconds - 910.0).abs() < 1e-6);

        // Paused track with old LastUpdatedTime -> must NOT accumulate elapsed time
        let paused = compute_gsmtc_timeline(
            0,
            49 * sec,
            301 * sec,
            0,
            301 * sec,
            Some(base_utc),
            base_utc + 33 * sec,
            50_000.0,
            false,
            1.0,
            true,
        );
        assert!((paused.position_seconds - 49.0).abs() < 1e-6);

        // Livestream / unavailable timeline (end == start == 0, can_seek == false)
        let unavail = compute_gsmtc_timeline(
            0,
            0,
            0,
            0,
            0,
            Some(base_utc),
            base_utc + 30 * sec,
            50_000.0,
            true,
            1.0,
            false,
        );
        assert!(!unavail.timeline_available);
        assert!((unavail.position_seconds - 0.0).abs() < 1e-6);
    }
}
