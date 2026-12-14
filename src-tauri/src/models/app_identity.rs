use serde::{Deserialize, Serialize};

/// Origin source of a discovered Windows application entry.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ApplicationSource {
    StartMenu,
    Taskbar,
    Registry,
    Msix,
    Builtin,
}

/// Safe frontend reference to an extracted and cached PNG application icon.
/// The frontend never supplies or receives arbitrary filesystem paths.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationIcon {
    pub cache_key: String,
    pub uri: String,
}

/// Internal icon source metadata used by ApplicationIconService to perform
/// bounded, validated native Windows extraction on cache miss.
#[derive(Debug, Clone, PartialEq, Eq, Hash)]
pub enum IconSourceDescriptor {
    Shortcut {
        shortcut_path: String,
        icon_location: Option<String>,
        icon_index: i32,
        target_path: Option<String>,
        app_user_model_id: Option<String>,
    },
    Executable {
        path: String,
        icon_index: i32,
    },
    PackagedApp {
        app_user_model_id: String,
        package_family_name: Option<String>,
        package_root: Option<String>,
        manifest_logo_hint: Option<String>,
    },
    ShellTarget {
        target: String,
    },
}

/// Canonical normalized representation of a discovered Windows application.
/// Preserves `name` and `target` so existing consumers remain compatible.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ApplicationInfo {
    pub id: String,
    pub name: String,
    pub target: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub executable_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub shortcut_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub app_user_model_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub package_family_name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub publisher: Option<String>,
    pub source: ApplicationSource,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<ApplicationIcon>,
}

/// Intermediate discovery record produced by ApplicationIdentityService before
/// or alongside icon registration.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct DiscoveredApplication {
    pub info: ApplicationInfo,
    pub launch_arguments: Option<String>,
    pub icon_source: IconSourceDescriptor,
    pub source_stamp: Option<String>,
}

pub type InstalledAppShortcut = ApplicationInfo;
