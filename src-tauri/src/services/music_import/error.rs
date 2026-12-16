//! Import error taxonomy. Every variant maps to an actionable UI state; messages never contain
//! credentials, tokens or full request URLs (API keys travel in query strings).

use serde::Serialize;

use super::model::ProviderKind;
use crate::errors::AppError;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ImportErrorCode {
    /// Not a URL, or a URL we can't parse safely.
    InvalidUrl,
    /// A valid URL that doesn't belong to a supported provider.
    UnsupportedUrl,
    /// A supported provider, but the link is a track/album/profile/mix rather than a playlist.
    UnsupportedResource,
    /// No credentials for the provider in this build and none supplied by the user.
    NotConfigured,
    /// The provider requires the user to sign in first.
    AuthRequired,
    /// Credentials were rejected or revoked; sign in / re-enter them.
    AuthExpired,
    /// The playlist doesn't exist or is private.
    NotFound,
    /// The provider refuses access to this playlist for this app/user.
    AccessDenied,
    RateLimited,
    /// Daily API quota exhausted (YouTube).
    QuotaExceeded,
    Network,
    /// Provider returned an unexpected status or malformed payload.
    Provider,
    EmptyPlaylist,
    Cancelled,
    /// A request or redirect targeted a host outside the provider allowlist.
    Blocked,
    Storage,
    /// Unknown/expired import job.
    JobNotFound,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ImportError {
    pub code: ImportErrorCode,
    pub message: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub provider: Option<ProviderKind>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub retry_after_secs: Option<u64>,
}

impl ImportError {
    pub fn new(code: ImportErrorCode, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            provider: None,
            retry_after_secs: None,
        }
    }

    pub fn for_provider(mut self, provider: ProviderKind) -> Self {
        self.provider = Some(provider);
        self
    }

    pub fn cancelled() -> Self {
        Self::new(ImportErrorCode::Cancelled, "Import cancelled")
    }

    pub fn rate_limited(retry_after_secs: Option<u64>) -> Self {
        let mut e = Self::new(
            ImportErrorCode::RateLimited,
            match retry_after_secs {
                Some(s) => format!("The provider is rate limiting requests. Try again in {s}s."),
                None => "The provider is rate limiting requests. Try again shortly.".into(),
            },
        );
        e.retry_after_secs = retry_after_secs;
        e
    }
}

impl std::fmt::Display for ImportError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{:?}: {}", self.code, self.message)
    }
}

impl std::error::Error for ImportError {}

impl From<AppError> for ImportError {
    fn from(err: AppError) -> Self {
        let code = match err {
            AppError::Database(_) | AppError::Io(_) | AppError::Serialization(_) => {
                ImportErrorCode::Storage
            }
            AppError::SecurityViolation(_) => ImportErrorCode::Blocked,
            AppError::NotFound(_) => ImportErrorCode::NotFound,
            _ => ImportErrorCode::Provider,
        };
        Self::new(code, err.to_string())
    }
}

pub type ImportResult<T> = Result<T, ImportError>;
