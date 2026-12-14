use serde::{Deserialize, Serialize};

use crate::models::app_identity::ApplicationIcon;

/// Normalized category for unified Windows search results.
#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SearchResultType {
    Application,
    Setting,
    Folder,
    File,
}

/// Safe symbolic action offered by a search result.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchAction {
    pub id: String,
    pub label: String,
    pub primary: bool,
}

/// Typed metadata attached to a normalized search result.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResultMetadata {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub application_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub target: Option<String>,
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
    #[serde(skip_serializing_if = "Option::is_none")]
    pub path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub extension: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size_bytes: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub modified_ts: Option<i64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settings_uri: Option<String>,
}

/// Unified Spotlight-style search result item across apps, files, folders, and settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchResult {
    pub id: String,
    pub r#type: SearchResultType,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub description: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub icon: Option<ApplicationIcon>,
    pub source: String,
    pub relevance_score: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub metadata: Option<SearchResultMetadata>,
    pub actions: Vec<SearchAction>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedRootConfig {
    pub path: String,
    pub label: String,
    pub enabled: bool,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchIndexStats {
    pub indexed_files: usize,
    pub indexed_folders: usize,
    pub indexed_apps: usize,
    pub indexing: bool,
    pub windows_search_available: bool,
    pub roots: Vec<IndexedRootConfig>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub last_indexed_at: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQueryRequest {
    pub request_id: u64,
    pub query: String,
    pub limit: Option<usize>,
    pub types: Option<Vec<SearchResultType>>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchQueryResponse {
    pub request_id: u64,
    pub query: String,
    pub elapsed_ms: u64,
    pub cancelled: bool,
    pub results: Vec<SearchResult>,
    pub index_stats: SearchIndexStats,
}

/// Persisted file/folder entry stored in the incremental SQLite index.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedPathEntry {
    pub path: String,
    pub name: String,
    pub is_dir: bool,
    pub root_path: String,
    pub extension: Option<String>,
    pub size_bytes: u64,
    pub modified_ts: i64,
}
