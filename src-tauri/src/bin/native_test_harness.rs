//! One-command Native Windows Integration Test Harness for WinTheme Studio.
//!
//! Usage:
//!   cargo run --manifest-path src-tauri/Cargo.toml --bin native-test-harness -- --all
//!   cargo run --manifest-path src-tauri/Cargo.toml --bin native-test-harness -- --suite dxgi --suite backdrop
//!   cargo run --manifest-path src-tauri/Cargo.toml --bin native-test-harness -- --all --baseline <prev/report.json>
//!   cargo run --manifest-path src-tauri/Cargo.toml --bin native-test-harness -- --all --cdp-port 9222 --wpr-seconds 5

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::process::ExitCode;

use chrono::Local;
use wintheme_studio_lib::native_diagnostics::{
    backdrop_test, compare_reports, dwm, dxgi, gdi, geometry, hittest, hwnd, perf,
    render_markdown_report, session, webview2_cdp, HarnessReport, TestCaseResult,
};

const ALL_SUITES: &[&str] = &[
    "hwnd",
    "dwm",
    "dxgi",
    "gdi",
    "hittest",
    "geometry",
    "backdrop",
    "webview2",
    "perf",
];

struct CliArgs {
    suites: BTreeSet<String>,
    out_dir: PathBuf,
    baseline: Option<PathBuf>,
    cdp_port: u16,
    wpr_seconds: Option<u64>,
    presentmon_seconds: Option<u64>,
    show_help: bool,
}

fn print_usage() {
    println!(
        "WinTheme Studio — Native Windows Integration Test Harness\n\n\
         USAGE:\n\
           native-test-harness [OPTIONS]\n\n\
         OPTIONS:\n\
           --all                       Run all native test suites (default if no --suite is passed)\n\
           --suite <NAME>              Run specific suite (repeatable): hwnd, dwm, dxgi, gdi, hittest, geometry, backdrop, webview2, perf\n\
           --cdp-port <PORT>           WebView2 CDP debugging port to probe (default: 9222)\n\
           --out-dir <DIR>             Output directory for report.json, report.md, diagnostics.log, artifacts/\n\
           --baseline <PATH>           Compare current run against a prior report.json for regression diffing\n\
           --wpr-seconds <SECS>        Record an optional WPR ETW GPU+CPU trace for N seconds (requires elevation)\n\
           --presentmon-seconds <SECS> Record an optional PresentMon CSV frame-pacing trace for N seconds\n\
           -h, --help                  Print this help message"
    );
}

fn parse_args() -> Result<CliArgs, String> {
    let mut args = std::env::args().skip(1);
    let mut suites = BTreeSet::new();
    let mut out_dir: Option<PathBuf> = None;
    let mut baseline: Option<PathBuf> = None;
    let mut cdp_port: u16 = 9222;
    let mut wpr_seconds: Option<u64> = None;
    let mut presentmon_seconds: Option<u64> = None;
    let mut run_all = false;
    let mut show_help = false;

    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--all" => run_all = true,
            "-h" | "--help" => show_help = true,
            "--suite" => {
                let s = args
                    .next()
                    .ok_or_else(|| "--suite requires a suite name".to_string())?
                    .to_ascii_lowercase();
                if !ALL_SUITES.contains(&s.as_str()) {
                    return Err(format!(
                        "Unknown suite '{s}'. Valid suites: {}",
                        ALL_SUITES.join(", ")
                    ));
                }
                suites.insert(s);
            }
            "--cdp-port" => {
                let p = args
                    .next()
                    .ok_or_else(|| "--cdp-port requires a port number".to_string())?;
                cdp_port = p
                    .parse::<u16>()
                    .map_err(|_| format!("Invalid --cdp-port value '{p}'"))?;
            }
            "--out-dir" => {
                let d = args
                    .next()
                    .ok_or_else(|| "--out-dir requires a directory path".to_string())?;
                out_dir = Some(PathBuf::from(d));
            }
            "--baseline" => {
                let b = args
                    .next()
                    .ok_or_else(|| "--baseline requires a report.json path".to_string())?;
                baseline = Some(PathBuf::from(b));
            }
            "--wpr-seconds" => {
                let s = args
                    .next()
                    .ok_or_else(|| "--wpr-seconds requires an integer".to_string())?;
                wpr_seconds = Some(
                    s.parse::<u64>()
                        .map_err(|_| format!("Invalid --wpr-seconds value '{s}'"))?,
                );
            }
            "--presentmon-seconds" => {
                let s = args
                    .next()
                    .ok_or_else(|| "--presentmon-seconds requires an integer".to_string())?;
                presentmon_seconds = Some(
                    s.parse::<u64>()
                        .map_err(|_| format!("Invalid --presentmon-seconds value '{s}'"))?,
                );
            }
            other => return Err(format!("Unknown argument: {other}")),
        }
    }

    if run_all || suites.is_empty() {
        for &s in ALL_SUITES {
            suites.insert(s.to_string());
        }
    }

    let out_dir = out_dir.unwrap_or_else(|| {
        let stamp = Local::now().format("%Y%m%d_%H%M%S");
        PathBuf::from("target")
            .join("native-harness-reports")
            .join(format!("run_{stamp}"))
    });

    Ok(CliArgs {
        suites,
        out_dir,
        baseline,
        cdp_port,
        wpr_seconds,
        presentmon_seconds,
        show_help,
    })
}

#[cfg(target_os = "windows")]
fn enable_per_monitor_dpi_awareness() {
    use windows::Win32::UI::HiDpi::{
        SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2,
    };
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
    }
}

#[cfg(not(target_os = "windows"))]
fn enable_per_monitor_dpi_awareness() {}

fn main() -> ExitCode {
    enable_per_monitor_dpi_awareness();

    let cli = match parse_args() {
        Ok(c) => c,
        Err(err) => {
            eprintln!("error: {err}");
            print_usage();
            return ExitCode::from(2);
        }
    };

    if cli.show_help {
        print_usage();
        return ExitCode::SUCCESS;
    }

    let artifact_dir = cli.out_dir.join("artifacts");
    if let Err(e) = std::fs::create_dir_all(&artifact_dir) {
        eprintln!("Failed to create output directory {}: {e}", artifact_dir.display());
        return ExitCode::from(2);
    }

    let env = session::detect_environment();
    let mut logs: Vec<String> = Vec::new();
    logs.push(format!(
        "[session] OS={} {} (build {}), session={}, desktop='{}', interactive_default={}, monitors={}, virtual={:?}",
        env.os_name,
        env.display_version,
        env.build_number,
        env.session_id,
        env.desktop_name,
        env.is_interactive_default_desktop,
        env.monitor_count,
        env.virtual_screen
    ));

    let mut results: Vec<TestCaseResult> = Vec::new();
    let run_suite = |name: &str| cli.suites.contains(name);

    if run_suite("hwnd") {
        results.extend(hwnd::run_hwnd_suite(&env, &mut logs));
    }
    if run_suite("dwm") {
        results.extend(dwm::run_dwm_suite(&env, &mut logs));
    }
    if run_suite("dxgi") {
        results.extend(dxgi::run_dxgi_suite(&env, &mut logs));
    }
    if run_suite("gdi") {
        results.extend(gdi::run_gdi_suite(&env, &artifact_dir, &mut logs));
    }
    if run_suite("hittest") {
        results.extend(hittest::run_hittest_suite(&env, &mut logs));
    }
    if run_suite("geometry") {
        results.extend(geometry::run_geometry_suite(&env, &mut logs));
    }
    if run_suite("backdrop") {
        results.extend(backdrop_test::run_backdrop_suite(&env, &artifact_dir, &mut logs));
    }
    if run_suite("webview2") {
        results.extend(webview2_cdp::run_webview2_cdp_suite(&env, cli.cdp_port, &mut logs));
    }
    if run_suite("perf") {
        results.extend(perf::run_perf_suite(
            &env,
            &artifact_dir,
            cli.wpr_seconds,
            cli.presentmon_seconds,
            &mut logs,
        ));
    }

    let mut report = HarnessReport::new(env, results, logs);

    if let Some(ref base_path) = cli.baseline {
        match std::fs::read_to_string(base_path)
            .and_then(|s| {
                serde_json::from_str::<HarnessReport>(&s)
                    .map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))
            }) {
            Ok(base_report) => {
                let cmp = compare_reports(&base_report, &report);
                report.logs.push(format!(
                    "[regression] compared against {} (regressions={})",
                    base_path.display(),
                    cmp.has_regressions
                ));
                report.comparison = Some(cmp);
            }
            Err(e) => {
                report.logs.push(format!(
                    "[regression] failed to load baseline {}: {e}",
                    base_path.display()
                ));
            }
        }
    }

    let json_path = cli.out_dir.join("report.json");
    let md_path = cli.out_dir.join("report.md");
    let log_path = cli.out_dir.join("diagnostics.log");

    if let Ok(json_str) = serde_json::to_string_pretty(&report) {
        let _ = std::fs::write(&json_path, json_str);
    }
    let md_str = render_markdown_report(&report);
    let _ = std::fs::write(&md_path, &md_str);
    let _ = std::fs::write(&log_path, report.logs.join("\n"));

    println!("=========================================================================");
    println!("WinTheme Studio — Native Windows Integration Test Harness");
    println!(
        "Desktop: {} (Session {}, Interactive Default: {})",
        report.environment.desktop_name,
        report.environment.session_id,
        report.environment.is_interactive_default_desktop
    );
    println!("-------------------------------------------------------------------------");
    for r in &report.results {
        println!(
            "[{:<10}] {:<44} ({:>4} ms) {}",
            r.status.as_str(),
            r.id,
            r.duration_ms,
            r.summary
        );
    }
    println!("-------------------------------------------------------------------------");
    println!(
        "Summary: {} PASS | {} FAIL | {} PARTIAL | {} NOT_TESTED (Total {})",
        report.summary.pass,
        report.summary.fail,
        report.summary.partial,
        report.summary.not_tested,
        report.summary.total
    );
    println!("Reports:");
    println!("  JSON : {}", json_path.display());
    println!("  MD   : {}", md_path.display());
    println!("  LOG  : {}", log_path.display());
    println!("=========================================================================");

    if report.has_failures() {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}
