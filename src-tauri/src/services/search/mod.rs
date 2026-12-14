pub mod file_index_service;
pub mod ranking;
pub mod settings_provider;
pub mod windows_search;

use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, RwLock};
use std::time::Instant;

use crate::errors::{AppError, AppResult};
use crate::models::search::{
    IndexedRootConfig, SearchAction, SearchIndexStats, SearchQueryRequest, SearchQueryResponse,
    SearchResult, SearchResultMetadata, SearchResultType,
};
use crate::platform::win32::Win32Platform;
use crate::services::app_identity_service::ApplicationIdentityService;
use crate::services::search::file_index_service::FileIndexService;
use crate::services::search::ranking::{score_candidate, ParsedQuery};
use crate::services::search::settings_provider::{
    is_curated_settings_uri, search_curated_settings,
};
use crate::services::search::windows_search::{
    is_windows_search_running, query_windows_search_index,
};

const MAX_VALIDATED_ACTION_CACHE: usize = 600;

#[derive(Debug, Clone)]
enum ValidatedSearchTarget {
    Application {
        target: String,
        location_path: Option<PathBuf>,
    },
    FileOrFolder {
        path: PathBuf,
    },
    Setting {
        uri: String,
    },
}

/// Unified search coordinator orchestrating Phase 1 app identities, curated Windows Settings,
/// Windows Search, and WinTheme Studio's incremental folder/file index.
pub struct SearchService {
    app_identity: Arc<ApplicationIdentityService>,
    file_index: Arc<FileIndexService>,
    latest_request_id: AtomicU64,
    validated_targets: RwLock<HashMap<String, ValidatedSearchTarget>>,
    windows_search_available: RwLock<Option<bool>>,
}

impl SearchService {
    pub fn new(
        app_identity: Arc<ApplicationIdentityService>,
        file_index: Arc<FileIndexService>,
    ) -> Self {
        Self {
            app_identity,
            file_index,
            latest_request_id: AtomicU64::new(0),
            validated_targets: RwLock::new(HashMap::new()),
            windows_search_available: RwLock::new(None),
        }
    }

    pub fn shutdown(&self) {
        self.file_index.shutdown();
    }

    pub fn index_stats(&self) -> SearchIndexStats {
        let (indexed_files, indexed_folders) = self.file_index.counts();
        let wsearch_ok = {
            let cached = self.windows_search_available.read().ok().and_then(|g| *g);
            if let Some(val) = cached {
                val
            } else {
                let detected = is_windows_search_running();
                if let Ok(mut w) = self.windows_search_available.write() {
                    *w = Some(detected);
                }
                detected
            }
        };
        SearchIndexStats {
            indexed_files,
            indexed_folders,
            indexed_apps: self.app_identity.cached_app_count(),
            indexing: self.file_index.is_indexing(),
            windows_search_available: wsearch_ok,
            roots: self.file_index.roots(),
            last_indexed_at: self.file_index.last_indexed_at(),
        }
    }

    pub fn cancel_searches_before(&self, min_request_id: u64) {
        let _ = self
            .latest_request_id
            .fetch_max(min_request_id, Ordering::SeqCst);
    }

    fn is_stale(&self, request_id: u64) -> bool {
        request_id < self.latest_request_id.load(Ordering::Acquire)
    }

    pub fn search(&self, req: SearchQueryRequest) -> SearchQueryResponse {
        let started = Instant::now();
        let prev = self
            .latest_request_id
            .fetch_max(req.request_id, Ordering::AcqRel);
        if req.request_id < prev {
            return SearchQueryResponse {
                request_id: req.request_id,
                query: req.query,
                elapsed_ms: 0,
                cancelled: true,
                results: Vec::new(),
                index_stats: self.index_stats(),
            };
        }

        let parsed = ParsedQuery::parse(&req.query);
        let limit = req.limit.unwrap_or(48).clamp(1, 150);
        let type_filter: Option<HashSet<SearchResultType>> =
            req.types.as_ref().map(|v| v.iter().copied().collect());
        let wants = |t: SearchResultType| {
            type_filter
                .as_ref()
                .map(|set| set.contains(&t))
                .unwrap_or(true)
        };

        let mut results: Vec<SearchResult> = Vec::new();
        let mut new_targets: Vec<(String, ValidatedSearchTarget)> = Vec::new();

        // 1. Applications via Phase 1 ApplicationIdentityService (always returns cached/indexed catalog)
        if wants(SearchResultType::Application) {
            let apps = self.app_identity.discover_applications(2000);
            if self.is_stale(req.request_id) {
                return self.cancelled_response(req.request_id, req.query, started);
            }
            if parsed.is_empty() {
                for (idx, app) in apps.into_iter().take(limit).enumerate() {
                    let result_id = format!("app:{}", app.id);
                    let location_path = app
                        .executable_path
                        .as_deref()
                        .map(PathBuf::from)
                        .or_else(|| app.shortcut_path.as_deref().map(PathBuf::from));
                    new_targets.push((
                        result_id.clone(),
                        ValidatedSearchTarget::Application {
                            target: app.target.clone(),
                            location_path,
                        },
                    ));
                    results.push(search_result_from_app(app, result_id, (5000 - idx) as f64));
                }
            } else {
                for app in apps {
                    let extra_kws: Vec<&str> = [
                        app.publisher.as_deref(),
                        app.executable_path.as_deref(),
                        app.package_family_name.as_deref(),
                    ]
                    .into_iter()
                    .flatten()
                    .collect();
                    let sub = app
                        .publisher
                        .as_deref()
                        .or_else(|| app.executable_path.as_deref());
                    if let Some(score) = score_candidate(
                        &parsed,
                        &app.name,
                        sub,
                        &extra_kws,
                        SearchResultType::Application,
                    ) {
                        let result_id = format!("app:{}", app.id);
                        let location_path = app
                            .executable_path
                            .as_deref()
                            .map(PathBuf::from)
                            .or_else(|| app.shortcut_path.as_deref().map(PathBuf::from));
                        new_targets.push((
                            result_id.clone(),
                            ValidatedSearchTarget::Application {
                                target: app.target.clone(),
                                location_path,
                            },
                        ));
                        results.push(search_result_from_app(app, result_id, score));
                    }
                }
            }
        }

        if self.is_stale(req.request_id) {
            return self.cancelled_response(req.request_id, req.query, started);
        }

        // 2. Windows Settings curated provider
        if !parsed.is_empty() && wants(SearchResultType::Setting) {
            for setting in search_curated_settings(&parsed) {
                if let Some(uri) = setting
                    .metadata
                    .as_ref()
                    .and_then(|m| m.settings_uri.clone())
                {
                    new_targets.push((setting.id.clone(), ValidatedSearchTarget::Setting { uri }));
                }
                results.push(setting);
            }
        }

        // 3. Files & Folders (local incremental index + supplemental Windows Search when running)
        if !parsed.is_empty() && (wants(SearchResultType::File) || wants(SearchResultType::Folder))
        {
            let mut seen_paths = HashSet::new();
            let local_entries = self.file_index.snapshot_entries();
            for entry in &local_entries {
                if self.is_stale(req.request_id) {
                    return self.cancelled_response(req.request_id, req.query, started);
                }
                let kind = if entry.is_dir {
                    SearchResultType::Folder
                } else {
                    SearchResultType::File
                };
                if !wants(kind) {
                    continue;
                }
                let kws: Vec<&str> = entry.extension.as_deref().into_iter().collect();
                if let Some(score) =
                    score_candidate(&parsed, &entry.name, Some(&entry.path), &kws, kind)
                {
                    let norm_path = entry.path.replace('\\', "/").to_ascii_lowercase();
                    if seen_paths.insert(norm_path.clone()) {
                        let id = format!(
                            "{}:{}",
                            if entry.is_dir { "folder" } else { "file" },
                            norm_path
                        );
                        new_targets.push((
                            id.clone(),
                            ValidatedSearchTarget::FileOrFolder {
                                path: PathBuf::from(&entry.path),
                            },
                        ));
                        results.push(search_result_from_path(entry, id, score, "local_index"));
                    }
                }
            }

            // Supplemental Windows Search query only for >= 2 chars when service is active
            if parsed.compact_folded.len() >= 2 && !self.is_stale(req.request_id) {
                for entry in query_windows_search_index(&req.query, 16) {
                    let kind = if entry.is_dir {
                        SearchResultType::Folder
                    } else {
                        SearchResultType::File
                    };
                    if !wants(kind) {
                        continue;
                    }
                    let norm_path = entry.path.replace('\\', "/").to_ascii_lowercase();
                    if seen_paths.contains(&norm_path) {
                        continue;
                    }
                    let kws: Vec<&str> = entry.extension.as_deref().into_iter().collect();
                    if let Some(score) =
                        score_candidate(&parsed, &entry.name, Some(&entry.path), &kws, kind)
                    {
                        seen_paths.insert(norm_path.clone());
                        let id = format!(
                            "{}:{}",
                            if entry.is_dir { "folder" } else { "file" },
                            norm_path
                        );
                        new_targets.push((
                            id.clone(),
                            ValidatedSearchTarget::FileOrFolder {
                                path: PathBuf::from(&entry.path),
                            },
                        ));
                        results.push(search_result_from_path(&entry, id, score, "windows_search"));
                    }
                }
            }
        }

        if self.is_stale(req.request_id) {
            return self.cancelled_response(req.request_id, req.query, started);
        }

        // Deterministic sort: descending score, ascending title, ascending id
        results.sort_by(|a, b| {
            b.relevance_score
                .partial_cmp(&a.relevance_score)
                .unwrap_or(std::cmp::Ordering::Equal)
                .then_with(|| a.title.to_lowercase().cmp(&b.title.to_lowercase()))
                .then_with(|| a.id.cmp(&b.id))
        });
        results.truncate(limit);

        if let Ok(mut guard) = self.validated_targets.write() {
            if guard.len() > MAX_VALIDATED_ACTION_CACHE {
                guard.clear();
            }
            for (k, v) in new_targets {
                guard.insert(k, v);
            }
        }

        SearchQueryResponse {
            request_id: req.request_id,
            query: req.query,
            elapsed_ms: started.elapsed().as_millis() as u64,
            cancelled: false,
            results,
            index_stats: self.index_stats(),
        }
    }

    fn cancelled_response(
        &self,
        request_id: u64,
        query: String,
        started: Instant,
    ) -> SearchQueryResponse {
        SearchQueryResponse {
            request_id,
            query,
            elapsed_ms: started.elapsed().as_millis() as u64,
            cancelled: true,
            results: Vec::new(),
            index_stats: self.index_stats(),
        }
    }

    /// Executes a validated action purely from the server-side `result_id` registry.
    pub fn execute_action(&self, result_id: &str, action_id: &str) -> AppResult<()> {
        let entry = self
            .validated_targets
            .read()
            .ok()
            .and_then(|g| g.get(result_id).cloned())
            .ok_or_else(|| {
                AppError::NotFound(format!("Search result is no longer active: {result_id}"))
            })?;

        match entry {
            ValidatedSearchTarget::Application {
                target,
                location_path,
            } => match action_id {
                "open" => Win32Platform::launch_shell_target(&target),
                "open_location" => {
                    let p = location_path.ok_or_else(|| {
                        AppError::NotFound("Containing folder is unavailable for this app".into())
                    })?;
                    if !p.exists() {
                        return Err(AppError::NotFound("Target file no longer exists".into()));
                    }
                    Win32Platform::shell_open_path(&p, true)
                }
                other => Err(AppError::Validation(format!(
                    "Unsupported application action: {other}"
                ))),
            },
            ValidatedSearchTarget::Setting { uri } => {
                if action_id != "open_setting" && action_id != "open" {
                    return Err(AppError::Validation(format!(
                        "Unsupported setting action: {action_id}"
                    )));
                }
                if !is_curated_settings_uri(&uri) {
                    return Err(AppError::SecurityViolation(format!(
                        "Rejected non-allowlisted settings URI: {uri}"
                    )));
                }
                Win32Platform::launch_shell_target(&uri)
            }
            ValidatedSearchTarget::FileOrFolder { path } => {
                if !path.exists() {
                    return Err(AppError::NotFound(format!(
                        "Path no longer exists: {}",
                        path.display()
                    )));
                }
                match action_id {
                    "open" => Win32Platform::shell_open_path(&path, false),
                    "reveal" => Win32Platform::shell_open_path(&path, true),
                    other => Err(AppError::Validation(format!(
                        "Unsupported path action: {other}"
                    ))),
                }
            }
        }
    }

    pub fn add_indexed_root(&self, path: &str) -> AppResult<Vec<IndexedRootConfig>> {
        self.file_index.add_root(path)
    }

    pub fn set_indexed_root_enabled(
        &self,
        path: &str,
        enabled: bool,
    ) -> AppResult<Vec<IndexedRootConfig>> {
        self.file_index.set_root_enabled(path, enabled)
    }

    pub fn remove_indexed_root(&self, path: &str) -> AppResult<Vec<IndexedRootConfig>> {
        self.file_index.remove_root(path)
    }

    pub fn refresh_file_index(&self) -> AppResult<SearchIndexStats> {
        self.file_index.rebuild_all_enabled_roots()?;
        Ok(self.index_stats())
    }
}

fn search_result_from_app(
    app: crate::models::app_identity::ApplicationInfo,
    id: String,
    score: f64,
) -> SearchResult {
    let mut actions = vec![SearchAction {
        id: "open".to_string(),
        label: "Open".to_string(),
        primary: true,
    }];
    if app.executable_path.is_some() || app.shortcut_path.is_some() {
        actions.push(SearchAction {
            id: "open_location".to_string(),
            label: "Open Location".to_string(),
            primary: false,
        });
    }
    let source = match app.source {
        crate::models::app_identity::ApplicationSource::StartMenu => "start_menu",
        crate::models::app_identity::ApplicationSource::Taskbar => "taskbar",
        crate::models::app_identity::ApplicationSource::Registry => "registry",
        crate::models::app_identity::ApplicationSource::Msix => "msix",
        crate::models::app_identity::ApplicationSource::Builtin => "builtin",
    }
    .to_string();

    let subtitle = app
        .publisher
        .clone()
        .or_else(|| {
            app.executable_path
                .as_deref()
                .and_then(|p| std::path::Path::new(p).file_name().and_then(|s| s.to_str()))
                .map(str::to_string)
        })
        .or_else(|| (source == "msix").then(|| "Microsoft Store App".to_string()));

    SearchResult {
        id,
        r#type: SearchResultType::Application,
        title: app.name,
        subtitle,
        description: app
            .executable_path
            .clone()
            .or_else(|| Some(app.target.clone())),
        icon: app.icon,
        source,
        relevance_score: score,
        metadata: Some(SearchResultMetadata {
            application_id: Some(app.id),
            target: Some(app.target),
            executable_path: app.executable_path,
            shortcut_path: app.shortcut_path,
            app_user_model_id: app.app_user_model_id,
            package_family_name: app.package_family_name,
            publisher: app.publisher,
            ..Default::default()
        }),
        actions,
    }
}

fn search_result_from_path(
    entry: &crate::models::search::IndexedPathEntry,
    id: String,
    score: f64,
    source: &str,
) -> SearchResult {
    let kind = if entry.is_dir {
        SearchResultType::Folder
    } else {
        SearchResultType::File
    };
    let parent_label = std::path::Path::new(&entry.path)
        .parent()
        .map(|p| p.to_string_lossy().to_string());

    SearchResult {
        id,
        r#type: kind,
        title: entry.name.clone(),
        subtitle: parent_label,
        description: Some(entry.path.clone()),
        icon: None,
        source: source.to_string(),
        relevance_score: score,
        metadata: Some(SearchResultMetadata {
            path: Some(entry.path.clone()),
            extension: entry.extension.clone(),
            size_bytes: Some(entry.size_bytes),
            modified_ts: Some(entry.modified_ts),
            ..Default::default()
        }),
        actions: vec![
            SearchAction {
                id: "open".to_string(),
                label: "Open".to_string(),
                primary: true,
            },
            SearchAction {
                id: "reveal".to_string(),
                label: "Reveal in Explorer".to_string(),
                primary: false,
            },
        ],
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::app_icon_service::ApplicationIconService;
    use crate::services::search::ranking::fold_diacritics_lower;
    use crate::storage::database::Database;
    use std::sync::atomic::AtomicUsize;

    struct TempDirGuard(PathBuf);
    impl TempDirGuard {
        fn new(label: &str) -> Self {
            static SEQ: AtomicUsize = AtomicUsize::new(0);
            let n = SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "wintheme_search_test_{label}_{}_{}",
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

    #[test]
    fn vietnamese_diacritic_folding_and_acronym_ranking_work_deterministically() {
        assert_eq!(
            fold_diacritics_lower("Tiếng Việt Đồng Hồ"),
            "tieng viet dong ho"
        );

        let q_vi = ParsedQuery::parse("tieng viet");
        let s_exact = score_candidate(
            &ParsedQuery::parse("Tiếng Việt"),
            "Tiếng Việt",
            None,
            &[],
            SearchResultType::File,
        )
        .unwrap();
        let s_folded =
            score_candidate(&q_vi, "Tiếng Việt.docx", None, &[], SearchResultType::File).unwrap();
        assert!(s_exact > s_folded);

        let q_vsc = ParsedQuery::parse("vsc");
        let s_vsc = score_candidate(
            &q_vsc,
            "Visual Studio Code",
            None,
            &[],
            SearchResultType::Application,
        )
        .unwrap();
        assert!(s_vsc >= ranking::SCORE_ACRONYM);

        let q_sub = ParsedQuery::parse("word");
        let exact =
            score_candidate(&q_sub, "Word", None, &[], SearchResultType::Application).unwrap();
        let partial = score_candidate(
            &q_sub,
            "1Password",
            None,
            &[],
            SearchResultType::Application,
        )
        .unwrap();
        assert!(exact > partial);
    }

    #[test]
    fn settings_provider_matches_curated_entries_and_blocks_arbitrary_uris() {
        assert!(is_curated_settings_uri("ms-settings:display"));
        assert!(!is_curated_settings_uri("ms-settings:evil?cmd=whoami"));

        let q = ParsedQuery::parse("bluetooth");
        let hits = search_curated_settings(&q);
        assert!(!hits.is_empty());
        assert_eq!(
            hits[0].metadata.as_ref().unwrap().settings_uri.as_deref(),
            Some("ms-settings:bluetooth")
        );
    }

    #[test]
    fn incremental_file_index_supports_unicode_exclusions_updates_and_cancellation() {
        let dir = TempDirGuard::new("file_idx");
        let docs = dir.0.join("Docs");
        let nm = docs.join("node_modules");
        let sub = docs.join("Tài liệu Dự án");
        std::fs::create_dir_all(&nm).unwrap();
        std::fs::create_dir_all(&sub).unwrap();
        std::fs::write(sub.join("Báo cáo Thiết kế.txt"), b"hello").unwrap();
        std::fs::write(nm.join("ignored.js"), b"module").unwrap();
        std::fs::write(docs.join("temp_skip.tmp"), b"tmp").unwrap();

        let db = Database::open_in_memory().unwrap();
        let file_idx = FileIndexService::new(db);
        // Clear any host default roots so this test is isolated to our temp directory
        for r in file_idx.roots() {
            let _ = file_idx.remove_root(&r.path);
        }
        file_idx.add_root(&docs.to_string_lossy()).unwrap();

        let icon_svc = Arc::new(ApplicationIconService::new(&dir.0));
        let id_svc = Arc::new(ApplicationIdentityService::new(icon_svc));
        let search = SearchService::new(id_svc, file_idx.clone());

        // Search Vietnamese without accents
        let resp = search.search(SearchQueryRequest {
            request_id: 1,
            query: "bao cao thiet ke".into(),
            limit: Some(20),
            types: Some(vec![SearchResultType::File, SearchResultType::Folder]),
        });
        assert!(!resp.cancelled);
        assert!(resp
            .results
            .iter()
            .any(|r| r.title == "Báo cáo Thiết kế.txt"));

        // Excluded directories/temp files must never appear
        let ignored = search.search(SearchQueryRequest {
            request_id: 2,
            query: "ignored".into(),
            limit: Some(20),
            types: Some(vec![SearchResultType::File, SearchResultType::Folder]),
        });
        assert!(ignored.results.is_empty());

        // Delete file and reindex single root -> no longer returned
        std::fs::remove_file(sub.join("Báo cáo Thiết kế.txt")).unwrap();
        file_idx
            .reindex_single_root(&docs.to_string_lossy())
            .unwrap();
        let after_del = search.search(SearchQueryRequest {
            request_id: 3,
            query: "bao cao".into(),
            limit: Some(20),
            types: Some(vec![SearchResultType::File]),
        });
        assert!(after_del.results.is_empty());

        // Stale request id is cancelled cleanly
        search.cancel_searches_before(10);
        let stale = search.search(SearchQueryRequest {
            request_id: 5,
            query: "docs".into(),
            limit: Some(10),
            types: None,
        });
        assert!(stale.cancelled);
        assert!(stale.results.is_empty());
    }

    #[test]
    fn registry_helpers_parse_display_icon_and_filter_non_launchable_runtimes() {
        use crate::platform::app_discovery::{is_excluded_registry_name, parse_display_icon_value};

        assert_eq!(
            parse_display_icon_value(r#""C:\Program Files\App\app.exe",0"#),
            (Some(r"C:\Program Files\App\app.exe".to_string()), 0)
        );
        assert_eq!(
            parse_display_icon_value(r"C:\Tools\icon.ico,-12"),
            (Some(r"C:\Tools\icon.ico".to_string()), -12)
        );
        assert!(is_excluded_registry_name(
            "Microsoft Visual C++ 2022 X64 Minimum Runtime - Redistributable"
        ));
        assert!(is_excluded_registry_name(
            "Update for Windows 11 (KB503000)"
        ));
        assert!(!is_excluded_registry_name("WinRAR 7.01 (64-bit)"));
    }
}
