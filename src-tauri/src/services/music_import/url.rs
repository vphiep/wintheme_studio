//! Minimal, strict URL parsing for user-supplied links and provider API URLs.
//!
//! Deliberately conservative: only http(s), no userinfo, no non-default ports, ASCII hostnames.
//! User input is parsed and *re-built* from validated parts; raw input is never fetched.

use super::error::{ImportError, ImportErrorCode, ImportResult};

pub const MAX_INPUT_LEN: usize = 2048;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedUrl {
    pub https: bool,
    /// Lower-cased host without a trailing dot.
    pub host: String,
    /// Raw path starting with `/`.
    pub path: String,
    /// Percent-decoded query pairs in order.
    pub query: Vec<(String, String)>,
}

impl ParsedUrl {
    pub fn query_value(&self, key: &str) -> Option<&str> {
        self.query
            .iter()
            .find(|(k, _)| k == key)
            .map(|(_, v)| v.as_str())
    }

    /// Non-empty, percent-decoded path segments.
    pub fn segments(&self) -> Vec<String> {
        self.path
            .split('/')
            .filter(|s| !s.is_empty())
            .map(percent_decode)
            .collect()
    }

    pub fn host_is(&self, candidates: &[&str]) -> bool {
        candidates.iter().any(|h| self.host == *h)
    }
}

fn invalid(msg: &str) -> ImportError {
    ImportError::new(ImportErrorCode::InvalidUrl, msg)
}

/// Link-looking tokens of pasted text ("Listen: https://… 🎧"), in order.
pub fn link_tokens(input: &str) -> impl Iterator<Item = &str> {
    input
        .split(|c: char| c.is_whitespace() || c == '<' || c == '>' || c == '"')
        .map(|token| token.trim_matches(|c: char| matches!(c, '(' | ')' | '[' | ']' | ',' | ';' | '\'')))
        .filter(|token| {
            let lower = token.to_ascii_lowercase();
            lower.starts_with("https://") || lower.starts_with("http://") || lower.starts_with("spotify:")
        })
}

/// Picks the first link-looking token from pasted text or a QR payload.
pub fn extract_candidate(input: &str) -> Option<String> {
    let trimmed = input.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Some(token) = link_tokens(trimmed).next() {
        return Some(token.to_string());
    }
    // Scheme-less links such as `open.spotify.com/playlist/…`.
    let first = trimmed.split_whitespace().next()?;
    let host_part = first.split('/').next().unwrap_or("");
    if host_part.contains('.') && first.contains('/') {
        return Some(first.to_string());
    }
    None
}

/// Parses an absolute http(s) URL. A missing scheme is treated as https.
pub fn parse_url(input: &str) -> ImportResult<ParsedUrl> {
    let input = input.trim();
    if input.is_empty() {
        return Err(invalid("Paste a playlist link"));
    }
    if input.len() > MAX_INPUT_LEN {
        return Err(invalid("This link is too long"));
    }
    if input.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(invalid("Links can't contain spaces or control characters"));
    }
    let lower = input.to_ascii_lowercase();
    let (https, rest) = if lower.starts_with("https://") {
        (true, &input[8..])
    } else if lower.starts_with("http://") {
        (false, &input[7..])
    } else if lower.contains("://") {
        return Err(invalid("Only web links (https://…) are supported"));
    } else {
        (true, input)
    };

    let authority_end = rest
        .find(|c| c == '/' || c == '?' || c == '#')
        .unwrap_or(rest.len());
    let authority = &rest[..authority_end];
    let remainder = &rest[authority_end..];
    if authority.contains('@') {
        return Err(invalid("Links with embedded credentials are not allowed"));
    }
    let (host_raw, port) = match authority.rsplit_once(':') {
        Some((h, p)) => (h, Some(p)),
        None => (authority, None),
    };
    if let Some(p) = port {
        let expected = if https { "443" } else { "80" };
        if p != expected {
            return Err(invalid("Links with custom ports are not supported"));
        }
    }
    let host = host_raw.trim_end_matches('.').to_ascii_lowercase();
    if host.is_empty()
        || host.len() > 253
        || !host.contains('.')
        || !host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
        || host.starts_with('.')
        || host.contains("..")
    {
        return Err(invalid("This link has an invalid host name"));
    }

    let without_fragment = remainder.split('#').next().unwrap_or("");
    let (path_raw, query_raw) = match without_fragment.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (without_fragment, None),
    };
    let path = if path_raw.is_empty() { "/".to_string() } else { path_raw.to_string() };
    let query = query_raw
        .map(|q| {
            q.split('&')
                .filter(|p| !p.is_empty())
                .map(|pair| {
                    let (k, v) = pair.split_once('=').unwrap_or((pair, ""));
                    (percent_decode(k), percent_decode(v))
                })
                .collect()
        })
        .unwrap_or_default();

    Ok(ParsedUrl {
        https,
        host,
        path,
        query,
    })
}

pub fn percent_decode(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        match bytes[i] {
            b'%' if i + 2 < bytes.len() => {
                let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
                match hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                    Some(v) => {
                        out.push(v);
                        i += 3;
                    }
                    None => {
                        out.push(b'%');
                        i += 1;
                    }
                }
            }
            b'+' => {
                out.push(b' ');
                i += 1;
            }
            b => {
                out.push(b);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Validates an outbound API URL against an exact-host allowlist: https only, no userinfo,
/// default port only. Used for every request and every redirect hop.
pub fn validate_api_url(url: &str, allowed_hosts: &[&str]) -> ImportResult<ParsedUrl> {
    if !url.starts_with("https://") {
        return Err(ImportError::new(
            ImportErrorCode::Blocked,
            "Blocked a non-HTTPS provider request",
        ));
    }
    let parsed = parse_url(url).map_err(|_| {
        ImportError::new(ImportErrorCode::Blocked, "Blocked a malformed provider request")
    })?;
    if !parsed.host_is(allowed_hosts) {
        return Err(ImportError::new(
            ImportErrorCode::Blocked,
            format!("Blocked a request to an unapproved host ({})", parsed.host),
        ));
    }
    Ok(parsed)
}

/// Host + path only, for logs and error messages (drops query strings that may hold API keys).
pub fn loggable_url(url: &str) -> String {
    let no_query = url.split(['?', '#']).next().unwrap_or("");
    no_query.trim_start_matches("https://").to_string()
}

/// True when an artwork URL is https and served from one of the provider CDN host suffixes.
pub fn is_allowed_cdn(url: &str, suffixes: &[&str]) -> bool {
    let Ok(parsed) = parse_url(url) else {
        return false;
    };
    if !parsed.https || !url.starts_with("https://") {
        return false;
    }
    suffixes.iter().any(|s| {
        parsed.host == *s
            || (parsed.host.ends_with(s) && parsed.host[..parsed.host.len() - s.len()].ends_with('.'))
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_and_normalises_hosts_queries_and_paths() {
        let p = parse_url("HTTPS://WWW.YouTube.com/playlist?list=PL123&si=a%20b#frag").unwrap();
        assert!(p.https);
        assert_eq!(p.host, "www.youtube.com");
        assert_eq!(p.path, "/playlist");
        assert_eq!(p.query_value("list"), Some("PL123"));
        assert_eq!(p.query_value("si"), Some("a b"));

        let schemeless = parse_url("open.spotify.com/playlist/abc").unwrap();
        assert_eq!(schemeless.host, "open.spotify.com");
        assert_eq!(schemeless.segments(), vec!["playlist", "abc"]);
    }

    #[test]
    fn rejects_unsafe_or_malformed_urls() {
        for bad in [
            "",
            "javascript:alert(1)",
            "file:///C:/Windows/win.ini",
            "ftp://example.com/x",
            "https://user:pass@www.youtube.com/playlist?list=PL1",
            "https://www.youtube.com:8443/playlist?list=PL1",
            "https://exa mple.com/",
            "https://localhost/",
            "https://bad_host.com/",
            "https://a..b.com/",
        ] {
            assert!(parse_url(bad).is_err(), "should reject {bad:?}");
        }
        let long = format!("https://www.youtube.com/playlist?list={}", "a".repeat(MAX_INPUT_LEN));
        assert!(parse_url(&long).is_err());
    }

    #[test]
    fn extracts_link_from_pasted_text() {
        assert_eq!(
            extract_candidate("Listen 🎧 https://soundcloud.com/a/sets/b now").as_deref(),
            Some("https://soundcloud.com/a/sets/b")
        );
        assert_eq!(
            extract_candidate("spotify:playlist:37i9dQZF1DXcBWIGoYBM5M").as_deref(),
            Some("spotify:playlist:37i9dQZF1DXcBWIGoYBM5M")
        );
        assert_eq!(
            extract_candidate("(https://youtu.be/abc?list=PL1)").as_deref(),
            Some("https://youtu.be/abc?list=PL1")
        );
        assert_eq!(
            extract_candidate("open.spotify.com/playlist/x").as_deref(),
            Some("open.spotify.com/playlist/x")
        );
        assert_eq!(extract_candidate("hello world"), None);
    }

    #[test]
    fn api_allowlist_blocks_other_hosts_lookalikes_and_http() {
        let allowed = ["api.spotify.com"];
        assert!(validate_api_url("https://api.spotify.com/v1/playlists/x", &allowed).is_ok());
        for bad in [
            "http://api.spotify.com/v1/x",
            "https://api.spotify.com.evil.net/v1/x",
            "https://evilapi.spotify.com/v1/x",
            "https://169.254.169.254/latest/meta-data",
            "https://api.spotify.com@evil.net/",
        ] {
            let err = validate_api_url(bad, &allowed).unwrap_err();
            assert_eq!(err.code, ImportErrorCode::Blocked, "{bad}");
        }
    }

    #[test]
    fn cdn_check_requires_label_boundary() {
        let sfx = ["scdn.co", "spotifycdn.com"];
        assert!(is_allowed_cdn("https://i.scdn.co/image/ab67", &sfx));
        assert!(is_allowed_cdn("https://image-cdn-ak.spotifycdn.com/image/x", &sfx));
        assert!(!is_allowed_cdn("https://evilscdn.co/image/x", &sfx));
        assert!(!is_allowed_cdn("http://i.scdn.co/image/x", &sfx));
    }

    #[test]
    fn loggable_url_drops_query_with_secrets() {
        assert_eq!(
            loggable_url("https://www.googleapis.com/youtube/v3/playlists?id=1&key=SECRET"),
            "www.googleapis.com/youtube/v3/playlists"
        );
    }
}
