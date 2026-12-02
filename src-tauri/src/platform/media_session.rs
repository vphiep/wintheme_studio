use std::sync::Mutex;

use crate::models::liquid_glass::MediaSessionInfo;

static CACHED_ARTWORK: Mutex<Option<(String, Option<String>)>> = Mutex::new(None);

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
        out.push(if chunk.len() > 1 { TABLE[((triple >> 6) & 0x3F) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TABLE[(triple & 0x3F) as usize] as char } else { '=' });
    }
    out
}

pub struct MediaSessionPlatform;

impl MediaSessionPlatform {
    #[cfg(target_os = "windows")]
    pub fn read_active_session() -> MediaSessionInfo {
        use windows::Media::Control::{
            GlobalSystemMediaTransportControlsSessionManager,
            GlobalSystemMediaTransportControlsSessionPlaybackStatus,
        };
        use windows::Storage::Streams::{DataReader, IRandomAccessStreamReference};

        let mgr = match GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.join())
        {
            Ok(m) => m,
            Err(_) => return MediaSessionInfo::default(),
        };

        let session = match mgr.GetCurrentSession() {
            Ok(s) => s,
            Err(_) => return MediaSessionInfo::default(),
        };

        let props = match session.TryGetMediaPropertiesAsync().and_then(|op| op.join()) {
            Ok(p) => p,
            Err(_) => return MediaSessionInfo::default(),
        };

        let title = props.Title().map(|h| h.to_string()).unwrap_or_default();
        if title.is_empty() {
            return MediaSessionInfo::default();
        }
        let artist = props.Artist().map(|h| h.to_string()).unwrap_or_default();
        let album = props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default();

        let is_playing = session
            .GetPlaybackInfo()
            .and_then(|info| info.PlaybackStatus())
            .map(|status| status == GlobalSystemMediaTransportControlsSessionPlaybackStatus::Playing)
            .unwrap_or(false);

        let track_key = format!("{title}::{artist}");
        let cached_art = CACHED_ARTWORK
            .lock()
            .ok()
            .and_then(|g| g.as_ref().and_then(|(k, art)| if k == &track_key { Some(art.clone()) } else { None }));

        let artwork_data_url = match cached_art {
            Some(art) => art,
            None => {
                let extracted = props.Thumbnail().ok().and_then(|thumb_ref: IRandomAccessStreamReference| {
                    let stream = thumb_ref.OpenReadAsync().ok()?.join().ok()?;
                    let size = stream.Size().ok()? as u32;
                    if size == 0 || size > 2_000_000 {
                        return None;
                    }
                    let input = stream.GetInputStreamAt(0).ok()?;
                    let reader = DataReader::CreateDataReader(&input).ok()?;
                    reader.LoadAsync(size).ok()?.join().ok()?;
                    let mut bytes = vec![0u8; size as usize];
                    reader.ReadBytes(&mut bytes).ok()?;
                    let b64 = encode_base64(&bytes);
                    Some(format!("data:image/png;base64,{b64}"))
                });
                if let Ok(mut g) = CACHED_ARTWORK.lock() {
                    *g = Some((track_key, extracted.clone()));
                }
                extracted
            }
        };

        let (progress_seconds, duration_seconds) = session
            .GetTimelineProperties()
            .map(|tl| {
                let pos = tl.Position().map(|d| (d.Duration / 10_000_000).max(0) as u32).unwrap_or(0);
                let end = tl.EndTime().map(|d| (d.Duration / 10_000_000).max(0) as u32).unwrap_or(0);
                (pos, end)
            })
            .unwrap_or((0, 0));

        MediaSessionInfo {
            has_session: true,
            is_playing,
            title,
            artist,
            album,
            artwork_data_url,
            progress_seconds,
            duration_seconds,
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn read_active_session() -> MediaSessionInfo {
        MediaSessionInfo::default()
    }

    #[cfg(target_os = "windows")]
    pub fn control_playback(action: &str) -> bool {
        use windows::Media::Control::GlobalSystemMediaTransportControlsSessionManager;

        let Ok(mgr) = GlobalSystemMediaTransportControlsSessionManager::RequestAsync()
            .and_then(|op| op.join())
        else {
            return false;
        };
        let Ok(session) = mgr.GetCurrentSession() else {
            return false;
        };

        match action {
            "play" => session.TryPlayAsync().and_then(|op| op.join()).unwrap_or(false),
            "pause" => session.TryPauseAsync().and_then(|op| op.join()).unwrap_or(false),
            "toggle" => session.TryTogglePlayPauseAsync().and_then(|op| op.join()).unwrap_or(false),
            "next" => session.TrySkipNextAsync().and_then(|op| op.join()).unwrap_or(false),
            "previous" => session.TrySkipPreviousAsync().and_then(|op| op.join()).unwrap_or(false),
            _ => false,
        }
    }

    #[cfg(not(target_os = "windows"))]
    pub fn control_playback(_action: &str) -> bool {
        false
    }
}
