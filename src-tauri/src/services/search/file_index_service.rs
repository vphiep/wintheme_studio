use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, RwLock};
use std::time::{Duration, UNIX_EPOCH};

use chrono::Utc;

use crate::errors::{AppError, AppResult};
use crate::models::search::{IndexedPathEntry, IndexedRootConfig};
use crate::storage::database::Database;

pub const SEARCH_INDEX_VERSION: i64 = 1;
const MAX_INDEX_DEPTH: usize = 4;
const MAX_ENTRIES_PER_ROOT: usize = 10_000;

const EXCLUDED_DIR_NAMES: &[&str] = &[
    ".git",
    "node_modules",
    "target",
    ".venv",
    "__pycache__",
    "dist",
    "build",
    ".next",
    ".cache",
    "$recycle.bin",
    "system volume information",
    "appdata",
];

/// Determines whether a directory or file entry should be skipped by the local indexer.
pub fn is_excluded_path(path: &Path, is_dir: bool) -> bool {
    let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
        return true;
    };
    let lower = name.to_ascii_lowercase();
    if lower.starts_with('.')
        || lower.starts_with("~$")
        || lower == "desktop.ini"
        || lower == "thumbs.db"
    {
        return true;
    }
    if is_dir && EXCLUDED_DIR_NAMES.iter().any(|ex| lower == *ex) {
        return true;
    }
    if !is_dir
        && (lower.ends_with(".tmp") || lower.ends_with(".crdownload") || lower.ends_with(".part"))
    {
        return true;
    }
    // Never scan OS system roots even if a symlink points there
    let full_lower = path.to_string_lossy().to_ascii_lowercase();
    if full_lower.contains(r":\windows\") || full_lower.ends_with(r":\windows") {
        return true;
    }
    false
}

/// Resolves safe, explicit default user folders (`Desktop`, `Documents`, `Downloads`).
pub fn default_indexed_roots() -> Vec<IndexedRootConfig> {
    let mut out = Vec::new();
    let Some(home) = std::env::var_os("USERPROFILE").map(PathBuf::from) else {
        return out;
    };
    for (folder, label) in [
        ("Desktop", "Desktop"),
        ("Documents", "Documents"),
        ("Downloads", "Downloads"),
    ] {
        let p = home.join(folder);
        if p.is_dir() {
            out.push(IndexedRootConfig {
                path: p.to_string_lossy().to_string(),
                label: label.to_string(),
                enabled: true,
            });
        }
    }
    out
}

/// Lightweight incremental local file & folder index backed by SQLite + OS change watches.
pub struct FileIndexService {
    db: Database,
    roots: RwLock<Vec<IndexedRootConfig>>,
    entries: RwLock<Vec<IndexedPathEntry>>,
    indexing: AtomicBool,
    stop_flag: AtomicBool,
    last_indexed_at: RwLock<Option<String>>,
}

impl FileIndexService {
    pub fn new(db: Database) -> Arc<Self> {
        let roots = match db.get_search_indexed_roots() {
            Ok(Some(saved)) => saved,
            _ => {
                let defaults = default_indexed_roots();
                let _ = db.save_search_indexed_roots(&defaults);
                defaults
            }
        };
        let initial_entries = db
            .load_search_index_items(SEARCH_INDEX_VERSION)
            .unwrap_or_default();

        Arc::new(Self {
            db,
            roots: RwLock::new(roots),
            entries: RwLock::new(initial_entries),
            indexing: AtomicBool::new(false),
            stop_flag: AtomicBool::new(false),
            last_indexed_at: RwLock::new(None),
        })
    }

    pub fn shutdown(&self) {
        self.stop_flag.store(true, Ordering::SeqCst);
    }

    /// Starts one low-overhead background refresh + directory watcher for enabled roots.
    pub fn start_background_sync(self: &Arc<Self>) {
        let svc = Arc::clone(self);
        let _ = std::thread::Builder::new()
            .name("search-index-sync".into())
            .spawn(move || {
                // Warm startup delay so UI paints first
                std::thread::sleep(Duration::from_millis(900));
                if svc.stop_flag.load(Ordering::Relaxed) {
                    return;
                }
                let _ = svc.rebuild_all_enabled_roots();
                svc.watch_roots_loop();
            });
    }

    #[cfg(target_os = "windows")]
    fn watch_roots_loop(&self) {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::PCWSTR;
        use windows::Win32::Foundation::{HANDLE, WAIT_OBJECT_0, WAIT_TIMEOUT};
        use windows::Win32::Storage::FileSystem::{
            FindCloseChangeNotification, FindFirstChangeNotificationW, FindNextChangeNotification,
            FILE_NOTIFY_CHANGE_DIR_NAME, FILE_NOTIFY_CHANGE_FILE_NAME,
        };
        use windows::Win32::System::Threading::WaitForMultipleObjects;

        loop {
            if self.stop_flag.load(Ordering::Relaxed) {
                break;
            }
            let active_roots: Vec<String> = self
                .roots()
                .into_iter()
                .filter(|r| r.enabled && Path::new(&r.path).is_dir())
                .map(|r| r.path)
                .take(16)
                .collect();

            if active_roots.is_empty() {
                std::thread::sleep(Duration::from_secs(5));
                continue;
            }

            let mut handles: Vec<(String, HANDLE)> = Vec::new();
            for root in &active_roots {
                let wide: Vec<u16> = OsStr::new(root).encode_wide().chain(Some(0)).collect();
                let res = unsafe {
                    FindFirstChangeNotificationW(
                        PCWSTR(wide.as_ptr()),
                        true,
                        FILE_NOTIFY_CHANGE_FILE_NAME | FILE_NOTIFY_CHANGE_DIR_NAME,
                    )
                };
                if let Ok(h) = res {
                    if !h.is_invalid() {
                        handles.push((root.clone(), h));
                    }
                }
            }

            if handles.is_empty() {
                std::thread::sleep(Duration::from_secs(10));
                continue;
            }

            let raw_handles: Vec<HANDLE> = handles.iter().map(|(_, h)| *h).collect();
            while !self.stop_flag.load(Ordering::Relaxed) {
                let wait = unsafe { WaitForMultipleObjects(&raw_handles, false, 2_000) };
                if wait == WAIT_TIMEOUT {
                    // Check if configured roots changed externally
                    let current_set: Vec<String> = self
                        .roots()
                        .into_iter()
                        .filter(|r| r.enabled && Path::new(&r.path).is_dir())
                        .map(|r| r.path)
                        .take(16)
                        .collect();
                    if current_set != active_roots {
                        break;
                    }
                    continue;
                }
                let idx = wait.0.saturating_sub(WAIT_OBJECT_0.0) as usize;
                if let Some((changed_root, handle)) = handles.get(idx) {
                    // Debounce burst file writes (e.g. browser downloads, git checkout)
                    std::thread::sleep(Duration::from_millis(1200));
                    if self.stop_flag.load(Ordering::Relaxed) {
                        break;
                    }
                    let _ = self.reindex_single_root(changed_root);
                    unsafe {
                        let _ = FindNextChangeNotification(*handle);
                    }
                } else {
                    break;
                }
            }

            for (_, h) in handles {
                unsafe {
                    let _ = FindCloseChangeNotification(h);
                }
            }
        }
    }

    #[cfg(not(target_os = "windows"))]
    fn watch_roots_loop(&self) {}

    pub fn roots(&self) -> Vec<IndexedRootConfig> {
        self.roots.read().map(|r| r.clone()).unwrap_or_default()
    }

    pub fn is_indexing(&self) -> bool {
        self.indexing.load(Ordering::Relaxed)
    }

    pub fn last_indexed_at(&self) -> Option<String> {
        self.last_indexed_at.read().ok().and_then(|g| g.clone())
    }

    pub fn counts(&self) -> (usize, usize) {
        let guard = self.entries.read().unwrap_or_else(|e| e.into_inner());
        let folders = guard.iter().filter(|e| e.is_dir).count();
        let files = guard.len().saturating_sub(folders);
        (files, folders)
    }

    pub fn snapshot_entries(&self) -> Vec<IndexedPathEntry> {
        self.entries.read().map(|g| g.clone()).unwrap_or_default()
    }

    /// Validates whether `path` is inside an enabled indexed root (or a valid Windows Search entry).
    pub fn is_path_within_enabled_root(&self, path: &Path) -> bool {
        let canon_target = path
            .to_string_lossy()
            .replace('\\', "/")
            .to_ascii_lowercase();
        let roots = self.roots();
        roots.iter().any(|r| {
            if !r.enabled {
                return false;
            }
            let root_norm = r.path.replace('\\', "/").to_ascii_lowercase();
            let trimmed_root = root_norm.trim_end_matches('/');
            canon_target == trimmed_root || canon_target.starts_with(&format!("{trimmed_root}/"))
        })
    }

    pub fn add_root(&self, path_str: &str) -> AppResult<Vec<IndexedRootConfig>> {
        let p = Path::new(path_str.trim());
        if !p.is_dir() {
            return Err(AppError::Validation(format!(
                "Folder does not exist: {}",
                path_str.trim()
            )));
        }
        let lower_full = p.to_string_lossy().to_ascii_lowercase();
        if lower_full.len() <= 3 || lower_full.contains(r":\windows") {
            return Err(AppError::SecurityViolation(
                "Refusing to index an entire drive root or Windows system directory".into(),
            ));
        }
        let canonical = p
            .canonicalize()
            .unwrap_or_else(|_| p.to_path_buf())
            .to_string_lossy()
            .trim_start_matches(r"\\?\")
            .to_string();
        let label = p
            .file_name()
            .and_then(|s| s.to_str())
            .unwrap_or(&canonical)
            .to_string();

        let next_roots = {
            let mut roots = self.roots.write().unwrap_or_else(|e| e.into_inner());
            if let Some(existing) = roots
                .iter_mut()
                .find(|r| r.path.eq_ignore_ascii_case(&canonical))
            {
                existing.enabled = true;
            } else {
                roots.push(IndexedRootConfig {
                    path: canonical.clone(),
                    label,
                    enabled: true,
                });
            }
            roots.clone()
        };
        self.db.save_search_indexed_roots(&next_roots)?;
        let _ = self.reindex_single_root(&canonical);
        Ok(next_roots)
    }

    pub fn set_root_enabled(
        &self,
        path_str: &str,
        enabled: bool,
    ) -> AppResult<Vec<IndexedRootConfig>> {
        let target = path_str.trim();
        let next_roots = {
            let mut roots = self.roots.write().unwrap_or_else(|e| e.into_inner());
            let Some(item) = roots
                .iter_mut()
                .find(|r| r.path.eq_ignore_ascii_case(target))
            else {
                return Err(AppError::NotFound(format!(
                    "Indexed root not found: {target}"
                )));
            };
            item.enabled = enabled;
            roots.clone()
        };
        self.db.save_search_indexed_roots(&next_roots)?;
        if enabled {
            let _ = self.reindex_single_root(target);
        } else {
            self.purge_root_from_memory_and_db(target)?;
        }
        Ok(next_roots)
    }

    pub fn remove_root(&self, path_str: &str) -> AppResult<Vec<IndexedRootConfig>> {
        let target = path_str.trim();
        let next_roots = {
            let mut roots = self.roots.write().unwrap_or_else(|e| e.into_inner());
            roots.retain(|r| !r.path.eq_ignore_ascii_case(target));
            roots.clone()
        };
        self.db.save_search_indexed_roots(&next_roots)?;
        self.purge_root_from_memory_and_db(target)?;
        Ok(next_roots)
    }

    fn purge_root_from_memory_and_db(&self, root_path: &str) -> AppResult<()> {
        self.db.remove_search_root_items(root_path)?;
        if let Ok(mut guard) = self.entries.write() {
            guard.retain(|e| !e.root_path.eq_ignore_ascii_case(root_path));
        }
        Ok(())
    }

    pub fn rebuild_all_enabled_roots(&self) -> AppResult<()> {
        self.indexing.store(true, Ordering::SeqCst);
        let roots = self.roots();
        let mut active_set = HashSet::new();
        for root in roots {
            if self.stop_flag.load(Ordering::Relaxed) {
                break;
            }
            if root.enabled {
                active_set.insert(root.path.to_ascii_lowercase());
                let _ = self.reindex_single_root(&root.path);
            } else {
                let _ = self.purge_root_from_memory_and_db(&root.path);
            }
        }
        if let Ok(mut guard) = self.entries.write() {
            guard.retain(|e| active_set.contains(&e.root_path.to_ascii_lowercase()));
        }
        if let Ok(mut ts) = self.last_indexed_at.write() {
            *ts = Some(Utc::now().to_rfc3339());
        }
        self.indexing.store(false, Ordering::SeqCst);
        Ok(())
    }

    pub fn reindex_single_root(&self, root_path: &str) -> AppResult<usize> {
        let root = Path::new(root_path);
        if !root.is_dir() {
            self.purge_root_from_memory_and_db(root_path)?;
            return Ok(0);
        }
        let mut collected = Vec::new();
        walk_root_incremental(root, root_path, 0, &mut collected, &self.stop_flag);
        self.db
            .replace_search_root_items(root_path, &collected, SEARCH_INDEX_VERSION)?;

        if let Ok(mut guard) = self.entries.write() {
            guard.retain(|e| !e.root_path.eq_ignore_ascii_case(root_path));
            guard.extend(collected.iter().cloned());
        }
        if let Ok(mut ts) = self.last_indexed_at.write() {
            *ts = Some(Utc::now().to_rfc3339());
        }
        Ok(collected.len())
    }
}

fn walk_root_incremental(
    dir: &Path,
    root_path: &str,
    depth: usize,
    out: &mut Vec<IndexedPathEntry>,
    stop_flag: &AtomicBool,
) {
    if depth > MAX_INDEX_DEPTH
        || out.len() >= MAX_ENTRIES_PER_ROOT
        || stop_flag.load(Ordering::Relaxed)
    {
        return;
    }
    let Ok(read_dir) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in read_dir.flatten() {
        if out.len() >= MAX_ENTRIES_PER_ROOT || stop_flag.load(Ordering::Relaxed) {
            break;
        }
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        let is_dir = file_type.is_dir();
        if is_excluded_path(&path, is_dir) {
            continue;
        }
        let Some(name) = path.file_name().and_then(|s| s.to_str()) else {
            continue;
        };
        let meta = entry.metadata().ok();
        let modified_ts = meta
            .as_ref()
            .and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0);
        let size_bytes = if is_dir {
            0
        } else {
            meta.as_ref().map(|m| m.len()).unwrap_or(0)
        };
        let extension = if is_dir {
            None
        } else {
            path.extension()
                .and_then(|e| e.to_str())
                .map(|e| e.to_ascii_lowercase())
        };

        out.push(IndexedPathEntry {
            path: path.to_string_lossy().to_string(),
            name: name.to_string(),
            is_dir,
            root_path: root_path.to_string(),
            extension,
            size_bytes,
            modified_ts,
        });

        if is_dir {
            walk_root_incremental(&path, root_path, depth + 1, out, stop_flag);
        }
    }
}
