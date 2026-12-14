//! Active Screen Time & App Usage Tracker.
//! Samples the foreground window + visible background desktop applications every 5 seconds
//! (pausing foreground accumulation when Windows reports >= 120s user input idle) and persists
//! daily summaries under `<data_dir>/screen_time.json`.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use chrono::{Datelike, Local, NaiveDate};
use serde::{Deserialize, Serialize};

use crate::services::app_identity_service::ApplicationIdentityService;

const SAMPLE_INTERVAL: Duration = Duration::from_secs(5);
const PERSIST_INTERVAL: Duration = Duration::from_secs(30);
const IDLE_CUTOFF_MS: u32 = 120_000;
const RETENTION_DAYS: i64 = 14;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StoredAppDayBucket {
    pub key: String,
    pub name: String,
    pub exe_path: Option<String>,
    pub foreground_secs: u64,
    pub background_secs: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct ScreenTimeDiskStore {
    version: u32,
    days: HashMap<String, HashMap<String, StoredAppDayBucket>>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScreenTimeAppEntry {
    pub key: String,
    pub name: String,
    pub exe_path: Option<String>,
    pub icon_uri: Option<String>,
    pub foreground_secs: u64,
    pub background_secs: u64,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScreenTimeDaySummary {
    pub date_key: String,
    /// 0 = Monday .. 6 = Sunday
    pub weekday_index: u8,
    pub total_foreground_secs: u64,
    pub total_background_secs: u64,
    pub is_today: bool,
    pub apps: Vec<ScreenTimeAppEntry>,
}

#[derive(Debug, Clone, Serialize)]
pub struct ScreenTimeReport {
    pub today_key: String,
    pub today_total_foreground_secs: u64,
    pub week_total_foreground_secs: u64,
    pub days: Vec<ScreenTimeDaySummary>,
    pub week_apps: Vec<ScreenTimeAppEntry>,
}

pub struct ScreenTimeService {
    store_path: PathBuf,
    app_identity: Arc<ApplicationIdentityService>,
    data: Arc<Mutex<ScreenTimeDiskStore>>,
    icon_cache: Arc<Mutex<HashMap<String, (String, Option<String>)>>>,
    dirty: Arc<AtomicBool>,
    shutdown: Arc<AtomicBool>,
}

impl ScreenTimeService {
    pub fn new(data_dir: &Path, app_identity: Arc<ApplicationIdentityService>) -> Arc<Self> {
        let store_path = data_dir.join("screen_time.json");
        let loaded = load_store(&store_path);
        let svc = Arc::new(Self {
            store_path,
            app_identity,
            data: Arc::new(Mutex::new(loaded)),
            icon_cache: Arc::new(Mutex::new(HashMap::new())),
            dirty: Arc::new(AtomicBool::new(false)),
            shutdown: Arc::new(AtomicBool::new(false)),
        });
        svc.spawn_sampler();
        svc
    }

    #[cfg(test)]
    pub fn in_memory_for_test(
        data_dir: &Path,
        app_identity: Arc<ApplicationIdentityService>,
    ) -> Arc<Self> {
        Arc::new(Self {
            store_path: data_dir.join("screen_time_test.json"),
            app_identity,
            data: Arc::new(Mutex::new(ScreenTimeDiskStore {
                version: 1,
                days: HashMap::new(),
            })),
            icon_cache: Arc::new(Mutex::new(HashMap::new())),
            dirty: Arc::new(AtomicBool::new(false)),
            shutdown: Arc::new(AtomicBool::new(false)),
        })
    }

    fn spawn_sampler(self: &Arc<Self>) {
        let svc = Arc::clone(self);
        let _ = std::thread::Builder::new()
            .name("screen-time-tracker".into())
            .spawn(move || {
                let mut last_flush = Instant::now();
                loop {
                    for _ in 0..10 {
                        if svc.shutdown.load(Ordering::Relaxed) {
                            svc.flush_if_dirty();
                            return;
                        }
                        std::thread::sleep(SAMPLE_INTERVAL / 10);
                    }
                    svc.sample_once();
                    if last_flush.elapsed() >= PERSIST_INTERVAL {
                        svc.flush_if_dirty();
                        last_flush = Instant::now();
                    }
                }
            });
    }

    pub fn shutdown(&self) {
        self.shutdown.store(true, Ordering::Relaxed);
        self.flush_if_dirty();
    }

    pub fn clear(&self) {
        if let Ok(mut guard) = self.data.lock() {
            guard.days.clear();
        }
        self.dirty.store(true, Ordering::Relaxed);
        self.flush_if_dirty();
    }

    fn flush_if_dirty(&self) {
        if !self.dirty.swap(false, Ordering::AcqRel) {
            return;
        }
        let snapshot = match self.data.lock() {
            Ok(g) => g.clone(),
            Err(_) => return,
        };
        if let Some(parent) = self.store_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if let Ok(json) = serde_json::to_string(&snapshot) {
            let tmp = self.store_path.with_extension("json.tmp");
            if std::fs::write(&tmp, json).is_ok() {
                let _ = std::fs::rename(&tmp, &self.store_path);
            }
        }
    }

    pub fn record_sample(
        &self,
        date: NaiveDate,
        foreground: Option<(String, String, Option<String>)>,
        background: Vec<(String, String, Option<String>)>,
        secs: u64,
    ) {
        let date_key = date.format("%Y-%m-%d").to_string();
        if let Ok(mut store) = self.data.lock() {
            prune_old_days(&mut store.days, date, RETENTION_DAYS);
            let day_map = store.days.entry(date_key).or_default();

            let fg_key = foreground.as_ref().map(|x| x.0.clone());
            if let Some((key, name, exe_path)) = foreground {
                let entry = day_map
                    .entry(key.clone())
                    .or_insert_with(|| StoredAppDayBucket {
                        key,
                        name: name.clone(),
                        exe_path: exe_path.clone(),
                        foreground_secs: 0,
                        background_secs: 0,
                    });
                if entry.exe_path.is_none() && exe_path.is_some() {
                    entry.exe_path = exe_path;
                }
                entry.foreground_secs = entry.foreground_secs.saturating_add(secs);
            }

            let mut seen_bg = HashSet::new();
            for (key, name, exe_path) in background {
                if fg_key.as_deref() == Some(key.as_str()) || !seen_bg.insert(key.clone()) {
                    continue;
                }
                let entry = day_map
                    .entry(key.clone())
                    .or_insert_with(|| StoredAppDayBucket {
                        key,
                        name: name.clone(),
                        exe_path: exe_path.clone(),
                        foreground_secs: 0,
                        background_secs: 0,
                    });
                if entry.exe_path.is_none() && exe_path.is_some() {
                    entry.exe_path = exe_path;
                }
                entry.background_secs = entry.background_secs.saturating_add(secs);
            }
        }
        self.dirty.store(true, Ordering::Relaxed);
    }

    fn sample_once(&self) {
        let snapshot = sample_active_windows();
        if !snapshot.user_active {
            return;
        }
        let today = Local::now().date_naive();
        self.record_sample(
            today,
            snapshot.foreground,
            snapshot.background,
            SAMPLE_INTERVAL.as_secs(),
        );
    }

    pub fn get_report(&self) -> ScreenTimeReport {
        self.build_report_for_date(Local::now().date_naive())
    }

    pub fn build_report_for_date(&self, today: NaiveDate) -> ScreenTimeReport {
        let store_snapshot = match self.data.lock() {
            Ok(g) => g.clone(),
            Err(_) => ScreenTimeDiskStore::default(),
        };

        // Resolve icons + friendly names for any uncached exe_paths present in week days
        let monday = today - chrono::Duration::days(today.weekday().num_days_from_monday() as i64);
        let week_dates: Vec<NaiveDate> =
            (0..7).map(|i| monday + chrono::Duration::days(i)).collect();

        let mut needed_paths = Vec::new();
        {
            let ic = self.icon_cache.lock().unwrap_or_else(|p| p.into_inner());
            let mut seen = HashSet::new();
            for d in &week_dates {
                let dk = d.format("%Y-%m-%d").to_string();
                if let Some(day_map) = store_snapshot.days.get(&dk) {
                    for bucket in day_map.values() {
                        if let Some(ref path) = bucket.exe_path {
                            if !ic.contains_key(path) && seen.insert(path.clone()) {
                                needed_paths.push(path.clone());
                            }
                        }
                    }
                }
            }
        }

        if !needed_paths.is_empty() {
            let resolved = self.app_identity.resolve_targets(&needed_paths);
            if let Ok(mut ic) = self.icon_cache.lock() {
                for path in &needed_paths {
                    ic.entry(path.clone()).or_insert_with(|| {
                        let fallback_name = Path::new(path)
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or("App")
                            .to_string();
                        (fallback_name, None)
                    });
                }
                for app in resolved {
                    if let Some(ref exe) = app.executable_path {
                        ic.insert(
                            exe.clone(),
                            (app.name.clone(), app.icon.as_ref().map(|i| i.uri.clone())),
                        );
                    }
                }
            }
        }

        let ic_guard = self.icon_cache.lock().unwrap_or_else(|p| p.into_inner());
        let enrich = |b: &StoredAppDayBucket| -> ScreenTimeAppEntry {
            let cached = b.exe_path.as_ref().and_then(|p| ic_guard.get(p));
            let name = cached
                .map(|c| c.0.clone())
                .filter(|n| !n.trim().is_empty())
                .unwrap_or_else(|| b.name.clone());
            let icon_uri = cached.and_then(|c| c.1.clone());
            ScreenTimeAppEntry {
                key: b.key.clone(),
                name,
                exe_path: b.exe_path.clone(),
                icon_uri,
                foreground_secs: b.foreground_secs,
                background_secs: b.background_secs,
            }
        };

        let mut days = Vec::with_capacity(7);
        let mut week_agg: HashMap<String, ScreenTimeAppEntry> = HashMap::new();
        let mut week_total_fg: u64 = 0;
        let today_key = today.format("%Y-%m-%d").to_string();
        let mut today_total_fg: u64 = 0;

        for (idx, date) in week_dates.iter().enumerate() {
            let dk = date.format("%Y-%m-%d").to_string();
            let mut day_apps: Vec<ScreenTimeAppEntry> = store_snapshot
                .days
                .get(&dk)
                .map(|m| m.values().map(enrich).collect())
                .unwrap_or_default();

            day_apps.sort_by(|a, b| {
                b.foreground_secs
                    .cmp(&a.foreground_secs)
                    .then_with(|| b.background_secs.cmp(&a.background_secs))
            });

            let day_fg: u64 = day_apps.iter().map(|a| a.foreground_secs).sum();
            let day_bg: u64 = day_apps.iter().map(|a| a.background_secs).sum();
            week_total_fg = week_total_fg.saturating_add(day_fg);
            let is_today = dk == today_key;
            if is_today {
                today_total_fg = day_fg;
            }

            for app in &day_apps {
                let agg = week_agg
                    .entry(app.key.clone())
                    .or_insert_with(|| ScreenTimeAppEntry {
                        key: app.key.clone(),
                        name: app.name.clone(),
                        exe_path: app.exe_path.clone(),
                        icon_uri: app.icon_uri.clone(),
                        foreground_secs: 0,
                        background_secs: 0,
                    });
                agg.foreground_secs = agg.foreground_secs.saturating_add(app.foreground_secs);
                agg.background_secs = agg.background_secs.saturating_add(app.background_secs);
                if agg.icon_uri.is_none() && app.icon_uri.is_some() {
                    agg.icon_uri = app.icon_uri.clone();
                }
            }

            days.push(ScreenTimeDaySummary {
                date_key: dk,
                weekday_index: idx as u8,
                total_foreground_secs: day_fg,
                total_background_secs: day_bg,
                is_today,
                apps: day_apps,
            });
        }

        let mut week_apps: Vec<ScreenTimeAppEntry> = week_agg.into_values().collect();
        week_apps.sort_by(|a, b| {
            b.foreground_secs
                .cmp(&a.foreground_secs)
                .then_with(|| b.background_secs.cmp(&a.background_secs))
        });

        ScreenTimeReport {
            today_key,
            today_total_foreground_secs: today_total_fg,
            week_total_foreground_secs: week_total_fg,
            days,
            week_apps,
        }
    }
}

fn load_store(path: &Path) -> ScreenTimeDiskStore {
    if let Ok(bytes) = std::fs::read_to_string(path) {
        if let Ok(parsed) = serde_json::from_str::<ScreenTimeDiskStore>(&bytes) {
            return parsed;
        }
    }
    ScreenTimeDiskStore {
        version: 1,
        days: HashMap::new(),
    }
}

fn prune_old_days(
    days: &mut HashMap<String, HashMap<String, StoredAppDayBucket>>,
    today: NaiveDate,
    keep_days: i64,
) {
    let cutoff = today - chrono::Duration::days(keep_days);
    days.retain(|k, _| {
        NaiveDate::parse_from_str(k, "%Y-%m-%d")
            .map(|d| d >= cutoff)
            .unwrap_or(false)
    });
}

struct WindowSample {
    user_active: bool,
    foreground: Option<(String, String, Option<String>)>,
    background: Vec<(String, String, Option<String>)>,
}

fn clean_exe_display(exe_path: &str) -> (String, String) {
    let file_name = Path::new(exe_path)
        .file_name()
        .and_then(|s| s.to_str())
        .unwrap_or(exe_path);
    let key = file_name.to_lowercase();
    let stem = file_name
        .strip_suffix(".exe")
        .or_else(|| file_name.strip_suffix(".EXE"))
        .unwrap_or(file_name);
    let display = if stem.eq_ignore_ascii_case("explorer") {
        "Windows Explorer".to_string()
    } else if stem.eq_ignore_ascii_case("wintheme-studio") {
        "WinTheme Studio".to_string()
    } else {
        stem.to_string()
    };
    (key, display)
}

#[cfg(target_os = "windows")]
fn sample_active_windows() -> WindowSample {
    use windows::core::{BOOL, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM};
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::System::Threading::{
        OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
    use windows::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowThreadProcessId,
        IsWindowVisible, GWL_EXSTYLE, WS_EX_TOOLWINDOW,
    };

    unsafe {
        let mut lii = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        let mut user_active = true;
        if GetLastInputInfo(&mut lii).as_bool() {
            let now_tick = GetTickCount();
            if now_tick.wrapping_sub(lii.dwTime) >= IDLE_CUTOFF_MS {
                user_active = false;
            }
        }
        if !user_active {
            return WindowSample {
                user_active: false,
                foreground: None,
                background: Vec::new(),
            };
        }

        let query_pid_info = |hwnd: HWND| -> Option<(String, String, Option<String>)> {
            let mut pid: u32 = 0;
            GetWindowThreadProcessId(hwnd, Some(&mut pid));
            if pid == 0 {
                return None;
            }
            let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
            let mut buf = [0u16; 520];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(
                handle,
                PROCESS_NAME_WIN32,
                PWSTR(buf.as_mut_ptr()),
                &mut len,
            )
            .is_ok();
            let _ = CloseHandle(handle);
            if !ok || len == 0 {
                return None;
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            let (key, display) = clean_exe_display(&path);
            let mut cls_buf = [0u16; 128];
            let cls_len = GetClassNameW(hwnd, &mut cls_buf);
            let class_name = if cls_len > 0 {
                String::from_utf16_lossy(&cls_buf[..cls_len as usize])
            } else {
                String::new()
            };
            if crate::platform::win32::Win32Platform::is_shell_or_overlay_process(&key, &class_name)
            {
                return None;
            }
            Some((key, display, Some(path)))
        };

        let fg_hwnd = GetForegroundWindow();
        let foreground = if !fg_hwnd.0.is_null() {
            query_pid_info(fg_hwnd)
        } else {
            None
        };

        struct EnumCtx {
            list: Vec<(String, String, Option<String>)>,
            query: Box<dyn Fn(HWND) -> Option<(String, String, Option<String>)>>,
        }
        unsafe extern "system" fn enum_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let ctx = &mut *(lparam.0 as *mut EnumCtx);
            if IsWindowVisible(hwnd).as_bool() {
                let ex_style = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
                if (ex_style & WS_EX_TOOLWINDOW.0) == 0 {
                    if let Some(item) = (ctx.query)(hwnd) {
                        ctx.list.push(item);
                    }
                }
            }
            BOOL(1)
        }

        let mut ctx = EnumCtx {
            list: Vec::new(),
            query: Box::new(query_pid_info),
        };
        let _ = EnumWindows(Some(enum_proc), LPARAM(&mut ctx as *mut EnumCtx as isize));

        WindowSample {
            user_active: true,
            foreground,
            background: ctx.list,
        }
    }
}

#[cfg(not(target_os = "windows"))]
fn sample_active_windows() -> WindowSample {
    WindowSample {
        user_active: false,
        foreground: None,
        background: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::app_icon_service::ApplicationIconService;

    #[test]
    fn screen_time_records_foreground_background_without_double_counting_and_builds_week() {
        let tmp = std::env::temp_dir().join(format!("wt_st_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&tmp);
        let icons = Arc::new(ApplicationIconService::new(&tmp));
        let identity = Arc::new(ApplicationIdentityService::new(icons));
        let svc = ScreenTimeService::in_memory_for_test(&tmp, identity);

        let sun = NaiveDate::from_ymd_opt(2026, 12, 13).unwrap();
        let sat = NaiveDate::from_ymd_opt(2026, 12, 12).unwrap();

        svc.record_sample(
            sun,
            Some(("brave.exe".into(), "Brave Browser".into(), None)),
            vec![
                ("brave.exe".into(), "Brave Browser".into(), None),
                ("antigravity.exe".into(), "Antigravity".into(), None),
                ("antigravity.exe".into(), "Antigravity".into(), None),
            ],
            5,
        );
        svc.record_sample(
            sat,
            Some(("antigravity.exe".into(), "Antigravity".into(), None)),
            vec![],
            10,
        );

        let report = svc.build_report_for_date(sun);
        assert_eq!(report.today_total_foreground_secs, 5);
        assert_eq!(report.week_total_foreground_secs, 15);
        assert_eq!(report.days.len(), 7);
        assert_eq!(report.days[5].total_foreground_secs, 10);
        assert_eq!(report.days[6].is_today, true);
        assert_eq!(report.days[6].total_foreground_secs, 5);

        let brave_today = report.days[6]
            .apps
            .iter()
            .find(|a| a.key == "brave.exe")
            .unwrap();
        assert_eq!(brave_today.foreground_secs, 5);
        assert_eq!(brave_today.background_secs, 0);

        let ag_today = report.days[6]
            .apps
            .iter()
            .find(|a| a.key == "antigravity.exe")
            .unwrap();
        assert_eq!(ag_today.background_secs, 5);

        svc.clear();
        let after_clear = svc.build_report_for_date(sun);
        assert_eq!(after_clear.week_total_foreground_secs, 0);
        let _ = std::fs::remove_dir_all(&tmp);
    }
}
