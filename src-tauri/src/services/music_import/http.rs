//! Guarded HTTP layer for provider APIs: exact-host allowlists (every hop), manual redirect
//! validation, request pacing, retries with exponential backoff, `Retry-After` handling and
//! cooperative cancellation. Transport and sleeping are injectable for deterministic tests.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::platform::winhttp::{http_request_ex, HttpOptions, HttpResponse};

use super::error::{ImportError, ImportErrorCode, ImportResult};
use super::url::{loggable_url, validate_api_url};

#[derive(Debug, Clone, Default)]
pub struct CancelToken(Arc<AtomicBool>);

impl CancelToken {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn cancel(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn is_cancelled(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }

    pub fn check(&self) -> ImportResult<()> {
        if self.is_cancelled() {
            Err(ImportError::cancelled())
        } else {
            Ok(())
        }
    }
}

#[derive(Debug, Clone)]
pub struct HttpRequest {
    pub method: &'static str,
    pub url: String,
    pub headers: Vec<(String, String)>,
    pub body: Option<Vec<u8>>,
}

impl HttpRequest {
    pub fn get(url: impl Into<String>) -> Self {
        Self {
            method: "GET",
            url: url.into(),
            headers: vec![("Accept".into(), "application/json".into())],
            body: None,
        }
    }

    pub fn header(mut self, name: &str, value: impl Into<String>) -> Self {
        self.headers.push((name.into(), value.into()));
        self
    }
}

/// Sends one request without following redirects.
pub trait HttpTransport: Send + Sync {
    fn send(&self, request: &HttpRequest, timeout_ms: i32) -> Result<HttpResponse, String>;
}

pub struct WinHttpTransport;

impl HttpTransport for WinHttpTransport {
    fn send(&self, request: &HttpRequest, timeout_ms: i32) -> Result<HttpResponse, String> {
        let headers: Vec<(&str, &str)> = request
            .headers
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        http_request_ex(
            request.method,
            &request.url,
            &headers,
            request.body.as_deref(),
            HttpOptions {
                timeout_ms,
                follow_redirects: false,
            },
        )
        // WinHTTP errors carry no URL; keep only the error text.
        .map_err(|e| e.to_string())
    }
}

pub trait Sleeper: Send + Sync {
    /// Sleeps up to `duration`, returning `Cancelled` early if the token fires.
    fn sleep(&self, duration: Duration, cancel: &CancelToken) -> ImportResult<()>;
}

pub struct ThreadSleeper;

impl Sleeper for ThreadSleeper {
    fn sleep(&self, duration: Duration, cancel: &CancelToken) -> ImportResult<()> {
        let deadline = Instant::now() + duration;
        loop {
            cancel.check()?;
            let now = Instant::now();
            if now >= deadline {
                return Ok(());
            }
            std::thread::sleep((deadline - now).min(Duration::from_millis(50)));
        }
    }
}

#[derive(Debug, Clone)]
pub struct RetryPolicy {
    /// Total attempts for transient failures (network, 408, 5xx, short 429).
    pub max_attempts: u32,
    pub base_backoff_ms: u64,
    pub max_backoff_ms: u64,
    /// A `Retry-After` longer than this fails fast with `RateLimited` instead of blocking.
    pub max_retry_after_secs: u64,
    /// Minimum spacing between consecutive requests (client-side rate limiting).
    pub min_interval_ms: u64,
    pub timeout_ms: i32,
    pub max_redirects: u32,
    pub jitter: bool,
}

impl Default for RetryPolicy {
    fn default() -> Self {
        Self {
            max_attempts: 4,
            base_backoff_ms: 500,
            max_backoff_ms: 8_000,
            max_retry_after_secs: 20,
            min_interval_ms: 120,
            timeout_ms: 15_000,
            max_redirects: 3,
            jitter: true,
        }
    }
}

pub struct ApiClient {
    transport: Arc<dyn HttpTransport>,
    sleeper: Arc<dyn Sleeper>,
    policy: RetryPolicy,
    last_request: Mutex<Option<Instant>>,
}

impl ApiClient {
    pub fn new(transport: Arc<dyn HttpTransport>, sleeper: Arc<dyn Sleeper>, policy: RetryPolicy) -> Self {
        Self {
            transport,
            sleeper,
            policy,
            last_request: Mutex::new(None),
        }
    }

    pub fn production() -> Self {
        Self::new(Arc::new(WinHttpTransport), Arc::new(ThreadSleeper), RetryPolicy::default())
    }

    fn backoff(&self, attempt: u32) -> Duration {
        let exp = self
            .policy
            .base_backoff_ms
            .saturating_mul(1u64 << attempt.min(10))
            .min(self.policy.max_backoff_ms);
        let jitter = if self.policy.jitter {
            let nanos = std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .map(|d| d.subsec_nanos() as u64)
                .unwrap_or(0);
            nanos % (self.policy.base_backoff_ms / 2 + 1)
        } else {
            0
        };
        Duration::from_millis(exp + jitter)
    }

    fn pace(&self, cancel: &CancelToken) -> ImportResult<()> {
        if self.policy.min_interval_ms == 0 {
            return Ok(());
        }
        let wait = {
            let g = self.last_request.lock().ok();
            g.and_then(|g| *g).and_then(|last| {
                Duration::from_millis(self.policy.min_interval_ms).checked_sub(last.elapsed())
            })
        };
        if let Some(w) = wait {
            self.sleeper.sleep(w, cancel)?;
        }
        if let Ok(mut g) = self.last_request.lock() {
            *g = Some(Instant::now());
        }
        Ok(())
    }

    /// Executes `request`, validating the host of the request and of every redirect hop
    /// against `allowed_hosts`. Returns the final non-redirect response (any status) or an error
    /// for network failure, exhausted rate limiting, cancellation or a blocked host.
    pub fn execute(
        &self,
        mut request: HttpRequest,
        allowed_hosts: &[&str],
        cancel: &CancelToken,
    ) -> ImportResult<HttpResponse> {
        validate_api_url(&request.url, allowed_hosts)?;
        let mut attempt: u32 = 0;
        let mut redirects: u32 = 0;
        loop {
            cancel.check()?;
            self.pace(cancel)?;
            let result = self.transport.send(&request, self.policy.timeout_ms);
            cancel.check()?;
            match result {
                Err(err) => {
                    attempt += 1;
                    if attempt >= self.policy.max_attempts {
                        tracing::warn!(
                            "music import: network failure for {}: {err}",
                            loggable_url(&request.url)
                        );
                        return Err(ImportError::new(
                            ImportErrorCode::Network,
                            "Couldn't reach the provider. Check your internet connection and try again.",
                        ));
                    }
                    self.sleeper.sleep(self.backoff(attempt - 1), cancel)?;
                }
                Ok(resp) if (300..400).contains(&resp.status) && resp.status != 304 => {
                    redirects += 1;
                    if redirects > self.policy.max_redirects || request.method != "GET" {
                        return Err(ImportError::new(
                            ImportErrorCode::Blocked,
                            "The provider redirected too many times",
                        ));
                    }
                    let Some(location) = resp.location.as_deref().map(str::trim).filter(|l| !l.is_empty())
                    else {
                        return Err(ImportError::new(
                            ImportErrorCode::Provider,
                            "The provider sent a redirect without a target",
                        ));
                    };
                    let next = if location.starts_with('/') && !location.starts_with("//") {
                        let current = validate_api_url(&request.url, allowed_hosts)?;
                        format!("https://{}{}", current.host, location)
                    } else {
                        location.to_string()
                    };
                    validate_api_url(&next, allowed_hosts)?;
                    request.url = next;
                }
                Ok(resp) if resp.status == 429 => {
                    attempt += 1;
                    let retry_after = resp.retry_after_secs;
                    let too_long = retry_after
                        .map(|s| s > self.policy.max_retry_after_secs)
                        .unwrap_or(false);
                    if too_long || attempt >= self.policy.max_attempts {
                        return Err(ImportError::rate_limited(retry_after));
                    }
                    let wait = retry_after
                        .map(Duration::from_secs)
                        .unwrap_or_else(|| self.backoff(attempt - 1));
                    self.sleeper.sleep(wait, cancel)?;
                }
                Ok(resp) if resp.status == 408 || (500..600).contains(&resp.status) => {
                    attempt += 1;
                    if attempt >= self.policy.max_attempts {
                        return Ok(resp);
                    }
                    self.sleeper.sleep(self.backoff(attempt - 1), cancel)?;
                }
                Ok(resp) => return Ok(resp),
            }
        }
    }
}

#[cfg(test)]
pub mod testing {
    //! Scripted transport + recording sleeper used by provider tests.
    use super::*;
    use std::collections::VecDeque;

    pub enum Scripted {
        Response(HttpResponse),
        NetworkError,
    }

    pub fn json(status: u16, body: &str) -> Scripted {
        Scripted::Response(HttpResponse {
            status,
            retry_after_secs: None,
            location: None,
            body: body.as_bytes().to_vec(),
        })
    }

    pub fn with_retry_after(status: u16, secs: u64) -> Scripted {
        Scripted::Response(HttpResponse {
            status,
            retry_after_secs: Some(secs),
            location: None,
            body: Vec::new(),
        })
    }

    pub fn redirect(location: &str) -> Scripted {
        Scripted::Response(HttpResponse {
            status: 302,
            retry_after_secs: None,
            location: Some(location.into()),
            body: Vec::new(),
        })
    }

    /// Matches requests by URL substring, in order; each rule is consumed once.
    #[derive(Default)]
    pub struct MockTransport {
        pub rules: Mutex<VecDeque<(String, Scripted)>>,
        pub seen: Mutex<Vec<HttpRequest>>,
        /// Cancels this token after N requests (simulates the user pressing Cancel).
        pub cancel_after: Mutex<Option<(usize, CancelToken)>>,
    }

    impl MockTransport {
        pub fn new(rules: Vec<(&str, Scripted)>) -> Arc<Self> {
            Arc::new(Self {
                rules: Mutex::new(rules.into_iter().map(|(k, v)| (k.to_string(), v)).collect()),
                ..Self::default()
            })
        }

        pub fn urls(&self) -> Vec<String> {
            self.seen.lock().unwrap().iter().map(|r| r.url.clone()).collect()
        }
    }

    impl HttpTransport for MockTransport {
        fn send(&self, request: &HttpRequest, _timeout_ms: i32) -> Result<HttpResponse, String> {
            let count = {
                let mut seen = self.seen.lock().unwrap();
                seen.push(request.clone());
                seen.len()
            };
            if let Some((n, token)) = self.cancel_after.lock().unwrap().as_ref() {
                if count >= *n {
                    token.cancel();
                }
            }
            let mut rules = self.rules.lock().unwrap();
            let idx = rules
                .iter()
                .position(|(needle, _)| request.url.contains(needle.as_str()))
                .unwrap_or_else(|| panic!("unexpected request: {}", request.url));
            match rules.remove(idx).unwrap().1 {
                Scripted::Response(r) => Ok(r),
                Scripted::NetworkError => Err("connection reset".into()),
            }
        }
    }

    #[derive(Default)]
    pub struct RecordingSleeper {
        pub slept: Mutex<Vec<Duration>>,
    }

    impl Sleeper for RecordingSleeper {
        fn sleep(&self, duration: Duration, cancel: &CancelToken) -> ImportResult<()> {
            cancel.check()?;
            self.slept.lock().unwrap().push(duration);
            Ok(())
        }
    }

    pub fn test_policy() -> RetryPolicy {
        RetryPolicy {
            min_interval_ms: 0,
            jitter: false,
            ..RetryPolicy::default()
        }
    }

    pub fn client(transport: Arc<MockTransport>) -> (ApiClient, Arc<RecordingSleeper>) {
        let sleeper = Arc::new(RecordingSleeper::default());
        (ApiClient::new(transport, sleeper.clone(), test_policy()), sleeper)
    }
}

#[cfg(test)]
mod tests {
    use super::testing::*;
    use super::*;

    const HOSTS: &[&str] = &["api.soundcloud.com"];

    #[test]
    fn retries_server_errors_with_exponential_backoff() {
        let t = MockTransport::new(vec![
            ("/a", json(503, "")),
            ("/a", Scripted::NetworkError),
            ("/a", json(200, "{}")),
        ]);
        let (c, sleeper) = client(t.clone());
        let resp = c
            .execute(HttpRequest::get("https://api.soundcloud.com/a"), HOSTS, &CancelToken::new())
            .unwrap();
        assert_eq!(resp.status, 200);
        assert_eq!(
            *sleeper.slept.lock().unwrap(),
            vec![Duration::from_millis(500), Duration::from_millis(1000)]
        );
    }

    #[test]
    fn honours_short_retry_after_and_fails_fast_on_long_ones() {
        let t = MockTransport::new(vec![("/a", with_retry_after(429, 2)), ("/a", json(200, "{}"))]);
        let (c, sleeper) = client(t);
        c.execute(HttpRequest::get("https://api.soundcloud.com/a"), HOSTS, &CancelToken::new())
            .unwrap();
        assert_eq!(*sleeper.slept.lock().unwrap(), vec![Duration::from_secs(2)]);

        let t = MockTransport::new(vec![("/a", with_retry_after(429, 3600))]);
        let (c, _) = client(t);
        let err = c
            .execute(HttpRequest::get("https://api.soundcloud.com/a"), HOSTS, &CancelToken::new())
            .unwrap_err();
        assert_eq!(err.code, ImportErrorCode::RateLimited);
        assert_eq!(err.retry_after_secs, Some(3600));
    }

    #[test]
    fn network_failure_after_all_attempts_is_reported_without_url() {
        let t = MockTransport::new((0..4).map(|_| ("/a", Scripted::NetworkError)).collect());
        let (c, _) = client(t.clone());
        let err = c
            .execute(
                HttpRequest::get("https://api.soundcloud.com/a?key=SECRET"),
                HOSTS,
                &CancelToken::new(),
            )
            .unwrap_err();
        assert_eq!(err.code, ImportErrorCode::Network);
        assert!(!err.message.contains("SECRET"));
        assert_eq!(t.urls().len(), 4);
    }

    #[test]
    fn follows_allowlisted_redirects_and_blocks_others() {
        let t = MockTransport::new(vec![
            ("/resolve", redirect("https://api.soundcloud.com/playlists/1")),
            ("/playlists/1", json(200, "{}")),
        ]);
        let (c, _) = client(t.clone());
        c.execute(
            HttpRequest::get("https://api.soundcloud.com/resolve?url=x"),
            HOSTS,
            &CancelToken::new(),
        )
        .unwrap();
        assert_eq!(t.urls()[1], "https://api.soundcloud.com/playlists/1");

        for target in [
            "https://evil.example.com/steal",
            "http://api.soundcloud.com/playlists/1",
            "https://127.0.0.1/admin",
            "//evil.example.com/x",
        ] {
            let t = MockTransport::new(vec![("/resolve", redirect(target))]);
            let (c, _) = client(t.clone());
            let err = c
                .execute(
                    HttpRequest::get("https://api.soundcloud.com/resolve?url=x"),
                    HOSTS,
                    &CancelToken::new(),
                )
                .unwrap_err();
            assert_eq!(err.code, ImportErrorCode::Blocked, "{target}");
            assert_eq!(t.urls().len(), 1, "must not contact {target}");
        }
    }

    #[test]
    fn relative_redirects_stay_on_the_same_host() {
        let t = MockTransport::new(vec![
            ("/resolve", redirect("/playlists/7")),
            ("/playlists/7", json(200, "{}")),
        ]);
        let (c, _) = client(t.clone());
        c.execute(
            HttpRequest::get("https://api.soundcloud.com/resolve?url=x"),
            HOSTS,
            &CancelToken::new(),
        )
        .unwrap();
        assert_eq!(t.urls()[1], "https://api.soundcloud.com/playlists/7");
    }

    #[test]
    fn cancelled_token_stops_before_sending() {
        let t = MockTransport::new(vec![]);
        let (c, _) = client(t.clone());
        let token = CancelToken::new();
        token.cancel();
        let err = c
            .execute(HttpRequest::get("https://api.soundcloud.com/a"), HOSTS, &token)
            .unwrap_err();
        assert_eq!(err.code, ImportErrorCode::Cancelled);
        assert!(t.urls().is_empty());
    }
}
