//! Reusable Native Windows Integration Diagnostics & Test Harness library for WinTheme Studio.
//!
//! Kept strictly decoupled from production runtime window/capture behavior: never alters
//! production HWND styles, never fakes physical desktop results from an isolated session,
//! and reuses the production Win32/DXGI/GDI/geometry primitives directly for accurate coverage.

pub mod backdrop_test;
pub mod dwm;
pub mod dxgi;
pub mod gdi;
pub mod geometry;
pub mod hittest;
pub mod hwnd;
pub mod perf;
pub mod session;
pub mod webview2_cdp;

use std::collections::BTreeMap;
use std::path::Path;

use chrono::Utc;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "SCREAMING_SNAKE_CASE")]
pub enum TestStatus {
    Pass,
    Fail,
    Partial,
    NotTested,
}

impl TestStatus {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::Pass => "PASS",
            Self::Fail => "FAIL",
            Self::Partial => "PARTIAL",
            Self::NotTested => "NOT_TESTED",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestCaseResult {
    pub id: String,
    pub suite: String,
    pub name: String,
    pub status: TestStatus,
    pub duration_ms: u64,
    pub summary: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub needed_to_complete: Option<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub artifacts: Vec<String>,
    #[serde(default)]
    pub details: serde_json::Value,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReportSummary {
    pub total: usize,
    pub pass: usize,
    pub fail: usize,
    pub partial: usize,
    pub not_tested: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusChange {
    pub id: String,
    pub before: TestStatus,
    pub after: TestStatus,
    pub regression: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MetricDelta {
    pub name: String,
    pub before: f64,
    pub after: f64,
    pub delta: f64,
    pub pct_change: f64,
}

/// Current report schema version. Incremented whenever test IDs, process attribution, or
/// metric payload shapes change so incompatible baseline diffs are flagged explicitly.
pub const HARNESS_SCHEMA_VERSION: u32 = 2;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegressionComparison {
    pub baseline_timestamp_utc: String,
    #[serde(default)]
    pub baseline_schema_version: u32,
    #[serde(default)]
    pub current_schema_version: u32,
    #[serde(default)]
    pub schema_compatible: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub schema_warning: Option<String>,
    pub status_changes: Vec<StatusChange>,
    pub metric_deltas: Vec<MetricDelta>,
    pub has_regressions: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessReport {
    pub schema_version: u32,
    pub timestamp_utc: String,
    pub environment: session::EnvironmentContext,
    pub summary: ReportSummary,
    pub results: Vec<TestCaseResult>,
    pub logs: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub comparison: Option<RegressionComparison>,
}

impl HarnessReport {
    pub fn new(
        environment: session::EnvironmentContext,
        results: Vec<TestCaseResult>,
        logs: Vec<String>,
    ) -> Self {
        let summary = compute_summary(&results);
        Self {
            schema_version: HARNESS_SCHEMA_VERSION,
            timestamp_utc: Utc::now().to_rfc3339(),
            environment,
            summary,
            results,
            logs,
            comparison: None,
        }
    }

    pub fn has_failures(&self) -> bool {
        self.summary.fail > 0
            || self
                .comparison
                .as_ref()
                .map(|c| c.has_regressions)
                .unwrap_or(false)
    }
}

pub fn compute_summary(results: &[TestCaseResult]) -> ReportSummary {
    let mut s = ReportSummary {
        total: results.len(),
        ..Default::default()
    };
    for r in results {
        match r.status {
            TestStatus::Pass => s.pass += 1,
            TestStatus::Fail => s.fail += 1,
            TestStatus::Partial => s.partial += 1,
            TestStatus::NotTested => s.not_tested += 1,
        }
    }
    s
}

/// Computes before/after status and key latency/memory metric diffs against a baseline JSON report,
/// explicitly validating `schema_version` compatibility before interpreting metric diffs.
pub fn compare_reports(baseline: &HarnessReport, current: &HarnessReport) -> RegressionComparison {
    let schema_compatible = baseline.schema_version == current.schema_version;
    let schema_warning = (!schema_compatible).then(|| {
        format!(
            "Baseline schema_version={} differs from current schema_version={}; renamed tests or process-attribution changes may not be directly comparable.",
            baseline.schema_version, current.schema_version
        )
    });

    let base_map: BTreeMap<&str, &TestCaseResult> =
        baseline.results.iter().map(|r| (r.id.as_str(), r)).collect();
    let mut status_changes = Vec::new();
    let mut has_regressions = false;

    for cur in &current.results {
        if let Some(prev) = base_map.get(cur.id.as_str()) {
            if prev.status != cur.status {
                let regression = matches!(
                    (prev.status, cur.status),
                    (TestStatus::Pass, TestStatus::Fail | TestStatus::Partial | TestStatus::NotTested)
                        | (TestStatus::Partial, TestStatus::Fail)
                        | (TestStatus::NotTested, TestStatus::Fail)
                );
                if regression && schema_compatible {
                    has_regressions = true;
                }
                status_changes.push(StatusChange {
                    id: cur.id.clone(),
                    before: prev.status,
                    after: cur.status,
                    regression,
                });
            }
        }
    }

    let mut metric_deltas = Vec::new();
    let extract_metric = |rep: &HarnessReport, test_id: &str, field: &str| -> Option<f64> {
        rep.results
            .iter()
            .find(|r| r.id == test_id)
            .and_then(|r| r.details.get(field))
            .and_then(|v| v.as_f64())
    };
    let tracked: &[(&str, &str, &str)] = &[
        ("perf.dxgi_capture_latency", "copyMapSwizzleP50Us", "dxgi_copy_map_p50Us"),
        ("perf.dxgi_capture_latency", "copyMapSwizzleP95Us", "dxgi_copy_map_p95Us"),
        ("perf.gdi_capture_latency", "p50Us", "gdi_fallback_p50Us"),
        ("perf.gdi_capture_latency", "p95Us", "gdi_fallback_p95Us"),
        ("perf.gdi_capture_latency", "p99Us", "gdi_fallback_p99Us"),
        ("perf.gdi_capture_latency", "meanUs", "gdi_fallback_meanUs"),
        ("perf.dwm_pacing_and_app_resources", "dwmRefreshCountDelta", "dwm_refresh_count_delta"),
        ("perf.dwm_pacing_and_app_resources", "framesDroppedDelta", "dwm_frames_dropped_delta"),
        ("perf.dwm_pacing_and_app_resources", "framesMissedDelta", "dwm_frames_missed_delta"),
        ("perf.dwm_pacing_and_app_resources", "winthemeTotalWorkingSetMb", "wintheme_tree_working_set_mb"),
        ("perf.dwm_pacing_and_app_resources", "winthemeTotalPrivateBytesMb", "wintheme_tree_private_bytes_mb"),
        ("perf.dwm_pacing_and_app_resources", "winthemeTotalHandles", "wintheme_tree_handles"),
    ];
    for &(test_id, field, metric_name) in tracked {
        if let (Some(b), Some(a)) = (
            extract_metric(baseline, test_id, field),
            extract_metric(current, test_id, field),
        ) {
            let delta = a - b;
            let pct_change = if b.abs() > 1e-9 { (delta / b) * 100.0 } else { 0.0 };
            metric_deltas.push(MetricDelta {
                name: metric_name.to_string(),
                before: b,
                after: a,
                delta,
                pct_change,
            });
        }
    }

    RegressionComparison {
        baseline_timestamp_utc: baseline.timestamp_utc.clone(),
        baseline_schema_version: baseline.schema_version,
        current_schema_version: current.schema_version,
        schema_compatible,
        schema_warning,
        status_changes,
        metric_deltas,
        has_regressions,
    }
}

/// Writes an RGBA8 image buffer to disk as a PNG file using the workspace `png` crate.
pub fn write_png_rgba(path: &Path, width: u32, height: u32, rgba: &[u8]) -> Result<(), String> {
    if width == 0 || height == 0 {
        return Err("cannot write empty PNG dimensions".into());
    }
    let expected = (width as usize) * (height as usize) * 4;
    if rgba.len() < expected {
        return Err(format!(
            "RGBA buffer too small: got {}, expected {}",
            rgba.len(),
            expected
        ));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("create_dir_all failed: {e}"))?;
    }
    let file = std::fs::File::create(path).map_err(|e| format!("create PNG failed: {e}"))?;
    let writer = std::io::BufWriter::new(file);
    let mut encoder = png::Encoder::new(writer, width, height);
    encoder.set_color(png::ColorType::Rgba);
    encoder.set_depth(png::BitDepth::Eight);
    let mut png_writer = encoder
        .write_header()
        .map_err(|e| format!("PNG write_header failed: {e}"))?;
    png_writer
        .write_image_data(&rgba[..expected])
        .map_err(|e| format!("PNG write_image_data failed: {e}"))?;
    Ok(())
}

/// Renders a concise, deterministic human-readable Markdown report from a `HarnessReport`.
pub fn render_markdown_report(report: &HarnessReport) -> String {
    let mut md = String::new();
    md.push_str("# WinTheme Studio — Native Windows Integration Test Report\n\n");
    md.push_str(&format!("- **Timestamp (UTC)**: `{}`\n", report.timestamp_utc));
    md.push_str(&format!(
        "- **OS**: {} {} (Build {})\n",
        report.environment.os_name,
        report.environment.display_version,
        report.environment.build_number
    ));
    md.push_str(&format!(
        "- **Window Station / Desktop**: `{}` (Session {}, Remote: {}, Interactive Default Desktop: `{}`)\n",
        report.environment.desktop_name,
        report.environment.session_id,
        report.environment.is_remote_session,
        report.environment.is_interactive_default_desktop
    ));
    md.push_str(&format!(
        "- **Summary**: **{} PASS** · **{} FAIL** · **{} PARTIAL** · **{} NOT_TESTED** (Total: {})\n\n",
        report.summary.pass,
        report.summary.fail,
        report.summary.partial,
        report.summary.not_tested,
        report.summary.total
    ));

    if !report.environment.is_interactive_default_desktop {
        md.push_str(
            "> **Session Isolation Notice**: This run executed on a non-default / isolated desktop (`",
        );
        md.push_str(&report.environment.desktop_name);
        md.push_str(
            "`). Physical desktop checks (DXGI Desktop Duplication, live screen BitBlt, interactive DWM presentation) are explicitly marked `PARTIAL` or `NOT_TESTED` rather than faked.\n\n",
        );
    }

    md.push_str("## Test Results\n\n");
    md.push_str("| ID | Suite | Test | Status | Duration | Summary |\n");
    md.push_str("|---|---|---|---|---:|---|\n");
    for r in &report.results {
        md.push_str(&format!(
            "| `{}` | `{}` | {} | **{}** | {} ms | {} |\n",
            r.id,
            r.suite,
            r.name,
            r.status.as_str(),
            r.duration_ms,
            r.summary.replace('|', "\\|")
        ));
    }

    let incomplete: Vec<&TestCaseResult> = report
        .results
        .iter()
        .filter(|r| matches!(r.status, TestStatus::Partial | TestStatus::NotTested | TestStatus::Fail))
        .collect();
    if !incomplete.is_empty() {
        md.push_str("\n## Incomplete / Failed Checks & Required Actions\n\n");
        for r in incomplete {
            md.push_str(&format!("### `{}` — {}\n", r.id, r.status.as_str()));
            if let Some(reason) = &r.reason {
                md.push_str(&format!("- **Reason**: {reason}\n"));
            }
            if let Some(needed) = &r.needed_to_complete {
                md.push_str(&format!("- **Needed to complete**: {needed}\n"));
            }
            if !r.artifacts.is_empty() {
                md.push_str(&format!("- **Artifacts**: {}\n", r.artifacts.join(", ")));
            }
            md.push('\n');
        }
    }

    if let Some(cmp) = &report.comparison {
        md.push_str("## Regression Comparison vs Baseline\n\n");
        md.push_str(&format!(
            "- **Baseline**: `{}` (schema v{} vs v{}, compatible=`{}`) · **Regressions Detected**: `{}`\n",
            cmp.baseline_timestamp_utc,
            cmp.baseline_schema_version,
            cmp.current_schema_version,
            cmp.schema_compatible,
            cmp.has_regressions
        ));
        if let Some(warn) = &cmp.schema_warning {
            md.push_str(&format!("- **Schema Warning**: {warn}\n"));
        }
        md.push('\n');
        if !cmp.status_changes.is_empty() {
            md.push_str("| Test ID | Before | After | Regression |\n|---|---|---|---|\n");
            for sc in &cmp.status_changes {
                md.push_str(&format!(
                    "| `{}` | {} | {} | {} |\n",
                    sc.id,
                    sc.before.as_str(),
                    sc.after.as_str(),
                    if sc.regression { "YES" } else { "no" }
                ));
            }
            md.push('\n');
        }
        if !cmp.metric_deltas.is_empty() {
            md.push_str("| Metric | Before | After | Delta | % Change |\n|---|---:|---:|---:|---:|\n");
            for m in &cmp.metric_deltas {
                md.push_str(&format!(
                    "| `{}` | {:.2} | {:.2} | {:+.2} | {:+.1}% |\n",
                    m.name, m.before, m.after, m.delta, m.pct_change
                ));
            }
            md.push('\n');
        }
    }

    md
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample_env() -> session::EnvironmentContext {
        session::EnvironmentContext {
            os_name: "Windows 11".into(),
            display_version: "24H2".into(),
            build_number: 26200,
            session_id: 1,
            desktop_name: "Default".into(),
            is_remote_session: false,
            is_interactive_default_desktop: true,
            virtual_screen: (0, 0, 1920, 1080),
            monitor_count: 1,
            running_wintheme_pids: vec![],
            running_webview2_pids: vec![],
            wintheme_webview2_pids: vec![],
            unrelated_os_webview2_count: 0,
        }
    }

    #[test]
    fn regression_comparison_flags_pass_to_fail_and_computes_latency_delta() {
        let base = HarnessReport::new(
            sample_env(),
            vec![
                TestCaseResult {
                    id: "dwm.composition".into(),
                    suite: "dwm".into(),
                    name: "DWM".into(),
                    status: TestStatus::Pass,
                    duration_ms: 2,
                    summary: "ok".into(),
                    reason: None,
                    needed_to_complete: None,
                    artifacts: vec![],
                    details: serde_json::json!({}),
                },
                TestCaseResult {
                    id: "perf.gdi_capture_latency".into(),
                    suite: "perf".into(),
                    name: "Latency".into(),
                    status: TestStatus::Pass,
                    duration_ms: 10,
                    summary: "ok".into(),
                    reason: None,
                    needed_to_complete: None,
                    artifacts: vec![],
                    details: serde_json::json!({ "p50Us": 1000.0, "p95Us": 2000.0 }),
                },
            ],
            vec![],
        );
        let cur = HarnessReport::new(
            sample_env(),
            vec![
                TestCaseResult {
                    id: "dwm.composition".into(),
                    suite: "dwm".into(),
                    name: "DWM".into(),
                    status: TestStatus::Fail,
                    duration_ms: 2,
                    summary: "failed".into(),
                    reason: Some("disabled".into()),
                    needed_to_complete: None,
                    artifacts: vec![],
                    details: serde_json::json!({}),
                },
                TestCaseResult {
                    id: "perf.gdi_capture_latency".into(),
                    suite: "perf".into(),
                    name: "Latency".into(),
                    status: TestStatus::Pass,
                    duration_ms: 10,
                    summary: "ok".into(),
                    reason: None,
                    needed_to_complete: None,
                    artifacts: vec![],
                    details: serde_json::json!({ "p50Us": 800.0, "p95Us": 1500.0 }),
                },
            ],
            vec![],
        );

        let cmp = compare_reports(&base, &cur);
        assert!(cmp.schema_compatible);
        assert!(cmp.has_regressions);
        assert_eq!(cmp.status_changes.len(), 1);
        assert!(cmp.status_changes[0].regression);
        let p50 = cmp
            .metric_deltas
            .iter()
            .find(|m| m.name == "gdi_fallback_p50Us")
            .unwrap();
        assert!((p50.delta + 200.0).abs() < 1e-6);
        assert!((p50.pct_change + 20.0).abs() < 1e-6);

        // Incompatible schema versions must be explicitly surfaced instead of silently compared.
        let mut old_base = base.clone();
        old_base.schema_version = 1;
        let mismatch = compare_reports(&old_base, &cur);
        assert!(!mismatch.schema_compatible);
        assert!(mismatch.schema_warning.is_some());
        assert!(!mismatch.has_regressions);
    }
}
