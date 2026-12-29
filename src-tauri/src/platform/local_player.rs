//! Native UI-independent Windows local audio engine (`Windows.Media.Playback.MediaPlayer`),
//! lightweight metadata reader (`StorageFileProperties`), bounded lazy artwork LRU cache,
//! and Win32 multi-file / folder picker (`IFileOpenDialog`).

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use crate::errors::{AppError, AppResult};
use crate::models::queue::{QueueSourceKind, QueueTrack};

const MAX_ARTWORK_CACHE: usize = 48;
const MAX_FOLDER_SCAN_FILES: usize = 500;
const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "wav", "m4a", "aac", "ogg", "opus", "wma", "aiff", "webm",
];

static ARTWORK_CACHE: Mutex<VecDeque<(String, Option<String>)>> = Mutex::new(VecDeque::new());

pub fn is_audio_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn is_playlist_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| matches!(ext.to_ascii_lowercase().as_str(), "m3u" | "m3u8"))
        .unwrap_or(false)
}

pub fn fnv1a_path_key(path: &str) -> String {
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in path.to_ascii_lowercase().as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x0100_0000_01b3);
    }
    format!("local:{hash:016x}")
}

/// Parses `"Artist - Title"` from a filename stem cleanly when embedded tags are empty.
pub fn fallback_title_artist_from_path(path: &Path) -> (String, String) {
    let stem = path
        .file_stem()
        .and_then(|s| s.to_str())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Unknown Track");

    if let Some((artist, title)) = stem.split_once(" - ") {
        let a = artist.trim();
        let t = title.trim();
        if !a.is_empty() && !t.is_empty() {
            return (t.to_string(), a.to_string());
        }
    }
    (stem.to_string(), "Unknown Artist".to_string())
}

/// Expands `.m3u` / `.m3u8` playlist lines into resolved file paths (skipping comments/URLs).
pub fn parse_m3u_paths(playlist_path: &Path) -> Vec<PathBuf> {
    let Ok(raw) = std::fs::read_to_string(playlist_path) else {
        return Vec::new();
    };
    let parent = playlist_path.parent().unwrap_or_else(|| Path::new(""));
    let mut out = Vec::new();
    for line in raw.lines() {
        let trimmed = line.trim().trim_start_matches('\u{feff}');
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if trimmed.contains("://") {
            continue;
        }
        let candidate = Path::new(trimmed);
        let resolved = if candidate.is_absolute() {
            candidate.to_path_buf()
        } else {
            parent.join(candidate)
        };
        if is_audio_file(&resolved) {
            out.push(resolved);
        }
        if out.len() >= MAX_FOLDER_SCAN_FILES {
            break;
        }
    }
    out
}

/// Expands dropped/picked paths (individual audio files, `.m3u`/`.m3u8` playlists, or folders)
/// into `QueueTrack` items preserving source metadata. For batches > 20 tracks, skips blocking
/// WinRT tag queries on the hot path (populated asynchronously afterwards) so 500-item imports stay instant.
pub fn collect_tracks_from_inputs(
    inputs: &[String],
    default_source_kind: QueueSourceKind,
    now_ms: u64,
) -> (Vec<QueueTrack>, Option<String>) {
    let mut candidates: Vec<(PathBuf, QueueSourceKind, String)> = Vec::new();
    let mut context_label: Option<String> = None;

    for raw in inputs {
        let path = PathBuf::from(raw);
        if path.is_dir() {
            let folder_name = path
                .file_name()
                .and_then(|n| n.to_str())
                .unwrap_or("Folder")
                .to_string();
            context_label.get_or_insert_with(|| folder_name.clone());
            let mut entries: Vec<PathBuf> = std::fs::read_dir(&path)
                .ok()
                .into_iter()
                .flatten()
                .flatten()
                .map(|e| e.path())
                .filter(|p| p.is_file() && is_audio_file(p))
                .collect();
            entries.sort();
            for p in entries.into_iter().take(MAX_FOLDER_SCAN_FILES - candidates.len()) {
                candidates.push((p, QueueSourceKind::Album, folder_name.clone()));
            }
        } else if path.is_file() && is_playlist_file(&path) {
            let pl_name = path
                .file_stem()
                .and_then(|n| n.to_str())
                .unwrap_or("Playlist")
                .to_string();
            context_label.get_or_insert_with(|| pl_name.clone());
            for p in parse_m3u_paths(&path)
                .into_iter()
                .take(MAX_FOLDER_SCAN_FILES - candidates.len())
            {
                candidates.push((p, QueueSourceKind::Playlist, pl_name.clone()));
            }
        } else if path.is_file() && is_audio_file(&path) {
            candidates.push((path, default_source_kind, "Local File".to_string()));
        }

        if candidates.len() >= MAX_FOLDER_SCAN_FILES {
            break;
        }
    }

    let read_tags_sync = candidates.len() <= 20;
    let tracks = candidates
        .into_iter()
        .map(|(p, kind, label)| build_local_track(&p, kind, &label, now_ms, read_tags_sync))
        .collect();

    (tracks, context_label)
}

pub fn cache_artwork(key: &str, data_url: Option<String>) {
    if let Ok(mut cache) = ARTWORK_CACHE.lock() {
        if let Some(pos) = cache.iter().position(|(k, _)| k == key) {
            cache.remove(pos);
        }
        cache.push_front((key.to_string(), data_url));
        while cache.len() > MAX_ARTWORK_CACHE {
            cache.pop_back();
        }
    }
}

pub fn get_cached_artwork(key: &str) -> Option<Option<String>> {
    let mut cache = ARTWORK_CACHE.lock().ok()?;
    let pos = cache.iter().position(|(k, _)| k == key)?;
    let entry = cache.remove(pos)?;
    let val = entry.1.clone();
    cache.push_front(entry);
    Some(val)
}

#[cfg(target_os = "windows")]
fn encode_base64(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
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

#[cfg(target_os = "windows")]
fn winrt_timeout<T: windows::core::RuntimeType + 'static>(
    op: &windows_future::IAsyncOperation<T>,
    timeout_ms: u64,
) -> Option<T> {
    let (tx, rx) = std::sync::mpsc::sync_channel::<()>(1);
    op.when(move |_| {
        let _ = tx.try_send(());
    })
    .ok()?;
    if rx
        .recv_timeout(std::time::Duration::from_millis(timeout_ms))
        .is_ok()
    {
        op.GetResults().ok()
    } else {
        let _ = op.Cancel();
        None
    }
}

#[cfg(target_os = "windows")]
fn read_music_properties(path: &Path) -> Option<(String, String, String, f64)> {
    use windows::core::HSTRING;
    use windows::Storage::StorageFile;

    let path_h = HSTRING::from(path.to_string_lossy().as_ref());
    let file = winrt_timeout(&StorageFile::GetFileFromPathAsync(&path_h).ok()?, 600)?;
    let props_container = file.Properties().ok()?;
    let music = winrt_timeout(&props_container.GetMusicPropertiesAsync().ok()?, 600)?;

    let title = music.Title().map(|h| h.to_string()).unwrap_or_default();
    let artist = music.Artist().map(|h| h.to_string()).unwrap_or_default();
    let album = music.Album().map(|h| h.to_string()).unwrap_or_default();
    let dur_ticks = music.Duration().map(|d| d.Duration).unwrap_or(0);
    let dur_s = (dur_ticks as f64 / 10_000_000.0).max(0.0);
    Some((title, artist, album, dur_s))
}

#[cfg(not(target_os = "windows"))]
fn read_music_properties(_path: &Path) -> Option<(String, String, String, f64)> {
    None
}

pub fn build_local_track(
    path: &Path,
    source_kind: QueueSourceKind,
    source_label: &str,
    now_ms: u64,
    read_tags_sync: bool,
) -> QueueTrack {
    let canonical_str = path.to_string_lossy().to_string();
    let (fallback_title, fallback_artist) = fallback_title_artist_from_path(path);
    let (title, artist, album, duration_seconds) = if read_tags_sync {
        match read_music_properties(path) {
            Some((t, a, al, d)) => (
                if t.trim().is_empty() { fallback_title } else { t },
                if a.trim().is_empty() { fallback_artist } else { a },
                al,
                d,
            ),
            None => (fallback_title, fallback_artist, String::new(), 0.0),
        }
    } else {
        (fallback_title, fallback_artist, String::new(), 0.0)
    };

    let artwork_key = fnv1a_path_key(&canonical_str);
    let label = if source_kind == QueueSourceKind::LocalFile && !album.trim().is_empty() {
        format!("Album · {}", album.trim())
    } else {
        source_label.to_string()
    };

    QueueTrack {
        id: uuid::Uuid::new_v4().to_string(),
        title,
        artist,
        album,
        duration_seconds,
        source_kind,
        source_label: label,
        file_path: Some(canonical_str),
        artwork_key: Some(artwork_key),
        available: path.is_file(),
        added_at_ms: now_ms,
        played_at_ms: None,
    }
}

/// Lazily loads & caches album artwork (~128px cover) for a local file without keeping thumbnails
/// inside the main queue list state.
pub fn resolve_track_artwork(artwork_key: &str, file_path: Option<&str>) -> Option<String> {
    if let Some(cached) = get_cached_artwork(artwork_key) {
        return cached;
    }

    let resolved = file_path.and_then(|fp| read_file_cover(fp, 140, 600_000)).map(|bytes| {
        let mime = if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) { "image/jpeg" } else { "image/png" };
        format!("data:{mime};base64,{}", encode_base64(&bytes))
    });
    cache_artwork(artwork_key, resolved.clone());
    resolved
}

/// Encoded cover embedded in an audio file, at about `size_px`.
pub fn read_file_cover(fp: &str, size_px: u32, max_bytes: u32) -> Option<Vec<u8>> {
    #[cfg(target_os = "windows")]
    {
        use windows::core::HSTRING;
        use windows::Storage::FileProperties::{ThumbnailMode, ThumbnailOptions};
        use windows::Storage::StorageFile;
        use windows::Storage::Streams::DataReader;

        if !Path::new(fp).is_file() {
            return None;
        }
        let hpath = HSTRING::from(fp);
        let file = winrt_timeout(&StorageFile::GetFileFromPathAsync(&hpath).ok()?, 600)?;
        let thumb = winrt_timeout(
            &file
                .GetThumbnailAsync(ThumbnailMode::MusicView, size_px, ThumbnailOptions::UseCurrentScale)
                .ok()?,
            700,
        )?;
        let size = thumb.Size().ok()? as u32;
        if size == 0 || size > max_bytes {
            return None;
        }
        let input = thumb.GetInputStreamAt(0).ok()?;
        let reader = DataReader::CreateDataReader(&input).ok()?;
        winrt_timeout(&reader.LoadAsync(size).ok()?, 500)?;
        let mut bytes = vec![0u8; size as usize];
        reader.ReadBytes(&mut bytes).ok()?;
        Some(bytes)
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (fp, size_px, max_bytes);
        None
    }
}

#[derive(Debug, Clone, Default)]
pub struct LocalPlaybackTelemetry {
    pub is_playing: bool,
    pub position_seconds: f64,
    pub duration_seconds: f64,
    pub has_loaded_media: bool,
}

#[cfg(target_os = "windows")]
struct PlayerInner {
    player: windows::Media::Playback::MediaPlayer,
    has_loaded: bool,
}

#[cfg(not(target_os = "windows"))]
struct PlayerInner {
    has_loaded: bool,
    is_playing: bool,
}

#[cfg(target_os = "windows")]
unsafe impl Send for PlayerInner {}
#[cfg(target_os = "windows")]
unsafe impl Sync for PlayerInner {}

/// Native local audio playback engine powered by WinRT `MediaPlayer` (independent of any UI webview).
pub struct LocalAudioEngine {
    inner: Arc<Mutex<Option<PlayerInner>>>,
}

impl LocalAudioEngine {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(None)),
        }
    }

    #[cfg(target_os = "windows")]
    pub fn attach_callbacks(
        &self,
        on_ended: Arc<dyn Fn() + Send + Sync + 'static>,
        on_failed: Arc<dyn Fn(String) + Send + Sync + 'static>,
    ) -> AppResult<()> {
        use windows::Foundation::TypedEventHandler;
        use windows::Media::Playback::{MediaPlayer, MediaPlayerFailedEventArgs};

        let mut guard = self
            .inner
            .lock()
            .map_err(|e| AppError::Internal(format!("Audio engine lock poisoned: {e}")))?;
        if guard.is_some() {
            return Ok(());
        }

        let player = MediaPlayer::new()
            .map_err(|e| AppError::WindowsApi(format!("Create WinRT MediaPlayer failed: {e}")))?;
        if let Ok(cm) = player.CommandManager() {
            let _ = cm.SetIsEnabled(false);
        }

        let ended_cb = Arc::clone(&on_ended);
        let _ = player.MediaEnded(&TypedEventHandler::new(move |_, _| {
            let cb = Arc::clone(&ended_cb);
            std::thread::spawn(move || cb());
            Ok(())
        }));

        let failed_cb = Arc::clone(&on_failed);
        let _ = player.MediaFailed(&TypedEventHandler::new(
            move |_, args: windows::core::Ref<'_, MediaPlayerFailedEventArgs>| {
                let msg = args
                    .as_ref()
                    .and_then(|a| a.ErrorMessage().ok())
                    .map(|s| s.to_string())
                    .filter(|s| !s.trim().is_empty())
                    .unwrap_or_else(|| "Unable to decode audio file".to_string());
                let cb = Arc::clone(&failed_cb);
                std::thread::spawn(move || cb(msg));
                Ok(())
            },
        ));

        *guard = Some(PlayerInner {
            player,
            has_loaded: false,
        });
        Ok(())
    }

    #[cfg(not(target_os = "windows"))]
    pub fn attach_callbacks(
        &self,
        _on_ended: Arc<dyn Fn() + Send + Sync + 'static>,
        _on_failed: Arc<dyn Fn(String) + Send + Sync + 'static>,
    ) -> AppResult<()> {
        Ok(())
    }

    pub fn play_file(&self, file_path: &str) -> AppResult<()> {
        if !Path::new(file_path).is_file() {
            return Err(AppError::NotFound(format!(
                "Audio file is missing or unavailable: {file_path}"
            )));
        }

        #[cfg(target_os = "windows")]
        {
            use windows::core::HSTRING;
            use windows::Media::Core::MediaSource;
            use windows::Storage::StorageFile;

            let hpath = HSTRING::from(file_path);
            let file = StorageFile::GetFileFromPathAsync(&hpath)
                .ok()
                .and_then(|op| winrt_timeout(&op, 1000))
                .ok_or_else(|| AppError::NotFound(format!("Cannot open audio file: {file_path}")))?;
            let source = MediaSource::CreateFromStorageFile(&file).map_err(|e| {
                AppError::WindowsApi(format!("CreateFromStorageFile failed: {e}"))
            })?;

            let mut guard = self
                .inner
                .lock()
                .map_err(|e| AppError::Internal(format!("Audio engine lock poisoned: {e}")))?;
            let inner = guard
                .as_mut()
                .ok_or_else(|| AppError::Internal("Local audio engine not initialized".into()))?;
            inner
                .player
                .SetSource(&source)
                .map_err(|e| AppError::WindowsApi(format!("MediaPlayer::SetSource failed: {e}")))?;
            inner
                .player
                .Play()
                .map_err(|e| AppError::WindowsApi(format!("MediaPlayer::Play failed: {e}")))?;
            inner.has_loaded = true;
            Ok(())
        }

        #[cfg(not(target_os = "windows"))]
        {
            let mut guard = self.inner.lock().unwrap();
            *guard = Some(PlayerInner {
                has_loaded: true,
                is_playing: true,
            });
            Ok(())
        }
    }

    pub fn play(&self) -> AppResult<()> {
        #[cfg(target_os = "windows")]
        {
            let guard = self
                .inner
                .lock()
                .map_err(|e| AppError::Internal(format!("Audio engine lock poisoned: {e}")))?;
            let Some(inner) = guard.as_ref() else {
                return Err(AppError::NotFound("No loaded audio track".into()));
            };
            inner
                .player
                .Play()
                .map_err(|e| AppError::WindowsApi(format!("MediaPlayer::Play failed: {e}")))?;
        }
        Ok(())
    }

    pub fn pause(&self) -> AppResult<()> {
        #[cfg(target_os = "windows")]
        {
            let guard = self
                .inner
                .lock()
                .map_err(|e| AppError::Internal(format!("Audio engine lock poisoned: {e}")))?;
            if let Some(inner) = guard.as_ref() {
                let _ = inner.player.Pause();
            }
        }
        Ok(())
    }

    pub fn stop_and_clear(&self) {
        #[cfg(target_os = "windows")]
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(inner) = guard.as_mut() {
                let _ = inner.player.Pause();
                let _ = inner.player.SetSource(None);
                inner.has_loaded = false;
            }
        }
    }

    pub fn seek(&self, seconds: f64) -> AppResult<f64> {
        #[cfg(target_os = "windows")]
        {
            use windows::Foundation::TimeSpan;
            let guard = self
                .inner
                .lock()
                .map_err(|e| AppError::Internal(format!("Audio engine lock poisoned: {e}")))?;
            let Some(inner) = guard.as_ref() else {
                return Err(AppError::NotFound("No loaded audio track".into()));
            };
            let session = inner.player.PlaybackSession().map_err(|e| {
                AppError::WindowsApi(format!("PlaybackSession unavailable: {e}"))
            })?;
            let dur_s = session
                .NaturalDuration()
                .map(|d| (d.Duration as f64 / 10_000_000.0).max(0.0))
                .unwrap_or(0.0);
            let clamped = if dur_s > 0.0 {
                seconds.clamp(0.0, dur_s)
            } else {
                seconds.max(0.0)
            };
            session
                .SetPosition(TimeSpan {
                    Duration: (clamped * 10_000_000.0).round() as i64,
                })
                .map_err(|e| AppError::WindowsApi(format!("Seek failed: {e}")))?;
            Ok(clamped)
        }
        #[cfg(not(target_os = "windows"))]
        {
            Ok(seconds.max(0.0))
        }
    }

    pub fn snapshot(&self) -> LocalPlaybackTelemetry {
        #[cfg(target_os = "windows")]
        {
            use windows::Media::Playback::MediaPlaybackState;
            let Ok(guard) = self.inner.lock() else {
                return LocalPlaybackTelemetry::default();
            };
            let Some(inner) = guard.as_ref() else {
                return LocalPlaybackTelemetry::default();
            };
            if !inner.has_loaded {
                return LocalPlaybackTelemetry::default();
            }
            let Ok(session) = inner.player.PlaybackSession() else {
                return LocalPlaybackTelemetry::default();
            };
            let is_playing = session
                .PlaybackState()
                .map(|s| s == MediaPlaybackState::Playing)
                .unwrap_or(false);
            let pos = session
                .Position()
                .map(|t| (t.Duration as f64 / 10_000_000.0).max(0.0))
                .unwrap_or(0.0);
            let dur = session
                .NaturalDuration()
                .map(|t| (t.Duration as f64 / 10_000_000.0).max(0.0))
                .unwrap_or(0.0);
            LocalPlaybackTelemetry {
                is_playing,
                position_seconds: pos,
                duration_seconds: dur,
                has_loaded_media: true,
            }
        }
        #[cfg(not(target_os = "windows"))]
        {
            let Ok(guard) = self.inner.lock() else {
                return LocalPlaybackTelemetry::default();
            };
            match guard.as_ref() {
                Some(i) => LocalPlaybackTelemetry {
                    is_playing: i.is_playing,
                    has_loaded_media: i.has_loaded,
                    ..Default::default()
                },
                None => LocalPlaybackTelemetry::default(),
            }
        }
    }
}

/// Native Windows `IFileOpenDialog` picker for local audio files / `.m3u` playlists or folders.
#[cfg(target_os = "windows")]
pub fn pick_audio_paths_dialog(pick_folder: bool) -> AppResult<Vec<String>> {
    use windows::core::{w, HSTRING, PWSTR};
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_APARTMENTTHREADED,
    };
    use windows::Win32::UI::Shell::Common::COMDLG_FILTERSPEC;
    use windows::Win32::UI::Shell::{
        FileOpenDialog, IFileOpenDialog, FOS_ALLOWMULTISELECT, FOS_FILEMUSTEXIST,
        FOS_PATHMUSTEXIST, FOS_PICKFOLDERS, SIGDN_FILESYSPATH,
    };

    unsafe {
        let co_hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
        let should_uninit = co_hr.is_ok();

        let dialog: IFileOpenDialog =
            CoCreateInstance(&FileOpenDialog, None, CLSCTX_ALL).map_err(|e| {
                if should_uninit {
                    CoUninitialize();
                }
                AppError::WindowsApi(format!("FileOpenDialog init failed: {e}"))
            })?;

        let current_opts = dialog.GetOptions().unwrap_or_default();
        if pick_folder {
            let _ = dialog.SetOptions(
                current_opts | FOS_PICKFOLDERS | FOS_PATHMUSTEXIST | FOS_ALLOWMULTISELECT,
            );
            let _ = dialog.SetTitle(w!("Select Music Folder(s)"));
        } else {
            let _ = dialog.SetOptions(
                current_opts | FOS_FILEMUSTEXIST | FOS_PATHMUSTEXIST | FOS_ALLOWMULTISELECT,
            );
            let _ = dialog.SetTitle(w!("Add Audio Files or Playlists to Queue"));
            let specs = [COMDLG_FILTERSPEC {
                pszName: w!("Audio & Playlists (*.mp3;*.flac;*.wav;*.m4a;*.ogg;*.m3u;*.m3u8)"),
                pszSpec: w!("*.mp3;*.flac;*.wav;*.m4a;*.aac;*.ogg;*.opus;*.wma;*.aiff;*.webm;*.m3u;*.m3u8"),
            }];
            let _ = dialog.SetFileTypes(&specs);
        }

        let show_res = dialog.Show(None);
        let mut results = Vec::new();
        if show_res.is_ok() {
            if let Ok(items) = dialog.GetResults() {
                let count = items.GetCount().unwrap_or(0);
                for idx in 0..count {
                    if let Ok(item) = items.GetItemAt(idx) {
                        if let Ok(pw) = item.GetDisplayName(SIGDN_FILESYSPATH) {
                            let s = pw.to_string().unwrap_or_default();
                            CoTaskMemFree(Some(pw.0 as *const std::ffi::c_void));
                            if !s.trim().is_empty() {
                                results.push(s);
                            }
                        }
                    }
                }
            }
        }
        let _ = HSTRING::new();
        let _ = PWSTR::null();
        if should_uninit {
            CoUninitialize();
        }
        Ok(results)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn pick_audio_paths_dialog(_pick_folder: bool) -> AppResult<Vec<String>> {
    Ok(Vec::new())
}
