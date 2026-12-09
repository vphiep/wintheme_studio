//! Collision scoring between an island placement and the foreground app's protected regions.
//!
//! A region's weight combines how important it is, whether it is interactive and how persistent
//! it is (a toolbar vs. a transient tooltip). Its contribution combines how much of the REGION the
//! island hides (can the user still reach it?) with how much of the ISLAND sits over it (visual
//! intrusion). A small button hidden completely scores high; a sliver over a wide address bar
//! scores low.

use serde::Serialize;

use super::geometry::Rect;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum RegionSource {
    /// Real control bounds from UI Automation.
    UiAutomation,
    /// Template from a matched app profile.
    Profile,
    /// Generic title-bar template (caption buttons).
    Generic,
    /// User-defined protected region.
    Manual,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ProtectedRegion {
    pub rect: Rect,
    /// 0..=1: how bad it is to hide it.
    pub importance: f32,
    /// 0..=1: 1 = clickable / typeable.
    pub interactivity: f32,
    /// 0..=1: 1 = always there (toolbar), low = transient or estimated.
    pub persistence: f32,
    pub label: String,
    pub source: RegionSource,
}

impl ProtectedRegion {
    pub fn new(
        rect: Rect,
        importance: f32,
        interactivity: f32,
        persistence: f32,
        label: &str,
        source: RegionSource,
    ) -> Self {
        Self {
            rect,
            importance: importance.clamp(0.0, 1.0),
            interactivity: interactivity.clamp(0.0, 1.0),
            persistence: persistence.clamp(0.0, 1.0),
            label: label.to_string(),
            source,
        }
    }

    pub fn weight(&self) -> f32 {
        self.importance * (0.55 + 0.45 * self.interactivity) * (0.6 + 0.4 * self.persistence)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct CollisionScore {
    /// 0 = free. Compare with the policy thresholds.
    pub score: f32,
    /// Fraction of the (spacing-inflated) island over any protected region.
    pub obstructed: f32,
    pub hits: u32,
    pub worst: Option<String>,
}

impl CollisionScore {
    pub const FREE: CollisionScore = CollisionScore {
        score: 0.0,
        obstructed: 0.0,
        hits: 0,
        worst: None,
    };
}

/// Scores `island` (physical px) against `regions`. `spacing` inflates the island first so
/// elements just next to it count as obstructed too.
pub fn score_placement(island: Rect, regions: &[ProtectedRegion], spacing: i32) -> CollisionScore {
    let probe = island.inflate(spacing.max(0));
    let probe_area = probe.area().max(1) as f32;
    let mut best = 0.0f32;
    let mut sum = 0.0f32;
    let mut worst: Option<&str> = None;
    let mut hits = 0u32;
    let mut covered = Rect::default();
    let mut covered_area = 0i64;
    for region in regions {
        let Some(hit) = probe.intersect(&region.rect) else {
            continue;
        };
        hits += 1;
        let hit_area = hit.area() as f32;
        let of_region = (hit_area / region.rect.area().max(1) as f32).min(1.0);
        let of_island = (hit_area / probe_area).min(1.0);
        let contribution = region.weight() * (0.75 * of_region + 0.25 * of_island);
        sum += contribution;
        if contribution > best {
            best = contribution;
            worst = Some(region.label.as_str());
        }
        // Approximate obstructed fraction (bounding union of the hits; diagnostics only).
        covered = covered.union(&hit);
        covered_area += hit.area();
    }
    // The worst region dominates; many small partial overlaps add up, but slowly.
    let score = best + 0.35 * (sum - best);
    let obstructed = (covered.area().min(covered_area) as f32 / probe_area).min(1.0);
    CollisionScore {
        score,
        obstructed,
        hits,
        worst: worst.map(str::to_string),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn region(rect: Rect, importance: f32) -> ProtectedRegion {
        ProtectedRegion::new(rect, importance, 1.0, 1.0, "r", RegionSource::UiAutomation)
    }

    #[test]
    fn no_overlap_scores_zero() {
        let island = Rect::from_xywh(828, 12, 264, 42);
        let s = score_placement(island, &[region(Rect::from_xywh(1780, 0, 140, 32), 1.0)], 8);
        assert_eq!(s.score, 0.0);
        assert_eq!(s.hits, 0);
    }

    #[test]
    fn small_button_fully_hidden_scores_high() {
        let island = Rect::from_xywh(828, 12, 264, 42);
        let button = region(Rect::from_xywh(940, 16, 32, 28), 0.8);
        let s = score_placement(island, &[button], 8);
        assert!(
            s.score > 0.6,
            "hidden button must be a real collision, got {}",
            s.score
        );
    }

    #[test]
    fn sliver_over_wide_address_bar_scores_low() {
        let island = Rect::from_xywh(828, 12, 264, 42);
        let omnibox = region(Rect::new(130, 44, 1700, 76), 0.85);
        let s = score_placement(island, &[omnibox], 8);
        assert!(
            s.score > 0.0 && s.score < 0.2,
            "edge overlap is minor, got {}",
            s.score
        );
    }

    #[test]
    fn spacing_counts_near_misses_and_weights_matter() {
        let island = Rect::from_xywh(100, 10, 200, 40);
        let near = region(Rect::from_xywh(304, 10, 30, 30), 1.0); // 4 px to the right
        assert_eq!(score_placement(island, &[near.clone()], 0).hits, 0);
        assert_eq!(score_placement(island, &[near], 8).hits, 1);
        let drag = ProtectedRegion::new(
            Rect::from_xywh(100, 10, 200, 40),
            0.1,
            0.0,
            0.3,
            "drag",
            RegionSource::Profile,
        );
        let tab = ProtectedRegion::new(
            Rect::from_xywh(100, 10, 200, 40),
            0.6,
            1.0,
            1.0,
            "tab",
            RegionSource::UiAutomation,
        );
        assert!(
            score_placement(island, &[drag], 0).score < score_placement(island, &[tab], 0).score
        );
    }

    #[test]
    fn many_partial_overlaps_accumulate_slowly() {
        let island = Rect::from_xywh(0, 0, 400, 40);
        let one = vec![region(Rect::from_xywh(0, 30, 100, 40), 0.5)];
        let many: Vec<_> = (0..4)
            .map(|i| region(Rect::from_xywh(i * 100, 30, 100, 40), 0.5))
            .collect();
        let a = score_placement(island, &one, 0).score;
        let b = score_placement(island, &many, 0).score;
        assert!(b > a && b < a * 4.0);
    }
}
