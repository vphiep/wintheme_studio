use serde::Serialize;
use thiserror::Error;

/// Unified domain error type for WinTheme Studio backend operations.
#[derive(Debug, Error)]
pub enum AppError {
    #[error("Validation error: {0}")]
    Validation(String),

    #[error("Security policy violation: {0}")]
    SecurityViolation(String),

    #[error("Resource not found: {0}")]
    NotFound(String),

    #[error("Unsupported feature on this Windows build: {0}")]
    UnsupportedFeature(String),

    #[error("Permission denied while accessing OS resource: {0}")]
    PermissionDenied(String),

    #[error("Third-party customization conflict: {0}")]
    ConflictDetected(String),

    #[error("Registry error: {0}")]
    Registry(String),

    #[error("Windows API error: {0}")]
    WindowsApi(String),

    #[error("Database error: {0}")]
    Database(#[from] rusqlite::Error),

    #[error("Filesystem error: {0}")]
    Io(#[from] std::io::Error),

    #[error("Serialization error: {0}")]
    Serialization(#[from] serde_json::Error),

    #[error("Internal state error: {0}")]
    Internal(String),
}

/// Serializable error payload returned across the Tauri IPC boundary.
#[derive(Debug, Serialize)]
pub struct ErrorPayload {
    pub code: &'static str,
    pub message: String,
    pub recoverable: bool,
}

impl AppError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Validation(_) => "VALIDATION_ERROR",
            Self::SecurityViolation(_) => "SECURITY_VIOLATION",
            Self::NotFound(_) => "NOT_FOUND",
            Self::UnsupportedFeature(_) => "UNSUPPORTED_FEATURE",
            Self::PermissionDenied(_) => "PERMISSION_DENIED",
            Self::ConflictDetected(_) => "CONFLICT_DETECTED",
            Self::Registry(_) => "REGISTRY_ERROR",
            Self::WindowsApi(_) => "WINDOWS_API_ERROR",
            Self::Database(_) => "DATABASE_ERROR",
            Self::Io(_) => "IO_ERROR",
            Self::Serialization(_) => "SERIALIZATION_ERROR",
            Self::Internal(_) => "INTERNAL_ERROR",
        }
    }

    pub fn is_recoverable(&self) -> bool {
        !matches!(self, Self::SecurityViolation(_) | Self::Internal(_))
    }
}

impl Serialize for AppError {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: serde::Serializer,
    {
        ErrorPayload {
            code: self.code(),
            message: self.to_string(),
            recoverable: self.is_recoverable(),
        }
        .serialize(serializer)
    }
}

pub type AppResult<T> = Result<T, AppError>;
