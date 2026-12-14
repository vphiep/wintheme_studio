use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, RwLock};
use std::time::{Duration, Instant, SystemTime};

use tokio::sync::{Notify, Semaphore};

use crate::models::app_identity::{ApplicationIcon, DiscoveredApplication, IconSourceDescriptor};
use crate::platform::app_discovery::extract_icon_png;
use crate::platform::clipboard::encode_png_rgba;

pub const ICON_CACHE_VERSION: &str = "v1";
pub const DEFAULT_ICON_SIZE: u32 = 96;
const MAX_CACHED_ICONS: usize = 512;
const MAX_CACHE_BYTES: u64 = 32 * 1024 * 1024;
const NEGATIVE_CACHE_TTL: Duration = Duration::from_secs(60);
const MAX_CONCURRENT_EXTRACTIONS: usize = 4;
const PNG_SIGNATURE: &[u8; 8] = b"\x89PNG\r\n\x1a\n";

#[derive(Debug, Clone)]
struct RegisteredIcon {
    descriptor: IconSourceDescriptor,
    failed_at: Option<Instant>,
}

#[derive(Debug, Clone)]
pub struct ResolvedIconResult {
    pub bytes: Vec<u8>,
    pub is_fallback: bool,
}

/// Manages versioned disk PNG icon caching, concurrency deduplication,
/// bounded background extraction, and secure cache-key lookup.
pub struct ApplicationIconService {
    cache_dir: PathBuf,
    registry: RwLock<HashMap<String, RegisteredIcon>>,
    in_flight: Mutex<HashMap<String, Arc<Notify>>>,
    semaphore: Arc<Semaphore>,
    writes_since_prune: Mutex<u32>,
}

impl ApplicationIconService {
    pub fn new(app_data_dir: &Path) -> Self {
        let cache_dir = app_data_dir
            .join("cache")
            .join("icons")
            .join(ICON_CACHE_VERSION);
        let _ = std::fs::create_dir_all(&cache_dir);
        Self {
            cache_dir,
            registry: RwLock::new(HashMap::new()),
            in_flight: Mutex::new(HashMap::new()),
            semaphore: Arc::new(Semaphore::new(MAX_CONCURRENT_EXTRACTIONS)),
            writes_since_prune: Mutex::new(0),
        }
    }

    pub fn cache_dir(&self) -> &Path {
        &self.cache_dir
    }

    /// Strict cache key validator preventing path traversal or malformed lookups.
    pub fn is_valid_cache_key(key: &str) -> bool {
        let Some(hex) = key
            .strip_prefix(ICON_CACHE_VERSION)
            .and_then(|s| s.strip_prefix('_'))
        else {
            return false;
        };
        hex.len() == 32 && hex.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
    }

    /// Builds a deterministic versioned cache key from normalized identity + icon source + source stamp.
    pub fn compute_cache_key(
        app_id: &str,
        descriptor: &IconSourceDescriptor,
        source_stamp: Option<&str>,
    ) -> String {
        let mut material = String::with_capacity(256);
        material.push_str(ICON_CACHE_VERSION);
        material.push('|');
        material.push_str(app_id);
        material.push('|');
        match descriptor {
            IconSourceDescriptor::Shortcut {
                shortcut_path,
                icon_location,
                icon_index,
                target_path,
                app_user_model_id,
            } => {
                material.push_str("lnk|");
                material.push_str(&shortcut_path.to_ascii_lowercase());
                material.push('|');
                material.push_str(&icon_location.as_deref().unwrap_or("").to_ascii_lowercase());
                material.push('|');
                material.push_str(&icon_index.to_string());
                material.push('|');
                material.push_str(&target_path.as_deref().unwrap_or("").to_ascii_lowercase());
                material.push('|');
                material.push_str(
                    &app_user_model_id
                        .as_deref()
                        .unwrap_or("")
                        .to_ascii_lowercase(),
                );
            }
            IconSourceDescriptor::Executable { path, icon_index } => {
                material.push_str("exe|");
                material.push_str(&path.to_ascii_lowercase());
                material.push('|');
                material.push_str(&icon_index.to_string());
            }
            IconSourceDescriptor::PackagedApp {
                app_user_model_id,
                package_family_name,
                ..
            } => {
                material.push_str("pkg|");
                material.push_str(&app_user_model_id.to_ascii_lowercase());
                material.push('|');
                material.push_str(
                    &package_family_name
                        .as_deref()
                        .unwrap_or("")
                        .to_ascii_lowercase(),
                );
            }
            IconSourceDescriptor::ShellTarget { target } => {
                material.push_str("shell|");
                material.push_str(&target.to_ascii_lowercase());
            }
        }
        if let Some(stamp) = source_stamp {
            material.push('|');
            material.push_str(stamp);
        }

        let digest = sha256_hex(material.as_bytes());
        format!("{ICON_CACHE_VERSION}_{}", &digest[..32])
    }

    /// Constructs the safe protocol URI consumed by `<img src=...>` in WebView2.
    pub fn build_icon_uri(cache_key: &str) -> String {
        #[cfg(target_os = "windows")]
        {
            format!("http://appicon.localhost/{cache_key}.png")
        }
        #[cfg(not(target_os = "windows"))]
        {
            format!("appicon://localhost/{cache_key}.png")
        }
    }

    /// Registers discovered applications and populates their `icon` reference deterministically
    /// without blocking discovery on shell icon extraction.
    pub fn register_applications(&self, apps: &mut [DiscoveredApplication]) {
        let mut reg = self.registry.write().unwrap_or_else(|e| e.into_inner());
        for app in apps.iter_mut() {
            let cache_key = Self::compute_cache_key(
                &app.info.id,
                &app.icon_source,
                app.source_stamp.as_deref(),
            );
            let uri = Self::build_icon_uri(&cache_key);
            app.info.icon = Some(ApplicationIcon {
                cache_key: cache_key.clone(),
                uri,
            });
            reg.entry(cache_key)
                .and_modify(|existing| {
                    if existing.descriptor != app.icon_source {
                        existing.descriptor = app.icon_source.clone();
                        existing.failed_at = None;
                    }
                })
                .or_insert_with(|| RegisteredIcon {
                    descriptor: app.icon_source.clone(),
                    failed_at: None,
                });
        }
    }

    pub fn cache_path_for_key(&self, cache_key: &str) -> Option<PathBuf> {
        if !Self::is_valid_cache_key(cache_key) {
            return None;
        }
        Some(self.cache_dir.join(format!("{cache_key}.png")))
    }

    /// Reads and validates a cached PNG file from disk; removes corrupted files automatically.
    pub fn read_cached_png(&self, cache_key: &str) -> Option<Vec<u8>> {
        let path = self.cache_path_for_key(cache_key)?;
        let bytes = std::fs::read(&path).ok()?;
        if Self::is_valid_png(&bytes) {
            Some(bytes)
        } else {
            tracing::warn!(cache_key, "Removing corrupted cached app icon PNG");
            let _ = std::fs::remove_file(&path);
            None
        }
    }

    /// Writes PNG bytes atomically to disk and enforces bounded cache growth.
    pub fn write_cached_png(&self, cache_key: &str, bytes: &[u8]) -> Result<PathBuf, String> {
        if !Self::is_valid_png(bytes) {
            return Err("Refusing to cache invalid PNG icon bytes".to_string());
        }
        let path = self
            .cache_path_for_key(cache_key)
            .ok_or_else(|| "Invalid icon cache key".to_string())?;
        std::fs::create_dir_all(&self.cache_dir)
            .map_err(|e| format!("Failed creating icon cache directory: {e}"))?;

        let tmp_name = format!(
            ".{cache_key}.{}.{}.tmp",
            std::process::id(),
            SystemTime::now()
                .duration_since(SystemTime::UNIX_EPOCH)
                .map(|d| d.subsec_nanos())
                .unwrap_or(0)
        );
        let tmp_path = self.cache_dir.join(tmp_name);
        std::fs::write(&tmp_path, bytes)
            .map_err(|e| format!("Failed writing temp icon file: {e}"))?;
        if let Err(err) = std::fs::rename(&tmp_path, &path) {
            let _ = std::fs::remove_file(&tmp_path);
            return Err(format!("Failed committing cached icon file: {e}", e = err));
        }
        self.maybe_prune_cache();
        Ok(path)
    }

    pub fn invalidate(&self, cache_key: &str) {
        if let Some(path) = self.cache_path_for_key(cache_key) {
            let _ = std::fs::remove_file(path);
        }
        if let Ok(mut reg) = self.registry.write() {
            if let Some(entry) = reg.get_mut(cache_key) {
                entry.failed_at = None;
            }
        }
    }

    pub fn is_valid_png(bytes: &[u8]) -> bool {
        bytes.len() >= 45 && bytes.len() <= 2 * 1024 * 1024 && bytes.starts_with(PNG_SIGNATURE)
    }

    /// Resolves PNG bytes for a registered cache key using disk cache -> single-flight bounded extraction.
    pub async fn get_or_extract_png(&self, cache_key: &str) -> Result<Vec<u8>, String> {
        if !Self::is_valid_cache_key(cache_key) {
            return Err("Invalid icon cache key".to_string());
        }
        if let Some(cached) = self.read_cached_png(cache_key) {
            return Ok(cached);
        }

        // Single-flight deduplication so concurrent requests for the same icon wait on one job.
        loop {
            let (descriptor, neg_cached) = {
                let reg = self.registry.read().unwrap_or_else(|e| e.into_inner());
                let Some(entry) = reg.get(cache_key) else {
                    return Err("Unknown icon cache key".to_string());
                };
                let recent_fail = entry
                    .failed_at
                    .map(|t| t.elapsed() < NEGATIVE_CACHE_TTL)
                    .unwrap_or(false);
                (entry.descriptor.clone(), recent_fail)
            };

            if neg_cached {
                return Err("Icon source recently failed (negative cached)".to_string());
            }

            let wait_notify = {
                let mut map = self.in_flight.lock().unwrap_or_else(|e| e.into_inner());
                if let Some(existing) = map.get(cache_key) {
                    Some(existing.clone())
                } else {
                    map.insert(cache_key.to_string(), Arc::new(Notify::new()));
                    None
                }
            };

            if let Some(notify) = wait_notify {
                notify.notified().await;
                if let Some(cached) = self.read_cached_png(cache_key) {
                    return Ok(cached);
                }
                // Check whether the leader marked a failure so followers don't loop.
                let reg = self.registry.read().unwrap_or_else(|e| e.into_inner());
                if let Some(entry) = reg.get(cache_key) {
                    if entry.failed_at.is_some() {
                        return Err("Concurrent icon extraction failed".to_string());
                    }
                }
                continue;
            }

            // We own the extraction slot for this cache_key.
            let result = self.extract_and_cache(cache_key, descriptor).await;

            if let Ok(mut map) = self.in_flight.lock() {
                if let Some(notify) = map.remove(cache_key) {
                    notify.notify_waiters();
                }
            }
            return result;
        }
    }

    /// Resolves a direct `IconSourceDescriptor` (used by tests & callers) with fallback guarantee.
    pub fn extract_or_fallback(
        &self,
        app_id: &str,
        descriptor: &IconSourceDescriptor,
        size: u32,
    ) -> ResolvedIconResult {
        let key = Self::compute_cache_key(app_id, descriptor, None);
        if let Some(cached) = self.read_cached_png(&key) {
            return ResolvedIconResult {
                bytes: cached,
                is_fallback: false,
            };
        }
        match extract_icon_png(descriptor, size) {
            Ok(bytes) if Self::is_valid_png(&bytes) => {
                let _ = self.write_cached_png(&key, &bytes);
                ResolvedIconResult {
                    bytes,
                    is_fallback: false,
                }
            }
            Ok(_) => {
                tracing::debug!(
                    app_id,
                    "Extracted icon was not valid PNG; returning fallback"
                );
                ResolvedIconResult {
                    bytes: generate_fallback_png(size.clamp(32, 128)),
                    is_fallback: true,
                }
            }
            Err(err) => {
                tracing::debug!(app_id, error = %err, "Native icon extraction failed; returning fallback");
                ResolvedIconResult {
                    bytes: generate_fallback_png(size.clamp(32, 128)),
                    is_fallback: true,
                }
            }
        }
    }

    async fn extract_and_cache(
        &self,
        cache_key: &str,
        descriptor: IconSourceDescriptor,
    ) -> Result<Vec<u8>, String> {
        let permit = self
            .semaphore
            .clone()
            .acquire_owned()
            .await
            .map_err(|_| "Icon semaphore closed".to_string())?;

        let key_owned = cache_key.to_string();
        let extracted = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            extract_icon_png(&descriptor, DEFAULT_ICON_SIZE)
        })
        .await
        .map_err(|e| format!("Icon extraction task panicked: {e}"))?;

        match extracted {
            Ok(bytes) if Self::is_valid_png(&bytes) => {
                if let Err(err) = self.write_cached_png(&key_owned, &bytes) {
                    tracing::warn!(cache_key, error = %err, "Failed caching extracted app icon");
                }
                if let Ok(mut reg) = self.registry.write() {
                    if let Some(entry) = reg.get_mut(cache_key) {
                        entry.failed_at = None;
                    }
                }
                Ok(bytes)
            }
            Ok(_) => {
                self.mark_failed(cache_key);
                Err("Extracted icon bytes failed PNG validation".to_string())
            }
            Err(err) => {
                tracing::debug!(cache_key, error = %err, "Native app icon extraction returned none");
                self.mark_failed(cache_key);
                Err(err)
            }
        }
    }

    fn mark_failed(&self, cache_key: &str) {
        if let Ok(mut reg) = self.registry.write() {
            if let Some(entry) = reg.get_mut(cache_key) {
                entry.failed_at = Some(Instant::now());
            }
        }
    }

    fn maybe_prune_cache(&self) {
        let should_prune = if let Ok(mut count) = self.writes_since_prune.lock() {
            *count += 1;
            if *count >= 25 {
                *count = 0;
                true
            } else {
                false
            }
        } else {
            false
        };
        if should_prune {
            prune_cache_dir(&self.cache_dir, MAX_CACHED_ICONS, MAX_CACHE_BYTES);
        }
    }
}

/// Generates a crisp minimal RGBA rounded-tile PNG when native extraction is unavailable.
pub fn generate_fallback_png(size: u32) -> Vec<u8> {
    let dim = size.clamp(16, 128);
    let mut rgba = vec![0u8; (dim * dim * 4) as usize];
    let center = (dim as f32 - 1.0) * 0.5;
    let half = dim as f32 * 0.42;
    let radius = dim as f32 * 0.11;

    for y in 0..dim {
        for x in 0..dim {
            let dx = ((x as f32 - center).abs() - (half - radius)).max(0.0);
            let dy = ((y as f32 - center).abs() - (half - radius)).max(0.0);
            let dist = (dx * dx + dy * dy).sqrt() - radius;
            let idx = ((y * dim + x) * 4) as usize;
            if dist <= 0.5 {
                let coverage = (0.5 - dist).clamp(0.0, 1.0);
                let in_inner = (x as f32 - center).abs() < dim as f32 * 0.16
                    && (y as f32 - center).abs() < dim as f32 * 0.16;
                if in_inner {
                    rgba[idx] = 226;
                    rgba[idx + 1] = 232;
                    rgba[idx + 2] = 240;
                    rgba[idx + 3] = (coverage * 210.0) as u8;
                } else {
                    rgba[idx] = 100;
                    rgba[idx + 1] = 116;
                    rgba[idx + 2] = 139;
                    rgba[idx + 3] = (coverage * 120.0) as u8;
                }
            }
        }
    }
    encode_png_rgba(dim, dim, &rgba).unwrap_or_default()
}

pub(crate) fn prune_cache_dir(dir: &Path, max_files: usize, max_bytes: u64) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    let mut files: Vec<(SystemTime, u64, PathBuf)> = entries
        .flatten()
        .filter_map(|e| {
            let p = e.path();
            if p.extension().and_then(|s| s.to_str()) != Some("png") {
                return None;
            }
            let meta = e.metadata().ok()?;
            let len = meta.len();
            let modified = meta.modified().unwrap_or(SystemTime::UNIX_EPOCH);
            Some((modified, len, p))
        })
        .collect();

    let mut total_bytes: u64 = files.iter().map(|(_, len, _)| *len).sum();
    if files.len() <= max_files && total_bytes <= max_bytes {
        return;
    }

    // Oldest entries removed first.
    files.sort_by_key(|(t, _, _)| *t);
    let mut remaining = files.len();
    for (_, len, path) in files {
        if remaining <= max_files && total_bytes <= max_bytes {
            break;
        }
        if std::fs::remove_file(&path).is_ok() {
            remaining = remaining.saturating_sub(1);
            total_bytes = total_bytes.saturating_sub(len);
        }
    }
}

/// FIPS 180-4 SHA-256 hex digest with zero external crate dependencies.
pub fn sha256_hex(input: &[u8]) -> String {
    const K: [u32; 64] = [
        0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
        0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
        0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
        0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
        0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
        0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
        0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
        0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
        0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
        0xc67178f2,
    ];
    let mut h: [u32; 8] = [
        0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
        0x5be0cd19,
    ];

    let bit_len = (input.len() as u64) * 8;
    let mut msg = Vec::with_capacity(input.len() + 72);
    msg.extend_from_slice(input);
    msg.push(0x80);
    while (msg.len() % 64) != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bit_len.to_be_bytes());

    for chunk in msg.chunks_exact(64) {
        let mut w = [0u32; 64];
        for (i, word) in chunk.chunks_exact(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let temp1 = hh
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let temp2 = s0.wrapping_add(maj);

            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(temp1);
            d = c;
            c = b;
            b = a;
            a = temp1.wrapping_add(temp2);
        }
        let vals = [a, b, c, d, e, f, g, hh];
        for (slot, delta) in h.iter_mut().zip(vals) {
            *slot = slot.wrapping_add(delta);
        }
    }

    let mut out = String::with_capacity(64);
    for word in h {
        use std::fmt::Write;
        let _ = write!(&mut out, "{word:08x}");
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDirGuard(PathBuf);
    impl TempDirGuard {
        fn new(label: &str) -> Self {
            static SEQ: AtomicUsize = AtomicUsize::new(0);
            let n = SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "wintheme_icon_test_{label}_{}_{}",
                std::process::id(),
                n
            ));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            Self(dir)
        }
    }
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    fn decode_png_dimensions_and_rgba(bytes: &[u8]) -> (u32, u32, Vec<u8>) {
        let mut decoder = png::Decoder::new(Cursor::new(bytes));
        decoder.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
        let mut reader = decoder.read_info().expect("valid PNG header");
        let mut raw = vec![0u8; reader.output_buffer_size().expect("PNG buffer size")];
        let info = reader.next_frame(&mut raw).expect("decode PNG frame");
        raw.truncate(info.buffer_size());
        (info.width, info.height, raw)
    }

    #[test]
    fn sha256_matches_nist_vectors() {
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn validates_cache_keys_strictly() {
        let key = ApplicationIconService::compute_cache_key(
            "exe:c:/windows/notepad.exe",
            &IconSourceDescriptor::Executable {
                path: r"C:\Windows\notepad.exe".into(),
                icon_index: 0,
            },
            Some("100:200"),
        );
        assert!(ApplicationIconService::is_valid_cache_key(&key));
        assert!(!ApplicationIconService::is_valid_cache_key("..\\secret"));
        assert!(!ApplicationIconService::is_valid_cache_key(&format!(
            "{key}.png"
        )));
        assert!(!ApplicationIconService::is_valid_cache_key(
            "v0_0123456789abcdef0123456789abcdef"
        ));
        assert!(!ApplicationIconService::is_valid_cache_key(
            "v1_0123456789ABCDEF0123456789abcdef"
        ));
    }

    #[test]
    fn cache_key_changes_when_source_stamp_or_icon_location_changes() {
        let desc = IconSourceDescriptor::Executable {
            path: r"C:\Program Files\App\app.exe".into(),
            icon_index: 0,
        };
        let k1 = ApplicationIconService::compute_cache_key("exe:app", &desc, Some("100:1000"));
        let k2 = ApplicationIconService::compute_cache_key("exe:app", &desc, Some("100:1000"));
        let k3 = ApplicationIconService::compute_cache_key("exe:app", &desc, Some("102:1001"));
        assert_eq!(k1, k2);
        assert_ne!(k1, k3);

        let desc_alt = IconSourceDescriptor::Executable {
            path: r"C:\Program Files\App\app.exe".into(),
            icon_index: 2,
        };
        let k4 = ApplicationIconService::compute_cache_key("exe:app", &desc_alt, Some("100:1000"));
        assert_ne!(k1, k4);
    }

    #[test]
    fn disk_cache_writes_validates_and_purges_corrupted_entries() {
        let dir = TempDirGuard::new("corrupt");
        let svc = ApplicationIconService::new(&dir.0);
        let key = ApplicationIconService::compute_cache_key(
            "test:fallback",
            &IconSourceDescriptor::ShellTarget {
                target: "explorer.exe".into(),
            },
            None,
        );

        let valid_png = generate_fallback_png(48);
        assert!(ApplicationIconService::is_valid_png(&valid_png));
        let path = svc.write_cached_png(&key, &valid_png).unwrap();
        assert!(path.is_file());
        assert_eq!(svc.read_cached_png(&key).unwrap(), valid_png);

        // Overwrite cache entry with corrupted bytes -> read must return None and clean up file.
        std::fs::write(&path, b"not-a-valid-png-payload").unwrap();
        assert!(svc.read_cached_png(&key).is_none());
        assert!(!path.exists());
    }

    #[test]
    fn prune_cache_dir_evicts_oldest_entries_beyond_limit() {
        let dir = TempDirGuard::new("prune");
        let png = generate_fallback_png(32);
        for i in 0..6 {
            let p = dir.0.join(format!("v1_{i:032x}.png"));
            std::fs::write(&p, &png).unwrap();
            std::thread::sleep(Duration::from_millis(12));
        }
        prune_cache_dir(&dir.0, 3, u64::MAX);
        let remaining: Vec<_> = std::fs::read_dir(&dir.0)
            .unwrap()
            .flatten()
            .filter(|e| e.path().extension().and_then(|s| s.to_str()) == Some("png"))
            .collect();
        assert_eq!(remaining.len(), 3);
    }

    #[test]
    fn missing_executable_returns_valid_fallback_png() {
        let dir = TempDirGuard::new("missing_exe");
        let svc = ApplicationIconService::new(&dir.0);
        let res = svc.extract_or_fallback(
            "exe:missing",
            &IconSourceDescriptor::Executable {
                path: r"C:\__wintheme_nonexistent_path__\missing_binary.exe".into(),
                icon_index: 0,
            },
            64,
        );
        assert!(res.is_fallback);
        let (w, h, rgba) = decode_png_dimensions_and_rgba(&res.bytes);
        assert_eq!((w, h), (64, 64));
        assert!(rgba.chunks_exact(4).any(|px| px[3] > 0));
    }

    #[cfg(target_os = "windows")]
    #[tokio::test]
    async fn real_windows_extracts_exe_icon_with_transparency_and_single_flight_cache() {
        let windir = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".to_string());
        let notepad = PathBuf::from(&windir).join("System32").join("notepad.exe");
        if !notepad.is_file() {
            return;
        }
        let dir = TempDirGuard::new("win_exe");
        let svc = Arc::new(ApplicationIconService::new(&dir.0));
        let desc = IconSourceDescriptor::Executable {
            path: notepad.to_string_lossy().to_string(),
            icon_index: 0,
        };
        let mut discovered = vec![DiscoveredApplication {
            info: crate::models::app_identity::ApplicationInfo {
                id: "exe:notepad".into(),
                name: "Notepad".into(),
                target: notepad.to_string_lossy().to_string(),
                executable_path: Some(notepad.to_string_lossy().to_string()),
                shortcut_path: None,
                app_user_model_id: None,
                package_family_name: None,
                publisher: None,
                source: crate::models::app_identity::ApplicationSource::StartMenu,
                icon: None,
            },
            launch_arguments: None,
            icon_source: desc.clone(),
            source_stamp: Some("test".into()),
        }];
        svc.register_applications(&mut discovered);
        let cache_key = discovered[0].info.icon.as_ref().unwrap().cache_key.clone();

        // Fan out 6 concurrent requests for the exact same uncached icon key.
        let mut handles = Vec::new();
        for _ in 0..6 {
            let s = svc.clone();
            let k = cache_key.clone();
            handles.push(tokio::spawn(async move { s.get_or_extract_png(&k).await }));
        }
        for h in handles {
            let bytes = h.await.unwrap().expect("real Windows notepad icon PNG");
            let (w, h_px, rgba) = decode_png_dimensions_and_rgba(&bytes);
            assert!(w >= 32 && h_px >= 32, "unexpected icon size {w}x{h_px}");
            assert!(rgba.chunks_exact(4).any(|px| px[3] > 0));
        }
        assert!(svc.cache_path_for_key(&cache_key).unwrap().is_file());
    }
}
