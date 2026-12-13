//! Placement decisions: candidate placements (center -> compact -> left -> right -> auto-hide),
//! the choice for one evaluation, and the stabiliser that adds hysteresis, dwell time and the
//! restore delay so the island never oscillates. Pure: time is passed in as milliseconds.

use serde::Serialize;

use crate::models::liquid_glass::{
    SmartAppKind, SmartCollisionFallback, SmartFullscreenBehavior, SmartSensitivity,
};

use super::classify::WindowClass;
use super::collision::{score_placement, CollisionScore, ProtectedRegion};
use super::geometry::Rect;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum IslandPosition {
    Default,
    Compact,
    Left,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum AutoVisibility {
    Visible,
    AutoHidden,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Placement {
    pub position: IslandPosition,
    /// Island centre as a fraction of the work-area width (`None` = the configured anchor).
    pub center_frac: Option<f32>,
    pub visibility: AutoVisibility,
}

impl Placement {
    pub const DEFAULT: Placement = Placement {
        position: IslandPosition::Default,
        center_frac: None,
        visibility: AutoVisibility::Visible,
    };
    pub const HIDDEN: Placement = Placement {
        position: IslandPosition::Default,
        center_frac: None,
        visibility: AutoVisibility::AutoHidden,
    };

    pub fn compact() -> Placement {
        Placement {
            position: IslandPosition::Compact,
            ..Self::DEFAULT
        }
    }

    pub fn is_visible(&self) -> bool {
        self.visibility == AutoVisibility::Visible
    }

    /// How disruptive a placement is: higher = further from the user's configured island.
    pub fn rank(&self) -> u8 {
        if !self.is_visible() {
            return 4;
        }
        match self.position {
            IslandPosition::Default => 0,
            IslandPosition::Compact => 1,
            IslandPosition::Left => 2,
            IslandPosition::Right => 3,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum DecisionReason {
    /// Smart Island off, overlay closed, or nothing to evaluate.
    Disabled,
    Desktop,
    OtherMonitor,
    OcclusionOff,
    NoCollision,
    Collision,
    NoSafePosition,
    FullscreenVideo,
    FullscreenGame,
    FullscreenApp,
    ExclusiveFullscreen,
    FullscreenCompact,
    FullscreenKeep,
    EdgeReveal,
    OwnPlayer,
    /// One of our own windows (Studio, the island) is in front.
    OwnWindow,
    /// The user pressed "Recenter": the island stays centred for the app that was in front.
    ManualCenter,
}

impl DecisionReason {
    /// Changes the user must not wait for: stepping aside for fullscreen, a top-edge reveal,
    /// or a reset because the feature was switched off.
    fn is_immediate(self) -> bool {
        matches!(
            self,
            Self::FullscreenVideo
                | Self::FullscreenGame
                | Self::FullscreenApp
                | Self::ExclusiveFullscreen
                | Self::FullscreenCompact
                | Self::EdgeReveal
                | Self::OwnPlayer
                | Self::Disabled
        )
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Decision {
    pub placement: Placement,
    pub reason: DecisionReason,
}

impl Decision {
    pub fn new(placement: Placement, reason: DecisionReason) -> Self {
        Self { placement, reason }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Thresholds {
    /// A placement scoring at or above this collides.
    pub enter: f32,
    /// Returning to a less disruptive placement needs a score below this (hysteresis).
    pub leave: f32,
    /// Above this even the compact island is too intrusive: hide instead.
    pub severe: f32,
}

pub fn thresholds(sensitivity: SmartSensitivity) -> Thresholds {
    let enter = match sensitivity {
        SmartSensitivity::Low => 0.42,
        SmartSensitivity::Medium => 0.30,
        SmartSensitivity::High => 0.20,
    };
    Thresholds {
        enter,
        leave: enter * 0.55,
        severe: enter * 2.0,
    }
}

/// Side positions tried in order (fraction of the work-area width for the island centre).
pub const LEFT_FRACS: [f32; 2] = [0.27, 0.17];
pub const RIGHT_FRACS: [f32; 2] = [0.73, 0.83];

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
pub struct Candidate {
    pub placement: Placement,
    pub rect: Rect,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ScoredCandidate {
    pub candidate: Candidate,
    pub score: CollisionScore,
}

/// Island geometry on its monitor, physical px.
#[derive(Debug, Clone, Copy)]
pub struct CandidateGeometry {
    pub work_area: Rect,
    /// Top edge of the island body.
    pub top: i32,
    /// Resting island footprint (width, height).
    pub size: (i32, i32),
    /// Compact island footprint.
    pub compact_size: (i32, i32),
    /// Centre x of the configured (default) placement.
    pub default_center_x: i32,
}

#[derive(Debug, Clone, Copy)]
pub struct CandidateOptions {
    pub fallback: SmartCollisionFallback,
    pub allow_left: bool,
    pub allow_right: bool,
}

fn centered(cx: i32, top: i32, (w, h): (i32, i32), work: &Rect) -> Rect {
    let mut left = cx - w / 2;
    if work.width() >= w {
        left = left.clamp(work.left, work.right - w);
    }
    Rect::from_xywh(left, top, w, h)
}

/// Candidates in decision order; the auto-hide fallback is implicit (see `decide_windowed`).
pub fn build_candidates(geo: &CandidateGeometry, opts: &CandidateOptions) -> Vec<Candidate> {
    let mut out = vec![Candidate {
        placement: Placement::DEFAULT,
        rect: centered(geo.default_center_x, geo.top, geo.size, &geo.work_area),
    }];
    if opts.fallback == SmartCollisionFallback::AutoHide {
        return out;
    }
    out.push(Candidate {
        placement: Placement::compact(),
        rect: centered(
            geo.default_center_x,
            geo.top,
            geo.compact_size,
            &geo.work_area,
        ),
    });
    if opts.fallback != SmartCollisionFallback::Reposition {
        return out;
    }
    let side = |position: IslandPosition, frac: f32| {
        let cx = geo.work_area.left + (geo.work_area.width() as f32 * frac).round() as i32;
        Candidate {
            placement: Placement {
                position,
                center_frac: Some(frac),
                visibility: AutoVisibility::Visible,
            },
            rect: centered(cx, geo.top, geo.size, &geo.work_area),
        }
    };
    if opts.allow_left {
        out.extend(LEFT_FRACS.iter().map(|f| side(IslandPosition::Left, *f)));
    }
    if opts.allow_right {
        out.extend(RIGHT_FRACS.iter().map(|f| side(IslandPosition::Right, *f)));
    }
    out
}

pub fn score_candidates(
    candidates: &[Candidate],
    regions: &[ProtectedRegion],
    spacing: i32,
) -> Vec<ScoredCandidate> {
    candidates
        .iter()
        .map(|c| ScoredCandidate {
            candidate: *c,
            score: score_placement(c.rect, regions, spacing),
        })
        .collect()
}

/// One evaluation for a normal/maximized foreground window.
pub fn decide_windowed(
    scored: &[ScoredCandidate],
    current: &Placement,
    th: &Thresholds,
    fallback: SmartCollisionFallback,
    prefer_center: bool,
) -> Decision {
    let reason_for = |p: &Placement| {
        if p.position == IslandPosition::Default {
            DecisionReason::NoCollision
        } else {
            DecisionReason::Collision
        }
    };
    // Without "prefer center" a side placement that still works is kept (fewer moves).
    if !prefer_center && current.is_visible() && current.position != IslandPosition::Default {
        if let Some(c) = scored.iter().find(|c| c.candidate.placement == *current) {
            if c.score.score < th.enter {
                return Decision::new(*current, reason_for(current));
            }
        }
    }
    for c in scored {
        let p = &c.candidate.placement;
        // Going back to something less disruptive than where the island is now needs a
        // clearly free spot (leave threshold); staying or stepping further needs only "free".
        let limit = if current.is_visible() && p.rank() < current.rank() {
            th.leave
        } else {
            th.enter
        };
        if c.score.score < limit {
            return Decision::new(*p, reason_for(p));
        }
    }
    // A normal / maximized window never makes the island vanish unless the user chose that
    // fallback: a fully covered top band (a maximized browser's tabs + address bar) only
    // compacts it. Hiding stays for fullscreen apps and the explicit auto-hide fallback.
    let allow_hide = fallback == SmartCollisionFallback::AutoHide;
    let compact = scored
        .iter()
        .find(|c| c.candidate.placement.position == IslandPosition::Compact);
    match compact {
        Some(c) if c.score.score < th.severe || !allow_hide => {
            Decision::new(Placement::compact(), DecisionReason::NoSafePosition)
        }
        _ if allow_hide => Decision::new(Placement::HIDDEN, DecisionReason::NoSafePosition),
        _ => Decision::new(Placement::DEFAULT, DecisionReason::NoSafePosition),
    }
}

#[derive(Debug, Clone, Copy)]
pub struct FullscreenInput {
    pub kind: SmartAppKind,
    pub class: WindowClass,
    pub behavior: SmartFullscreenBehavior,
    /// The cursor is parked at the top edge and reveal is allowed for this app.
    pub edge_reveal: bool,
    /// The user pinned a media player with "Always visible": instead of hiding, the island
    /// stays as a compact pill over fullscreen video/apps (never over games or exclusive mode).
    pub pinned_always_visible: bool,
}

/// Our own window (Studio, the island itself) is in front: there is no other app to avoid. A
/// visible placement stays as it is (clicking the island must not move it), but the island is
/// never kept hidden for a fullscreen app or player that is no longer in front.
pub fn decide_own_window(current: Decision) -> Decision {
    if current.placement.is_visible() {
        current
    } else {
        Decision::new(Placement::DEFAULT, DecisionReason::OwnWindow)
    }
}

pub fn decide_fullscreen(f: &FullscreenInput) -> Decision {
    match f.behavior {
        SmartFullscreenBehavior::Keep => {
            Decision::new(Placement::DEFAULT, DecisionReason::FullscreenKeep)
        }
        SmartFullscreenBehavior::Compact => {
            Decision::new(Placement::compact(), DecisionReason::FullscreenCompact)
        }
        SmartFullscreenBehavior::AutoHide => {
            if f.edge_reveal {
                return Decision::new(Placement::compact(), DecisionReason::EdgeReveal);
            }
            if f.pinned_always_visible
                && f.kind != SmartAppKind::Game
                && f.class != WindowClass::ExclusiveFullscreen
            {
                return Decision::new(Placement::compact(), DecisionReason::FullscreenCompact);
            }
            let reason = match (f.kind, f.class) {
                (SmartAppKind::Game, _) => DecisionReason::FullscreenGame,
                (_, WindowClass::ExclusiveFullscreen) => DecisionReason::ExclusiveFullscreen,
                (SmartAppKind::VideoPlayer | SmartAppKind::Browser, _) => {
                    DecisionReason::FullscreenVideo
                }
                _ => DecisionReason::FullscreenApp,
            };
            Decision::new(Placement::HIDDEN, reason)
        }
    }
}

/// Edge reveal is offered for fullscreen video/apps, never for games or exclusive mode.
pub fn edge_reveal_allowed(enabled: bool, kind: SmartAppKind, class: WindowClass) -> bool {
    enabled && kind != SmartAppKind::Game && class != WindowClass::ExclusiveFullscreen
}

#[derive(Debug, Clone, Copy)]
pub struct Timing {
    pub restore_delay_ms: u64,
    /// Minimum time between two visible moves (anti-oscillation).
    pub min_dwell_ms: u64,
}

#[derive(Debug, Clone, Copy, PartialEq)]
pub enum Step {
    /// Nothing to change.
    Hold,
    Apply {
        decision: Decision,
        animate: bool,
    },
    /// A change is pending; evaluate again at this time.
    Wait {
        until_ms: u64,
    },
}

/// Turns raw per-evaluation decisions into stable placement changes.
#[derive(Debug, Clone)]
pub struct Stabilizer {
    current: Decision,
    pending: Option<(Placement, u64)>,
    last_change_ms: Option<u64>,
}

impl Default for Stabilizer {
    fn default() -> Self {
        Self {
            current: Decision::new(Placement::DEFAULT, DecisionReason::Disabled),
            pending: None,
            last_change_ms: None,
        }
    }
}

impl Stabilizer {
    pub fn current(&self) -> Decision {
        self.current
    }

    fn commit(&mut self, raw: Decision, now: u64) -> Step {
        let animate = self.current.placement.is_visible() && raw.placement.is_visible();
        self.current = raw;
        self.pending = None;
        self.last_change_ms = Some(now);
        Step::Apply {
            decision: raw,
            animate,
        }
    }

    /// Applies a decision with no timing rules (e.g. right before a manual hide ends).
    pub fn force(&mut self, raw: Decision, now: u64) -> Step {
        if raw.placement == self.current.placement {
            self.current.reason = raw.reason;
            return Step::Hold;
        }
        match self.commit(raw, now) {
            Step::Apply { decision, .. } => Step::Apply {
                decision,
                animate: false,
            },
            other => other,
        }
    }

    pub fn step(&mut self, raw: Decision, now: u64, timing: &Timing) -> Step {
        if raw.placement == self.current.placement {
            self.current.reason = raw.reason;
            self.pending = None;
            return Step::Hold;
        }
        if raw.reason.is_immediate() {
            return self.commit(raw, now);
        }
        let dwell_until = self
            .last_change_ms
            .map(|t| t + timing.min_dwell_ms)
            .unwrap_or(0);
        if raw.placement.rank() > self.current.placement.rank() {
            // Stepping away from a collision: as soon as the dwell time allows.
            self.pending = None;
            return if now >= dwell_until {
                self.commit(raw, now)
            } else {
                Step::Wait {
                    until_ms: dwell_until,
                }
            };
        }
        // Returning towards the default: only once the better placement has held steadily.
        let since = match self.pending {
            Some((p, since)) if p == raw.placement => since,
            _ => {
                self.pending = Some((raw.placement, now));
                now
            }
        };
        let ready_at = (since + timing.restore_delay_ms).max(dwell_until);
        if now >= ready_at {
            self.commit(raw, now)
        } else {
            Step::Wait { until_ms: ready_at }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::services::smart_island::collision::RegionSource;
    use crate::services::smart_island::profiles::template_regions;

    const WORK: Rect = Rect::new(0, 0, 1920, 1032);
    const TIMING: Timing = Timing {
        restore_delay_ms: 650,
        min_dwell_ms: 600,
    };

    fn geo() -> CandidateGeometry {
        CandidateGeometry {
            work_area: WORK,
            top: 12,
            size: (264, 42),
            compact_size: (196, 32),
            default_center_x: 960,
        }
    }

    fn opts(fallback: SmartCollisionFallback) -> CandidateOptions {
        CandidateOptions {
            fallback,
            allow_left: true,
            allow_right: true,
        }
    }

    fn decide(
        regions: &[ProtectedRegion],
        current: &Placement,
        fallback: SmartCollisionFallback,
    ) -> Decision {
        let cands = build_candidates(&geo(), &opts(fallback));
        let scored = score_candidates(&cands, regions, 8);
        decide_windowed(
            &scored,
            current,
            &thresholds(SmartSensitivity::Medium),
            fallback,
            true,
        )
    }

    fn uia(rect: Rect, importance: f32, label: &str) -> ProtectedRegion {
        ProtectedRegion::new(
            rect,
            importance,
            1.0,
            1.0,
            label,
            RegionSource::UiAutomation,
        )
    }

    /// Chrome-like UIA result: `tabs` tabs of 240 px from x=8, omnibox on the second row.
    fn browser(tabs: i32) -> Vec<ProtectedRegion> {
        let mut v: Vec<_> = (0..tabs)
            .map(|i| uia(Rect::from_xywh(8 + i * 240, 0, 236, 34), 0.6, "tab"))
            .collect();
        v.push(uia(Rect::new(130, 44, 1700, 76), 0.85, "address_bar"));
        v.push(uia(Rect::new(1780, 0, 1920, 34), 0.75, "caption"));
        v
    }

    #[test]
    fn candidate_order_follows_spec() {
        let order: Vec<_> = build_candidates(&geo(), &opts(SmartCollisionFallback::Reposition))
            .iter()
            .map(|c| c.placement.position)
            .collect();
        use IslandPosition::*;
        assert_eq!(order, vec![Default, Compact, Left, Left, Right, Right]);
        let no_left = CandidateOptions {
            allow_left: false,
            ..opts(SmartCollisionFallback::Reposition)
        };
        assert!(build_candidates(&geo(), &no_left)
            .iter()
            .all(|c| c.placement.position != Left));
        assert_eq!(
            build_candidates(&geo(), &opts(SmartCollisionFallback::AutoHide)).len(),
            1
        );
        for c in build_candidates(&geo(), &opts(SmartCollisionFallback::Reposition)) {
            assert!(c.rect.left >= WORK.left && c.rect.right <= WORK.right);
        }
    }

    // Scenario A: desktop / nothing in the band.
    #[test]
    fn desktop_keeps_default() {
        let d = decide(&[], &Placement::DEFAULT, SmartCollisionFallback::Reposition);
        assert_eq!(d.placement, Placement::DEFAULT);
        assert_eq!(d.reason, DecisionReason::NoCollision);
    }

    // Scenario B (and the key acceptance rule): a maximized window alone never moves the island.
    #[test]
    fn maximized_generic_window_does_not_move_island() {
        let regions = template_regions(SmartAppKind::Generic, WORK, 1.0);
        assert_eq!(
            decide(
                &regions,
                &Placement::DEFAULT,
                SmartCollisionFallback::Reposition
            )
            .placement,
            Placement::DEFAULT
        );
    }

    #[test]
    fn maximized_browser_moves_only_on_real_collision() {
        let few = decide(
            &browser(3),
            &Placement::DEFAULT,
            SmartCollisionFallback::Reposition,
        );
        assert_eq!(
            few.placement,
            Placement::DEFAULT,
            "3 tabs end far left of centre"
        );
        let many = decide(
            &browser(7),
            &Placement::DEFAULT,
            SmartCollisionFallback::Reposition,
        );
        assert_ne!(
            many.placement,
            Placement::DEFAULT,
            "a tab under the island is a real collision"
        );
        assert!(many.placement.is_visible());
        // Profile fallback (no UIA) must not move it either.
        let est = template_regions(SmartAppKind::Browser, WORK, 1.0);
        assert_eq!(
            decide(
                &est,
                &Placement::DEFAULT,
                SmartCollisionFallback::Reposition
            )
            .placement,
            Placement::DEFAULT
        );
    }

    // Scenario C: IDE command centre under the island.
    #[test]
    fn ide_command_center_moves_island() {
        let regions = vec![
            uia(Rect::new(0, 0, 420, 34), 0.75, "menu"),
            uia(Rect::new(700, 4, 1220, 30), 0.85, "command_center"),
            uia(Rect::new(1660, 0, 1920, 34), 0.75, "caption"),
        ];
        let d = decide(
            &regions,
            &Placement::DEFAULT,
            SmartCollisionFallback::Reposition,
        );
        assert!(
            matches!(
                d.placement.position,
                IslandPosition::Left | IslandPosition::Right
            ),
            "{d:?}"
        );
        assert_eq!(d.reason, DecisionReason::Collision);
    }

    #[test]
    fn compact_is_tried_before_moving() {
        // A control that only the full-width island covers.
        let regions = vec![uia(Rect::new(1072, 14, 1100, 50), 0.8, "button")];
        let d = decide(
            &regions,
            &Placement::DEFAULT,
            SmartCollisionFallback::Reposition,
        );
        assert_eq!(d.placement.position, IslandPosition::Compact);
    }

    // Scenario F: nothing is free.
    #[test]
    fn no_safe_position_compacts_or_hides() {
        let wall: Vec<_> = (0..19)
            .map(|i| uia(Rect::from_xywh(i * 104, 0, 100, 50), 1.0, "button_row"))
            .collect();
        let d = decide(
            &wall,
            &Placement::DEFAULT,
            SmartCollisionFallback::Reposition,
        );
        assert_eq!(d.reason, DecisionReason::NoSafePosition);
        assert_eq!(
            d.placement.position,
            IslandPosition::Compact,
            "reposition never hides for a windowed app (maximized browser): compact"
        );
        assert!(d.placement.is_visible());
        let h = decide(&wall, &Placement::DEFAULT, SmartCollisionFallback::AutoHide);
        assert_eq!(h.placement, Placement::HIDDEN, "only the auto-hide fallback hides");
        let c = decide(&wall, &Placement::DEFAULT, SmartCollisionFallback::Compact);
        assert_eq!(
            c.placement.position,
            IslandPosition::Compact,
            "compact fallback never hides"
        );
        assert!(c.placement.is_visible());
        let light: Vec<_> = (0..19)
            .map(|i| uia(Rect::from_xywh(i * 104, 0, 100, 50), 0.4, "row"))
            .collect();
        let l = decide(
            &light,
            &Placement::DEFAULT,
            SmartCollisionFallback::Reposition,
        );
        assert_eq!(
            (l.placement.position, l.reason),
            (IslandPosition::Compact, DecisionReason::NoSafePosition)
        );
    }

    // Scenario D: fullscreen video hides, reveals compact at the top edge.
    #[test]
    fn fullscreen_video_hides_and_reveals() {
        let mut f = FullscreenInput {
            kind: SmartAppKind::Browser,
            class: WindowClass::BorderlessFullscreen,
            behavior: SmartFullscreenBehavior::AutoHide,
            edge_reveal: false,
            pinned_always_visible: false,
        };
        assert_eq!(
            decide_fullscreen(&f),
            Decision::new(Placement::HIDDEN, DecisionReason::FullscreenVideo)
        );
        f.edge_reveal = true;
        assert_eq!(
            decide_fullscreen(&f),
            Decision::new(Placement::compact(), DecisionReason::EdgeReveal)
        );
        f.edge_reveal = false;
        f.behavior = SmartFullscreenBehavior::Keep;
        assert_eq!(decide_fullscreen(&f).placement, Placement::DEFAULT);
        f.behavior = SmartFullscreenBehavior::Compact;
        assert_eq!(decide_fullscreen(&f).placement, Placement::compact());
    }

    // A media player pinned with "Always visible" stays as a compact pill over fullscreen
    // video/apps instead of hiding, but still steps aside for games and exclusive fullscreen.
    #[test]
    fn pinned_always_visible_stays_compact_except_games() {
        let mut f = FullscreenInput {
            kind: SmartAppKind::Browser,
            class: WindowClass::BorderlessFullscreen,
            behavior: SmartFullscreenBehavior::AutoHide,
            edge_reveal: false,
            pinned_always_visible: true,
        };
        assert_eq!(
            decide_fullscreen(&f),
            Decision::new(Placement::compact(), DecisionReason::FullscreenCompact)
        );
        f.kind = SmartAppKind::Game;
        assert_eq!(decide_fullscreen(&f).placement, Placement::HIDDEN);
        f.kind = SmartAppKind::Generic;
        f.class = WindowClass::ExclusiveFullscreen;
        assert_eq!(decide_fullscreen(&f).placement, Placement::HIDDEN);
    }

    // Scenario E: games hide, never reveal.
    #[test]
    fn games_hide_without_reveal() {
        assert!(!edge_reveal_allowed(
            true,
            SmartAppKind::Game,
            WindowClass::BorderlessFullscreen
        ));
        assert!(!edge_reveal_allowed(
            true,
            SmartAppKind::Generic,
            WindowClass::ExclusiveFullscreen
        ));
        assert!(edge_reveal_allowed(
            true,
            SmartAppKind::VideoPlayer,
            WindowClass::BorderlessFullscreen
        ));
        let f = FullscreenInput {
            kind: SmartAppKind::Game,
            class: WindowClass::ExclusiveFullscreen,
            behavior: SmartFullscreenBehavior::AutoHide,
            edge_reveal: false,
            pinned_always_visible: false,
        };
        assert_eq!(decide_fullscreen(&f).reason, DecisionReason::FullscreenGame);
    }

    #[test]
    fn hiding_for_fullscreen_is_immediate_restoring_waits() {
        let mut s = Stabilizer::default();
        let hide = Decision::new(Placement::HIDDEN, DecisionReason::FullscreenGame);
        assert!(matches!(
            s.step(hide, 1_000, &TIMING),
            Step::Apply { animate: false, .. }
        ));
        let show = Decision::new(Placement::DEFAULT, DecisionReason::Desktop);
        assert_eq!(s.step(show, 1_100, &TIMING), Step::Wait { until_ms: 1_750 });
        assert_eq!(s.step(show, 1_400, &TIMING), Step::Wait { until_ms: 1_750 });
        assert!(matches!(
            s.step(show, 1_750, &TIMING),
            Step::Apply { animate: false, .. }
        ));
        assert_eq!(s.current().placement, Placement::DEFAULT);
    }

    #[test]
    fn flapping_input_does_not_oscillate() {
        let mut s = Stabilizer::default();
        let left = Decision::new(
            Placement {
                position: IslandPosition::Left,
                center_frac: Some(0.27),
                visibility: AutoVisibility::Visible,
            },
            DecisionReason::Collision,
        );
        let home = Decision::new(Placement::DEFAULT, DecisionReason::NoCollision);
        let mut moves = 0;
        for i in 0..40u64 {
            let raw = if i % 2 == 0 { left } else { home };
            if let Step::Apply { .. } = s.step(raw, 10_000 + i * 100, &TIMING) {
                moves += 1;
            }
        }
        assert_eq!(
            moves, 1,
            "one move away, never back while the input keeps flapping"
        );
        assert_eq!(s.current().placement.position, IslandPosition::Left);
        // Once the default stays free (last flap at 13_900) it comes back after the restore delay.
        assert_eq!(
            s.step(home, 14_000, &TIMING),
            Step::Wait { until_ms: 14_550 }
        );
        assert!(matches!(
            s.step(home, 14_550, &TIMING),
            Step::Apply { animate: true, .. }
        ));
    }

    #[test]
    fn dwell_time_limits_back_to_back_moves() {
        let mut s = Stabilizer::default();
        let compact = Decision::new(Placement::compact(), DecisionReason::Collision);
        let right = Decision::new(
            Placement {
                position: IslandPosition::Right,
                center_frac: Some(0.73),
                visibility: AutoVisibility::Visible,
            },
            DecisionReason::Collision,
        );
        assert!(matches!(s.step(compact, 0, &TIMING), Step::Apply { .. }));
        assert_eq!(s.step(right, 200, &TIMING), Step::Wait { until_ms: 600 });
        assert!(matches!(
            s.step(right, 600, &TIMING),
            Step::Apply { animate: true, .. }
        ));
    }

    #[test]
    fn hysteresis_requires_clearly_free_default_to_return() {
        let left = Placement {
            position: IslandPosition::Left,
            center_frac: Some(0.27),
            visibility: AutoVisibility::Visible,
        };
        let th = thresholds(SmartSensitivity::Medium);
        // A small, low-importance control: scores between `leave` and `enter` at the default.
        let regions = vec![uia(Rect::new(940, 30, 980, 50), 0.3, "edge")];
        let cands = build_candidates(&geo(), &opts(SmartCollisionFallback::Reposition));
        let scored = score_candidates(&cands, &regions, 8);
        let s0 = scored[0].score.score;
        assert!(
            s0 > th.leave && s0 < th.enter,
            "test region must sit in the hysteresis band: {s0}"
        );
        let from_default = decide_windowed(
            &scored,
            &Placement::DEFAULT,
            &th,
            SmartCollisionFallback::Reposition,
            true,
        );
        assert_eq!(
            from_default.placement,
            Placement::DEFAULT,
            "not enough to leave"
        );
        let from_left = decide_windowed(
            &scored,
            &left,
            &th,
            SmartCollisionFallback::Reposition,
            true,
        );
        assert_ne!(
            from_left.placement,
            Placement::DEFAULT,
            "not free enough to come back"
        );
    }

    #[test]
    fn prefer_center_off_keeps_working_side() {
        let left = Placement {
            position: IslandPosition::Left,
            center_frac: Some(0.27),
            visibility: AutoVisibility::Visible,
        };
        let cands = build_candidates(&geo(), &opts(SmartCollisionFallback::Reposition));
        let scored = score_candidates(&cands, &[], 8);
        let th = thresholds(SmartSensitivity::Medium);
        assert_eq!(
            decide_windowed(
                &scored,
                &left,
                &th,
                SmartCollisionFallback::Reposition,
                false
            )
            .placement,
            left
        );
        assert_eq!(
            decide_windowed(
                &scored,
                &left,
                &th,
                SmartCollisionFallback::Reposition,
                true
            )
            .placement,
            Placement::DEFAULT
        );
    }

    #[test]
    fn force_skips_timing() {
        let mut s = Stabilizer::default();
        let _ = s.step(
            Decision::new(Placement::HIDDEN, DecisionReason::FullscreenVideo),
            0,
            &TIMING,
        );
        let show = Decision::new(Placement::DEFAULT, DecisionReason::Desktop);
        assert_eq!(
            s.force(show, 10),
            Step::Apply {
                decision: show,
                animate: false
            }
        );
    }

    #[test]
    fn own_window_in_front_never_keeps_the_island_hidden() {
        // Regression: closing our fullscreen player (or alt-tabbing from a game to Studio) left
        // the island hidden while Studio was in front.
        let hidden = Decision::new(Placement::HIDDEN, DecisionReason::OwnPlayer);
        let d = decide_own_window(hidden);
        assert_eq!(d.placement, Placement::DEFAULT);
        assert_eq!(d.reason, DecisionReason::OwnWindow);
        let mut st = Stabilizer::default();
        st.force(hidden, 0);
        // Coming back is a normal return (restore delay), not a jump.
        assert!(matches!(st.step(d, 100, &TIMING), Step::Wait { .. }));
        assert!(matches!(st.step(d, 800, &TIMING), Step::Apply { .. }));
        // A visible placement is kept as is: clicking the island must not move it.
        let left = Decision::new(
            Placement {
                position: IslandPosition::Left,
                center_frac: Some(0.27),
                visibility: AutoVisibility::Visible,
            },
            DecisionReason::Collision,
        );
        assert_eq!(decide_own_window(left), left);
    }
}
