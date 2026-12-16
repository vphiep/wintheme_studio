//! ProviderCredentialManager: resolves API credentials without ever exposing them to the UI.
//!
//! Sources, in priority order:
//! 1. User-supplied (Advanced settings), stored DPAPI-encrypted in SQLite (`music_import_credentials_dpapi`).
//! 2. Build-time configuration (`WINTHEME_YOUTUBE_API_KEY`) for YouTube only. A YouTube Data API
//!    key identifies a quota project; it is not an OAuth secret, but it *is* recoverable from a
//!    shipped binary, so it must be restricted to the YouTube Data API v3 in Google Cloud.
//!
//! SoundCloud requires a client secret for every token grant, so no SoundCloud credential is
//! ever compiled in. Spotify uses PKCE (public Client ID, no secret) via the shared Spotify session.

use std::sync::Mutex;

use serde::{Deserialize, Serialize};

use crate::errors::{AppError, AppResult};
use crate::platform::winhttp::{dpapi_decrypt, dpapi_encrypt};
use crate::storage::database::Database;

const SETTINGS_KEY: &str = "music_import_credentials_dpapi";
pub const BUILT_IN_YOUTUBE_API_KEY: Option<&str> = option_env!("WINTHEME_YOUTUBE_API_KEY");

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct StoredCredentials {
    pub youtube_api_key: Option<String>,
    pub soundcloud_client_id: Option<String>,
    pub soundcloud_client_secret: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum CredentialSource {
    User,
    BuiltIn,
    None,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CredentialInfo {
    pub configured: bool,
    pub source: CredentialSource,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct CredentialStatus {
    pub youtube: CredentialInfo,
    pub soundcloud: CredentialInfo,
}

pub struct ProviderCredentialManager {
    db: Option<Database>,
    user: Mutex<StoredCredentials>,
    built_in_youtube: Option<String>,
}

fn valid_youtube_key(key: &str) -> bool {
    (30..=64).contains(&key.len())
        && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

fn valid_soundcloud_id(id: &str) -> bool {
    (16..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric())
}

fn valid_soundcloud_secret(secret: &str) -> bool {
    (16..=128).contains(&secret.len()) && secret.chars().all(|c| c.is_ascii_graphic())
}

fn clean(value: Option<String>) -> Option<String> {
    value.map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

impl ProviderCredentialManager {
    pub fn load(db: &Database) -> Self {
        let user = match db.get_app_setting(SETTINGS_KEY) {
            Ok(Some(blob)) => match dpapi_decrypt(&blob)
                .ok()
                .and_then(|plain| serde_json::from_slice::<StoredCredentials>(&plain).ok())
            {
                Some(creds) => creds,
                None => {
                    tracing::warn!("music import: stored provider credentials could not be decrypted; ignoring them");
                    StoredCredentials::default()
                }
            },
            Ok(None) => StoredCredentials::default(),
            Err(err) => {
                tracing::warn!("music import: could not read provider credentials: {err}");
                StoredCredentials::default()
            }
        };
        Self {
            db: Some(db.clone()),
            user: Mutex::new(user),
            built_in_youtube: BUILT_IN_YOUTUBE_API_KEY
                .map(str::trim)
                .filter(|k| valid_youtube_key(k))
                .map(str::to_string),
        }
    }

    #[cfg(test)]
    pub fn in_memory(user: StoredCredentials, built_in_youtube: Option<&str>) -> Self {
        Self {
            db: None,
            user: Mutex::new(user),
            built_in_youtube: built_in_youtube.map(str::to_string),
        }
    }

    fn snapshot(&self) -> StoredCredentials {
        self.user.lock().map(|g| g.clone()).unwrap_or_default()
    }

    pub fn youtube_api_key(&self) -> Option<String> {
        self.snapshot().youtube_api_key.or_else(|| self.built_in_youtube.clone())
    }

    pub fn soundcloud_client(&self) -> Option<(String, String)> {
        let s = self.snapshot();
        match (s.soundcloud_client_id, s.soundcloud_client_secret) {
            (Some(id), Some(secret)) => Some((id, secret)),
            _ => None,
        }
    }

    pub fn status(&self) -> CredentialStatus {
        let s = self.snapshot();
        let youtube_source = if s.youtube_api_key.is_some() {
            CredentialSource::User
        } else if self.built_in_youtube.is_some() {
            CredentialSource::BuiltIn
        } else {
            CredentialSource::None
        };
        let sc_configured = s.soundcloud_client_id.is_some() && s.soundcloud_client_secret.is_some();
        CredentialStatus {
            youtube: CredentialInfo {
                configured: youtube_source != CredentialSource::None,
                source: youtube_source,
            },
            soundcloud: CredentialInfo {
                configured: sc_configured,
                source: if sc_configured {
                    CredentialSource::User
                } else {
                    CredentialSource::None
                },
            },
        }
    }

    /// `None` removes the user key (falls back to the build-time key, if any).
    pub fn set_youtube_api_key(&self, key: Option<String>) -> AppResult<CredentialStatus> {
        let key = clean(key);
        if let Some(k) = key.as_deref() {
            if !valid_youtube_key(k) {
                return Err(AppError::Validation(
                    "That doesn't look like a YouTube Data API key".into(),
                ));
            }
        }
        self.update(|c| c.youtube_api_key = key)?;
        Ok(self.status())
    }

    /// Both values or neither. Stored encrypted; the secret never leaves the Rust process.
    pub fn set_soundcloud_client(
        &self,
        client_id: Option<String>,
        client_secret: Option<String>,
    ) -> AppResult<CredentialStatus> {
        let (id, secret) = (clean(client_id), clean(client_secret));
        match (&id, &secret) {
            (None, None) => {}
            (Some(i), Some(s)) if valid_soundcloud_id(i) && valid_soundcloud_secret(s) => {}
            _ => {
                return Err(AppError::Validation(
                    "Enter both the SoundCloud Client ID and Client Secret of your SoundCloud app".into(),
                ))
            }
        }
        self.update(|c| {
            c.soundcloud_client_id = id;
            c.soundcloud_client_secret = secret;
        })?;
        Ok(self.status())
    }

    fn update(&self, apply: impl FnOnce(&mut StoredCredentials)) -> AppResult<()> {
        let mut g = self
            .user
            .lock()
            .map_err(|e| AppError::Internal(format!("Credential lock poisoned: {e}")))?;
        let mut next = g.clone();
        apply(&mut next);
        if let Some(db) = &self.db {
            if next == StoredCredentials::default() {
                db.delete_app_setting(SETTINGS_KEY)?;
            } else {
                let blob = dpapi_encrypt(&serde_json::to_vec(&next)?)?;
                db.put_app_setting(SETTINGS_KEY, &blob)?;
            }
        }
        *g = next;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_key_overrides_built_in_and_status_never_leaks_values() {
        let m = ProviderCredentialManager::in_memory(
            StoredCredentials::default(),
            Some("AIzaBUILTIN_key_0123456789abcdefghijkl"),
        );
        assert_eq!(m.status().youtube.source, CredentialSource::BuiltIn);
        m.set_youtube_api_key(Some("AIzaUSER_key_0123456789abcdefghijklmnop".into()))
            .unwrap();
        assert_eq!(m.youtube_api_key().as_deref(), Some("AIzaUSER_key_0123456789abcdefghijklmnop"));
        let json = serde_json::to_string(&m.status()).unwrap();
        assert!(!json.contains("AIza"));
        m.set_youtube_api_key(None).unwrap();
        assert_eq!(m.status().youtube.source, CredentialSource::BuiltIn);
    }

    #[test]
    fn rejects_malformed_credentials() {
        let m = ProviderCredentialManager::in_memory(StoredCredentials::default(), None);
        assert!(m.set_youtube_api_key(Some("short".into())).is_err());
        assert!(m.set_youtube_api_key(Some("a b c d e f g h i j k l m n o p q".into())).is_err());
        assert!(m
            .set_soundcloud_client(Some("abcdefghijklmnop1234".into()), None)
            .is_err());
        assert!(!m.status().soundcloud.configured);
    }

    #[test]
    fn persists_encrypted_and_reloads() {
        let db = Database::open_in_memory().unwrap();
        let m = ProviderCredentialManager::load(&db);
        m.set_soundcloud_client(
            Some("abcdefghijklmnop1234".into()),
            Some("sc_secret_value_0123456789".into()),
        )
        .unwrap();
        let raw = db.get_app_setting(SETTINGS_KEY).unwrap().unwrap();
        assert!(!raw.contains("sc_secret_value"));
        let reloaded = ProviderCredentialManager::load(&db);
        assert_eq!(
            reloaded.soundcloud_client(),
            Some(("abcdefghijklmnop1234".into(), "sc_secret_value_0123456789".into()))
        );
        reloaded.set_soundcloud_client(None, None).unwrap();
        assert!(db.get_app_setting(SETTINGS_KEY).unwrap().is_none());
    }
}
