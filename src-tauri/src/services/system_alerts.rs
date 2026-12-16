//! Small system status toasts on the Dynamic Island.
//!
//! One low-priority background thread raises an `island:hud` event (`kind = "status"`) for:
//! - app start (a greeting: with autostart on, this is "the PC just started") and wake from
//!   sleep / hibernate,
//! - Wi-Fi / Ethernet / cellular connected, switched or lost,
//! - Bluetooth devices connected (with the headset's battery level when Windows reports it) or
//!   disconnected,
//! - charger plugged in or unplugged, battery low (20 %) and critical (10 %) — laptops only,
//! - an app starting to use the microphone or camera (the island also shows privacy dots).
//!
//! The island draws them with its existing system HUD (no notification-center history). The
//! frontend localises the text from `event` + `label`. Toasts are only sent while
//! `DynamicIslandConfig::system_alerts_enabled` is on.
//!
//! Every change is first observed and debounced by [`AlertTracker`], which has no OS
//! dependencies and is unit-tested; the thread only feeds it snapshots.

use std::collections::{HashMap, HashSet};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use tauri::{AppHandle, Manager};

use crate::events::emit_island_hud;
use crate::models::liquid_glass::IslandHudEvent;
use crate::AppState;

const POLL: Duration = Duration::from_secs(2);
/// Bluetooth enumeration is a little heavier than the cached network read.
const BLUETOOTH_EVERY: u32 = 2;
/// Wall-clock time that passed while the machine was not running, above which it counts as a wake.
const WAKE_GAP: Duration = Duration::from_secs(30);
/// After a wake, adapters drop and reconnect: losses in this window are expected, not news.
const WAKE_QUIET: Duration = Duration::from_secs(25);
/// The same toast (event + label) is not repeated within this window (flapping Wi-Fi etc.).
const REPEAT_COOLDOWN: Duration = Duration::from_secs(30);
/// A just-connected headset publishes its battery level a moment after connecting.
const BT_BATTERY_WAIT: Duration = Duration::from_secs(4);
/// Battery warning thresholds (percent, on battery power), and the level that re-arms them.
const BATTERY_LOW: u8 = 20;
const BATTERY_CRITICAL: u8 = 10;
const BATTERY_REARM: u8 = 25;
/// Wait for the island webview to mount its listener before the startup greeting.
const STARTUP_DELAY: Duration = Duration::from_millis(2500);
const STARTUP_WAIT_MAX: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NetSnapshot {
    pub connected: bool,
    /// `wifi` | `ethernet` | `cellular` | `none`
    pub kind: String,
    /// SSID or profile name, without the " · Limited" style suffix.
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BtDevice {
    pub address: String,
    pub name: String,
    pub category: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct PowerSnapshot {
    pub on_ac: bool,
    pub percent: u8,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StatusToast {
    pub event: &'static str,
    pub label: Option<String>,
    pub detail: Option<String>,
    pub value: u8,
    /// Bluetooth address (for the battery lookup); never sent to the frontend.
    pub address: Option<String>,
    pub battery: Option<u8>,
}

impl StatusToast {
    fn new(event: &'static str) -> Self {
        Self {
            event,
            label: None,
            detail: None,
            value: 0,
            address: None,
            battery: None,
        }
    }

    fn label(mut self, label: &str) -> Self {
        let clean = label.trim();
        if !clean.is_empty() {
            self.label = Some(clean.chars().take(64).collect());
        }
        self
    }

    fn into_hud(self) -> IslandHudEvent {
        IslandHudEvent {
            kind: "status".into(),
            value: self.value,
            muted: false,
            event: Some(self.event.to_string()),
            label: self.label,
            detail: self.detail,
            battery: self.battery,
        }
    }
}

/// Debounced change detection. Feed it snapshots; it returns the toasts worth showing.
#[derive(Default)]
pub struct AlertTracker {
    net: Option<NetSnapshot>,
    /// A new network state must be seen on two consecutive polls before it counts.
    net_candidate: Option<NetSnapshot>,
    bt: Option<HashMap<String, BtDevice>>,
    /// Devices that vanished once; reported as disconnected only if still gone next poll.
    bt_missing: HashSet<String>,
    power: Option<PowerSnapshot>,
    /// Lowest battery warning already shown this discharge (20 or 10).
    low_warned: Option<u8>,
    /// Apps seen using the microphone / camera on the previous poll.
    privacy: Option<(HashSet<String>, HashSet<String>)>,
    quiet_until: Option<Instant>,
    recent: HashMap<(String, Option<String>), Instant>,
}

fn connected_event(kind: &str) -> &'static str {
    match kind {
        "wifi" => "wifi_connected",
        "cellular" => "cellular_connected",
        _ => "ethernet_connected",
    }
}

impl AlertTracker {
    fn quiet(&self, now: Instant) -> bool {
        self.quiet_until.is_some_and(|until| now < until)
    }

    /// The machine just resumed: greet, and expect adapters to drop for a moment.
    pub fn on_wake(&mut self, now: Instant) -> StatusToast {
        self.quiet_until = Some(now + WAKE_QUIET);
        self.net_candidate = None;
        self.bt_missing.clear();
        StatusToast::new("wake")
    }

    pub fn observe_network(&mut self, next: NetSnapshot, now: Instant) -> Option<StatusToast> {
        let Some(prev) = self.net.clone() else {
            self.net = Some(next);
            return None;
        };
        if prev == next {
            self.net_candidate = None;
            return None;
        }
        if self.net_candidate.as_ref() != Some(&next) {
            self.net_candidate = Some(next);
            return None;
        }
        self.net_candidate = None;
        self.net = Some(next.clone());

        if next.connected {
            Some(StatusToast::new(connected_event(&next.kind)).label(&next.name))
        } else if prev.connected && !self.quiet(now) {
            Some(StatusToast::new("network_lost").label(&prev.name))
        } else {
            None
        }
    }

    /// `devices` = currently connected devices, or `None` when the radio is off / unreadable
    /// (silently re-baselines: switching Bluetooth off is not N separate disconnects).
    pub fn observe_bluetooth(
        &mut self,
        devices: Option<Vec<BtDevice>>,
        now: Instant,
    ) -> Vec<StatusToast> {
        let Some(devices) = devices else {
            self.bt = Some(HashMap::new());
            self.bt_missing.clear();
            return Vec::new();
        };
        let next: HashMap<String, BtDevice> = devices
            .into_iter()
            .map(|d| (d.address.clone(), d))
            .collect();
        let Some(prev) = self.bt.take() else {
            self.bt = Some(next);
            return Vec::new();
        };

        let mut toasts = Vec::new();
        for (addr, dev) in &next {
            self.bt_missing.remove(addr);
            if !prev.contains_key(addr) {
                let mut toast = StatusToast::new("bluetooth_connected").label(&dev.name);
                toast.detail = Some(dev.category.clone());
                toast.address = Some(addr.clone());
                toasts.push(toast);
            }
        }

        let mut kept = next;
        for (addr, dev) in prev {
            if kept.contains_key(&addr) {
                continue;
            }
            if self.bt_missing.remove(&addr) {
                if !self.quiet(now) {
                    let mut toast = StatusToast::new("bluetooth_disconnected").label(&dev.name);
                    toast.detail = Some(dev.category.clone());
                    toasts.push(toast);
                }
            } else {
                // First miss: keep it one more poll in case the driver flickered.
                self.bt_missing.insert(addr.clone());
                kept.insert(addr, dev);
            }
        }
        self.bt = Some(kept);
        toasts
    }

    /// Charger plugged / unplugged (not on the first sample), and one low / critical warning per
    /// discharge (also on the first sample: starting up on a nearly empty battery is news).
    pub fn observe_power(&mut self, next: Option<PowerSnapshot>) -> Vec<StatusToast> {
        let mut toasts = Vec::new();
        let Some(next) = next else {
            return toasts;
        };
        if let Some(prev) = self.power.replace(next) {
            if prev.on_ac != next.on_ac {
                let mut toast = StatusToast::new(if next.on_ac { "charging" } else { "unplugged" });
                toast.value = next.percent;
                toasts.push(toast);
            }
        }
        if next.on_ac || next.percent >= BATTERY_REARM {
            self.low_warned = None;
            return toasts;
        }
        let level = if next.percent <= BATTERY_CRITICAL {
            Some(BATTERY_CRITICAL)
        } else if next.percent < BATTERY_LOW {
            Some(BATTERY_LOW)
        } else {
            None
        };
        if let Some(level) = level {
            if self.low_warned.map_or(true, |warned| level < warned) {
                self.low_warned = Some(level);
                let event = if level == BATTERY_CRITICAL {
                    "battery_critical"
                } else {
                    "battery_low"
                };
                let mut toast = StatusToast::new(event);
                toast.value = next.percent;
                toasts.push(toast);
            }
        }
        toasts
    }

    /// An app that starts using the microphone or camera (first poll is the silent baseline).
    pub fn observe_privacy(
        &mut self,
        mic_apps: &[String],
        camera_apps: &[String],
    ) -> Vec<StatusToast> {
        let mic: HashSet<String> = mic_apps.iter().cloned().collect();
        let cam: HashSet<String> = camera_apps.iter().cloned().collect();
        let Some((prev_mic, prev_cam)) = self.privacy.replace((mic.clone(), cam.clone())) else {
            return Vec::new();
        };
        let mut toasts = Vec::new();
        let mut started_cam: Vec<&String> = cam.difference(&prev_cam).collect();
        started_cam.sort();
        for app in started_cam {
            toasts.push(StatusToast::new("camera_in_use").label(app));
        }
        let mut started_mic: Vec<&String> = mic.difference(&prev_mic).collect();
        started_mic.sort();
        for app in started_mic {
            // A video call starts both at once: the camera toast already names the app.
            if !cam.contains(app) || prev_cam.contains(app) {
                toasts.push(StatusToast::new("mic_in_use").label(app));
            }
        }
        toasts
    }

    /// Drops a toast identical to one shown moments ago.
    pub fn admit(&mut self, toast: StatusToast, now: Instant) -> Option<StatusToast> {
        let key = (toast.event.to_string(), toast.label.clone());
        if let Some(at) = self.recent.get(&key) {
            if now.duration_since(*at) < REPEAT_COOLDOWN {
                return None;
            }
        }
        self.recent
            .retain(|_, at| now.duration_since(*at) < REPEAT_COOLDOWN);
        self.recent.insert(key, now);
        Some(toast)
    }
}

/// Time the machine spent suspended between two samples (wall clock minus awake time).
pub fn suspended_for(wall_delta: Duration, awake_delta: Duration) -> Duration {
    wall_delta.saturating_sub(awake_delta)
}

pub fn net_from_status(status: &crate::platform::system_status::NetworkStatus) -> NetSnapshot {
    let name = status
        .label
        .split(" · ")
        .next()
        .unwrap_or_default()
        .trim()
        .to_string();
    NetSnapshot {
        connected: status.connected,
        kind: status.kind.clone(),
        name: if status.connected {
            name
        } else {
            String::new()
        },
    }
}

fn read_bluetooth() -> Option<Vec<BtDevice>> {
    let resp = crate::platform::quick_controls::list_bluetooth_devices(false).ok()?;
    if resp.bluetooth_on == Some(false) {
        return None;
    }
    Some(
        resp.devices
            .into_iter()
            .filter(|d| d.connected)
            .map(|d| BtDevice {
                address: d.address,
                name: d.name,
                category: d.category,
            })
            .collect(),
    )
}

#[cfg(target_os = "windows")]
fn read_power() -> Option<PowerSnapshot> {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut status).ok()? };
    // 128 = no system battery (desktop PC); 255 = unknown. Neither has a charger to report.
    if status.BatteryFlag == 128 || status.BatteryFlag == 255 || status.ACLineStatus > 1 {
        return None;
    }
    Some(PowerSnapshot {
        on_ac: status.ACLineStatus == 1,
        percent: status.BatteryLifePercent.min(100),
    })
}

#[cfg(not(target_os = "windows"))]
fn read_power() -> Option<PowerSnapshot> {
    None
}

/// Awake time since boot (excludes sleep and hibernation).
#[cfg(target_os = "windows")]
fn awake_time() -> Duration {
    let mut ticks: u64 = 0; // 100 ns units
    unsafe {
        let _ = windows::Win32::System::WindowsProgramming::QueryUnbiasedInterruptTime(&mut ticks);
    }
    Duration::from_nanos(ticks.saturating_mul(100))
}

#[cfg(not(target_os = "windows"))]
fn awake_time() -> Duration {
    Duration::ZERO
}

fn wall_time() -> Duration {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
}

fn alerts_enabled(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .and_then(|st| st.island.cached_config_and_mode().ok())
        .is_some_and(|(cfg, _)| cfg.system_alerts_enabled)
}

fn send(app: &AppHandle, tracker: &mut AlertTracker, toast: StatusToast, now: Instant) {
    if !alerts_enabled(app) {
        return;
    }
    if let Some(toast) = tracker.admit(toast, now) {
        tracing::debug!(event = toast.event, "island status toast");
        emit_island_hud(app, &toast.into_hud());
    }
}

pub fn start(app: AppHandle) {
    let spawned = std::thread::Builder::new()
        .name("island-system-alerts".into())
        .spawn(move || run(app));
    if let Err(err) = spawned {
        tracing::warn!("System alerts watcher not started: {err}");
    }
}

fn run(app: AppHandle) {
    #[cfg(target_os = "windows")]
    unsafe {
        // Bluetooth radio state is read through WinRT.
        let _ = windows::Win32::System::Com::CoInitializeEx(
            None,
            windows::Win32::System::Com::COINIT_MULTITHREADED,
        );
    }

    let mut tracker = AlertTracker::default();
    let started = Instant::now();
    // Baseline before greeting, so whatever is already connected is not announced.
    tracker.observe_network(
        net_from_status(&crate::platform::system_status::network_status()),
        started,
    );
    tracker.observe_bluetooth(read_bluetooth(), started);
    let startup_power = tracker.observe_power(read_power());
    let privacy = crate::platform::system_status::privacy_usage();
    tracker.observe_privacy(&privacy.mic_apps, &privacy.camera_apps);

    // Greeting once the island window exists and has had a moment to mount its listener.
    while started.elapsed() < STARTUP_WAIT_MAX
        && app
            .get_webview_window(crate::windows::dynamic_window_manager::DYNAMIC_ISLAND_LABEL)
            .is_none()
    {
        std::thread::sleep(Duration::from_millis(500));
    }
    std::thread::sleep(STARTUP_DELAY);
    send(
        &app,
        &mut tracker,
        StatusToast::new("startup"),
        Instant::now(),
    );
    for toast in startup_power {
        send(&app, &mut tracker, toast, Instant::now());
    }

    let mut last_wall = wall_time();
    let mut last_awake = awake_time();
    let mut tick: u32 = 0;
    // Bluetooth connects waiting (briefly) for the headset to publish its battery level.
    let mut pending_bt: Vec<(StatusToast, Instant)> = Vec::new();
    loop {
        std::thread::sleep(POLL);
        let now = Instant::now();
        let (wall, awake) = (wall_time(), awake_time());
        let asleep = suspended_for(
            wall.saturating_sub(last_wall),
            awake.saturating_sub(last_awake),
        );
        last_wall = wall;
        last_awake = awake;
        if asleep >= WAKE_GAP {
            let toast = tracker.on_wake(now);
            send(&app, &mut tracker, toast, now);
        }

        let net = net_from_status(&crate::platform::system_status::network_status());
        if let Some(toast) = tracker.observe_network(net, now) {
            send(&app, &mut tracker, toast, now);
        }

        tick = tick.wrapping_add(1);
        if tick % BLUETOOTH_EVERY == 0 {
            for toast in tracker.observe_bluetooth(read_bluetooth(), now) {
                if toast.event == "bluetooth_connected" && toast.address.is_some() {
                    pending_bt.push((toast, now));
                } else {
                    send(&app, &mut tracker, toast, now);
                }
            }
        }
        let mut still_pending = Vec::new();
        for (mut toast, since) in pending_bt.drain(..) {
            let battery = toast
                .address
                .as_deref()
                .and_then(crate::platform::bluetooth_battery::battery_for);
            if battery.is_some() || now.duration_since(since) >= BT_BATTERY_WAIT {
                toast.battery = battery;
                send(&app, &mut tracker, toast, now);
            } else {
                still_pending.push((toast, since));
            }
        }
        pending_bt = still_pending;

        for toast in tracker.observe_power(read_power()) {
            send(&app, &mut tracker, toast, now);
        }

        let privacy = crate::platform::system_status::privacy_usage();
        for toast in tracker.observe_privacy(&privacy.mic_apps, &privacy.camera_apps) {
            send(&app, &mut tracker, toast, now);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wifi(name: &str) -> NetSnapshot {
        NetSnapshot {
            connected: true,
            kind: "wifi".into(),
            name: name.into(),
        }
    }

    fn offline() -> NetSnapshot {
        NetSnapshot {
            connected: false,
            kind: "none".into(),
            name: String::new(),
        }
    }

    fn dev(addr: &str, name: &str) -> BtDevice {
        BtDevice {
            address: addr.into(),
            name: name.into(),
            category: "audio".into(),
        }
    }

    #[test]
    fn network_changes_need_two_polls_and_baseline_is_silent() {
        let mut t = AlertTracker::default();
        let now = Instant::now();
        assert_eq!(t.observe_network(wifi("Home"), now), None, "baseline");
        assert_eq!(t.observe_network(wifi("Home"), now), None);
        assert_eq!(t.observe_network(offline(), now), None, "first sighting");
        let lost = t.observe_network(offline(), now).expect("lost");
        assert_eq!(
            (lost.event, lost.label.as_deref()),
            ("network_lost", Some("Home"))
        );
        assert_eq!(t.observe_network(wifi("Cafe"), now), None);
        let back = t.observe_network(wifi("Cafe"), now).expect("connected");
        assert_eq!(
            (back.event, back.label.as_deref()),
            ("wifi_connected", Some("Cafe"))
        );
    }

    #[test]
    fn a_one_poll_flap_is_ignored() {
        let mut t = AlertTracker::default();
        let now = Instant::now();
        t.observe_network(wifi("Home"), now);
        assert_eq!(t.observe_network(offline(), now), None);
        assert_eq!(t.observe_network(wifi("Home"), now), None);
        assert_eq!(t.observe_network(wifi("Home"), now), None);
    }

    #[test]
    fn switching_networks_and_ethernet_are_reported() {
        let mut t = AlertTracker::default();
        let now = Instant::now();
        t.observe_network(wifi("Home"), now);
        let eth = NetSnapshot {
            connected: true,
            kind: "ethernet".into(),
            name: "Network 2".into(),
        };
        t.observe_network(eth.clone(), now);
        assert_eq!(
            t.observe_network(eth, now).unwrap().event,
            "ethernet_connected"
        );
    }

    #[test]
    fn losses_right_after_wake_are_quiet_but_reconnects_are_not() {
        let mut t = AlertTracker::default();
        let now = Instant::now();
        t.observe_network(wifi("Home"), now);
        assert_eq!(t.on_wake(now).event, "wake");
        t.observe_network(offline(), now);
        assert_eq!(t.observe_network(offline(), now), None);
        t.observe_network(wifi("Home"), now);
        assert_eq!(
            t.observe_network(wifi("Home"), now).unwrap().event,
            "wifi_connected"
        );
        let later = now + WAKE_QUIET + Duration::from_secs(1);
        t.observe_network(offline(), later);
        assert_eq!(
            t.observe_network(offline(), later).unwrap().event,
            "network_lost"
        );
    }

    #[test]
    fn bluetooth_connects_immediately_and_disconnects_after_two_misses() {
        let mut t = AlertTracker::default();
        let now = Instant::now();
        assert!(
            t.observe_bluetooth(Some(vec![dev("A", "Mouse")]), now)
                .is_empty(),
            "baseline"
        );
        let on = t.observe_bluetooth(Some(vec![dev("A", "Mouse"), dev("B", "Buds")]), now);
        assert_eq!(on.len(), 1);
        assert_eq!(
            (on[0].event, on[0].label.as_deref(), on[0].detail.as_deref()),
            ("bluetooth_connected", Some("Buds"), Some("audio"))
        );
        assert!(
            t.observe_bluetooth(Some(vec![dev("A", "Mouse")]), now)
                .is_empty(),
            "first miss"
        );
        let off = t.observe_bluetooth(Some(vec![dev("A", "Mouse")]), now);
        assert_eq!(
            (off[0].event, off[0].label.as_deref()),
            ("bluetooth_disconnected", Some("Buds"))
        );
    }

    #[test]
    fn bluetooth_flicker_and_radio_off_are_silent() {
        let mut t = AlertTracker::default();
        let now = Instant::now();
        t.observe_bluetooth(Some(vec![dev("A", "Mouse"), dev("B", "Buds")]), now);
        assert!(t
            .observe_bluetooth(Some(vec![dev("A", "Mouse")]), now)
            .is_empty());
        assert!(
            t.observe_bluetooth(Some(vec![dev("A", "Mouse"), dev("B", "Buds")]), now)
                .is_empty(),
            "came back: no reconnect toast"
        );
        assert!(t.observe_bluetooth(None, now).is_empty(), "radio off");
        assert!(t.observe_bluetooth(Some(vec![]), now).is_empty());
        let on = t.observe_bluetooth(Some(vec![dev("B", "Buds")]), now);
        assert_eq!(on[0].event, "bluetooth_connected");
    }

    fn power(on_ac: bool, percent: u8) -> Option<PowerSnapshot> {
        Some(PowerSnapshot { on_ac, percent })
    }

    fn events(toasts: &[StatusToast]) -> Vec<&'static str> {
        toasts.iter().map(|t| t.event).collect()
    }

    #[test]
    fn charger_transitions_carry_the_battery_level() {
        let mut t = AlertTracker::default();
        assert!(t.observe_power(power(false, 40)).is_empty());
        let c = t.observe_power(power(true, 41));
        assert_eq!((c[0].event, c[0].value), ("charging", 41));
        assert!(t.observe_power(power(true, 42)).is_empty());
        assert!(t.observe_power(None).is_empty(), "desktop PC");
        assert_eq!(events(&t.observe_power(power(false, 42))), ["unplugged"]);
    }

    #[test]
    fn low_battery_warns_once_per_level_and_rearms() {
        let mut t = AlertTracker::default();
        t.observe_power(power(false, 30));
        assert!(
            t.observe_power(power(false, 20)).is_empty(),
            "20 is not below 20"
        );
        let low = t.observe_power(power(false, 19));
        assert_eq!((low[0].event, low[0].value), ("battery_low", 19));
        assert!(
            t.observe_power(power(false, 15)).is_empty(),
            "once per level"
        );
        assert_eq!(
            events(&t.observe_power(power(false, 10))),
            ["battery_critical"]
        );
        assert!(t.observe_power(power(false, 8)).is_empty());
        // Charging re-arms the warnings.
        t.observe_power(power(true, 8));
        assert_eq!(
            events(&t.observe_power(power(false, 9))),
            ["unplugged", "battery_critical"]
        );
    }

    #[test]
    fn starting_on_a_low_battery_warns_immediately() {
        let mut t = AlertTracker::default();
        assert_eq!(events(&t.observe_power(power(false, 12))), ["battery_low"]);
        let mut charging = AlertTracker::default();
        assert!(charging.observe_power(power(true, 12)).is_empty());
    }

    #[test]
    fn privacy_toasts_name_the_app_that_started() {
        let mut t = AlertTracker::default();
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(
            t.observe_privacy(&s(&["Teams"]), &[]).is_empty(),
            "baseline"
        );
        assert!(t.observe_privacy(&s(&["Teams"]), &[]).is_empty());
        let call = t.observe_privacy(&s(&["Teams", "Zoom"]), &s(&["Zoom"]));
        assert_eq!(
            events(&call),
            ["camera_in_use"],
            "one toast for a video call"
        );
        assert_eq!(call[0].label.as_deref(), Some("Zoom"));
        let rec = t.observe_privacy(&s(&["Teams", "Zoom", "Recorder"]), &s(&["Zoom"]));
        assert_eq!(
            (rec[0].event, rec[0].label.as_deref()),
            ("mic_in_use", Some("Recorder"))
        );
        assert!(t.observe_privacy(&[], &[]).is_empty(), "stopping is silent");
    }

    #[test]
    fn bluetooth_connect_toasts_keep_the_address_for_battery_lookup() {
        let mut t = AlertTracker::default();
        let now = Instant::now();
        t.observe_bluetooth(Some(vec![]), now);
        let on = t.observe_bluetooth(Some(vec![dev("AA:BB", "Buds")]), now);
        assert_eq!(on[0].address.as_deref(), Some("AA:BB"));
        let mut toast = on[0].clone();
        toast.battery = Some(80);
        let hud = toast.into_hud();
        assert_eq!(hud.battery, Some(80));
    }

    #[test]
    fn identical_toasts_are_rate_limited() {
        let mut t = AlertTracker::default();
        let now = Instant::now();
        let toast = StatusToast::new("wifi_connected").label("Home");
        assert!(t.admit(toast.clone(), now).is_some());
        assert!(t
            .admit(toast.clone(), now + Duration::from_secs(5))
            .is_none());
        assert!(t
            .admit(StatusToast::new("wifi_connected").label("Cafe"), now)
            .is_some());
        assert!(t.admit(toast, now + REPEAT_COOLDOWN).is_some());
    }

    #[test]
    fn wake_detection_and_status_mapping() {
        assert_eq!(
            suspended_for(Duration::from_secs(2), Duration::from_secs(2)),
            Duration::ZERO
        );
        assert_eq!(
            suspended_for(Duration::from_secs(3602), Duration::from_secs(2)),
            Duration::from_secs(3600)
        );
        assert_eq!(
            suspended_for(Duration::from_secs(1), Duration::from_secs(2)),
            Duration::ZERO
        );

        let status = crate::platform::system_status::NetworkStatus {
            connected: true,
            kind: "wifi".into(),
            label: "Home · Limited".into(),
        };
        assert_eq!(net_from_status(&status).name, "Home");
        let hud = StatusToast::new("startup").into_hud();
        assert_eq!(
            (hud.kind.as_str(), hud.event.as_deref()),
            ("status", Some("startup"))
        );
        assert_eq!(StatusToast::new("x").label("   ").label, None);
    }
}
