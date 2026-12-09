//! Integer rectangles in physical (device) pixels. Win32 window, monitor and UI Automation
//! bounds are all physical when the process is per-monitor DPI aware, so every collision test
//! runs in this one space; DIP values are scaled with the monitor's DPI before they get here.

use serde::Serialize;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default, Serialize)]
pub struct Rect {
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
}

impl Rect {
    pub const fn new(left: i32, top: i32, right: i32, bottom: i32) -> Self {
        Self {
            left,
            top,
            right,
            bottom,
        }
    }

    pub fn from_xywh(x: i32, y: i32, w: i32, h: i32) -> Self {
        Self::new(x, y, x + w.max(0), y + h.max(0))
    }

    pub fn from_tuple(t: (i32, i32, i32, i32)) -> Self {
        Self::new(t.0, t.1, t.2, t.3)
    }

    /// Saturating: UI Automation may report arbitrary bounds (e.g. i32::MIN..i32::MAX), which
    /// must not overflow (a panic in debug builds, a wrapped size in release).
    pub fn width(&self) -> i32 {
        self.right.saturating_sub(self.left).max(0)
    }

    pub fn height(&self) -> i32 {
        self.bottom.saturating_sub(self.top).max(0)
    }

    pub fn area(&self) -> i64 {
        i64::from(self.width()) * i64::from(self.height())
    }

    pub fn is_empty(&self) -> bool {
        self.width() == 0 || self.height() == 0
    }

    pub fn center_x(&self) -> i32 {
        self.left.saturating_add(self.width() / 2)
    }

    pub fn intersect(&self, other: &Rect) -> Option<Rect> {
        let r = Rect::new(
            self.left.max(other.left),
            self.top.max(other.top),
            self.right.min(other.right),
            self.bottom.min(other.bottom),
        );
        (r.right > r.left && r.bottom > r.top).then_some(r)
    }

    pub fn intersects(&self, other: &Rect) -> bool {
        self.intersect(other).is_some()
    }

    pub fn inflate(&self, d: i32) -> Rect {
        Rect::new(
            self.left.saturating_sub(d),
            self.top.saturating_sub(d),
            self.right.saturating_add(d),
            self.bottom.saturating_add(d),
        )
    }

    pub fn union(&self, other: &Rect) -> Rect {
        if self.is_empty() {
            return *other;
        }
        if other.is_empty() {
            return *self;
        }
        Rect::new(
            self.left.min(other.left),
            self.top.min(other.top),
            self.right.max(other.right),
            self.bottom.max(other.bottom),
        )
    }

    /// True when `self` covers all of `other`, allowing `tol` px on every edge
    /// (borderless windows are often a pixel or two short or over).
    pub fn covers(&self, other: &Rect, tol: i32) -> bool {
        !self.is_empty()
            && !other.is_empty()
            && self.left <= other.left.saturating_add(tol)
            && self.top <= other.top.saturating_add(tol)
            && self.right >= other.right.saturating_sub(tol)
            && self.bottom >= other.bottom.saturating_sub(tol)
    }

    pub fn approx_eq(&self, other: &Rect, tol: i32) -> bool {
        let close = |a: i32, b: i32| (i64::from(a) - i64::from(b)).abs() <= i64::from(tol);
        close(self.left, other.left)
            && close(self.top, other.top)
            && close(self.right, other.right)
            && close(self.bottom, other.bottom)
    }

    /// Fraction of `self` covered by `other` (0..=1).
    pub fn coverage_by(&self, other: &Rect) -> f32 {
        let a = self.area();
        if a == 0 {
            return 0.0;
        }
        self.intersect(other)
            .map(|i| i.area() as f32 / a as f32)
            .unwrap_or(0.0)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extreme_bounds_do_not_overflow() {
        // Bounds as some UI Automation providers report them for virtual / off-screen content.
        let huge = Rect::new(i32::MIN, i32::MIN, i32::MAX, i32::MAX);
        assert_eq!(huge.width(), i32::MAX);
        assert!(!huge.is_empty());
        let band = Rect::new(0, 0, 1920, 80);
        assert_eq!(band.coverage_by(&huge), 1.0);
        assert!(huge.inflate(8).covers(&band, 0));
        assert!(!huge.approx_eq(&band, 4));
        let _ = huge.center_x();
    }

    #[test]
    fn intersection_union_and_cover() {
        let a = Rect::new(0, 0, 100, 50);
        let b = Rect::new(50, 25, 150, 75);
        assert_eq!(a.intersect(&b), Some(Rect::new(50, 25, 100, 50)));
        assert!(
            a.intersect(&Rect::new(100, 0, 120, 10)).is_none(),
            "touching edges do not intersect"
        );
        assert_eq!(a.union(&b), Rect::new(0, 0, 150, 75));
        assert!(Rect::new(-1, -1, 1921, 1081).covers(&Rect::new(0, 0, 1920, 1080), 0));
        assert!(Rect::new(1, 0, 1919, 1080).covers(&Rect::new(0, 0, 1920, 1080), 2));
        assert!(!Rect::new(0, 0, 1920, 1040).covers(&Rect::new(0, 0, 1920, 1080), 2));
        assert!((Rect::new(0, 0, 10, 10).coverage_by(&Rect::new(5, 0, 20, 10)) - 0.5).abs() < 1e-6);
    }
}
