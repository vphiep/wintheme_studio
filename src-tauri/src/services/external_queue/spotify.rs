//! Official Spotify Web API External Queue Provider (`GET /v1/me/player/queue`).
//!
//! Security & Policy Design:
//! - Uses OAuth 2.0 Authorization Code with PKCE (`S256`) and loopback redirect `http://127.0.0.1:43821/callback`.
//! - No embedded `client_secret`, no cookies, no private/undocumented endpoints.
//! - Scopes: `user-read-playback-state` (Up Next queue) + `playlist-read-private` (playlist
//!   import; required by `GET /v1/playlists/{id}/items`).
//! - The Client ID is public (PKCE has no secret). A developer-owned ID is compiled in through
//!   `WINTHEME_SPOTIFY_CLIENT_ID`; a user-entered ID (Advanced) overrides it.
//! - Tokens stay strictly inside Rust memory + DPAPI-encrypted SQLite (`spotify_tokens_dpapi`);
//!   access and refresh tokens are never serialized to frontend JavaScript.

use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::net::TcpListener;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::Value;

use crate::errors::{AppError, AppResult};
use crate::models::liquid_glass::MediaSessionInfo;
use crate::models::queue::{
    ExternalQueueAvailability, QueueSourceKind, QueueTrack, SpotifyAuthStatus,
};
use crate::platform::local_player::{cache_artwork, get_cached_artwork};
use crate::platform::winhttp::{
    base64_encode, base64url_no_pad, dpapi_decrypt, dpapi_encrypt, form_encode, http_request,
    open_external_url, percent_encode, random_bytes, sha256_bytes,
};
use crate::storage::database::Database;

use super::{ExternalProviderSnapshot, ExternalQueueProvider, ProviderMatch};

pub const SPOTIFY_PROVIDER_ID: &str = "spotify";
pub const SPOTIFY_REDIRECT_URI: &str = "http://127.0.0.1:43821/callback";
pub const SPOTIFY_BIND_ADDR: &str = "127.0.0.1:43821";
pub const SPOTIFY_PLAYBACK_SCOPE: &str = "user-read-playback-state";
pub const SPOTIFY_PLAYLIST_SCOPE: &str = "playlist-read-private";
pub const SPOTIFY_SCOPE: &str = "user-read-playback-state playlist-read-private";
/// Developer-owned Client ID baked in at build time (`WINTHEME_SPOTIFY_CLIENT_ID`). Client IDs
/// are public identifiers for PKCE apps — no client secret is ever compiled in.
pub const BUILT_IN_SPOTIFY_CLIENT_ID: Option<&str> = option_env!("WINTHEME_SPOTIFY_CLIENT_ID");

fn built_in_client_id() -> Option<String> {
    BUILT_IN_SPOTIFY_CLIENT_ID
        .map(str::trim)
        .filter(|s| s.len() >= 16 && s.chars().all(|c| c.is_ascii_alphanumeric()))
        .map(str::to_string)
}

const MIN_MANUAL_OR_EVENT_COOLDOWN_MS: u64 = 1_500;
const AUTO_POLL_COOLDOWN_MS: u64 = 8_000;
const ACTIVE_PLAYING_TTL_MS: u64 = 25_000;
const MAX_SPOTIFY_UPCOMING: usize = 100;
const MAX_ARTWORK_URL_CACHE: usize = 500;

fn unix_now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct StoredSpotifyTokens {
    access_token: String,
    refresh_token: String,
    expires_at_ms: u64,
    #[serde(default)]
    scope: String,
    #[serde(default)]
    account_name: Option<String>,
}

#[derive(Debug, Default)]
struct SpotifyState {
    client_id: Option<String>,
    client_id_is_user: bool,
    tokens: Option<StoredSpotifyTokens>,
    availability: ExternalQueueAvailability,
    status_message: Option<String>,
    authenticating: bool,
    fetch_in_flight: bool,
    last_fetch_ms: u64,
    rate_limited_until_ms: u64,
    cached_snapshot: Option<ExternalProviderSnapshot>,
    artwork_urls: HashMap<String, String>,
    artwork_order: VecDeque<String>,
}

pub struct SpotifyQueueProvider {
    state: Arc<Mutex<SpotifyState>>,
    auth_cancel: Arc<AtomicBool>,
    /// Serializes token refreshes: Spotify may rotate the refresh token, so two concurrent
    /// refreshes (queue poller + playlist import) must never race on the same refresh token.
    refresh_lock: Mutex<()>,
}

/// Outcome of validating one loopback OAuth callback request.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum CallbackOutcome {
    Code(String),
    Denied(String),
    StateMismatch,
    MissingCode,
    NotACallback,
}

/// Pure validation of the callback query against the expected `state` (constant-time compare).
pub(crate) fn evaluate_callback(request: &str, expected_state: &str) -> CallbackOutcome {
    let first_line = request.lines().next().unwrap_or("");
    let target = first_line.split_whitespace().nth(1).unwrap_or("");
    let path = target.split('?').next().unwrap_or("");
    if path != "/callback" {
        return CallbackOutcome::NotACallback;
    }
    let Some((code, state, error)) = extract_callback_query(request) else {
        return CallbackOutcome::MissingCode;
    };
    let state_ok = state
        .as_deref()
        .map(|s| constant_time_eq(s.as_bytes(), expected_state.as_bytes()))
        .unwrap_or(false);
    if !state_ok {
        return CallbackOutcome::StateMismatch;
    }
    if let Some(err) = error {
        return CallbackOutcome::Denied(err);
    }
    match code.filter(|c| !c.is_empty()) {
        Some(c) => CallbackOutcome::Code(c),
        None => CallbackOutcome::MissingCode,
    }
}

fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

/// True when the access token must be refreshed before use (60 s safety margin).
pub(crate) fn token_needs_refresh(expires_at_ms: u64, now_ms: u64) -> bool {
    now_ms.saturating_add(60_000) >= expires_at_ms
}

/// Token state the playlist importer may see — never the token itself.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SpotifyAccessSummary {
    pub client_configured: bool,
    pub connected: bool,
    pub has_playlist_scope: bool,
    pub authenticating: bool,
}

impl SpotifyQueueProvider {
    pub fn load_from_db(db: &Database) -> Self {
        let user_client_id = db.get_spotify_client_id().ok().flatten();
        let client_id_is_user = user_client_id.is_some();
        let client_id = user_client_id.or_else(built_in_client_id);
        let tokens = db
            .get_spotify_secret_blob()
            .ok()
            .flatten()
            .and_then(|blob| dpapi_decrypt(&blob).ok())
            .and_then(|plain| serde_json::from_slice::<StoredSpotifyTokens>(&plain).ok())
            .filter(|t| !t.refresh_token.is_empty());

        let availability = if tokens.is_some() {
            ExternalQueueAvailability::Loading
        } else {
            ExternalQueueAvailability::Disconnected
        };

        Self {
            state: Arc::new(Mutex::new(SpotifyState {
                client_id,
                client_id_is_user,
                tokens,
                availability,
                ..SpotifyState::default()
            })),
            auth_cancel: Arc::new(AtomicBool::new(false)),
            refresh_lock: Mutex::new(()),
        }
    }

    pub fn set_client_id(&self, db: &Database, client_id: String) -> AppResult<SpotifyAuthStatus> {
        let trimmed = client_id.trim().to_string();
        if !trimmed.is_empty()
            && (trimmed.len() < 16 || !trimmed.chars().all(|c| c.is_ascii_alphanumeric()))
        {
            return Err(AppError::Validation(
                "Spotify Client ID must be an alphanumeric app ID from Spotify Developer Dashboard".into(),
            ));
        }
        let val = if trimmed.is_empty() { None } else { Some(trimmed.as_str()) };
        db.save_spotify_client_id(val)?;
        if let Ok(mut g) = self.state.lock() {
            let previous = g.client_id.clone();
            g.client_id_is_user = val.is_some();
            g.client_id = val.map(str::to_string).or_else(built_in_client_id);
            // Tokens are bound to the Client ID that issued them.
            if g.client_id.is_none() || g.client_id != previous {
                g.tokens = None;
                let _ = db.clear_spotify_secret_blob();
                g.availability = ExternalQueueAvailability::Disconnected;
                g.cached_snapshot = None;
            }
        }
        Ok(self.status())
    }

    pub fn disconnect(&self, db: &Database) -> AppResult<SpotifyAuthStatus> {
        self.auth_cancel.store(true, Ordering::Relaxed);
        db.clear_spotify_secret_blob()?;
        if let Ok(mut g) = self.state.lock() {
            g.tokens = None;
            g.authenticating = false;
            g.availability = ExternalQueueAvailability::Disconnected;
            g.status_message = None;
            g.cached_snapshot = None;
            g.artwork_urls.clear();
            g.artwork_order.clear();
        }
        Ok(self.status())
    }

    /// Starts an interactive PKCE OAuth 2.0 login in the user's system browser using the
    /// official loopback redirect URI `http://127.0.0.1:43821/callback`.
    pub fn connect_pkce_blocking(&self, db: &Database) -> AppResult<SpotifyAuthStatus> {
        let client_id = {
            let mut g = self
                .state
                .lock()
                .map_err(|e| AppError::Internal(format!("Spotify lock poisoned: {e}")))?;
            let Some(cid) = g.client_id.clone().filter(|s| !s.is_empty()) else {
                return Err(AppError::Validation(
                    "Spotify sign-in is not configured in this build (no Spotify Client ID).".into(),
                ));
            };
            g.authenticating = true;
            g.availability = ExternalQueueAvailability::Authenticating;
            g.status_message = Some("Complete sign-in in your browser…".into());
            cid
        };

        self.auth_cancel.store(false, Ordering::Relaxed);

        let result = (|| -> AppResult<()> {
            let verifier = base64url_no_pad(&random_bytes(48)?);
            let challenge = base64url_no_pad(&sha256_bytes(verifier.as_bytes())?);
            let expected_state = base64url_no_pad(&random_bytes(16)?);

            let listener = TcpListener::bind(SPOTIFY_BIND_ADDR).map_err(|e| {
                AppError::WindowsApi(format!(
                    "Could not open OAuth callback port 43821 on 127.0.0.1: {e}"
                ))
            })?;
            listener
                .set_nonblocking(true)
                .map_err(|e| AppError::WindowsApi(format!("Loopback listener failed: {e}")))?;

            let auth_url = format!(
                "https://accounts.spotify.com/authorize?client_id={}&response_type=code&redirect_uri={}&code_challenge_method=S256&code_challenge={}&scope={}&state={}",
                percent_encode(&client_id),
                percent_encode(SPOTIFY_REDIRECT_URI),
                percent_encode(&challenge),
                percent_encode(SPOTIFY_SCOPE),
                percent_encode(&expected_state),
            );
            open_external_url(&auth_url)?;

            let deadline = Instant::now() + Duration::from_secs(180);
            let code = loop {
                if self.auth_cancel.load(Ordering::Relaxed) {
                    return Err(AppError::Validation("Spotify sign-in was cancelled".into()));
                }
                if Instant::now() > deadline {
                    return Err(AppError::WindowsApi("Spotify sign-in timed out after 3 minutes".into()));
                }
                match listener.accept() {
                    Ok((mut stream, _addr)) => {
                        let mut buf = [0u8; 4096];
                        let _ = stream.set_read_timeout(Some(Duration::from_secs(2)));
                        let n = stream.read(&mut buf).unwrap_or(0);
                        let req_str = String::from_utf8_lossy(&buf[..n]);
                        match evaluate_callback(&req_str, &expected_state) {
                            CallbackOutcome::Code(code) => {
                                send_callback_html(
                                    &mut stream,
                                    true,
                                    "Spotify connected to WinTheme Studio. You may close this tab.",
                                );
                                // The listener is dropped right after: a replayed callback
                                // can no longer reach the app.
                                break code;
                            }
                            CallbackOutcome::Denied(err_code) => {
                                send_callback_html(
                                    &mut stream,
                                    false,
                                    &format!("Spotify authorization declined: {err_code}"),
                                );
                                return Err(AppError::Validation(format!(
                                    "Spotify authorization failed: {err_code}"
                                )));
                            }
                            CallbackOutcome::StateMismatch => {
                                // Ignore forged/stale callbacks and keep waiting for the real
                                // one; only this attempt's `state` is accepted.
                                send_callback_html(
                                    &mut stream,
                                    false,
                                    "Security check failed (OAuth state mismatch).",
                                );
                            }
                            CallbackOutcome::MissingCode => {
                                send_callback_html(&mut stream, false, "Missing authorization code.");
                            }
                            CallbackOutcome::NotACallback => {
                                send_callback_html(&mut stream, false, "Not found.");
                            }
                        }
                    }
                    Err(e) if e.kind() == std::io::ErrorKind::WouldBlock => {
                        std::thread::sleep(Duration::from_millis(100));
                    }
                    Err(e) => {
                        return Err(AppError::WindowsApi(format!("OAuth listener error: {e}")));
                    }
                }
            };

            let body = form_encode(&[
                ("grant_type", "authorization_code"),
                ("code", &code),
                ("redirect_uri", SPOTIFY_REDIRECT_URI),
                ("client_id", &client_id),
                ("code_verifier", &verifier),
            ]);
            let resp = http_request(
                "POST",
                "https://accounts.spotify.com/api/token",
                &[("Content-Type", "application/x-www-form-urlencoded")],
                Some(body.as_bytes()),
                8000,
            )?;
            if resp.status != 200 {
                let msg = extract_spotify_error(&resp.body)
                    .unwrap_or_else(|| format!("Token exchange failed (HTTP {})", resp.status));
                return Err(AppError::WindowsApi(msg));
            }
            let parsed: Value = serde_json::from_slice(&resp.body)?;
            let access = parsed["access_token"]
                .as_str()
                .ok_or_else(|| AppError::WindowsApi("Spotify response missing access_token".into()))?
                .to_string();
            let refresh = parsed["refresh_token"]
                .as_str()
                .ok_or_else(|| AppError::WindowsApi("Spotify response missing refresh_token".into()))?
                .to_string();
            let expires_in = parsed["expires_in"].as_u64().unwrap_or(3600);
            let scope = parsed["scope"].as_str().unwrap_or(SPOTIFY_SCOPE).to_string();

            let account_name = fetch_spotify_display_name(&access);
            let tokens = StoredSpotifyTokens {
                access_token: access,
                refresh_token: refresh,
                expires_at_ms: unix_now_ms().saturating_add(expires_in * 1000),
                scope,
                account_name,
            };
            persist_tokens_dpapi(db, &tokens)?;

            if let Ok(mut g) = self.state.lock() {
                g.tokens = Some(tokens);
                g.authenticating = false;
                g.availability = ExternalQueueAvailability::Loading;
                g.status_message = None;
                g.last_fetch_ms = 0;
                g.rate_limited_until_ms = 0;
            }
            Ok(())
        })();

        if let Err(ref e) = result {
            if let Ok(mut g) = self.state.lock() {
                g.authenticating = false;
                if g.tokens.is_none() {
                    g.availability = ExternalQueueAvailability::Error;
                }
                g.status_message = Some(e.to_string());
            }
        }
        result?;
        Ok(self.status())
    }

    pub fn should_background_refresh(&self, gsmtc: &MediaSessionInfo, track_changed: bool) -> bool {
        let match_kind = self.match_gsmtc(gsmtc);
        if match_kind == ProviderMatch::None {
            return false;
        }
        let Ok(g) = self.state.lock() else {
            return false;
        };
        if g.tokens.is_none() || g.client_id.is_none() || g.authenticating || g.fetch_in_flight {
            return false;
        }
        let now = unix_now_ms();
        if now < g.rate_limited_until_ms {
            return false;
        }
        // Only match uncertain browser sessions on track change / explicit check when active.
        if match_kind == ProviderMatch::BrowserCandidate && !gsmtc.is_playing && !track_changed {
            return false;
        }
        let elapsed = now.saturating_sub(g.last_fetch_ms);
        if track_changed {
            return elapsed >= MIN_MANUAL_OR_EVENT_COOLDOWN_MS;
        }
        if !gsmtc.is_playing {
            return g.cached_snapshot.is_none() && elapsed >= AUTO_POLL_COOLDOWN_MS;
        }
        elapsed >= ACTIVE_PLAYING_TTL_MS
    }

    /// Refreshes the external queue using `GET /v1/me/player/queue`, handling token refresh,
    /// backoff, HTTP error states, and GSMTC reconciliation safely.
    pub fn refresh_queue_blocking(
        &self,
        db: &Database,
        gsmtc: &MediaSessionInfo,
        force: bool,
    ) -> AppResult<ExternalProviderSnapshot> {
        let match_kind = self.match_gsmtc(gsmtc);
        let now = unix_now_ms();

        let (client_id, mut tokens) = {
            let mut g = self
                .state
                .lock()
                .map_err(|e| AppError::Internal(format!("Spotify lock poisoned: {e}")))?;

            if match_kind == ProviderMatch::None && !force {
                return Ok(ExternalProviderSnapshot {
                    provider_id: SPOTIFY_PROVIDER_ID.into(),
                    provider_name: "Spotify".into(),
                    availability: ExternalQueueAvailability::NotApplicable,
                    ..ExternalProviderSnapshot::default()
                });
            }
            if g.authenticating {
                return Ok(ExternalProviderSnapshot {
                    provider_id: SPOTIFY_PROVIDER_ID.into(),
                    provider_name: "Spotify".into(),
                    availability: ExternalQueueAvailability::Authenticating,
                    status_message: g.status_message.clone(),
                    ..ExternalProviderSnapshot::default()
                });
            }
            let Some(cid) = g.client_id.clone() else {
                g.availability = ExternalQueueAvailability::Disconnected;
                return Ok(ExternalProviderSnapshot {
                    provider_id: SPOTIFY_PROVIDER_ID.into(),
                    provider_name: "Spotify".into(),
                    availability: ExternalQueueAvailability::Disconnected,
                    status_message: Some("Configure a Spotify Client ID to connect".into()),
                    ..ExternalProviderSnapshot::default()
                });
            };
            let Some(tok) = g.tokens.clone() else {
                g.availability = ExternalQueueAvailability::Disconnected;
                return Ok(ExternalProviderSnapshot {
                    provider_id: SPOTIFY_PROVIDER_ID.into(),
                    provider_name: "Spotify".into(),
                    availability: ExternalQueueAvailability::Disconnected,
                    status_message: Some("Sign in with Spotify to load Up Next".into()),
                    ..ExternalProviderSnapshot::default()
                });
            };

            if now < g.rate_limited_until_ms {
                let wait_s = (g.rate_limited_until_ms - now) / 1000 + 1;
                return Ok(ExternalProviderSnapshot {
                    provider_id: SPOTIFY_PROVIDER_ID.into(),
                    provider_name: "Spotify".into(),
                    availability: ExternalQueueAvailability::RateLimited,
                    status_message: Some(format!("Spotify rate limited — retrying in {wait_s}s")),
                    ..ExternalProviderSnapshot::default()
                });
            }

            if !force && now.saturating_sub(g.last_fetch_ms) < AUTO_POLL_COOLDOWN_MS {
                if let Some(ref snap) = g.cached_snapshot {
                    if snap.gsmtc_track_key == gsmtc.track_id {
                        return Ok(snap.clone());
                    }
                }
            }
            if g.fetch_in_flight {
                return Ok(g.cached_snapshot.clone().unwrap_or_else(|| ExternalProviderSnapshot {
                    provider_id: SPOTIFY_PROVIDER_ID.into(),
                    provider_name: "Spotify".into(),
                    availability: ExternalQueueAvailability::Loading,
                    ..ExternalProviderSnapshot::default()
                }));
            }

            g.fetch_in_flight = true;
            (cid, tok)
        };

        let fetch_res = (|| -> AppResult<ExternalProviderSnapshot> {
            // Proactively refresh access token 60s before expiry.
            if token_needs_refresh(tokens.expires_at_ms, unix_now_ms()) {
                tokens = self.refresh_tokens_serialized(&client_id, &tokens, db)?;
            }

            let mut resp = call_spotify_queue(&tokens.access_token)?;
            if resp.status == 401 {
                tokens = self.refresh_tokens_serialized(&client_id, &tokens, db)?;
                resp = call_spotify_queue(&tokens.access_token)?;
            }

            let finished_ms = unix_now_ms();
            match resp.status {
                200 => {
                    let parsed = parse_spotify_queue_json(&resp.body, finished_ms)?;
                    let (reconciled_current, reconciled_queue, mismatched) =
                        reconcile_queue_with_gsmtc(
                            parsed.currently_playing,
                            parsed.upcoming,
                            gsmtc,
                            match_kind,
                        );

                    if mismatched {
                        // Browser tab GSMTC does not match the Spotify user's active Spotify track.
                        return Ok(ExternalProviderSnapshot {
                            provider_id: SPOTIFY_PROVIDER_ID.into(),
                            provider_name: "Spotify".into(),
                            availability: ExternalQueueAvailability::NotApplicable,
                            synced_at_ms: finished_ms,
                            gsmtc_track_key: gsmtc.track_id.clone(),
                            status_message: Some(
                                "Active browser session does not match Spotify playback".into(),
                            ),
                            ..ExternalProviderSnapshot::default()
                        });
                    }

                    let mut artwork_urls = Vec::new();
                    for (k, url) in parsed.artwork_urls {
                        artwork_urls.push((k, url));
                    }
                    if let Ok(mut g) = self.state.lock() {
                        for (k, url) in artwork_urls {
                            remember_artwork_url(&mut g, k, url);
                        }
                    }

                    Ok(ExternalProviderSnapshot {
                        provider_id: SPOTIFY_PROVIDER_ID.into(),
                        provider_name: "Spotify".into(),
                        availability: ExternalQueueAvailability::Available,
                        currently_playing: reconciled_current,
                        upcoming: reconciled_queue,
                        status_message: None,
                        limitation_note: Some(
                            "Live queue from Spotify Web API (read-only: Spotify API does not allow removing or reordering queue items).".into(),
                        ),
                        synced_at_ms: finished_ms,
                        gsmtc_track_key: gsmtc.track_id.clone(),
                    })
                }
                204 | 404 => Ok(ExternalProviderSnapshot {
                    provider_id: SPOTIFY_PROVIDER_ID.into(),
                    provider_name: "Spotify".into(),
                    availability: ExternalQueueAvailability::NoActiveDevice,
                    status_message: Some(
                        "No active Spotify Connect device returned by Web API.".into(),
                    ),
                    limitation_note: Some(
                        "Start or resume playback on an active Spotify device so Spotify Web API can report Up Next.".into(),
                    ),
                    synced_at_ms: finished_ms,
                    gsmtc_track_key: gsmtc.track_id.clone(),
                    ..ExternalProviderSnapshot::default()
                }),
                403 => {
                    let detail = extract_spotify_error(&resp.body);
                    let is_premium_err = detail
                        .as_deref()
                        .map(|d| d.to_ascii_lowercase().contains("premium"))
                        .unwrap_or(true);
                    Ok(ExternalProviderSnapshot {
                        provider_id: SPOTIFY_PROVIDER_ID.into(),
                        provider_name: "Spotify".into(),
                        availability: if is_premium_err {
                            ExternalQueueAvailability::PremiumRequired
                        } else {
                            ExternalQueueAvailability::Error
                        },
                        status_message: detail.or_else(|| {
                            Some("Spotify Premium & user-read-playback-state scope are required for /v1/me/player/queue.".into())
                        }),
                        limitation_note: Some(
                            "Spotify Web API restricts queue retrieval to Spotify Premium accounts with user-read-playback-state permission.".into(),
                        ),
                        synced_at_ms: finished_ms,
                        gsmtc_track_key: gsmtc.track_id.clone(),
                        ..ExternalProviderSnapshot::default()
                    })
                }
                429 => {
                    let wait_s = resp.retry_after_secs.unwrap_or(30).clamp(5, 300);
                    if let Ok(mut g) = self.state.lock() {
                        g.rate_limited_until_ms = finished_ms.saturating_add(wait_s * 1000);
                    }
                    Ok(ExternalProviderSnapshot {
                        provider_id: SPOTIFY_PROVIDER_ID.into(),
                        provider_name: "Spotify".into(),
                        availability: ExternalQueueAvailability::RateLimited,
                        status_message: Some(format!("Spotify rate limit hit; pausing {wait_s}s")),
                        synced_at_ms: finished_ms,
                        gsmtc_track_key: gsmtc.track_id.clone(),
                        ..ExternalProviderSnapshot::default()
                    })
                }
                other => {
                    let msg = extract_spotify_error(&resp.body)
                        .unwrap_or_else(|| format!("Spotify queue unavailable (HTTP {other})"));
                    Ok(ExternalProviderSnapshot {
                        provider_id: SPOTIFY_PROVIDER_ID.into(),
                        provider_name: "Spotify".into(),
                        availability: ExternalQueueAvailability::Error,
                        status_message: Some(msg),
                        synced_at_ms: finished_ms,
                        gsmtc_track_key: gsmtc.track_id.clone(),
                        ..ExternalProviderSnapshot::default()
                    })
                }
            }
        })();

        let mut g = self
            .state
            .lock()
            .map_err(|e| AppError::Internal(format!("Spotify lock poisoned: {e}")))?;
        g.fetch_in_flight = false;
        g.last_fetch_ms = unix_now_ms();

        match fetch_res {
            Ok(snap) => {
                g.availability = snap.availability;
                g.status_message = snap.status_message.clone();
                if snap.availability == ExternalQueueAvailability::Available {
                    g.cached_snapshot = Some(snap.clone());
                } else if snap.availability != ExternalQueueAvailability::RateLimited {
                    g.cached_snapshot = None;
                }
                Ok(snap)
            }
            Err(err) => {
                let err_str = err.to_string();
                if err_str.contains("invalid_grant") || err_str.contains("revoked") {
                    g.tokens = None;
                    let _ = db.clear_spotify_secret_blob();
                    g.availability = ExternalQueueAvailability::Disconnected;
                } else {
                    g.availability = ExternalQueueAvailability::Error;
                }
                g.status_message = Some(err_str.clone());
                g.cached_snapshot = None;
                Err(err)
            }
        }
    }
}

impl SpotifyQueueProvider {
    /// Refreshes under `refresh_lock`. If another caller already rotated the tokens while we
    /// waited, their fresh token is reused instead of spending the (possibly rotated-away)
    /// refresh token a second time.
    fn refresh_tokens_serialized(
        &self,
        client_id: &str,
        seen: &StoredSpotifyTokens,
        db: &Database,
    ) -> AppResult<StoredSpotifyTokens> {
        let _guard = self
            .refresh_lock
            .lock()
            .map_err(|e| AppError::Internal(format!("Spotify refresh lock poisoned: {e}")))?;
        let current = self
            .state
            .lock()
            .ok()
            .and_then(|g| g.tokens.clone())
            .ok_or_else(|| AppError::Validation("Spotify is not connected".into()))?;
        if current.access_token != seen.access_token
            && !token_needs_refresh(current.expires_at_ms, unix_now_ms())
        {
            return Ok(current);
        }
        let fresh = refresh_access_token(client_id, &current, db)?;
        if let Ok(mut g) = self.state.lock() {
            g.tokens = Some(fresh.clone());
        }
        Ok(fresh)
    }

    /// Non-secret summary used by the playlist importer to decide whether to ask for sign-in.
    pub fn access_summary(&self) -> SpotifyAccessSummary {
        let Ok(g) = self.state.lock() else {
            return SpotifyAccessSummary::default();
        };
        SpotifyAccessSummary {
            client_configured: g.client_id.is_some(),
            connected: g.tokens.is_some(),
            has_playlist_scope: g
                .tokens
                .as_ref()
                .map(|t| t.scope.split_whitespace().any(|s| s == SPOTIFY_PLAYLIST_SCOPE))
                .unwrap_or(false),
            authenticating: g.authenticating,
        }
    }

    /// Returns a valid access token for Web API calls made from Rust (playlist import). The token
    /// never crosses IPC. `force_refresh` is used after a 401. An `invalid_grant` refresh failure
    /// means the user revoked access: credentials are wiped and `Ok(None)` is returned.
    pub fn access_token_blocking(&self, db: &Database, force_refresh: bool) -> AppResult<Option<String>> {
        let (client_id, tokens) = {
            let g = self
                .state
                .lock()
                .map_err(|e| AppError::Internal(format!("Spotify lock poisoned: {e}")))?;
            match (g.client_id.clone(), g.tokens.clone()) {
                (Some(c), Some(t)) => (c, t),
                _ => return Ok(None),
            }
        };
        if !force_refresh && !token_needs_refresh(tokens.expires_at_ms, unix_now_ms()) {
            return Ok(Some(tokens.access_token));
        }
        match self.refresh_tokens_serialized(&client_id, &tokens, db) {
            Ok(fresh) => Ok(Some(fresh.access_token)),
            Err(err) => {
                let msg = err.to_string();
                if msg.contains("invalid_grant") || msg.contains("revoked") {
                    let _ = db.clear_spotify_secret_blob();
                    if let Ok(mut g) = self.state.lock() {
                        g.tokens = None;
                        g.availability = ExternalQueueAvailability::Disconnected;
                        g.status_message = Some("Spotify access expired — sign in again".into());
                        g.cached_snapshot = None;
                    }
                    return Ok(None);
                }
                Err(err)
            }
        }
    }
}

impl ExternalQueueProvider for SpotifyQueueProvider {
    fn id(&self) -> &'static str {
        SPOTIFY_PROVIDER_ID
    }

    fn display_name(&self) -> &'static str {
        "Spotify"
    }

    fn match_gsmtc(&self, gsmtc: &MediaSessionInfo) -> ProviderMatch {
        if !gsmtc.has_session {
            return ProviderMatch::None;
        }
        let app = gsmtc.source_app_name.to_ascii_lowercase();
        let aumid = gsmtc.source_app_id.to_ascii_lowercase();
        if app == "spotify" || aumid.contains("spotify") {
            return ProviderMatch::Explicit;
        }
        let is_browser = matches!(
            gsmtc.source_app_name.as_str(),
            "Google Chrome" | "Microsoft Edge" | "Brave" | "Firefox" | "Opera" | "Vivaldi" | "Arc"
        );
        if is_browser {
            if let Some(ref ctx) = gsmtc.browser_context {
                let host = ctx.host.to_ascii_lowercase();
                if host.contains("spotify.com") {
                    return ProviderMatch::Explicit;
                }
                if !host.is_empty() {
                    return ProviderMatch::None;
                }
            }
            return ProviderMatch::BrowserCandidate;
        }
        ProviderMatch::None
    }

    fn cached_snapshot(&self, gsmtc: &MediaSessionInfo) -> Option<ExternalProviderSnapshot> {
        let match_kind = self.match_gsmtc(gsmtc);
        if match_kind == ProviderMatch::None {
            return None;
        }
        let g = self.state.lock().ok()?;
        if g.authenticating {
            return Some(ExternalProviderSnapshot {
                provider_id: SPOTIFY_PROVIDER_ID.into(),
                provider_name: "Spotify".into(),
                availability: ExternalQueueAvailability::Authenticating,
                status_message: g.status_message.clone(),
                ..ExternalProviderSnapshot::default()
            });
        }
        if g.tokens.is_none() || g.client_id.is_none() {
            if match_kind == ProviderMatch::Explicit {
                return Some(ExternalProviderSnapshot {
                    provider_id: SPOTIFY_PROVIDER_ID.into(),
                    provider_name: "Spotify".into(),
                    availability: ExternalQueueAvailability::Disconnected,
                    status_message: Some("Connect Spotify to view your Up Next queue".into()),
                    ..ExternalProviderSnapshot::default()
                });
            }
            return None;
        }
        if let Some(ref snap) = g.cached_snapshot {
            let (cur, queue, mismatched) = reconcile_queue_with_gsmtc(
                snap.currently_playing.clone(),
                snap.upcoming.clone(),
                gsmtc,
                match_kind,
            );
            if mismatched {
                return None;
            }
            let mut out = snap.clone();
            out.currently_playing = cur;
            out.upcoming = queue;
            return Some(out);
        }
        if match_kind == ProviderMatch::Explicit || g.availability != ExternalQueueAvailability::NotApplicable {
            return Some(ExternalProviderSnapshot {
                provider_id: SPOTIFY_PROVIDER_ID.into(),
                provider_name: "Spotify".into(),
                availability: g.availability,
                status_message: g.status_message.clone(),
                ..ExternalProviderSnapshot::default()
            });
        }
        None
    }

    fn status(&self) -> SpotifyAuthStatus {
        let g = match self.state.lock() {
            Ok(guard) => guard,
            Err(_) => {
                return SpotifyAuthStatus {
                    redirect_uri: SPOTIFY_REDIRECT_URI.into(),
                    ..SpotifyAuthStatus::default()
                };
            }
        };
        let preview = g.client_id.as_ref().map(|cid| {
            if cid.len() > 8 {
                format!("{}…{}", &cid[..4], &cid[cid.len() - 4..])
            } else {
                cid.clone()
            }
        });
        let connected = g.tokens.is_some();
        let has_scope = |wanted: &str| {
            g.tokens
                .as_ref()
                .map(|t| t.scope.split_whitespace().any(|s| s == wanted))
                .unwrap_or(false)
        };
        let has_playback_scope = has_scope(SPOTIFY_PLAYBACK_SCOPE);
        let has_playlist_scope = has_scope(SPOTIFY_PLAYLIST_SCOPE);
        let client_id_source = match (&g.client_id, g.client_id_is_user) {
            (None, _) => "none",
            (Some(_), true) => "user",
            (Some(_), false) => "built_in",
        };
        SpotifyAuthStatus {
            configured_client_id: g.client_id.as_ref().map(|s| !s.is_empty()).unwrap_or(false),
            client_id_preview: preview,
            connected,
            account_name: g.tokens.as_ref().and_then(|t| t.account_name.clone()),
            has_playback_scope,
            has_playlist_scope,
            client_id_source: client_id_source.into(),
            availability: if g.authenticating {
                ExternalQueueAvailability::Authenticating
            } else if !connected {
                ExternalQueueAvailability::Disconnected
            } else {
                g.availability
            },
            status_message: g.status_message.clone(),
            redirect_uri: SPOTIFY_REDIRECT_URI.into(),
        }
    }

    fn resolve_artwork(&self, artwork_key: &str) -> Option<String> {
        if !artwork_key.starts_with("spq:") {
            return None;
        }
        if let Some(cached) = get_cached_artwork(artwork_key) {
            return cached;
        }
        let url = self
            .state
            .lock()
            .ok()
            .and_then(|g| g.artwork_urls.get(artwork_key).cloned())?;
        if !is_allowed_spotify_cdn(&url) {
            return None;
        }
        let resp = http_request("GET", &url, &[], None, 4000).ok()?;
        if resp.status != 200 || resp.body.is_empty() {
            return None;
        }
        let mime = if resp.body.starts_with(&[0x89, b'P', b'N', b'G']) {
            "image/png"
        } else {
            "image/jpeg"
        };
        let data_url = format!("data:{mime};base64,{}", base64_encode(&resp.body));
        cache_artwork(artwork_key, Some(data_url.clone()));
        Some(data_url)
    }
}

impl SpotifyQueueProvider {
    /// Full-size cover of the track the connected account is playing, when it is `title`.
    pub fn current_cover_url(&self, title: &str) -> Option<String> {
        let state = self.state.lock().ok()?;
        let current = state.cached_snapshot.as_ref()?.currently_playing.as_ref()?;
        if normalize_cmp(&current.title) != normalize_cmp(title) {
            return None;
        }
        let id = current.artwork_key.as_deref()?.strip_prefix("spq:")?;
        state.artwork_urls.get(&format!("spq-hi:{id}")).cloned()
    }
}

fn persist_tokens_dpapi(db: &Database, tokens: &StoredSpotifyTokens) -> AppResult<()> {
    let raw = serde_json::to_vec(tokens)?;
    let encrypted = dpapi_encrypt(&raw)?;
    db.save_spotify_secret_blob(&encrypted)
}

fn refresh_access_token(
    client_id: &str,
    prev: &StoredSpotifyTokens,
    db: &Database,
) -> AppResult<StoredSpotifyTokens> {
    let body = form_encode(&[
        ("grant_type", "refresh_token"),
        ("refresh_token", &prev.refresh_token),
        ("client_id", client_id),
    ]);
    let resp = http_request(
        "POST",
        "https://accounts.spotify.com/api/token",
        &[("Content-Type", "application/x-www-form-urlencoded")],
        Some(body.as_bytes()),
        8000,
    )?;
    if resp.status != 200 {
        let err = extract_spotify_error(&resp.body)
            .unwrap_or_else(|| format!("Spotify token refresh failed (HTTP {})", resp.status));
        return Err(AppError::WindowsApi(err));
    }
    let updated = apply_refresh_response(prev, &resp.body, unix_now_ms())?;
    persist_tokens_dpapi(db, &updated)?;
    Ok(updated)
}

/// Applies a refresh-token grant response. Spotify may rotate the refresh token: a new one
/// replaces the old; when omitted, the previous refresh token stays valid and is kept.
fn apply_refresh_response(
    prev: &StoredSpotifyTokens,
    body: &[u8],
    now_ms: u64,
) -> AppResult<StoredSpotifyTokens> {
    let parsed: Value = serde_json::from_slice(body)?;
    let access_token = parsed["access_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::WindowsApi("Refresh response missing access_token".into()))?
        .to_string();
    let refresh_token = parsed["refresh_token"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| prev.refresh_token.clone());
    let expires_in = parsed["expires_in"].as_u64().unwrap_or(3600);
    let scope = parsed["scope"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| prev.scope.clone());
    Ok(StoredSpotifyTokens {
        access_token,
        refresh_token,
        expires_at_ms: now_ms.saturating_add(expires_in * 1000),
        scope,
        account_name: prev.account_name.clone(),
    })
}

fn call_spotify_queue(access_token: &str) -> AppResult<crate::platform::winhttp::HttpResponse> {
    let auth = format!("Bearer {access_token}");
    http_request(
        "GET",
        "https://api.spotify.com/v1/me/player/queue",
        &[("Authorization", &auth), ("Accept", "application/json")],
        None,
        6000,
    )
}

fn fetch_spotify_display_name(access_token: &str) -> Option<String> {
    let auth = format!("Bearer {access_token}");
    let resp = http_request(
        "GET",
        "https://api.spotify.com/v1/me",
        &[("Authorization", &auth), ("Accept", "application/json")],
        None,
        4000,
    )
    .ok()?;
    if resp.status != 200 {
        return None;
    }
    let v: Value = serde_json::from_slice(&resp.body).ok()?;
    v["display_name"]
        .as_str()
        .or_else(|| v["id"].as_str())
        .map(str::to_string)
}

fn remember_artwork_url(state: &mut SpotifyState, key: String, url: String) {
    if !is_allowed_spotify_cdn(&url) {
        return;
    }
    if state.artwork_urls.contains_key(&key) {
        return;
    }
    state.artwork_urls.insert(key.clone(), url);
    state.artwork_order.push_back(key);
    while state.artwork_order.len() > MAX_ARTWORK_URL_CACHE {
        if let Some(old) = state.artwork_order.pop_front() {
            state.artwork_urls.remove(&old);
        }
    }
}

fn is_allowed_spotify_cdn(url: &str) -> bool {
    if !url.starts_with("https://") {
        return false;
    }
    let rest = &url["https://".len()..];
    let host = rest.split('/').next().unwrap_or("");
    host.ends_with(".scdn.co")
        || host == "scdn.co"
        || host.ends_with(".spotifycdn.com")
        || host == "spotifycdn.com"
}

pub struct ParsedSpotifyQueue {
    pub currently_playing: Option<QueueTrack>,
    pub upcoming: Vec<QueueTrack>,
    pub artwork_urls: Vec<(String, String)>,
}

pub fn parse_spotify_queue_json(body: &[u8], synced_at_ms: u64) -> AppResult<ParsedSpotifyQueue> {
    let v: Value = serde_json::from_slice(body)?;
    let mut artwork_urls = Vec::new();

    let currently_playing = parse_spotify_item(&v["currently_playing"], 0, synced_at_ms, &mut artwork_urls);
    let mut upcoming = Vec::new();
    if let Some(arr) = v["queue"].as_array() {
        for (idx, item) in arr.iter().take(MAX_SPOTIFY_UPCOMING).enumerate() {
            if let Some(t) = parse_spotify_item(item, idx + 1, synced_at_ms, &mut artwork_urls) {
                upcoming.push(t);
            }
        }
    }

    Ok(ParsedSpotifyQueue {
        currently_playing,
        upcoming,
        artwork_urls,
    })
}

fn parse_spotify_item(
    item: &Value,
    idx: usize,
    now_ms: u64,
    artwork_urls: &mut Vec<(String, String)>,
) -> Option<QueueTrack> {
    if item.is_null() {
        return None;
    }
    let title = item["name"].as_str()?.trim().to_string();
    if title.is_empty() {
        return None;
    }
    let raw_id = item["id"].as_str().unwrap_or("unknown");
    let uri = item["uri"].as_str().unwrap_or(raw_id);
    let item_type = item["type"].as_str().unwrap_or("track");

    let artist = if item_type == "episode" {
        item["show"]["publisher"]
            .as_str()
            .or_else(|| item["show"]["name"].as_str())
            .unwrap_or("Spotify Podcast")
            .to_string()
    } else {
        item["artists"]
            .as_array()
            .map(|arr| {
                arr.iter()
                    .filter_map(|a| a["name"].as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            })
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Spotify".into())
    };

    let album = if item_type == "episode" {
        item["show"]["name"].as_str().unwrap_or("").to_string()
    } else {
        item["album"]["name"].as_str().unwrap_or("").to_string()
    };

    let duration_seconds = item["duration_ms"].as_f64().unwrap_or(0.0) / 1000.0;
    let images = if item_type == "episode" {
        item["images"].as_array().or_else(|| item["show"]["images"].as_array())
    } else {
        item["album"]["images"].as_array()
    };

    let art_url = images.and_then(|imgs| {
        imgs.iter()
            .filter_map(|img| {
                let u = img["url"].as_str()?;
                let w = img["width"].as_u64().unwrap_or(300);
                Some((u, w))
            })
            .min_by_key(|(_, w)| w.abs_diff(300))
            .map(|(u, _)| u.to_string())
    });

    // The track on screen also needs its full-size cover (`current_cover_url`).
    if idx == 0 {
        let largest = images.and_then(|imgs| {
            imgs.iter()
                .filter_map(|img| Some((img["url"].as_str()?, img["width"].as_u64().unwrap_or(0))))
                .max_by_key(|(_, w)| *w)
        });
        if let Some((url, _)) = largest {
            artwork_urls.push((format!("spq-hi:{raw_id}"), url.to_string()));
        }
    }

    let artwork_key = art_url.map(|url| {
        let key = format!("spq:{raw_id}");
        artwork_urls.push((key.clone(), url));
        key
    });

    let track_id = if idx == 0 {
        format!("spq-cur:{uri}")
    } else {
        format!("spq-q:{idx}:{uri}")
    };

    Some(QueueTrack {
        id: track_id,
        title,
        artist,
        album,
        duration_seconds,
        source_kind: QueueSourceKind::Streaming,
        source_label: "Spotify".into(),
        file_path: None,
        artwork_key,
        available: true,
        added_at_ms: now_ms,
        played_at_ms: None,
    })
}

fn normalize_cmp(input: &str) -> String {
    input
        .chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .flat_map(|c| c.to_lowercase())
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn titles_reconcile(spotify_title: &str, gsmtc_title: &str) -> bool {
    let a = normalize_cmp(spotify_title);
    let b = normalize_cmp(gsmtc_title);
    if a.is_empty() || b.is_empty() {
        return false;
    }
    a == b || a.contains(&b) || b.contains(&a)
}

/// Reconciles Spotify's API queue with Windows GSMTC's active track.
/// - For ambiguous browser tabs (`BrowserCandidate`), rejects if active tracks diverge completely.
/// - Handles transient 1-track skip lag when GSMTC already shows Spotify's `queue[0]` by stripping
///   the newly active track from the head of upcoming `queue` so it isn't duplicated under Up Next.
pub fn reconcile_queue_with_gsmtc(
    sp_current: Option<QueueTrack>,
    mut sp_queue: Vec<QueueTrack>,
    gsmtc: &MediaSessionInfo,
    match_kind: ProviderMatch,
) -> (Option<QueueTrack>, Vec<QueueTrack>, bool) {
    let gsmtc_title = gsmtc.title.trim();
    if gsmtc_title.is_empty() {
        return (sp_current, sp_queue, false);
    }

    let cur_matches = sp_current
        .as_ref()
        .map(|c| titles_reconcile(&c.title, gsmtc_title))
        .unwrap_or(false);

    if cur_matches {
        return (sp_current, sp_queue, false);
    }

    // Check if user skipped ahead to queue[0] faster than Spotify's queue endpoint updated.
    if let Some(first_up) = sp_queue.first() {
        if titles_reconcile(&first_up.title, gsmtc_title) {
            let promoted = sp_queue.remove(0);
            return (Some(promoted), sp_queue, false);
        }
    }

    if match_kind == ProviderMatch::BrowserCandidate {
        return (None, Vec::new(), true);
    }

    (sp_current, sp_queue, false)
}

fn extract_spotify_error(body: &[u8]) -> Option<String> {
    let v: Value = serde_json::from_slice(body).ok()?;
    v["error"]["message"]
        .as_str()
        .or_else(|| v["error_description"].as_str())
        .or_else(|| v["error"].as_str())
        .map(str::to_string)
}

fn extract_callback_query(req: &str) -> Option<(Option<String>, Option<String>, Option<String>)> {
    let first_line = req.lines().next()?;
    let target = first_line.split_whitespace().nth(1)?;
    let (_, query) = target.split_once('?')?;
    let mut code = None;
    let mut state = None;
    let mut error = None;
    for pair in query.split('&') {
        let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
        let decoded = percent_decode(v);
        match k {
            "code" => code = Some(decoded),
            "state" => state = Some(decoded),
            "error" => error = Some(decoded),
            _ => {}
        }
    }
    Some((code, state, error))
}

fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let Ok(hex) = std::str::from_utf8(&bytes[i + 1..i + 3]) {
                if let Ok(val) = u8::from_str_radix(hex, 16) {
                    out.push(val);
                    i += 3;
                    continue;
                }
            }
        } else if bytes[i] == b'+' {
            out.push(b' ');
            i += 1;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).to_string()
}

fn send_callback_html(stream: &mut std::net::TcpStream, ok: bool, message: &str) {
    let safe_msg = message
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    let title = if ok {
        "Spotify Connected"
    } else {
        "Spotify Authorization Failed"
    };
    let html = format!(
        "<!doctype html><html><head><meta charset='utf-8'><title>{title}</title><style>body{{background:#090b10;color:#eef2f7;font-family:system-ui,sans-serif;display:grid;place-items:center;height:100vh;margin:0}}.card{{background:rgba(255,255,255,.06);border:1px solid rgba(255,255,255,.15);border-radius:18px;padding:28px 34px;max-width:420px;text-align:center}}h2{{margin:0 0 8px;color:{accent}}}p{{margin:0;opacity:.82;line-height:1.45}}</style></head><body><div class='card'><h2>{title}</h2><p>{safe_msg}</p></div></body></html>",
        accent = if ok { "#1DB954" } else { "#fb7185" }
    );
    let resp = format!(
        "HTTP/1.1 {} OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        if ok { "200" } else { "400" },
        html.len(),
        html
    );
    let _ = stream.write_all(resp.as_bytes());
    let _ = stream.flush();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_spotify_queue_tracks_and_episodes_and_resolves_artwork_keys() {
        let json = br#"{
            "currently_playing": {
                "id": "track0",
                "uri": "spotify:track:track0",
                "type": "track",
                "name": "Ac Mong Dep",
                "duration_ms": 301000,
                "artists": [{"name": "Dat G"}],
                "album": {
                    "name": "Chapter 3",
                    "images": [
                        {"url": "https://i.scdn.co/image/large640", "width": 640},
                        {"url": "https://i.scdn.co/image/mid300", "width": 300}
                    ]
                }
            },
            "queue": [
                {
                    "id": "track1",
                    "uri": "spotify:track:track1",
                    "type": "track",
                    "name": "Midnight Glass",
                    "duration_ms": 215500,
                    "artists": [{"name": "A1"}, {"name": "A2"}],
                    "album": {
                        "name": "Night",
                        "images": [{"url": "https://i.scdn.co/image/next300", "width": 300}]
                    }
                },
                {
                    "id": "ep1",
                    "uri": "spotify:episode:ep1",
                    "type": "episode",
                    "name": "Tech Briefing",
                    "duration_ms": 600000,
                    "show": {
                        "name": "Daily Show",
                        "publisher": "Studio Net",
                        "images": [{"url": "https://i.scdn.co/image/ep300", "width": 300}]
                    }
                }
            ]
        }"#;

        let parsed = parse_spotify_queue_json(json, 1234).expect("valid spotify json");
        let cur = parsed.currently_playing.expect("currently_playing");
        assert_eq!(cur.title, "Ac Mong Dep");
        assert_eq!(cur.artist, "Dat G");
        assert_eq!(cur.album, "Chapter 3");
        assert!((cur.duration_seconds - 301.0).abs() < 0.01);
        assert_eq!(cur.artwork_key.as_deref(), Some("spq:track0"));

        assert_eq!(parsed.upcoming.len(), 2);
        assert_eq!(parsed.upcoming[0].artist, "A1, A2");
        assert_eq!(parsed.upcoming[1].artist, "Studio Net");
        assert_eq!(parsed.upcoming[1].album, "Daily Show");
        assert_eq!(parsed.upcoming[0].source_label, "Spotify");
        assert!(parsed
            .artwork_urls
            .iter()
            .any(|(k, u)| k == "spq:track0" && u == "https://i.scdn.co/image/mid300"));
    }

    #[test]
    fn reconciles_skip_lag_and_rejects_mismatched_browser_tabs() {
        let sp_cur = QueueTrack {
            title: "Song A".into(),
            ..QueueTrack::default()
        };
        let sp_q = vec![
            QueueTrack {
                title: "Song B".into(),
                ..QueueTrack::default()
            },
            QueueTrack {
                title: "Song C".into(),
                ..QueueTrack::default()
            },
        ];

        // GSMTC already skipped to Song B while Spotify API still reported Song A briefly:
        let gsmtc_b = MediaSessionInfo {
            has_session: true,
            source_app_name: "Brave".into(),
            title: "Song B".into(),
            ..MediaSessionInfo::default()
        };
        let (promoted, rest, mismatch) = reconcile_queue_with_gsmtc(
            Some(sp_cur.clone()),
            sp_q.clone(),
            &gsmtc_b,
            ProviderMatch::BrowserCandidate,
        );
        assert!(!mismatch);
        assert_eq!(promoted.unwrap().title, "Song B");
        assert_eq!(rest.len(), 1);
        assert_eq!(rest[0].title, "Song C");

        // Browser switched to a completely unrelated YouTube video -> reject stale Spotify queue
        let gsmtc_yt = MediaSessionInfo {
            has_session: true,
            source_app_name: "Brave".into(),
            title: "Coding Livestream 2026".into(),
            ..MediaSessionInfo::default()
        };
        let (_c, q_empty, rejected) = reconcile_queue_with_gsmtc(
            Some(sp_cur),
            sp_q,
            &gsmtc_yt,
            ProviderMatch::BrowserCandidate,
        );
        assert!(rejected);
        assert!(q_empty.is_empty());
    }

    fn callback(path_and_query: &str) -> String {
        format!("GET {path_and_query} HTTP/1.1\r\nHost: 127.0.0.1:43821\r\n\r\n")
    }

    #[test]
    fn oauth_callback_validation_covers_success_denial_and_forgery() {
        let st = "expected_state_abc";
        assert_eq!(
            evaluate_callback(&callback("/callback?code=AQB%2Bcode&state=expected_state_abc"), st),
            CallbackOutcome::Code("AQB+code".into())
        );
        assert_eq!(
            evaluate_callback(&callback("/callback?error=access_denied&state=expected_state_abc"), st),
            CallbackOutcome::Denied("access_denied".into())
        );
        // Wrong or missing state: rejected even when a code is present (CSRF / injected code).
        assert_eq!(
            evaluate_callback(&callback("/callback?code=x&state=attacker"), st),
            CallbackOutcome::StateMismatch
        );
        assert_eq!(evaluate_callback(&callback("/callback?code=x"), st), CallbackOutcome::StateMismatch);
        // A forged "denied" without our state must not abort the real sign-in.
        assert_eq!(
            evaluate_callback(&callback("/callback?error=access_denied&state=nope"), st),
            CallbackOutcome::StateMismatch
        );
        assert_eq!(
            evaluate_callback(&callback("/callback?state=expected_state_abc"), st),
            CallbackOutcome::MissingCode
        );
        assert_eq!(evaluate_callback(&callback("/favicon.ico"), st), CallbackOutcome::NotACallback);
        assert_eq!(evaluate_callback("garbage", st), CallbackOutcome::NotACallback);
        assert_eq!(evaluate_callback(&callback("/callback"), st), CallbackOutcome::MissingCode);
    }

    #[test]
    fn token_expiry_margin() {
        assert!(token_needs_refresh(1_000_000, 1_000_000));
        assert!(token_needs_refresh(1_050_000, 1_000_000), "inside the 60 s margin");
        assert!(!token_needs_refresh(1_070_000, 1_000_000));
    }

    #[test]
    fn refresh_handles_rotation_and_omitted_refresh_tokens() {
        let prev = StoredSpotifyTokens {
            access_token: "old_access".into(),
            refresh_token: "old_refresh".into(),
            expires_at_ms: 0,
            scope: SPOTIFY_SCOPE.into(),
            account_name: Some("Me".into()),
        };
        let rotated = apply_refresh_response(
            &prev,
            br#"{"access_token":"new_access","refresh_token":"new_refresh","expires_in":3600,"scope":"user-read-playback-state"}"#,
            1_000,
        )
        .unwrap();
        assert_eq!(rotated.refresh_token, "new_refresh");
        assert_eq!(rotated.expires_at_ms, 3_601_000);
        assert_eq!(rotated.scope, "user-read-playback-state");
        assert_eq!(rotated.account_name.as_deref(), Some("Me"));

        let kept = apply_refresh_response(&prev, br#"{"access_token":"a2","expires_in":60}"#, 0).unwrap();
        assert_eq!(kept.refresh_token, "old_refresh");
        assert_eq!(kept.scope, SPOTIFY_SCOPE);
        assert!(apply_refresh_response(&prev, br#"{"error":"invalid_grant"}"#, 0).is_err());
    }

    #[test]
    fn restart_restores_connection_and_disconnect_wipes_credentials() {
        let db = Database::open_in_memory().unwrap();
        db.save_spotify_client_id(Some("0123456789abcdef0123456789abcdef")).unwrap();
        let tokens = StoredSpotifyTokens {
            access_token: "A".into(),
            refresh_token: "R".into(),
            expires_at_ms: u64::MAX / 2,
            scope: SPOTIFY_SCOPE.into(),
            account_name: None,
        };
        persist_tokens_dpapi(&db, &tokens).unwrap();

        // "Restart": a fresh provider loaded from the same database is still connected.
        let provider = SpotifyQueueProvider::load_from_db(&db);
        let summary = provider.access_summary();
        assert!(summary.connected && summary.has_playlist_scope && summary.client_configured);
        assert_eq!(provider.access_token_blocking(&db, false).unwrap().as_deref(), Some("A"));
        assert_eq!(provider.status().client_id_source, "user");

        provider.disconnect(&db).unwrap();
        assert!(db.get_spotify_secret_blob().unwrap().is_none());
        assert!(!provider.access_summary().connected);
        assert_eq!(provider.access_token_blocking(&db, false).unwrap(), None);
        assert!(!SpotifyQueueProvider::load_from_db(&db).access_summary().connected);
    }

    #[test]
    fn changing_client_id_drops_tokens_issued_for_the_old_one() {
        let db = Database::open_in_memory().unwrap();
        db.save_spotify_client_id(Some("0123456789abcdef0123456789abcdef")).unwrap();
        persist_tokens_dpapi(
            &db,
            &StoredSpotifyTokens {
                access_token: "A".into(),
                refresh_token: "R".into(),
                expires_at_ms: u64::MAX / 2,
                scope: SPOTIFY_SCOPE.into(),
                account_name: None,
            },
        )
        .unwrap();
        let provider = SpotifyQueueProvider::load_from_db(&db);
        provider
            .set_client_id(&db, "fedcba9876543210fedcba9876543210".into())
            .unwrap();
        assert!(!provider.access_summary().connected);
        assert!(db.get_spotify_secret_blob().unwrap().is_none());
    }

    #[test]
    fn public_spotify_status_never_contains_secret_tokens() {
        let db = Database::open_in_memory().unwrap();
        db.save_spotify_client_id(Some("0123456789abcdef0123456789abcdef")).unwrap();
        let secret = serde_json::to_vec(&StoredSpotifyTokens {
            access_token: "ACCESS_SECRET_XYZ".into(),
            refresh_token: "REFRESH_SECRET_ABC".into(),
            expires_at_ms: 9_999_999_999_999,
            scope: SPOTIFY_SCOPE.into(),
            account_name: Some("Tester".into()),
        })
        .unwrap();
        db.save_spotify_secret_blob(&dpapi_encrypt(&secret).unwrap()).unwrap();

        let provider = SpotifyQueueProvider::load_from_db(&db);
        let status = provider.status();
        let serialized = serde_json::to_string(&status).unwrap();
        assert!(status.connected);
        assert!(status.has_playback_scope);
        assert_eq!(status.account_name.as_deref(), Some("Tester"));
        assert!(!serialized.contains("ACCESS_SECRET_XYZ"));
        assert!(!serialized.contains("REFRESH_SECRET_ABC"));
    }
}
