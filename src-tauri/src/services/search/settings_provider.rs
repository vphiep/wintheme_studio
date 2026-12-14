use crate::models::search::{SearchAction, SearchResult, SearchResultMetadata, SearchResultType};
use crate::services::search::ranking::{score_candidate, ParsedQuery};

#[derive(Debug, Clone, Copy)]
pub struct CuratedSettingEntry {
    pub id: &'static str,
    pub title: &'static str,
    pub subtitle: &'static str,
    pub uri: &'static str,
    pub keywords: &'static [&'static str],
}

/// Documented Windows 10/11 Settings URI catalog.
/// Only URIs in this static catalog may be launched by the Settings Search Provider.
pub const CURATED_SETTINGS_CATALOG: &[CuratedSettingEntry] = &[
    CuratedSettingEntry {
        id: "setting:display",
        title: "Display Settings",
        subtitle: "Resolution, scaling, refresh rate, HDR",
        uri: "ms-settings:display",
        keywords: &[
            "display",
            "screen",
            "monitor",
            "resolution",
            "hdr",
            "scale",
            "man hinh",
        ],
    },
    CuratedSettingEntry {
        id: "setting:sound",
        title: "Sound Settings",
        subtitle: "Output devices, volume, microphone",
        uri: "ms-settings:sound",
        keywords: &[
            "sound",
            "audio",
            "speaker",
            "microphone",
            "volume",
            "am thanh",
            "loa",
            "mic",
        ],
    },
    CuratedSettingEntry {
        id: "setting:bluetooth",
        title: "Bluetooth & Devices",
        subtitle: "Pair and manage wireless devices",
        uri: "ms-settings:bluetooth",
        keywords: &[
            "bluetooth",
            "devices",
            "headphones",
            "mouse",
            "keyboard",
            "thiet bi",
        ],
    },
    CuratedSettingEntry {
        id: "setting:wifi",
        title: "Wi-Fi Settings",
        subtitle: "Wireless networks and adapters",
        uri: "ms-settings:network-wifi",
        keywords: &["wifi", "wi-fi", "wireless", "internet", "network", "mang"],
    },
    CuratedSettingEntry {
        id: "setting:network",
        title: "Network & Internet",
        subtitle: "Network status, VPN, proxy",
        uri: "ms-settings:network-status",
        keywords: &["network", "ethernet", "vpn", "proxy", "internet", "mang"],
    },
    CuratedSettingEntry {
        id: "setting:personalization",
        title: "Personalization",
        subtitle: "Wallpaper, themes, accent colors",
        uri: "ms-settings:personalization",
        keywords: &[
            "personalization",
            "theme",
            "wallpaper",
            "appearance",
            "giao dien",
            "hinh nen",
        ],
    },
    CuratedSettingEntry {
        id: "setting:colors",
        title: "Colors & Dark Mode",
        subtitle: "Light/dark mode, transparency, accent",
        uri: "ms-settings:colors",
        keywords: &[
            "colors",
            "dark mode",
            "light mode",
            "accent",
            "transparency",
            "mau sac",
        ],
    },
    CuratedSettingEntry {
        id: "setting:taskbar",
        title: "Taskbar Settings",
        subtitle: "Taskbar icons, alignment, system tray",
        uri: "ms-settings:taskbar",
        keywords: &["taskbar", "tray", "start", "thanh tac vu"],
    },
    CuratedSettingEntry {
        id: "setting:windowsupdate",
        title: "Windows Update",
        subtitle: "Check for OS updates and security patches",
        uri: "ms-settings:windowsupdate",
        keywords: &["update", "windows update", "patch", "upgrade", "cap nhat"],
    },
    CuratedSettingEntry {
        id: "setting:appsfeatures",
        title: "Installed Apps",
        subtitle: "Manage, repair, or uninstall apps",
        uri: "ms-settings:appsfeatures",
        keywords: &[
            "apps",
            "installed apps",
            "uninstall",
            "programs",
            "ung dung",
            "go cai dat",
        ],
    },
    CuratedSettingEntry {
        id: "setting:defaultapps",
        title: "Default Apps",
        subtitle: "Default browser, file & protocol handlers",
        uri: "ms-settings:defaultapps",
        keywords: &["default apps", "browser", "associations", "mac dinh"],
    },
    CuratedSettingEntry {
        id: "setting:startupapps",
        title: "Startup Apps",
        subtitle: "Apps that launch automatically on sign-in",
        uri: "ms-settings:startupapps",
        keywords: &["startup", "boot", "autostart", "khoi dong"],
    },
    CuratedSettingEntry {
        id: "setting:batterysaver",
        title: "Power & Battery",
        subtitle: "Battery usage, sleep & power modes",
        uri: "ms-settings:powersleep",
        keywords: &["power", "battery", "sleep", "energy", "pin", "nguon"],
    },
    CuratedSettingEntry {
        id: "setting:storagesense",
        title: "Storage Settings",
        subtitle: "Disk space breakdown and cleanup",
        uri: "ms-settings:storagesense",
        keywords: &[
            "storage",
            "disk",
            "drive",
            "cleanup",
            "o cung",
            "dung luong",
        ],
    },
    CuratedSettingEntry {
        id: "setting:notifications",
        title: "Notifications & Focus",
        subtitle: "System alerts, Do Not Disturb, app banners",
        uri: "ms-settings:notifications",
        keywords: &["notifications", "alerts", "focus", "dnd", "thong bao"],
    },
    CuratedSettingEntry {
        id: "setting:privacy-notifications",
        title: "Notification Access Privacy",
        subtitle: "Manage which apps can read Windows notifications",
        uri: "ms-settings:privacy-notifications",
        keywords: &[
            "privacy",
            "notifications",
            "listener",
            "permission",
            "quyen thong bao",
        ],
    },
    CuratedSettingEntry {
        id: "setting:about",
        title: "System About",
        subtitle: "Device specifications and Windows version",
        uri: "ms-settings:about",
        keywords: &[
            "about",
            "system info",
            "specs",
            "cpu",
            "ram",
            "windows version",
            "cau hinh",
        ],
    },
    CuratedSettingEntry {
        id: "setting:dateandtime",
        title: "Date & Time",
        subtitle: "Time zone and clock synchronization",
        uri: "ms-settings:dateandtime",
        keywords: &["date", "time", "clock", "timezone", "ngay gio", "dong ho"],
    },
    CuratedSettingEntry {
        id: "setting:accessibility",
        title: "Accessibility",
        subtitle: "Visual effects, contrast, text size",
        uri: "ms-settings:easeofaccess-visualeffects",
        keywords: &[
            "accessibility",
            "reduced motion",
            "animation",
            "contrast",
            "trợ năng",
        ],
    },
];

pub fn is_curated_settings_uri(uri: &str) -> bool {
    let lower = uri.trim().to_ascii_lowercase();
    CURATED_SETTINGS_CATALOG
        .iter()
        .any(|entry| entry.uri.eq_ignore_ascii_case(&lower))
}

pub fn search_curated_settings(query: &ParsedQuery) -> Vec<SearchResult> {
    if query.is_empty() {
        return Vec::new();
    }
    let mut results = Vec::new();
    for entry in CURATED_SETTINGS_CATALOG {
        if let Some(score) = score_candidate(
            query,
            entry.title,
            Some(entry.subtitle),
            entry.keywords,
            SearchResultType::Setting,
        ) {
            results.push(SearchResult {
                id: entry.id.to_string(),
                r#type: SearchResultType::Setting,
                title: entry.title.to_string(),
                subtitle: Some(entry.subtitle.to_string()),
                description: Some(entry.uri.to_string()),
                icon: None,
                source: "windows_settings".to_string(),
                relevance_score: score,
                metadata: Some(SearchResultMetadata {
                    settings_uri: Some(entry.uri.to_string()),
                    target: Some(entry.uri.to_string()),
                    ..Default::default()
                }),
                actions: vec![SearchAction {
                    id: "open_setting".to_string(),
                    label: "Open Setting".to_string(),
                    primary: true,
                }],
            });
        }
    }
    results
}
