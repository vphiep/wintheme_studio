//! Native Windows HTTPS client (WinHTTP), OS credential encryption (DPAPI),
//! and CNG SHA-256 / CSPRNG helpers — zero extra crate dependencies.

use crate::errors::{AppError, AppResult};

const MAX_RESPONSE_BYTES: usize = 2 * 1024 * 1024;

#[derive(Debug, Clone)]
pub struct HttpResponse {
    pub status: u16,
    pub retry_after_secs: Option<u64>,
    /// `Location` header, captured only when automatic redirects are disabled.
    pub location: Option<String>,
    pub body: Vec<u8>,
}

/// Per-request transport options.
#[derive(Debug, Clone, Copy)]
pub struct HttpOptions {
    pub timeout_ms: i32,
    /// When `false`, 3xx responses are returned as-is (with `location`) so the caller can
    /// validate the redirect target before following it (SSRF / open-redirect protection).
    pub follow_redirects: bool,
}

pub fn base64_encode(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(((input.len() + 2) / 3) * 4);
    for chunk in input.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let triple = (b0 << 16) | (b1 << 8) | b2;
        out.push(TABLE[((triple >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((triple >> 12) & 0x3F) as usize] as char);
        out.push(if chunk.len() > 1 {
            TABLE[((triple >> 6) & 0x3F) as usize] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[(triple & 0x3F) as usize] as char
        } else {
            '='
        });
    }
    out
}

pub fn base64_decode(input: &str) -> AppResult<Vec<u8>> {
    fn val(b: u8) -> Option<u32> {
        match b {
            b'A'..=b'Z' => Some((b - b'A') as u32),
            b'a'..=b'z' => Some((b - b'a' + 26) as u32),
            b'0'..=b'9' => Some((b - b'0' + 52) as u32),
            b'+' | b'-' => Some(62),
            b'/' | b'_' => Some(63),
            _ => None,
        }
    }
    let clean: Vec<u8> = input
        .bytes()
        .filter(|b| !b.is_ascii_whitespace() && *b != b'=')
        .collect();
    let mut out = Vec::with_capacity((clean.len() * 3) / 4);
    let mut idx = 0;
    while idx < clean.len() {
        let a = val(clean[idx]).ok_or_else(|| AppError::Validation("Invalid base64 byte".into()))?;
        let b = clean
            .get(idx + 1)
            .copied()
            .and_then(val)
            .ok_or_else(|| AppError::Validation("Truncated base64 block".into()))?;
        out.push(((a << 2) | (b >> 4)) as u8);
        if let Some(c_byte) = clean.get(idx + 2).copied() {
            let c = val(c_byte).ok_or_else(|| AppError::Validation("Invalid base64 byte".into()))?;
            out.push((((b & 0x0F) << 4) | (c >> 2)) as u8);
            if let Some(d_byte) = clean.get(idx + 3).copied() {
                let d = val(d_byte)
                    .ok_or_else(|| AppError::Validation("Invalid base64 byte".into()))?;
                out.push((((c & 0x03) << 6) | d) as u8);
            }
        }
        idx += 4;
    }
    Ok(out)
}

pub fn base64url_no_pad(input: &[u8]) -> String {
    base64_encode(input)
        .replace('+', "-")
        .replace('/', "_")
        .trim_end_matches('=')
        .to_string()
}

pub fn percent_encode(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for b in input.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                out.push(b as char);
            }
            _ => {
                out.push('%');
                out.push(char::from_digit((b >> 4) as u32, 16).unwrap_or('0').to_ascii_uppercase());
                out.push(char::from_digit((b & 0x0F) as u32, 16).unwrap_or('0').to_ascii_uppercase());
            }
        }
    }
    out
}

pub fn form_encode(pairs: &[(&str, &str)]) -> String {
    pairs
        .iter()
        .map(|(k, v)| format!("{}={}", percent_encode(k), percent_encode(v)))
        .collect::<Vec<_>>()
        .join("&")
}

#[cfg(target_os = "windows")]
pub fn random_bytes(len: usize) -> AppResult<Vec<u8>> {
    use windows::Win32::Security::Cryptography::{BCryptGenRandom, BCRYPT_USE_SYSTEM_PREFERRED_RNG};
    let mut buf = vec![0u8; len];
    unsafe {
        BCryptGenRandom(None, &mut buf, BCRYPT_USE_SYSTEM_PREFERRED_RNG)
            .ok()
            .map_err(|e| AppError::WindowsApi(format!("BCryptGenRandom failed: {e}")))?;
    }
    Ok(buf)
}

#[cfg(not(target_os = "windows"))]
pub fn random_bytes(len: usize) -> AppResult<Vec<u8>> {
    Ok(vec![0u8; len])
}

#[cfg(target_os = "windows")]
pub fn sha256_bytes(data: &[u8]) -> AppResult<[u8; 32]> {
    use windows::Win32::Security::Cryptography::{
        BCryptCloseAlgorithmProvider, BCryptCreateHash, BCryptDestroyHash, BCryptFinishHash,
        BCryptHashData, BCryptOpenAlgorithmProvider, BCRYPT_ALG_HANDLE, BCRYPT_HASH_HANDLE,
        BCRYPT_SHA256_ALGORITHM,
    };

    unsafe {
        let mut alg = BCRYPT_ALG_HANDLE::default();
        BCryptOpenAlgorithmProvider(&mut alg, BCRYPT_SHA256_ALGORITHM, None, Default::default())
            .ok()
            .map_err(|e| AppError::WindowsApi(format!("BCryptOpenAlgorithmProvider failed: {e}")))?;

        let res = (|| -> AppResult<[u8; 32]> {
            let mut hash = BCRYPT_HASH_HANDLE::default();
            BCryptCreateHash(alg, &mut hash, None, None, 0)
                .ok()
                .map_err(|e| AppError::WindowsApi(format!("BCryptCreateHash failed: {e}")))?;

            let inner = (|| -> AppResult<[u8; 32]> {
                BCryptHashData(hash, data, 0)
                    .ok()
                    .map_err(|e| AppError::WindowsApi(format!("BCryptHashData failed: {e}")))?;
                let mut digest = [0u8; 32];
                BCryptFinishHash(hash, &mut digest, 0)
                    .ok()
                    .map_err(|e| AppError::WindowsApi(format!("BCryptFinishHash failed: {e}")))?;
                Ok(digest)
            })();

            let _ = BCryptDestroyHash(hash);
            inner
        })();

        let _ = BCryptCloseAlgorithmProvider(alg, 0);
        res
    }
}

#[cfg(not(target_os = "windows"))]
pub fn sha256_bytes(_data: &[u8]) -> AppResult<[u8; 32]> {
    Err(AppError::WindowsApi("SHA-256 CNG only supported on Windows".into()))
}

#[cfg(target_os = "windows")]
pub fn dpapi_encrypt(plaintext: &[u8]) -> AppResult<String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let mut in_blob = CRYPT_INTEGER_BLOB {
        cbData: plaintext.len() as u32,
        pbData: plaintext.as_ptr() as *mut u8,
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(
            &mut in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| AppError::WindowsApi(format!("DPAPI CryptProtectData failed: {e}")))?;

        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let encoded = base64_encode(slice);
        let _ = LocalFree(Some(HLOCAL(out_blob.pbData as *mut core::ffi::c_void)));
        Ok(encoded)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn dpapi_encrypt(plaintext: &[u8]) -> AppResult<String> {
    Ok(base64_encode(plaintext))
}

#[cfg(target_os = "windows")]
pub fn dpapi_decrypt(encoded: &str) -> AppResult<Vec<u8>> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    let mut cipher = base64_decode(encoded)?;
    let mut in_blob = CRYPT_INTEGER_BLOB {
        cbData: cipher.len() as u32,
        pbData: cipher.as_mut_ptr(),
    };
    let mut out_blob = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(
            &mut in_blob,
            None,
            None,
            None,
            None,
            CRYPTPROTECT_UI_FORBIDDEN,
            &mut out_blob,
        )
        .map_err(|e| AppError::WindowsApi(format!("DPAPI CryptUnprotectData failed: {e}")))?;

        let slice = std::slice::from_raw_parts(out_blob.pbData, out_blob.cbData as usize);
        let result = slice.to_vec();
        let _ = LocalFree(Some(HLOCAL(out_blob.pbData as *mut core::ffi::c_void)));
        Ok(result)
    }
}

#[cfg(not(target_os = "windows"))]
pub fn dpapi_decrypt(encoded: &str) -> AppResult<Vec<u8>> {
    base64_decode(encoded)
}

#[cfg(target_os = "windows")]
pub fn open_external_url(url: &str) -> AppResult<()> {
    use windows::core::HSTRING;
    use windows::Win32::UI::Shell::ShellExecuteW;
    use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

    if !url.starts_with("https://") {
        return Err(AppError::Validation("Only HTTPS authorization URLs may be opened".into()));
    }
    let verb = HSTRING::from("open");
    let target = HSTRING::from(url);
    let inst = unsafe { ShellExecuteW(None, &verb, &target, None, None, SW_SHOWNORMAL) };
    if (inst.0 as isize) <= 32 {
        return Err(AppError::WindowsApi("Failed to launch default browser for Spotify login".into()));
    }
    Ok(())
}

#[cfg(not(target_os = "windows"))]
pub fn open_external_url(_url: &str) -> AppResult<()> {
    Err(AppError::WindowsApi("External URL open only implemented on Windows".into()))
}

struct ParsedHttpsUrl<'a> {
    host: &'a str,
    port: u16,
    path_and_query: String,
    is_https: bool,
}

fn parse_url(url: &str) -> AppResult<ParsedHttpsUrl<'_>> {
    let (is_https, default_port, rest) = if let Some(r) = url.strip_prefix("https://") {
        (true, 443u16, r)
    } else {
        return Err(AppError::Validation("Only HTTPS endpoints are permitted".into()));
    };
    let (authority, path_part) = match rest.find('/') {
        Some(idx) => (&rest[..idx], &rest[idx..]),
        None => (rest, "/"),
    };
    let (host, port) = if let Some((h, p)) = authority.rsplit_once(':') {
        let parsed_port = p
            .parse::<u16>()
            .map_err(|_| AppError::Validation("Invalid URL port".into()))?;
        (h, parsed_port)
    } else {
        (authority, default_port)
    };
    if host.is_empty() {
        return Err(AppError::Validation("Empty URL host".into()));
    }
    Ok(ParsedHttpsUrl {
        host,
        port,
        path_and_query: path_part.to_string(),
        is_https,
    })
}

pub fn http_request(
    method: &str,
    url: &str,
    headers: &[(&str, &str)],
    body: Option<&[u8]>,
    timeout_ms: i32,
) -> AppResult<HttpResponse> {
    http_request_ex(
        method,
        url,
        headers,
        body,
        HttpOptions {
            timeout_ms,
            follow_redirects: true,
        },
    )
}

#[cfg(target_os = "windows")]
pub fn http_request_ex(
    method: &str,
    url: &str,
    headers: &[(&str, &str)],
    body: Option<&[u8]>,
    options: HttpOptions,
) -> AppResult<HttpResponse> {
    use std::ffi::c_void;
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Networking::WinHttp::{
        WinHttpAddRequestHeaders, WinHttpCloseHandle, WinHttpConnect, WinHttpOpen,
        WinHttpOpenRequest, WinHttpQueryDataAvailable, WinHttpQueryHeaders, WinHttpReadData,
        WinHttpReceiveResponse, WinHttpSendRequest, WinHttpSetOption, WinHttpSetTimeouts,
        WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, WINHTTP_ADDREQ_FLAG_ADD, WINHTTP_ADDREQ_FLAG_REPLACE,
        WINHTTP_DISABLE_REDIRECTS, WINHTTP_FLAG_SECURE, WINHTTP_OPEN_REQUEST_FLAGS,
        WINHTTP_OPTION_DISABLE_FEATURE, WINHTTP_QUERY_FLAG_NUMBER, WINHTTP_QUERY_LOCATION,
        WINHTTP_QUERY_RETRY_AFTER, WINHTTP_QUERY_STATUS_CODE,
    };
    let timeout_ms = options.timeout_ms;

    struct WinHttpHandle(*mut c_void);
    impl Drop for WinHttpHandle {
        fn drop(&mut self) {
            if !self.0.is_null() {
                unsafe {
                    let _ = WinHttpCloseHandle(self.0);
                }
            }
        }
    }

    let parsed = parse_url(url)?;
    let ua = HSTRING::from("WinThemeStudio/0.2");
    let host_w = HSTRING::from(parsed.host);
    let verb_w = HSTRING::from(method);
    let path_w = HSTRING::from(parsed.path_and_query.as_str());

    unsafe {
        let session = WinHttpHandle(WinHttpOpen(
            &ua,
            WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY,
            None,
            None,
            0,
        ));
        if session.0.is_null() {
            return Err(AppError::WindowsApi("WinHttpOpen failed".into()));
        }
        let _ = WinHttpSetTimeouts(session.0, timeout_ms, timeout_ms, timeout_ms, timeout_ms);

        let conn = WinHttpHandle(WinHttpConnect(session.0, &host_w, parsed.port, 0));
        if conn.0.is_null() {
            return Err(AppError::WindowsApi("WinHttpConnect failed".into()));
        }

        let flags = if parsed.is_https {
            WINHTTP_FLAG_SECURE
        } else {
            WINHTTP_OPEN_REQUEST_FLAGS(0)
        };
        let req = WinHttpHandle(WinHttpOpenRequest(
            conn.0,
            &verb_w,
            &path_w,
            None,
            PCWSTR::null(),
            std::ptr::null(),
            flags,
        ));
        if req.0.is_null() {
            return Err(AppError::WindowsApi("WinHttpOpenRequest failed".into()));
        }
        if !options.follow_redirects {
            let flag = WINHTTP_DISABLE_REDIRECTS.to_ne_bytes();
            WinHttpSetOption(Some(req.0 as *const c_void), WINHTTP_OPTION_DISABLE_FEATURE, Some(&flag))
                .map_err(|e| AppError::WindowsApi(format!("Could not disable HTTP redirects: {e}")))?;
        }

        for (k, v) in headers {
            let line: Vec<u16> = format!("{k}: {v}\r\n").encode_utf16().collect();
            let _ = WinHttpAddRequestHeaders(
                req.0,
                &line,
                WINHTTP_ADDREQ_FLAG_ADD | WINHTTP_ADDREQ_FLAG_REPLACE,
            );
        }

        let (body_ptr, body_len) = match body {
            Some(b) if !b.is_empty() => (Some(b.as_ptr() as *const c_void), b.len() as u32),
            _ => (None, 0),
        };

        WinHttpSendRequest(req.0, None, body_ptr, body_len, body_len, 0)
            .map_err(|e| AppError::WindowsApi(format!("WinHttpSendRequest failed: {e}")))?;

        WinHttpReceiveResponse(req.0, std::ptr::null_mut())
            .map_err(|e| AppError::WindowsApi(format!("WinHttpReceiveResponse failed: {e}")))?;

        let mut status_code: u32 = 0;
        let mut status_size: u32 = std::mem::size_of::<u32>() as u32;
        WinHttpQueryHeaders(
            req.0,
            WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some(&mut status_code as *mut u32 as *mut c_void),
            &mut status_size,
            std::ptr::null_mut(),
        )
        .map_err(|e| AppError::WindowsApi(format!("WinHttpQueryHeaders status failed: {e}")))?;

        let mut retry_after_num: u32 = 0;
        let mut retry_size: u32 = std::mem::size_of::<u32>() as u32;
        let retry_after_secs = WinHttpQueryHeaders(
            req.0,
            WINHTTP_QUERY_RETRY_AFTER | WINHTTP_QUERY_FLAG_NUMBER,
            PCWSTR::null(),
            Some(&mut retry_after_num as *mut u32 as *mut c_void),
            &mut retry_size,
            std::ptr::null_mut(),
        )
        .ok()
        .map(|_| retry_after_num as u64);

        let location = if !options.follow_redirects && (300..400).contains(&status_code) {
            let mut buf = vec![0u16; 2048];
            let mut size: u32 = (buf.len() * 2) as u32;
            WinHttpQueryHeaders(
                req.0,
                WINHTTP_QUERY_LOCATION,
                PCWSTR::null(),
                Some(buf.as_mut_ptr() as *mut c_void),
                &mut size,
                std::ptr::null_mut(),
            )
            .ok()
            .map(|_| String::from_utf16_lossy(&buf[..(size as usize / 2).min(buf.len())]))
        } else {
            None
        };

        let mut out = Vec::new();
        loop {
            let mut avail: u32 = 0;
            WinHttpQueryDataAvailable(req.0, &mut avail)
                .map_err(|e| AppError::WindowsApi(format!("WinHttpQueryDataAvailable failed: {e}")))?;
            if avail == 0 {
                break;
            }
            if out.len() + avail as usize > MAX_RESPONSE_BYTES {
                return Err(AppError::Validation("HTTP response exceeded 2 MB safety cap".into()));
            }
            let to_read = avail.min(64 * 1024);
            let mut chunk = vec![0u8; to_read as usize];
            let mut read: u32 = 0;
            WinHttpReadData(req.0, chunk.as_mut_ptr() as *mut c_void, to_read, &mut read)
                .map_err(|e| AppError::WindowsApi(format!("WinHttpReadData failed: {e}")))?;
            if read == 0 {
                break;
            }
            out.extend_from_slice(&chunk[..read as usize]);
        }

        Ok(HttpResponse {
            status: status_code as u16,
            retry_after_secs,
            location,
            body: out,
        })
    }
}

#[cfg(not(target_os = "windows"))]
pub fn http_request_ex(
    _method: &str,
    _url: &str,
    _headers: &[(&str, &str)],
    _body: Option<&[u8]>,
    _options: HttpOptions,
) -> AppResult<HttpResponse> {
    Err(AppError::WindowsApi("WinHTTP only available on Windows".into()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dpapi_round_trip_protects_and_restores_tokens() {
        let secret = br#"{"refresh_token":"sp_rt_super_secret_123"}"#;
        let encrypted = dpapi_encrypt(secret).expect("dpapi encrypt");
        assert!(!encrypted.contains("sp_rt_super_secret_123"));
        let decrypted = dpapi_decrypt(&encrypted).expect("dpapi decrypt");
        assert_eq!(decrypted, secret);
    }

    #[test]
    fn sha256_and_base64url_match_rfc7636_pkce_vector() {
        // RFC 7636 Appendix B test vector:
        // code_verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
        // expected S256 challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
        let verifier = b"dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
        let digest = sha256_bytes(verifier).expect("sha256");
        let challenge = base64url_no_pad(&digest);
        assert_eq!(challenge, "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }
}
