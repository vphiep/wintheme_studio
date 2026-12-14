use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, RwLock};
use std::time::{Duration, Instant, SystemTime};

use crate::models::app_identity::{
    ApplicationInfo, ApplicationSource, DiscoveredApplication, IconSourceDescriptor,
};
use crate::models::notification::NotificationApplication;
use crate::platform::app_discovery::{
    enumerate_apps_folder, enumerate_registry_uninstall_apps, expand_windows_env_vars,
    is_safe_aumid, resolve_builtin_target, resolve_lnk_metadata, LnkMetadata,
};
use crate::services::app_icon_service::{sha256_hex, ApplicationIconService};

const CATALOG_TTL: Duration = Duration::from_secs(20);

/// Raw discovered candidate prior to normalization and deduplication.
#[derive(Debug, Clone)]
pub struct ApplicationCandidate {
    pub name: String,
    pub target: String,
    pub executable_path: Option<String>,
    pub shortcut_path: Option<String>,
    pub app_user_model_id: Option<String>,
    pub package_family_name: Option<String>,
    pub publisher: Option<String>,
    pub launch_arguments: Option<String>,
    pub icon_location: Option<String>,
    pub icon_index: i32,
    pub package_root: Option<String>,
    pub source: ApplicationSource,
    pub source_stamp: Option<String>,
}

struct CachedCatalog {
    discovered_at: Instant,
    requested_limit: usize,
    apps: Vec<DiscoveredApplication>,
}

/// Normalizes, deduplicates, and caches Windows application identities across
/// Start Menu shortcuts, Taskbar pins, AppsFolder (UWP/MSIX), and builtin targets.
pub struct ApplicationIdentityService {
    icon_service: Arc<ApplicationIconService>,
    catalog: RwLock<Option<CachedCatalog>>,
}

impl ApplicationIdentityService {
    pub fn new(icon_service: Arc<ApplicationIconService>) -> Self {
        Self {
            icon_service,
            catalog: RwLock::new(None),
        }
    }

    pub fn cached_app_count(&self) -> usize {
        self.catalog
            .read()
            .ok()
            .and_then(|g| g.as_ref().map(|c| c.apps.len()))
            .unwrap_or(0)
    }

    /// Discovers installed applications up to `limit`, registers icon descriptors,
    /// and returns normalized `ApplicationInfo` records.
    pub fn discover_applications(&self, limit: usize) -> Vec<ApplicationInfo> {
        {
            if let Ok(guard) = self.catalog.read() {
                if let Some(cached) = guard.as_ref() {
                    if cached.discovered_at.elapsed() < CATALOG_TTL
                        && cached.requested_limit >= limit
                    {
                        return cached
                            .apps
                            .iter()
                            .take(limit)
                            .map(|d| d.info.clone())
                            .collect();
                    }
                }
            }
        }

        let candidates = self.collect_windows_candidates(limit);
        let mut normalized = deduplicate_candidates(candidates);
        normalized.sort_by(|a, b| {
            a.info
                .name
                .to_lowercase()
                .cmp(&b.info.name.to_lowercase())
                .then_with(|| a.info.id.cmp(&b.info.id))
        });
        normalized.truncate(limit);
        self.icon_service.register_applications(&mut normalized);

        let infos: Vec<ApplicationInfo> = normalized.iter().map(|d| d.info.clone()).collect();
        if let Ok(mut guard) = self.catalog.write() {
            *guard = Some(CachedCatalog {
                discovered_at: Instant::now(),
                requested_limit: limit,
                apps: normalized,
            });
        }
        infos
    }

    /// Resolves a list of launch targets (such as pinned apps in Quick Apps)
    /// into normalized `ApplicationInfo` records with registered native icon references.
    pub fn resolve_targets(&self, targets: &[String]) -> Vec<ApplicationInfo> {
        // Ensure catalog has been scanned at least once so AUMID/package metadata enriches builtins.
        let catalog_apps = {
            let need_scan = self.catalog.read().map(|g| g.is_none()).unwrap_or(true);
            if need_scan {
                let _ = self.discover_applications(2000);
            }
            self.catalog
                .read()
                .ok()
                .and_then(|g| g.as_ref().map(|c| c.apps.clone()))
                .unwrap_or_default()
        };

        let mut candidates = Vec::new();
        for raw_target in targets {
            let trimmed = raw_target.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(existing) = catalog_apps.iter().find(|entry| {
                entry.info.target.eq_ignore_ascii_case(trimmed)
                    || entry
                        .info
                        .shortcut_path
                        .as_deref()
                        .map(|p| p.eq_ignore_ascii_case(trimmed))
                        .unwrap_or(false)
                    || entry
                        .info
                        .executable_path
                        .as_deref()
                        .map(|p| p.eq_ignore_ascii_case(trimmed))
                        .unwrap_or(false)
            }) {
                let mut cloned = existing.clone();
                // Keep caller's exact launch target key so frontend map lookup is deterministic.
                cloned.info.target = trimmed.to_string();
                candidates.push(cloned);
                continue;
            }

            let candidate = build_candidate_for_target(trimmed, &catalog_apps);
            candidates.push(normalize_candidate(candidate));
        }

        self.icon_service.register_applications(&mut candidates);
        candidates.into_iter().map(|d| d.info).collect()
    }

    /// Resolves notification application metadata through the shared Phase 1 identity & icon system.
    /// Ensures Notification Listener, Notification Center, and Search share canonical app IDs & icons.
    pub fn resolve_notification_application(
        &self,
        aumid: Option<&str>,
        package_family_name: Option<&str>,
        fallback_display_name: Option<&str>,
    ) -> NotificationApplication {
        let aumid_clean = aumid.map(str::trim).filter(|s| !s.is_empty());
        let pfn_clean = package_family_name.map(str::trim).filter(|s| !s.is_empty());
        let disp_clean = fallback_display_name
            .map(str::trim)
            .filter(|s| !s.is_empty());

        let catalog_apps = {
            let need_scan = self.catalog.read().map(|g| g.is_none()).unwrap_or(true);
            if need_scan {
                let _ = self.discover_applications(2000);
            }
            self.catalog
                .read()
                .ok()
                .and_then(|g| g.as_ref().map(|c| c.apps.clone()))
                .unwrap_or_default()
        };

        if let Some(a) = aumid_clean {
            if let Some(matched) = catalog_apps.iter().find(|d| {
                d.info
                    .app_user_model_id
                    .as_deref()
                    .map(|id| id.eq_ignore_ascii_case(a))
                    .unwrap_or(false)
            }) {
                return NotificationApplication {
                    id: matched.info.id.clone(),
                    name: matched.info.name.clone(),
                    publisher: matched.info.publisher.clone(),
                    app_user_model_id: matched.info.app_user_model_id.clone(),
                    package_family_name: matched.info.package_family_name.clone(),
                    target: Some(matched.info.target.clone()),
                    icon: matched.info.icon.clone(),
                };
            }
        }

        if let Some(pfn) = pfn_clean {
            if let Some(matched) = catalog_apps.iter().find(|d| {
                d.info
                    .package_family_name
                    .as_deref()
                    .map(|p| p.eq_ignore_ascii_case(pfn))
                    .unwrap_or(false)
            }) {
                return NotificationApplication {
                    id: matched.info.id.clone(),
                    name: matched.info.name.clone(),
                    publisher: matched.info.publisher.clone(),
                    app_user_model_id: matched.info.app_user_model_id.clone(),
                    package_family_name: matched.info.package_family_name.clone(),
                    target: Some(matched.info.target.clone()),
                    icon: matched.info.icon.clone(),
                };
            }
        }

        // If not in catalog (e.g. background app, uninstalled after notification, or display-name fallback),
        // synthesize canonical identity and register its packaged AUMID icon if available without discarding.
        if aumid_clean.is_some() || pfn_clean.is_some() {
            let name = disp_clean
                .or(aumid_clean)
                .or(pfn_clean)
                .unwrap_or("Unknown App")
                .to_string();
            let candidate = ApplicationCandidate {
                name: name.clone(),
                target: aumid_clean
                    .map(|a| format!("shell:AppsFolder\\{a}"))
                    .unwrap_or_else(|| name.clone()),
                executable_path: None,
                shortcut_path: None,
                app_user_model_id: aumid_clean.map(str::to_string),
                package_family_name: pfn_clean.map(str::to_string),
                publisher: None,
                launch_arguments: None,
                icon_location: None,
                icon_index: 0,
                package_root: None,
                source: ApplicationSource::Msix,
                source_stamp: None,
            };
            let mut single = vec![normalize_candidate(candidate)];
            self.icon_service.register_applications(&mut single);
            let item = &single[0].info;
            return NotificationApplication {
                id: item.id.clone(),
                name: item.name.clone(),
                publisher: item.publisher.clone(),
                app_user_model_id: item.app_user_model_id.clone(),
                package_family_name: item.package_family_name.clone(),
                target: None,
                icon: item.icon.clone(),
            };
        }

        if let Some(name) = disp_clean {
            let key = format!("appname:{}", name.to_ascii_lowercase());
            return NotificationApplication {
                id: key,
                name: name.to_string(),
                publisher: None,
                app_user_model_id: None,
                package_family_name: None,
                target: None,
                icon: None,
            };
        }

        NotificationApplication {
            id: "unknown:app".to_string(),
            name: "Unknown App".to_string(),
            publisher: None,
            app_user_model_id: None,
            package_family_name: None,
            target: None,
            icon: None,
        }
    }

    fn collect_windows_candidates(&self, limit: usize) -> Vec<ApplicationCandidate> {
        let mut out = Vec::new();

        // 1. Taskbar pinned shortcuts
        if let Some(appdata) = std::env::var_os("APPDATA") {
            let taskbar = Path::new(&appdata)
                .join(r"Microsoft\Internet Explorer\Quick Launch\User Pinned\TaskBar");
            walk_shortcut_dir(
                &taskbar,
                ApplicationSource::Taskbar,
                &mut out,
                limit.saturating_mul(2),
            );
        }

        // 2. Start Menu (system + per-user)
        let start_roots = [
            std::env::var_os("ProgramData")
                .map(|p| Path::new(&p).join(r"Microsoft\Windows\Start Menu\Programs")),
            std::env::var_os("APPDATA")
                .map(|p| Path::new(&p).join(r"Microsoft\Windows\Start Menu\Programs")),
        ];
        for root in start_roots.into_iter().flatten() {
            walk_shortcut_dir(
                &root,
                ApplicationSource::StartMenu,
                &mut out,
                limit.saturating_mul(3),
            );
        }

        // 3. Shell:AppsFolder (UWP / MSIX packaged apps + registered Win32 shell apps)
        for entry in enumerate_apps_folder(limit) {
            let pfn = entry.package_family_name.clone();
            let exe_path = entry
                .target_path
                .clone()
                .map(|p| normalize_fs_string(&expand_windows_env_vars(&p)))
                .filter(|p| !p.is_empty());

            let source = if pfn.is_some() || exe_path.is_none() {
                ApplicationSource::Msix
            } else {
                ApplicationSource::StartMenu
            };

            let target = if let Some(ref exe) = exe_path {
                exe.clone()
            } else if is_safe_aumid(&entry.aumid) {
                format!("shell:AppsFolder\\{}", entry.aumid)
            } else {
                continue;
            };

            let stamp = exe_path.as_deref().and_then(file_stamp).or_else(|| {
                entry
                    .package_root
                    .as_deref()
                    .map(|r| r.to_ascii_lowercase())
            });

            out.push(ApplicationCandidate {
                name: entry.name,
                target,
                executable_path: exe_path,
                shortcut_path: None,
                app_user_model_id: Some(entry.aumid),
                package_family_name: pfn,
                publisher: entry.publisher,
                launch_arguments: None,
                icon_location: None,
                icon_index: 0,
                package_root: entry.package_root,
                source,
                source_stamp: stamp,
            });
        }

        // 4. Windows Registry Uninstall hives (launchable desktop apps missing from Start Menu)
        for entry in enumerate_registry_uninstall_apps() {
            let exe = normalize_fs_string(&entry.executable_path);
            let stamp = entry
                .icon_path
                .as_deref()
                .and_then(file_stamp)
                .or_else(|| file_stamp(&exe));
            out.push(ApplicationCandidate {
                name: entry.name,
                target: exe.clone(),
                executable_path: Some(exe),
                shortcut_path: None,
                app_user_model_id: None,
                package_family_name: None,
                publisher: entry.publisher,
                launch_arguments: None,
                icon_location: entry.icon_path,
                icon_index: entry.icon_index,
                package_root: None,
                source: ApplicationSource::Registry,
                source_stamp: stamp,
            });
        }

        out
    }
}

fn walk_shortcut_dir(
    dir: &Path,
    source: ApplicationSource,
    out: &mut Vec<ApplicationCandidate>,
    max_collect: usize,
) {
    if out.len() >= max_collect || !dir.is_dir() {
        return;
    }
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        if out.len() >= max_collect {
            break;
        }
        let path = entry.path();
        if path.is_dir() {
            walk_shortcut_dir(&path, source, out, max_collect);
            continue;
        }
        let is_lnk = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.eq_ignore_ascii_case("lnk"))
            .unwrap_or(false);
        if !is_lnk {
            continue;
        }
        let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
            continue;
        };
        if stem.to_ascii_lowercase().contains("uninstall") {
            continue;
        }
        let meta = resolve_lnk_metadata(&path).unwrap_or_default();
        out.push(candidate_from_lnk(&path, stem, source, meta));
    }
}

pub fn candidate_from_lnk(
    lnk_path: &Path,
    name: &str,
    source: ApplicationSource,
    meta: LnkMetadata,
) -> ApplicationCandidate {
    let shortcut_str = normalize_fs_string(&lnk_path.to_string_lossy());
    let target_exe = meta
        .target_path
        .as_deref()
        .map(normalize_fs_string)
        .filter(|s| !s.is_empty());

    let stamp_path = meta
        .icon_location
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or(target_exe.as_deref())
        .unwrap_or(&shortcut_str);
    let source_stamp = file_stamp(stamp_path).or_else(|| file_stamp(&shortcut_str));

    ApplicationCandidate {
        name: name.trim().to_string(),
        target: shortcut_str.clone(),
        executable_path: target_exe,
        shortcut_path: Some(shortcut_str),
        app_user_model_id: meta.app_user_model_id,
        package_family_name: None,
        publisher: None,
        launch_arguments: meta.arguments,
        icon_location: meta.icon_location,
        icon_index: meta.icon_index,
        package_root: None,
        source,
        source_stamp,
    }
}

fn build_candidate_for_target(
    target: &str,
    catalog: &[DiscoveredApplication],
) -> ApplicationCandidate {
    let lower = target.to_ascii_lowercase();
    if lower.ends_with(".lnk") {
        let p = Path::new(target);
        let name = p
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(target)
            .to_string();
        let meta = resolve_lnk_metadata(p).unwrap_or_default();
        return candidate_from_lnk(p, &name, ApplicationSource::StartMenu, meta);
    }

    if lower.ends_with(".exe") && (Path::new(target).is_absolute() || Path::new(target).is_file()) {
        let expanded = normalize_fs_string(&expand_windows_env_vars(target));
        let name = Path::new(&expanded)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(target)
            .to_string();
        return ApplicationCandidate {
            name,
            target: target.to_string(),
            executable_path: Some(expanded.clone()),
            shortcut_path: None,
            app_user_model_id: None,
            package_family_name: None,
            publisher: None,
            launch_arguments: None,
            icon_location: None,
            icon_index: 0,
            package_root: None,
            source: ApplicationSource::Registry,
            source_stamp: file_stamp(&expanded),
        };
    }

    let (resolved_exe, known_aumid) = resolve_builtin_target(target);
    if let Some(ref aumid) = known_aumid {
        if let Some(matched) = catalog.iter().find(|d| {
            d.info
                .app_user_model_id
                .as_deref()
                .map(|id| id.eq_ignore_ascii_case(aumid))
                .unwrap_or(false)
        }) {
            return ApplicationCandidate {
                name: matched.info.name.clone(),
                target: target.to_string(),
                executable_path: matched.info.executable_path.clone().or(resolved_exe),
                shortcut_path: matched.info.shortcut_path.clone(),
                app_user_model_id: Some(aumid.clone()),
                package_family_name: matched.info.package_family_name.clone(),
                publisher: matched.info.publisher.clone(),
                launch_arguments: matched.launch_arguments.clone(),
                icon_location: None,
                icon_index: 0,
                package_root: None,
                source: ApplicationSource::Builtin,
                source_stamp: matched.source_stamp.clone(),
            };
        }
    }

    let pfn = known_aumid
        .as_deref()
        .and_then(|a| a.split_once('!').map(|(f, _)| f.to_string()))
        .filter(|f| f.contains('_'));

    let stamp = resolved_exe.as_deref().and_then(file_stamp);
    ApplicationCandidate {
        name: target.to_string(),
        target: target.to_string(),
        executable_path: resolved_exe,
        shortcut_path: None,
        app_user_model_id: known_aumid,
        package_family_name: pfn,
        publisher: None,
        launch_arguments: None,
        icon_location: None,
        icon_index: 0,
        package_root: None,
        source: ApplicationSource::Builtin,
        source_stamp: stamp,
    }
}

/// Computes canonical identity key respecting strict precedence:
/// 1. AUMID
/// 2. Package Family Name (+ target disambiguator)
/// 3. Canonical executable path (+ args hash when non-empty)
/// 4. Canonical shortcut path
/// 5. Stable fallback hash (never display name alone)
pub fn compute_application_id(candidate: &ApplicationCandidate) -> String {
    if let Some(aumid) = candidate
        .app_user_model_id
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return format!("aumid:{}", aumid.to_ascii_lowercase());
    }

    if let Some(pfn) = candidate
        .package_family_name
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let suffix = &sha256_hex(candidate.target.to_ascii_lowercase().as_bytes())[..8];
        return format!("pkg:{}:{suffix}", pfn.to_ascii_lowercase());
    }

    if let Some(exe) = candidate
        .executable_path
        .as_deref()
        .map(canonical_path_key)
        .filter(|s| !s.is_empty())
    {
        let args = candidate
            .launch_arguments
            .as_deref()
            .map(normalize_args)
            .unwrap_or_default();
        if args.is_empty() {
            return format!("exe:{exe}");
        }
        let args_hash = &sha256_hex(args.as_bytes())[..12];
        return format!("exe:{exe}#{args_hash}");
    }

    if let Some(lnk) = candidate
        .shortcut_path
        .as_deref()
        .map(canonical_path_key)
        .filter(|s| !s.is_empty())
    {
        return format!("lnk:{lnk}");
    }

    let fallback_material = format!(
        "{:?}|{}",
        candidate.source,
        candidate.target.trim().to_ascii_lowercase()
    );
    format!(
        "fallback:{}",
        &sha256_hex(fallback_material.as_bytes())[..16]
    )
}

/// Normalizes a candidate into a `DiscoveredApplication`.
pub fn normalize_candidate(candidate: ApplicationCandidate) -> DiscoveredApplication {
    let id = compute_application_id(&candidate);
    let icon_source = if let Some(ref shortcut) = candidate.shortcut_path {
        IconSourceDescriptor::Shortcut {
            shortcut_path: shortcut.clone(),
            icon_location: candidate.icon_location.clone(),
            icon_index: candidate.icon_index,
            target_path: candidate.executable_path.clone(),
            app_user_model_id: candidate.app_user_model_id.clone(),
        }
    } else if let Some(ref aumid) = candidate.app_user_model_id {
        if candidate.package_family_name.is_some() || candidate.executable_path.is_none() {
            IconSourceDescriptor::PackagedApp {
                app_user_model_id: aumid.clone(),
                package_family_name: candidate.package_family_name.clone(),
                package_root: candidate.package_root.clone(),
                manifest_logo_hint: None,
            }
        } else if let Some(ref exe) = candidate.executable_path {
            IconSourceDescriptor::Executable {
                path: exe.clone(),
                icon_index: candidate.icon_index,
            }
        } else {
            IconSourceDescriptor::ShellTarget {
                target: candidate.target.clone(),
            }
        }
    } else if let Some(ref exe) = candidate.executable_path {
        IconSourceDescriptor::Executable {
            path: exe.clone(),
            icon_index: candidate.icon_index,
        }
    } else {
        IconSourceDescriptor::ShellTarget {
            target: candidate.target.clone(),
        }
    };

    DiscoveredApplication {
        info: ApplicationInfo {
            id,
            name: candidate.name.trim().to_string(),
            target: candidate.target,
            executable_path: candidate.executable_path,
            shortcut_path: candidate.shortcut_path,
            app_user_model_id: candidate.app_user_model_id,
            package_family_name: candidate.package_family_name,
            publisher: candidate.publisher,
            source: candidate.source,
            icon: None,
        },
        launch_arguments: candidate.launch_arguments,
        icon_source,
        source_stamp: candidate.source_stamp,
    }
}

/// Deduplicates and merges discovered candidates using canonical identities and safe exe aliasing.
pub fn deduplicate_candidates(candidates: Vec<ApplicationCandidate>) -> Vec<DiscoveredApplication> {
    let mut result: Vec<DiscoveredApplication> = Vec::new();
    let mut id_to_idx: HashMap<String, usize> = HashMap::new();
    // Secondary index: bare executable path (no custom args, non-wrapper host) -> result index
    let mut bare_exe_to_idx: HashMap<String, usize> = HashMap::new();

    for cand in candidates {
        let mut normalized = normalize_candidate(cand);

        if let Some(&idx) = id_to_idx.get(&normalized.info.id) {
            merge_application(&mut result[idx], normalized);
            continue;
        }

        // Cross-source merge: e.g. a StartMenu `.lnk` pointing directly to `chrome.exe` (no args)
        // and an AppsFolder entry for `chrome.exe` carrying `app_user_model_id`.
        let bare_exe_key = bare_mergeable_exe_key(&normalized);
        if let Some(ref exe_key) = bare_exe_key {
            if let Some(&idx) = bare_exe_to_idx.get(exe_key) {
                let compatible = match (
                    normalized.info.app_user_model_id.as_deref(),
                    result[idx].info.app_user_model_id.as_deref(),
                ) {
                    (Some(a), Some(b)) => a.eq_ignore_ascii_case(b),
                    _ => true,
                };
                if compatible {
                    let old_id = result[idx].info.id.clone();
                    merge_application(&mut result[idx], normalized);
                    let new_id = result[idx].info.id.clone();
                    if new_id != old_id {
                        id_to_idx.remove(&old_id);
                        id_to_idx.insert(new_id, idx);
                    }
                    continue;
                }
            }
        }

        let idx = result.len();
        id_to_idx.insert(normalized.info.id.clone(), idx);
        if let Some(exe_key) = bare_exe_key {
            bare_exe_to_idx.entry(exe_key).or_insert(idx);
        }
        // Keep normalized icon_source untouched for newly inserted item.
        normalized.info.icon = None;
        result.push(normalized);
    }

    result
}

fn bare_mergeable_exe_key(app: &DiscoveredApplication) -> Option<String> {
    let args = app
        .launch_arguments
        .as_deref()
        .map(normalize_args)
        .unwrap_or_default();
    if !args.is_empty() {
        return None;
    }
    let exe = app.info.executable_path.as_deref()?;
    let canon = canonical_path_key(exe);
    // Multi-app launchers/hosts should not collapse distinct apps without matching AUMID/args.
    let base = canon.rsplit('/').next().unwrap_or("");
    if matches!(
        base,
        "cmd.exe"
            | "powershell.exe"
            | "pwsh.exe"
            | "conhost.exe"
            | "update.exe"
            | "python.exe"
            | "pythonw.exe"
            | "node.exe"
            | "javaw.exe"
            | "rundll32.exe"
            | "wscript.exe"
            | "cscript.exe"
    ) {
        return None;
    }
    Some(canon)
}

fn merge_application(dst: &mut DiscoveredApplication, src: DiscoveredApplication) {
    // Prefer StartMenu/Taskbar shortcut path & custom `.lnk` icon descriptor over generic AppsFolder wrapper.
    if dst.info.shortcut_path.is_none() && src.info.shortcut_path.is_some() {
        dst.info.shortcut_path = src.info.shortcut_path.clone();
        if matches!(
            src.info.source,
            ApplicationSource::StartMenu | ApplicationSource::Taskbar
        ) {
            dst.info.target = src.info.target.clone();
            dst.info.source = src.info.source;
            dst.icon_source = src.icon_source.clone();
            if src.source_stamp.is_some() {
                dst.source_stamp = src.source_stamp.clone();
            }
        }
    }
    if dst.info.executable_path.is_none() && src.info.executable_path.is_some() {
        dst.info.executable_path = src.info.executable_path;
    }
    if dst.info.app_user_model_id.is_none() && src.info.app_user_model_id.is_some() {
        dst.info.app_user_model_id = src.info.app_user_model_id;
        if let Some(ref aumid) = dst.info.app_user_model_id {
            dst.info.id = format!("aumid:{}", aumid.to_ascii_lowercase());
        }
    }
    if dst.info.package_family_name.is_none() && src.info.package_family_name.is_some() {
        dst.info.package_family_name = src.info.package_family_name;
    }
    if dst.info.publisher.is_none() && src.info.publisher.is_some() {
        dst.info.publisher = src.info.publisher;
    }
    // Prefer StartMenu over duplicate Taskbar label when both refer to the exact same app,
    // or keep richer non-empty display name.
    if dst.info.name.is_empty() && !src.info.name.is_empty() {
        dst.info.name = src.info.name;
    }
}

fn canonical_path_key(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"');
    if trimmed.is_empty() {
        return String::new();
    }
    let resolved = Path::new(trimmed)
        .canonicalize()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_else(|_| trimmed.to_string());
    let without_verbatim = resolved.strip_prefix(r"\\?\").unwrap_or(&resolved);
    without_verbatim.replace('\\', "/").to_ascii_lowercase()
}

fn normalize_fs_string(raw: &str) -> String {
    let trimmed = raw.trim().trim_matches('"');
    trimmed.strip_prefix(r"\\?\").unwrap_or(trimmed).to_string()
}

fn normalize_args(args: &str) -> String {
    args.split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
        .to_ascii_lowercase()
}

fn file_stamp(path: &str) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    let modified = meta
        .modified()
        .ok()
        .and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0);
    Some(format!("{}:{modified}", meta.len()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    struct TempDirGuard(std::path::PathBuf);
    impl TempDirGuard {
        fn new(label: &str) -> Self {
            static SEQ: AtomicUsize = AtomicUsize::new(0);
            let n = SEQ.fetch_add(1, Ordering::Relaxed);
            let dir = std::env::temp_dir().join(format!(
                "wintheme_identity_test_{label}_{}_{}",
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

    fn base_candidate(name: &str, target: &str) -> ApplicationCandidate {
        ApplicationCandidate {
            name: name.to_string(),
            target: target.to_string(),
            executable_path: None,
            shortcut_path: None,
            app_user_model_id: None,
            package_family_name: None,
            publisher: None,
            launch_arguments: None,
            icon_location: None,
            icon_index: 0,
            package_root: None,
            source: ApplicationSource::StartMenu,
            source_stamp: None,
        }
    }

    #[test]
    fn identity_precedence_prefers_aumid_then_pfn_then_exe_then_shortcut_then_fallback() {
        let mut c = base_candidate("App", "fallback-target");
        let id_fallback = compute_application_id(&c);
        assert!(id_fallback.starts_with("fallback:"));

        c.shortcut_path = Some(r"C:\Start\App.lnk".into());
        assert_eq!(compute_application_id(&c), "lnk:c:/start/app.lnk");

        c.executable_path = Some(r"C:\Program Files\App\app.exe".into());
        assert_eq!(
            compute_application_id(&c),
            "exe:c:/program files/app/app.exe"
        );

        c.package_family_name = Some("Vendor.MyApp_12345".into());
        assert!(compute_application_id(&c).starts_with("pkg:vendor.myapp_12345:"));

        c.app_user_model_id = Some("Vendor.MyApp_12345!App".into());
        assert_eq!(compute_application_id(&c), "aumid:vendor.myapp_12345!app");
    }

    #[test]
    fn same_display_name_with_different_executables_never_merges() {
        let mut a = base_candidate("Notes", r"C:\Start\NotesA.lnk");
        a.shortcut_path = Some(r"C:\Start\NotesA.lnk".into());
        a.executable_path = Some(r"C:\Apps\NotesOne\notes.exe".into());

        let mut b = base_candidate("Notes", r"C:\Start\NotesB.lnk");
        b.shortcut_path = Some(r"C:\Start\NotesB.lnk".into());
        b.executable_path = Some(r"C:\Apps\NotesTwo\notes.exe".into());

        let deduped = deduplicate_candidates(vec![a, b]);
        assert_eq!(deduped.len(), 2);
        assert_ne!(deduped[0].info.id, deduped[1].info.id);
    }

    #[test]
    fn duplicate_shortcuts_and_apps_folder_merge_preserving_custom_shortcut_icon() {
        let mut lnk = base_candidate("Code", r"C:\Start\VSCode.lnk");
        lnk.shortcut_path = Some(r"C:\Start\VSCode.lnk".into());
        lnk.executable_path = Some(r"C:\Program Files\VSCode\Code.exe".into());
        lnk.icon_location = Some(r"C:\Custom\vscode.ico".into());
        lnk.source = ApplicationSource::StartMenu;

        let mut taskbar_lnk = base_candidate("Code", r"C:\Taskbar\VSCode.lnk");
        taskbar_lnk.shortcut_path = Some(r"C:\Taskbar\VSCode.lnk".into());
        taskbar_lnk.executable_path = Some(r"C:\Program Files\VSCode\Code.exe".into());
        taskbar_lnk.source = ApplicationSource::Taskbar;

        let mut apps_folder = base_candidate(
            "Visual Studio Code",
            "shell:AppsFolder\\Microsoft.VisualStudioCode",
        );
        apps_folder.app_user_model_id = Some("Microsoft.VisualStudioCode".into());
        apps_folder.executable_path = Some(r"C:\Program Files\VSCode\Code.exe".into());
        apps_folder.publisher = Some("Microsoft Corporation".into());

        let deduped = deduplicate_candidates(vec![lnk, taskbar_lnk, apps_folder]);
        assert_eq!(deduped.len(), 1);
        let item = &deduped[0];
        assert_eq!(item.info.id, "aumid:microsoft.visualstudiocode");
        assert_eq!(
            item.info.shortcut_path.as_deref(),
            Some(r"C:\Start\VSCode.lnk")
        );
        assert_eq!(
            item.info.publisher.as_deref(),
            Some("Microsoft Corporation")
        );
        assert!(matches!(
            item.icon_source,
            IconSourceDescriptor::Shortcut {
                icon_location: Some(_),
                ..
            }
        ));
    }

    #[test]
    fn distinct_host_arguments_stay_separate_apps() {
        let mut discord = base_candidate("Discord", r"C:\Start\Discord.lnk");
        discord.shortcut_path = Some(r"C:\Start\Discord.lnk".into());
        discord.executable_path = Some(r"C:\Users\Me\AppData\Local\Discord\Update.exe".into());
        discord.launch_arguments = Some("--processStart Discord.exe".into());

        let mut slack = base_candidate("Slack", r"C:\Start\Slack.lnk");
        slack.shortcut_path = Some(r"C:\Start\Slack.lnk".into());
        slack.executable_path = Some(r"C:\Users\Me\AppData\Local\Discord\Update.exe".into());
        slack.launch_arguments = Some("--processStart Other.exe".into());

        let deduped = deduplicate_candidates(vec![discord, slack]);
        assert_eq!(deduped.len(), 2);
    }

    #[cfg(target_os = "windows")]
    fn create_test_shortcut(
        lnk_path: &Path,
        target: &str,
        args: Option<&str>,
        icon: Option<(&str, i32)>,
    ) {
        use std::ffi::OsStr;
        use std::os::windows::ffi::OsStrExt;
        use windows::core::{Interface, PCWSTR};
        use windows::Win32::System::Com::{
            CoCreateInstance, CoInitializeEx, CoUninitialize, IPersistFile, CLSCTX_INPROC_SERVER,
            COINIT_APARTMENTTHREADED,
        };
        use windows::Win32::UI::Shell::{IShellLinkW, ShellLink};

        let to_w = |s: &str| -> Vec<u16> { OsStr::new(s).encode_wide().chain(Some(0)).collect() };
        unsafe {
            let hr = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            let t_w = to_w(target);
            link.SetPath(PCWSTR(t_w.as_ptr())).unwrap();
            if let Some(a) = args {
                let a_w = to_w(a);
                link.SetArguments(PCWSTR(a_w.as_ptr())).unwrap();
            }
            if let Some((icon_p, idx)) = icon {
                let i_w = to_w(icon_p);
                link.SetIconLocation(PCWSTR(i_w.as_ptr()), idx).unwrap();
            }
            let persist: IPersistFile = link.cast().unwrap();
            let l_w = to_w(&lnk_path.to_string_lossy());
            persist.Save(PCWSTR(l_w.as_ptr()), true).unwrap();
            if hr.is_ok() {
                CoUninitialize();
            }
        }
    }

    #[cfg(target_os = "windows")]
    #[test]
    fn real_windows_resolves_lnk_and_custom_icon_lnk_and_packaged_apps() {
        let dir = TempDirGuard::new("win_lnk");
        let windir = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".to_string());
        let notepad = Path::new(&windir).join("System32").join("notepad.exe");
        let shell32 = Path::new(&windir).join("System32").join("shell32.dll");
        if !notepad.is_file() || !shell32.is_file() {
            return;
        }

        let plain_lnk = dir.0.join("PlainNotepad.lnk");
        let custom_lnk = dir.0.join("CustomIconNotepad.lnk");
        create_test_shortcut(&plain_lnk, &notepad.to_string_lossy(), None, None);
        create_test_shortcut(
            &custom_lnk,
            &notepad.to_string_lossy(),
            None,
            Some((&shell32.to_string_lossy(), -21)),
        );

        let plain_meta = resolve_lnk_metadata(&plain_lnk).expect("resolve plain lnk");
        assert!(plain_meta
            .target_path
            .as_deref()
            .unwrap_or("")
            .to_ascii_lowercase()
            .ends_with("notepad.exe"));

        let custom_meta = resolve_lnk_metadata(&custom_lnk).expect("resolve custom lnk");
        assert!(custom_meta
            .icon_location
            .as_deref()
            .unwrap_or("")
            .to_ascii_lowercase()
            .ends_with("shell32.dll"));
        assert_eq!(custom_meta.icon_index, -21);

        let icon_svc = Arc::new(ApplicationIconService::new(&dir.0));
        let cand_plain = candidate_from_lnk(
            &plain_lnk,
            "Notepad",
            ApplicationSource::StartMenu,
            plain_meta,
        );
        let cand_custom = candidate_from_lnk(
            &custom_lnk,
            "Custom",
            ApplicationSource::StartMenu,
            custom_meta,
        );

        let norm_plain = normalize_candidate(cand_plain);
        let norm_custom = normalize_candidate(cand_custom);

        let res_plain =
            icon_svc.extract_or_fallback(&norm_plain.info.id, &norm_plain.icon_source, 64);
        let res_custom =
            icon_svc.extract_or_fallback(&norm_custom.info.id, &norm_custom.icon_source, 64);
        assert!(
            !res_plain.is_fallback,
            "plain lnk extraction should succeed"
        );
        assert!(
            !res_custom.is_fallback,
            "custom icon lnk extraction should succeed"
        );
        assert!(ApplicationIconService::is_valid_png(&res_plain.bytes));
        assert!(ApplicationIconService::is_valid_png(&res_custom.bytes));
        assert_ne!(
            res_plain.bytes, res_custom.bytes,
            "custom shortcut icon must differ from default target icon"
        );

        // Real Windows AppsFolder + MSIX + late-alphabet app check (e.g. Word)
        let id_svc = ApplicationIdentityService::new(icon_svc.clone());
        let apps = id_svc.discover_applications(2000);
        assert!(
            !apps.is_empty(),
            "should discover installed Windows applications"
        );
        let word_lnk = Path::new(r"C:\ProgramData\Microsoft\Windows\Start Menu\Programs\Word.lnk");
        if word_lnk.is_file() {
            assert!(
                apps.iter()
                    .any(|a| a.name.eq_ignore_ascii_case("Word")
                        || a.shortcut_path
                            .as_deref()
                            .map(|p| p.eq_ignore_ascii_case(&word_lnk.to_string_lossy()))
                            .unwrap_or(false)),
                "Word.lnk exists in ProgramData Start Menu and must not be truncated from discover_applications(2000)"
            );
        }
        if let Some(msix) = apps
            .iter()
            .find(|a| a.source == ApplicationSource::Msix && a.app_user_model_id.is_some())
        {
            let desc = IconSourceDescriptor::PackagedApp {
                app_user_model_id: msix.app_user_model_id.clone().unwrap(),
                package_family_name: msix.package_family_name.clone(),
                package_root: None,
                manifest_logo_hint: None,
            };
            let pkg_res = icon_svc.extract_or_fallback(&msix.id, &desc, 64);
            assert!(ApplicationIconService::is_valid_png(&pkg_res.bytes));
            assert!(
                !pkg_res.is_fallback,
                "MSIX/UWP icon extraction should succeed for {}",
                msix.name
            );
        }
    }
}
