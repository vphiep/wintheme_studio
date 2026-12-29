//! Phase 4 — WebView2 Chrome DevTools Protocol (CDP) Process Verification & Live Runtime Diagnostics.
//!
//! Zero external dependencies: uses `std::net::TcpStream` for HTTP/1.1 + RFC 6455 WebSocket
//! client frames and `GetExtendedTcpTable` (`IpHelper`) to verify the exact OS PID & executable
//! owning the CDP port so standalone Chrome is never mistaken for WinTheme Studio's WebView2.

use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};

use crate::native_diagnostics::session::{is_pid_in_wintheme_tree, EnvironmentContext};
use crate::native_diagnostics::{TestCaseResult, TestStatus};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpPortOwner {
    pub port: u16,
    pub pid: u32,
    pub process_name: String,
    pub is_webview2: bool,
    pub is_chrome: bool,
    #[serde(default)]
    pub belongs_to_wintheme_tree: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CdpTargetInfo {
    pub id: String,
    pub target_type: String,
    pub title: String,
    pub url: String,
    pub web_socket_debugger_url: Option<String>,
}

#[cfg(target_os = "windows")]
fn process_name_for_pid(pid: u32) -> String {
    use windows::Win32::Foundation::CloseHandle;
    use windows::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };

    unsafe {
        let Ok(snap) = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0) else {
            return "unknown".into();
        };
        let mut entry = PROCESSENTRY32W {
            dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32,
            ..Default::default()
        };
        let mut found = "unknown".to_string();
        if Process32FirstW(snap, &mut entry).is_ok() {
            loop {
                if entry.th32ProcessID == pid {
                    let len = entry
                        .szExeFile
                        .iter()
                        .position(|&c| c == 0)
                        .unwrap_or(entry.szExeFile.len());
                    found = String::from_utf16_lossy(&entry.szExeFile[..len]);
                    break;
                }
                if Process32NextW(snap, &mut entry).is_err() {
                    break;
                }
            }
        }
        let _ = CloseHandle(snap);
        found
    }
}

/// Resolves the exact Windows PID and process image name listening on TCP `port` (IPv4, with IPv6 fallback).
#[cfg(target_os = "windows")]
pub fn find_tcp_listener_owner(port: u16) -> Option<CdpPortOwner> {
    use windows::Win32::NetworkManagement::IpHelper::{
        GetExtendedTcpTable, MIB_TCP6ROW_OWNER_PID, MIB_TCP6TABLE_OWNER_PID, MIB_TCPROW_OWNER_PID,
        MIB_TCPTABLE_OWNER_PID, TCP_TABLE_OWNER_PID_LISTENER,
    };

    const AF_INET: u32 = 2;
    const AF_INET6: u32 = 23;
    let build_owner = |pid: u32| -> CdpPortOwner {
        let process_name = process_name_for_pid(pid);
        let lower = process_name.to_ascii_lowercase();
        CdpPortOwner {
            port,
            pid,
            process_name,
            is_webview2: lower == "msedgewebview2.exe",
            is_chrome: lower == "chrome.exe",
            belongs_to_wintheme_tree: false,
        }
    };

    unsafe {
        // 1. IPv4 TCP listener table
        let mut size: u32 = 0;
        let _ = GetExtendedTcpTable(None, &mut size, false, AF_INET, TCP_TABLE_OWNER_PID_LISTENER, 0);
        if size > 0 {
            let mut buf = vec![0u8; size as usize + 64];
            let ret = GetExtendedTcpTable(
                Some(buf.as_mut_ptr() as *mut _),
                &mut size,
                false,
                AF_INET,
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            );
            if ret == 0 {
                let table = &*(buf.as_ptr() as *const MIB_TCPTABLE_OWNER_PID);
                let count = table.dwNumEntries as usize;
                let rows_ptr = table.table.as_ptr();
                for i in 0..count {
                    let row: &MIB_TCPROW_OWNER_PID = &*rows_ptr.add(i);
                    let local_port = u16::from_be((row.dwLocalPort & 0xFFFF) as u16);
                    if local_port == port {
                        return Some(build_owner(row.dwOwningPid));
                    }
                }
            }
        }

        // 2. IPv6 TCP listener table fallback (`[::1]:port`)
        let mut size6: u32 = 0;
        let _ = GetExtendedTcpTable(None, &mut size6, false, AF_INET6, TCP_TABLE_OWNER_PID_LISTENER, 0);
        if size6 > 0 {
            let mut buf6 = vec![0u8; size6 as usize + 64];
            let ret6 = GetExtendedTcpTable(
                Some(buf6.as_mut_ptr() as *mut _),
                &mut size6,
                false,
                AF_INET6,
                TCP_TABLE_OWNER_PID_LISTENER,
                0,
            );
            if ret6 == 0 {
                let table6 = &*(buf6.as_ptr() as *const MIB_TCP6TABLE_OWNER_PID);
                let count6 = table6.dwNumEntries as usize;
                let rows_ptr6 = table6.table.as_ptr();
                for i in 0..count6 {
                    let row: &MIB_TCP6ROW_OWNER_PID = &*rows_ptr6.add(i);
                    let local_port = u16::from_be((row.dwLocalPort & 0xFFFF) as u16);
                    if local_port == port {
                        return Some(build_owner(row.dwOwningPid));
                    }
                }
            }
        }
    }
    None
}

#[cfg(not(target_os = "windows"))]
pub fn find_tcp_listener_owner(_port: u16) -> Option<CdpPortOwner> {
    None
}

fn http_get_local_json(port: u16, path: &str) -> Result<serde_json::Value, String> {
    let addr: SocketAddr = ([127, 0, 0, 1], port).into();
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(400))
        .map_err(|e| format!("connect 127.0.0.1:{port} failed: {e}"))?;
    let _ = stream.set_read_timeout(Some(Duration::from_millis(800)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));

    let req = format!("GET {path} HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nConnection: close\r\n\r\n");
    stream
        .write_all(req.as_bytes())
        .map_err(|e| format!("HTTP write failed: {e}"))?;

    let mut raw = Vec::new();
    let _ = stream.read_to_end(&mut raw);
    let text = String::from_utf8_lossy(&raw);
    let body = text
        .split_once("\r\n\r\n")
        .map(|(_, b)| b)
        .ok_or_else(|| "malformed HTTP response from CDP endpoint".to_string())?;
    serde_json::from_str(body.trim()).map_err(|e| format!("CDP JSON parse failed: {e}"))
}

/// Minimal RFC 6455 text-frame WebSocket client over localhost TCP for live CDP evaluation.
struct LocalCdpSocket {
    stream: TcpStream,
    next_id: u64,
}

impl LocalCdpSocket {
    fn connect(ws_url: &str) -> Result<Self, String> {
        let stripped = ws_url
            .strip_prefix("ws://")
            .ok_or_else(|| format!("unsupported ws URL: {ws_url}"))?;
        let (host_port, path_part) = stripped
            .split_once('/')
            .ok_or_else(|| format!("missing path in ws URL: {ws_url}"))?;
        let path = format!("/{path_part}");
        let mut stream = TcpStream::connect(host_port)
            .map_err(|e| format!("WebSocket TCP connect failed: {e}"))?;
        let _ = stream.set_read_timeout(Some(Duration::from_millis(1200)));
        let _ = stream.set_write_timeout(Some(Duration::from_millis(800)));

        let handshake = format!(
            "GET {path} HTTP/1.1\r\n\
             Host: {host_port}\r\n\
             Upgrade: websocket\r\n\
             Connection: Upgrade\r\n\
             Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\
             Sec-WebSocket-Version: 13\r\n\r\n"
        );
        stream
            .write_all(handshake.as_bytes())
            .map_err(|e| format!("WebSocket handshake write failed: {e}"))?;

        let mut hdr = Vec::new();
        let mut b = [0u8; 1];
        while hdr.len() < 4096 {
            stream
                .read_exact(&mut b)
                .map_err(|e| format!("WebSocket handshake read failed: {e}"))?;
            hdr.push(b[0]);
            if hdr.ends_with(b"\r\n\r\n") {
                break;
            }
        }
        let hdr_str = String::from_utf8_lossy(&hdr);
        if !hdr_str.starts_with("HTTP/1.1 101") {
            return Err(format!("WebSocket upgrade rejected: {}", hdr_str.lines().next().unwrap_or("")));
        }
        Ok(Self { stream, next_id: 1 })
    }

    fn send_text(&mut self, text: &str) -> Result<(), String> {
        let payload = text.as_bytes();
        let mut frame = Vec::with_capacity(payload.len() + 14);
        frame.push(0x81); // FIN + text frame
        let mask_key = [0x37u8, 0xFA, 0x21, 0x3D];
        if payload.len() < 126 {
            frame.push(0x80 | (payload.len() as u8));
        } else if payload.len() <= 65535 {
            frame.push(0x80 | 126);
            frame.extend_from_slice(&(payload.len() as u16).to_be_bytes());
        } else {
            frame.push(0x80 | 127);
            frame.extend_from_slice(&(payload.len() as u64).to_be_bytes());
        }
        frame.extend_from_slice(&mask_key);
        for (i, &byte) in payload.iter().enumerate() {
            frame.push(byte ^ mask_key[i % 4]);
        }
        self.stream
            .write_all(&frame)
            .map_err(|e| format!("WebSocket send failed: {e}"))
    }

    fn recv_json(&mut self) -> Result<serde_json::Value, String> {
        loop {
            let mut h2 = [0u8; 2];
            self.stream
                .read_exact(&mut h2)
                .map_err(|e| format!("WebSocket read header failed: {e}"))?;
            let opcode = h2[0] & 0x0F;
            let masked = (h2[1] & 0x80) != 0;
            let mut len = (h2[1] & 0x7F) as usize;
            if len == 126 {
                let mut b2 = [0u8; 2];
                self.stream
                    .read_exact(&mut b2)
                    .map_err(|e| format!("WebSocket len16 read failed: {e}"))?;
                len = u16::from_be_bytes(b2) as usize;
            } else if len == 127 {
                let mut b8 = [0u8; 8];
                self.stream
                    .read_exact(&mut b8)
                    .map_err(|e| format!("WebSocket len64 read failed: {e}"))?;
                len = u64::from_be_bytes(b8) as usize;
            }
            let mut mask = [0u8; 4];
            if masked {
                self.stream
                    .read_exact(&mut mask)
                    .map_err(|e| format!("WebSocket mask read failed: {e}"))?;
            }
            let mut data = vec![0u8; len];
            self.stream
                .read_exact(&mut data)
                .map_err(|e| format!("WebSocket payload read failed: {e}"))?;
            if masked {
                for (i, b) in data.iter_mut().enumerate() {
                    *b ^= mask[i % 4];
                }
            }
            if opcode == 0x8 {
                return Err("WebSocket closed by target".into());
            }
            if opcode == 0x1 {
                let txt = String::from_utf8_lossy(&data);
                return serde_json::from_str(&txt)
                    .map_err(|e| format!("CDP response JSON parse failed: {e}"));
            }
        }
    }

    fn call(
        &mut self,
        method: &str,
        params: serde_json::Value,
        events_out: &mut Vec<serde_json::Value>,
    ) -> Result<serde_json::Value, String> {
        let id = self.next_id;
        self.next_id += 1;
        let msg = serde_json::json!({ "id": id, "method": method, "params": params });
        self.send_text(&msg.to_string())?;
        for _ in 0..64 {
            let resp = self.recv_json()?;
            if resp.get("id").and_then(|v| v.as_u64()) == Some(id) {
                return Ok(resp);
            }
            events_out.push(resp);
        }
        Err(format!("timed out waiting for CDP response to {method}"))
    }
}

pub fn run_webview2_cdp_suite(
    env: &EnvironmentContext,
    cdp_port: u16,
    logs: &mut Vec<String>,
) -> Vec<TestCaseResult> {
    let mut results = Vec::new();
    let t0 = Instant::now();

    let mut owner = find_tcp_listener_owner(cdp_port);
    if let Some(ref mut o) = owner {
        o.belongs_to_wintheme_tree = is_pid_in_wintheme_tree(o.pid, &env.running_wintheme_pids);
    }
    let version_res = http_get_local_json(cdp_port, "/json/version");
    let list_res = http_get_local_json(cdp_port, "/json/list");

    let (Ok(version_json), Ok(list_json)) = (version_res, list_res) else {
        logs.push(format!(
            "[webview2] no CDP endpoint reachable on 127.0.0.1:{cdp_port} (owner={owner:?})"
        ));
        results.push(TestCaseResult {
            id: "webview2.cdp_endpoint_and_runtime".into(),
            suite: "webview2".into(),
            name: "WebView2 CDP Process Verification, WebGL2 & Runtime Diagnostics".into(),
            status: TestStatus::NotTested,
            duration_ms: t0.elapsed().as_millis() as u64,
            summary: format!(
                "No WebView2 CDP debugging endpoint active on 127.0.0.1:{cdp_port} (running msedgewebview2 PIDs: {:?})",
                env.running_webview2_pids
            ),
            reason: Some(
                "Production WinTheme Studio does not enable `--remote-debugging-port` by default."
                    .into(),
            ),
            needed_to_complete: Some(format!(
                "Launch WinTheme Studio with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=\"--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --js-flags=--expose-gc --remote-debugging-port={cdp_port}\"` on `WinSta0\\Default`, then re-run `--suite webview2 --cdp-port {cdp_port}`."
            )),
            artifacts: vec![],
            details: serde_json::json!({
                "cdpPort": cdp_port,
                "portOwner": owner,
                "runningWebView2Pids": env.running_webview2_pids,
            }),
        });
        return results;
    };

    let browser = version_json
        .get("Browser")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown");
    let targets: Vec<CdpTargetInfo> = list_json
        .as_array()
        .map(|arr| {
            arr.iter()
                .map(|t| CdpTargetInfo {
                    id: t.get("id").and_then(|v| v.as_str()).unwrap_or("").into(),
                    target_type: t.get("type").and_then(|v| v.as_str()).unwrap_or("").into(),
                    title: t.get("title").and_then(|v| v.as_str()).unwrap_or("").into(),
                    url: t.get("url").and_then(|v| v.as_str()).unwrap_or("").into(),
                    web_socket_debugger_url: t
                        .get("webSocketDebuggerUrl")
                        .and_then(|v| v.as_str())
                        .map(|s| s.to_string()),
                })
                .collect()
        })
        .unwrap_or_default();

    let is_actual_webview2 = owner.as_ref().map(|o| o.is_webview2).unwrap_or(false);
    let belongs_to_wintheme = owner
        .as_ref()
        .map(|o| o.belongs_to_wintheme_tree)
        .unwrap_or(false);
    let wintheme_target = targets.iter().find(|t| {
        t.target_type == "page"
            && (t.url.contains("window=dynamic-island")
                || t.url.contains("tauri.localhost")
                || t.url.contains("localhost:1420")
                || t.title.contains("WinTheme"))
    });

    if !is_actual_webview2 || (!env.running_wintheme_pids.is_empty() && !belongs_to_wintheme) {
        logs.push(format!(
            "[webview2] CDP port {cdp_port} is owned by {:?} (browser='{browser}', wintheme_tree={belongs_to_wintheme}), NOT a WinTheme-owned msedgewebview2.exe — refusing false PASS",
            owner
        ));
        results.push(TestCaseResult {
            id: "webview2.cdp_endpoint_and_runtime".into(),
            suite: "webview2".into(),
            name: "WebView2 CDP Process Verification, WebGL2 & Runtime Diagnostics".into(),
            status: TestStatus::Partial,
            duration_ms: t0.elapsed().as_millis() as u64,
            summary: format!(
                "Port {cdp_port} answered (Browser='{browser}'), but owner is not WinTheme Studio's WebView2 process tree ({owner:?})"
            ),
            reason: Some(if !is_actual_webview2 {
                "Connected CDP endpoint belongs to a standalone browser rather than WinTheme Studio's Tauri WebView2 process."
                    .into()
            } else {
                format!(
                    "Connected msedgewebview2.exe PID {:?} is NOT a descendant of running wintheme-studio.exe PIDs {:?}.",
                    owner.as_ref().map(|o| o.pid),
                    env.running_wintheme_pids
                )
            }),
            needed_to_complete: Some(format!(
                "Close other CDP listeners on port {cdp_port} and launch WinTheme Studio with `WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS` including `--remote-debugging-port={cdp_port}`."
            )),
            artifacts: vec![],
            details: serde_json::json!({
                "portOwner": owner,
                "browser": browser,
                "targets": targets,
            }),
        });
        return results;
    }

    // Verified msedgewebview2.exe! Inspect target via live WebSocket CDP commands.
    let mut events = Vec::new();
    let eval_result = wintheme_target
        .and_then(|t| t.web_socket_debugger_url.as_deref())
        .map(|ws_url| -> Result<serde_json::Value, String> {
            let mut sock = LocalCdpSocket::connect(ws_url)?;
            let _ = sock.call("Runtime.enable", serde_json::json!({}), &mut events);
            let _ = sock.call("Log.enable", serde_json::json!({}), &mut events);
            let _ = sock.call("Network.enable", serde_json::json!({}), &mut events);
            let _ = sock.call("Performance.enable", serde_json::json!({}), &mut events);
            let probe_js = r#"(async () => {
                const c = document.createElement('canvas');
                const gl = c.getContext('webgl2');
                const dbg = gl ? gl.getExtension('WEBGL_debug_renderer_info') : null;
                const webglRenderer = gl
                    ? (dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER))
                    : null;
                const island = document.querySelector(
                    '[data-island-anchor], [data-island-glass-lens], [data-island-content-host], [data-island-hit]'
                );
                const rect = island ? island.getBoundingClientRect() : null;
                const root = document.getElementById('root') || document.body;
                const rootRect = root ? root.getBoundingClientRect() : null;
                const glassDiag = typeof window.__winthemeGlassDiagnostics === 'function'
                    ? window.__winthemeGlassDiagnostics()
                    : null;
                const mem = performance.memory ? {
                    usedJSHeapSize: performance.memory.usedJSHeapSize,
                    totalJSHeapSize: performance.memory.totalJSHeapSize
                } : null;
                const failedResources = performance
                    .getEntriesByType('resource')
                    .filter((e) => typeof e.responseStatus === 'number' && e.responseStatus >= 400)
                    .map((e) => ({ name: e.name, status: e.responseStatus }));
                const rafDeltas = await new Promise((resolve) => {
                    const out = [];
                    let prev = performance.now();
                    const step = (now) => {
                        out.push(now - prev);
                        prev = now;
                        if (out.length >= 16) resolve(out.slice(1));
                        else requestAnimationFrame(step);
                    };
                    requestAnimationFrame(step);
                    setTimeout(() => resolve(out.slice(1)), 450);
                });
                const sorted = rafDeltas.slice().sort((a, b) => a - b);
                const rafP50Ms = sorted.length ? Number(sorted[Math.floor(sorted.length / 2)].toFixed(2)) : null;
                const rafMaxMs = sorted.length ? Number(sorted[sorted.length - 1].toFixed(2)) : null;
                return {
                    href: location.href,
                    readyState: document.readyState,
                    isTauriRuntime: Boolean(window.__TAURI_INTERNALS__),
                    webgl2Available: !!gl,
                    webglRenderer,
                    dpr: window.devicePixelRatio,
                    islandDomPresent: !!island,
                    islandRect: rect ? { x: rect.x, y: rect.y, w: rect.width, h: rect.height } : null,
                    rootRect: rootRect ? { w: rootRect.width, h: rootRect.height } : null,
                    horizontalOverflowPx: Math.max(0, Math.round(document.documentElement.scrollWidth - window.innerWidth)),
                    rafSampleCount: sorted.length,
                    rafP50Ms,
                    rafMaxMs,
                    glassDiagnostics: glassDiag,
                    failedResources,
                    memory: mem
                };
            })()"#;
            let perf_before = sock.call("Performance.getMetrics", serde_json::json!({}), &mut events)?;
            let eval = sock.call(
                "Runtime.evaluate",
                serde_json::json!({ "expression": probe_js, "awaitPromise": true, "returnByValue": true }),
                &mut events,
            )?;
            let perf_after = sock.call("Performance.getMetrics", serde_json::json!({}), &mut events)?;

            let metric_map = |resp: &serde_json::Value| -> std::collections::BTreeMap<String, f64> {
                resp.pointer("/result/metrics")
                    .and_then(|v| v.as_array())
                    .map(|arr| {
                        arr.iter()
                            .filter_map(|m| {
                                Some((
                                    m.get("name")?.as_str()?.to_string(),
                                    m.get("value")?.as_f64()?,
                                ))
                            })
                            .collect()
                    })
                    .unwrap_or_default()
            };
            let mb = metric_map(&perf_before);
            let ma = metric_map(&perf_after);
            let delta = |k: &str| -> Option<f64> { Some(ma.get(k)? - mb.get(k)?) };
            let perf_delta = serde_json::json!({
                "layoutCountDelta": delta("LayoutCount"),
                "recalcStyleCountDelta": delta("RecalcStyleCount"),
                "scriptDurationDeltaSec": delta("ScriptDuration"),
                "taskDurationDeltaSec": delta("TaskDuration"),
                "jsHeapUsedBytesAfter": ma.get("JSHeapUsedSize").copied(),
            });

            let mut console_errors = 0usize;
            let mut runtime_exceptions = 0usize;
            let mut network_failures = 0usize;
            for ev in &events {
                match ev.get("method").and_then(|v| v.as_str()).unwrap_or("") {
                    "Runtime.exceptionThrown" => runtime_exceptions += 1,
                    "Log.entryAdded" => {
                        if ev.pointer("/params/entry/level").and_then(|v| v.as_str()) == Some("error") {
                            console_errors += 1;
                        }
                    }
                    "Runtime.consoleAPICalled" => {
                        if ev.pointer("/params/type").and_then(|v| v.as_str()) == Some("error") {
                            console_errors += 1;
                        }
                    }
                    "Network.loadingFailed" => network_failures += 1,
                    _ => {}
                }
            }
            let resource_errors = eval
                .pointer("/result/result/value/failedResources")
                .and_then(|v| v.as_array())
                .map(|a| a.len())
                .unwrap_or(0);

            Ok(serde_json::json!({
                "runtimeProbe": eval.pointer("/result/result/value").cloned().unwrap_or(serde_json::Value::Null),
                "performanceMetrics": perf_after.pointer("/result/metrics").cloned().unwrap_or(serde_json::Value::Null),
                "performanceMetricsDelta": perf_delta,
                "consoleOrLogEvents": events.len(),
                "consoleErrors": console_errors,
                "runtimeExceptions": runtime_exceptions,
                "networkFailures": network_failures + resource_errors,
            }))
        });

    match eval_result {
        Some(Ok(diag)) => {
            let webgl2 = diag
                .pointer("/runtimeProbe/webgl2Available")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let island_dom = diag
                .pointer("/runtimeProbe/islandDomPresent")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let console_errs = diag.get("consoleErrors").and_then(|v| v.as_u64()).unwrap_or(0);
            let runtime_ex = diag.get("runtimeExceptions").and_then(|v| v.as_u64()).unwrap_or(0);
            let net_fails = diag.get("networkFailures").and_then(|v| v.as_u64()).unwrap_or(0);
            let ok_all = webgl2 && console_errs == 0 && runtime_ex == 0 && net_fails == 0;
            logs.push(format!(
                "[webview2] verified msedgewebview2.exe PID {:?}, webgl2={webgl2}, island_dom={island_dom}, console_errs={console_errs}, runtime_ex={runtime_ex}, net_fails={net_fails}, targets={}",
                owner.as_ref().map(|o| o.pid),
                targets.len()
            ));
            results.push(TestCaseResult {
                id: "webview2.cdp_endpoint_and_runtime".into(),
                suite: "webview2".into(),
                name: "WebView2 CDP Process Verification, WebGL2 & Runtime Diagnostics".into(),
                status: if ok_all { TestStatus::Pass } else { TestStatus::Fail },
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: format!(
                    "Verified msedgewebview2.exe (PID {:?}), Browser='{browser}', WebGL2={webgl2}, islandDom={island_dom}, consoleErrors={console_errs}, runtimeExceptions={runtime_ex}, networkFailures={net_fails}",
                    owner.as_ref().map(|o| o.pid),
                ),
                reason: (!ok_all).then(|| format!(
                    "webgl2={webgl2}, consoleErrors={console_errs}, runtimeExceptions={runtime_ex}, networkFailures={net_fails}"
                )),
                needed_to_complete: None,
                artifacts: vec![],
                details: serde_json::json!({
                    "portOwner": owner,
                    "browser": browser,
                    "targets": targets,
                    "diagnostics": diag,
                }),
            });
        }
        Some(Err(err)) => {
            results.push(TestCaseResult {
                id: "webview2.cdp_endpoint_and_runtime".into(),
                suite: "webview2".into(),
                name: "WebView2 CDP Process Verification, WebGL2 & Runtime Diagnostics".into(),
                status: TestStatus::Partial,
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: format!("Verified msedgewebview2.exe, but CDP WebSocket command failed: {err}"),
                reason: Some(err),
                needed_to_complete: Some("Ensure no other DevTools client holds an exclusive lock on the page target.".into()),
                artifacts: vec![],
                details: serde_json::json!({ "portOwner": owner, "targets": targets }),
            });
        }
        None => {
            results.push(TestCaseResult {
                id: "webview2.cdp_endpoint_and_runtime".into(),
                suite: "webview2".into(),
                name: "WebView2 CDP Process Verification, WebGL2 & Runtime Diagnostics".into(),
                status: TestStatus::Partial,
                duration_ms: t0.elapsed().as_millis() as u64,
                summary: format!("Verified msedgewebview2.exe, but no WinTheme Studio page target matched ({} targets)", targets.len()),
                reason: Some("No target URL matched Dynamic Island or WinTheme Studio".into()),
                needed_to_complete: Some("Ensure Dynamic Island overlay window is open and visible.".into()),
                artifacts: vec![],
                details: serde_json::json!({ "portOwner": owner, "targets": targets }),
            });
        }
    }

    results
}
