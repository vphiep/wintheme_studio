//! Official Spotify Web API External Queue Provider (`GET /v1/me/player/queue`).
//!
//! Security & Policy Design:
//! - Uses OAuth 2.0 Authorization Code with PKCE (`S256`) and loopback redirect `http://127.0.0.1:43821/callback`.
//! - No embedded `client_secret`, no cookies, no private/undocumented endpoints.
//! - Minimum scope `user-read-playback-state`.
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
pub const SPOTIFY_SCOPE: &str = "user-read-playback-state";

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
}

impl SpotifyQueueProvider {
    pub fn load_from_db(db: &Database) -> Self {
        let client_id = db.get_spotify_client_id().ok().flatten();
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
                tokens,
                availability,
                ..SpotifyState::default()
            })),
            auth_cancel: Arc::new(AtomicBool::new(false)),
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
            g.client_id = val.map(str::to_string);
            if g.client_id.is_none() {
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
                    "Enter your Spotify App Client ID first before connecting.".into(),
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
                        let query = extract_callback_query(&req_str);
                        if let Some((code_opt, state_opt, err_opt)) = query {
                            if let Some(err_code) = err_opt {
                                send_callback_html(
                                    &mut stream,
                                    false,
                                    &format!("Spotify authorization declined: {err_code}"),
                                );
                                return Err(AppError::Validation(format!(
                                    "Spotify authorization failed: {err_code}"
                                )));
                            }
                            if state_opt.as_deref() != Some(expected_state.as_str()) {
                                send_callback_html(
                                    &mut stream,
                                    false,
                                    "Security check failed (OAuth state mismatch).",
                                );
                                return Err(AppError::Validation(
                                    "Spotify OAuth state validation failed".into(),
                                ));
                            }
                            if let Some(code) = code_opt {
                                send_callback_html(
                                    &mut stream,
                                    true,
                                    "Spotify connected to WinTheme Studio. You may close this tab.",
                                );
                                break code;
                            }
                        }
                        send_callback_html(&mut stream, false, "Missing authorization code.");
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
            if unix_now_ms().saturating_add(60_000) >= tokens.expires_at_ms {
                tokens = refresh_access_token(&client_id, &tokens, db)?;
                if let Ok(mut g) = self.state.lock() {
                    g.tokens = Some(tokens.clone());
                }
            }

            let mut resp = call_spotify_queue(&tokens.access_token)?;
            if resp.status == 401 {
                tokens = refresh_access_token(&client_id, &tokens, db)?;
                if let Ok(mut g) = self.state.lock() {
                    g.tokens = Some(tokens.clone());
                }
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
        let has_playback_scope = g
            .tokens
            .as_ref()
            .map(|t| t.scope.split_whitespace().any(|s| s == SPOTIFY_SCOPE))
            .unwrap_or(false);
        SpotifyAuthStatus {
            configured_client_id: g.client_id.as_ref().map(|s| !s.is_empty()).unwrap_or(false),
            client_id_preview: preview,
            connected,
            account_name: g.tokens.as_ref().and_then(|t| t.account_name.clone()),
            has_playback_scope,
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
    let parsed: Value = serde_json::from_slice(&resp.body)?;
    let access_token = parsed["access_token"]
        .as_str()
        .ok_or_else(|| AppError::WindowsApi("Refresh response missing access_token".into()))?
        .to_string();
    let refresh_token = parsed["refresh_token"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| prev.refresh_token.clone());
    let expires_in = parsed["expires_in"].as_u64().unwrap_or(3600);
    let scope = parsed["scope"]
        .as_str()
        .map(str::to_string)
        .unwrap_or_else(|| prev.scope.clone());

    let updated = StoredSpotifyTokens {
        access_token,
        refresh_token,
        expires_at_ms: unix_now_ms().saturating_add(expires_in * 1000),
        scope,
        account_name: prev.account_name.clone(),
    };
    persist_tokens_dpapi(db, &updated)?;
    Ok(updated)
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
