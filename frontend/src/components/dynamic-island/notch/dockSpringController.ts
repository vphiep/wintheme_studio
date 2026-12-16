import {
  computeLiquidStretchScale,
  resolveDockMotionProfile,
  stepAnalyticalSpring,
  type DockMotionProfile,
  type SpringState,
} from '../../../animations/spring-physics.ts';

export interface DockItemGeometry {
  id: string;
  index: number;
  x: number;
  width: number;
}

interface ItemAnimState {
  scale: SpringState;
  liftY: SpringState;
  appliedIdle: boolean;
}

export interface DockIndicatorSnapshot {
  activeX: number;
  activeWidth: number;
  activeScaleX: number;
  activeOpacity: number;
  activeVelocity: number;
  hoverX: number;
  hoverWidth: number;
  hoverOpacity: number;
  running: boolean;
}

const SETTLED_ZERO: SpringState = { value: 0, velocity: 0, settled: true };
const SETTLED_ONE: SpringState = { value: 1, velocity: 0, settled: true };

/**
 * Single authoritative, interruptible, compositor-only spring controller for `IslandPageDock`.
 *
 * Design guarantees:
 * - Zero React renders per animation frame (and zero React renders during pointer sweeps).
 * - Zero forced synchronous layout inside `rAF`: item geometry (`offsetLeft`, `offsetWidth`)
 *   is batch-measured on mount / list change / ResizeObserver, never during animation ticks.
 * - True continuous velocity preservation when rapidly clicking or reversing directions.
 * - Pure GPU compositor writes (`transform: translate3d(...) scale(...)` and `opacity`).
 * - Idles completely (cancels `rAF`) once all springs reach their quality-calibrated rest threshold.
 */
export class DockSpringController {
  private profile: DockMotionProfile;
  private itemOrder: string[] = [];
  private geometries = new Map<string, DockItemGeometry>();
  private buttonEls = new Map<string, HTMLElement>();
  private iconEls = new Map<string, HTMLElement>();
  private activeIndicatorEl: HTMLElement | null = null;
  private hoverIndicatorEl: HTMLElement | null = null;
  private activeIndicatorBaseW = 28;
  private hoverIndicatorBaseW = 28;

  private activeId: string | null = null;
  private hoveredId: string | null = null;
  private pressedId: string | null = null;
  private activeInitialized = false;
  private disposed = false;

  private activeX: SpringState = { ...SETTLED_ZERO };
  private activeW: SpringState = { value: 28, velocity: 0, settled: true };
  private activeOpacity: SpringState = { ...SETTLED_ZERO };

  private hoverX: SpringState = { ...SETTLED_ZERO };
  private hoverW: SpringState = { value: 28, velocity: 0, settled: true };
  private hoverOpacity: SpringState = { ...SETTLED_ZERO };

  private itemStates = new Map<string, ItemAnimState>();

  private rafId = 0;
  private lastTimestamp: number | null = null;

  constructor(profile: DockMotionProfile = resolveDockMotionProfile('high', 1, false)) {
    this.profile = profile;
  }

  setProfile(profile: DockMotionProfile): void {
    const prevReduced = this.profile.reducedMotion;
    this.profile = profile;
    if (profile.reducedMotion && !prevReduced) {
      this.snapToTargets();
    } else if (!profile.enableHoverGlide && this.hoverOpacity.value > 0) {
      this.hoverOpacity = { ...SETTLED_ZERO };
      this.writeHoverIndicator();
    } else {
      this.wake();
    }
  }

  setIndicators(activeEl: HTMLElement | null, hoverEl: HTMLElement | null): void {
    this.activeIndicatorEl = activeEl;
    this.hoverIndicatorEl = hoverEl;
    if (activeEl && activeEl.offsetWidth > 0) this.activeIndicatorBaseW = activeEl.offsetWidth;
    if (hoverEl && hoverEl.offsetWidth > 0) this.hoverIndicatorBaseW = hoverEl.offsetWidth;
    this.writeAll();
  }

  setItemOrder(ids: readonly string[]): void {
    this.itemOrder = [...ids];
    const valid = new Set(ids);
    for (const key of this.itemStates.keys()) {
      if (!valid.has(key)) this.itemStates.delete(key);
    }
    for (const id of ids) {
      if (!this.itemStates.has(id)) {
        this.itemStates.set(id, {
          scale: { ...SETTLED_ONE },
          liftY: { ...SETTLED_ZERO },
          appliedIdle: true,
        });
      }
    }
  }

  registerItem(id: string, buttonEl: HTMLElement | null, iconEl: HTMLElement | null): void {
    if (buttonEl) this.buttonEls.set(id, buttonEl);
    else this.buttonEls.delete(id);

    if (iconEl) this.iconEls.set(id, iconEl);
    else this.iconEls.delete(id);
  }

  /**
   * Batched DOM read phase: reads `offsetLeft` and `offsetWidth` for all buttons in one pass,
   * never interleaved with writes. Safe to call from `useLayoutEffect` and `ResizeObserver`.
   */
  measureLayout(): boolean {
    if (this.disposed) return false;
    if (this.activeIndicatorEl && this.activeIndicatorEl.offsetWidth > 0) {
      this.activeIndicatorBaseW = this.activeIndicatorEl.offsetWidth;
    }
    if (this.hoverIndicatorEl && this.hoverIndicatorEl.offsetWidth > 0) {
      this.hoverIndicatorBaseW = this.hoverIndicatorEl.offsetWidth;
    }
    const next = new Map<string, DockItemGeometry>();
    for (let i = 0; i < this.itemOrder.length; i++) {
      const id = this.itemOrder[i];
      const el = this.buttonEls.get(id);
      if (!el) continue;
      const w = el.offsetWidth;
      if (w <= 0) continue;
      next.set(id, {
        id,
        index: i,
        x: el.offsetLeft,
        width: w,
      });
    }
    this.geometries = next;

    // On first valid layout measurement, place active indicator directly on the initial item
    // without sliding in from x=0.
    if (!this.activeInitialized && this.activeId) {
      const geom = this.geometries.get(this.activeId);
      if (geom) {
        this.activeInitialized = true;
        this.activeX = { value: geom.x, velocity: 0, settled: true };
        this.activeW = { value: geom.width, velocity: 0, settled: true };
        this.activeOpacity = { value: 1, velocity: 0, settled: true };
        this.writeActiveIndicator();
        this.snapItemStates();
        return true;
      }
    }

    if (this.activeInitialized && this.activeId) {
      const geom = this.geometries.get(this.activeId);
      if (geom && this.activeX.settled && this.activeW.settled) {
        // Layout resized while idle: follow cleanly without artificial bounce.
        this.activeX = { value: geom.x, velocity: 0, settled: true };
        this.activeW = { value: geom.width, velocity: 0, settled: true };
        this.writeActiveIndicator();
      } else if (geom) {
        this.wake();
      }
    }
    return this.geometries.size > 0;
  }

  /** Directly injects measured geometry (primarily for deterministic headless unit tests). */
  setGeometries(list: readonly DockItemGeometry[]): void {
    this.geometries.clear();
    this.itemOrder = list.map((g) => g.id);
    for (const g of list) {
      this.geometries.set(g.id, g);
      if (!this.itemStates.has(g.id)) {
        this.itemStates.set(g.id, {
          scale: { ...SETTLED_ONE },
          liftY: { ...SETTLED_ZERO },
          appliedIdle: true,
        });
      }
    }
    if (!this.activeInitialized && this.activeId) {
      const geom = this.geometries.get(this.activeId);
      if (geom) {
        this.activeInitialized = true;
        this.activeX = { value: geom.x, velocity: 0, settled: true };
        this.activeW = { value: geom.width, velocity: 0, settled: true };
        this.activeOpacity = { value: 1, velocity: 0, settled: true };
      }
    }
  }

  /**
   * Updates the single authoritative active item target.
   * Preserves exact mid-flight position & velocity when interrupting an active transition.
   */
  setActiveItem(id: string | null): void {
    if (this.disposed) return;
    if (this.activeId === id && this.activeInitialized) return;
    this.activeId = id;

    const geom = id ? this.geometries.get(id) : undefined;
    if (!this.activeInitialized && geom) {
      this.activeInitialized = true;
      this.activeX = { value: geom.x, velocity: 0, settled: true };
      this.activeW = { value: geom.width, velocity: 0, settled: true };
      this.activeOpacity = { value: 1, velocity: 0, settled: true };
      this.writeActiveIndicator();
      this.snapItemStates();
      return;
    }

    if (this.profile.reducedMotion) {
      this.snapToTargets();
      return;
    }

    if (geom) {
      this.activeX.settled = false;
      this.activeW.settled = false;
      this.activeOpacity.settled = false;
    } else {
      this.activeOpacity.settled = false;
    }
    this.markItemsUnsettled();
    this.wake();
  }

  /**
   * Updates pointer hover target without causing any React render.
   * When entering from rest, snaps hover indicator under the entered item so it fades in place;
   * when moving across items, glides continuously with preserved velocity.
   */
  setHoveredItem(id: string | null): void {
    if (this.disposed || this.hoveredId === id) return;
    const wasHidden = this.hoverOpacity.value < 0.04;
    this.hoveredId = id;

    if (this.profile.reducedMotion) {
      this.snapToTargets();
      return;
    }

    if (id && this.profile.enableHoverGlide) {
      const geom = this.geometries.get(id);
      if (geom) {
        if (wasHidden) {
          this.hoverX = { value: geom.x, velocity: 0, settled: true };
          this.hoverW = { value: geom.width, velocity: 0, settled: true };
        } else {
          this.hoverX.settled = false;
          this.hoverW.settled = false;
        }
        this.hoverOpacity.settled = false;
      }
    } else {
      this.hoverOpacity.settled = false;
    }

    this.markItemsUnsettled();
    this.wake();
  }

  setPressedItem(id: string | null): void {
    if (this.disposed || this.pressedId === id) return;
    this.pressedId = id;
    if (this.profile.reducedMotion) {
      this.snapToTargets();
      return;
    }
    this.markItemsUnsettled();
    this.wake();
  }

  /**
   * Advances all springs by `dtSeconds` (exact analytical step) and writes compositor styles.
   * Exposed for deterministic unit-testing at 60Hz, 120Hz, 144Hz, and 200Hz.
   */
  step(dtSeconds: number): boolean {
    if (this.disposed) return false;
    if (this.profile.reducedMotion) {
      this.snapToTargets();
      return false;
    }

    let anyActive = false;

    // 1. Active indicator pill + bottom dot
    const activeGeom = this.activeId ? this.geometries.get(this.activeId) : undefined;
    if (activeGeom) {
      this.activeX = stepAnalyticalSpring(
        this.activeX,
        activeGeom.x,
        this.profile.activeIndicator,
        dtSeconds
      );
      this.activeW = stepAnalyticalSpring(
        this.activeW,
        activeGeom.width,
        this.profile.activeIndicator,
        dtSeconds
      );
      this.activeOpacity = stepAnalyticalSpring(
        this.activeOpacity,
        1,
        this.profile.itemEmphasis,
        dtSeconds
      );
      if (!this.activeX.settled || !this.activeW.settled || !this.activeOpacity.settled) {
        anyActive = true;
      }
    } else {
      this.activeOpacity = stepAnalyticalSpring(
        this.activeOpacity,
        0,
        this.profile.itemEmphasis,
        dtSeconds
      );
      if (!this.activeOpacity.settled) anyActive = true;
    }
    this.writeActiveIndicator();

    // 2. Gliding hover highlight pill
    const hoverGeom =
      this.profile.enableHoverGlide && this.hoveredId
        ? this.geometries.get(this.hoveredId)
        : undefined;
    if (hoverGeom) {
      this.hoverX = stepAnalyticalSpring(
        this.hoverX,
        hoverGeom.x,
        this.profile.hoverIndicator,
        dtSeconds
      );
      this.hoverW = stepAnalyticalSpring(
        this.hoverW,
        hoverGeom.width,
        this.profile.hoverIndicator,
        dtSeconds
      );
      this.hoverOpacity = stepAnalyticalSpring(
        this.hoverOpacity,
        1,
        this.profile.itemEmphasis,
        dtSeconds
      );
      if (!this.hoverX.settled || !this.hoverW.settled || !this.hoverOpacity.settled) {
        anyActive = true;
      }
    } else if (!this.hoverOpacity.settled || this.hoverOpacity.value > 0) {
      this.hoverOpacity = stepAnalyticalSpring(
        this.hoverOpacity,
        0,
        this.profile.itemEmphasis,
        dtSeconds
      );
      if (!this.hoverOpacity.settled) anyActive = true;
    }
    this.writeHoverIndicator();

    // 3. Coordinated icon lift & scale emphasis (active, hovered, immediate neighbor, pressed)
    const hoveredIdx =
      this.hoveredId !== null ? (this.geometries.get(this.hoveredId)?.index ?? -1) : -1;

    for (let i = 0; i < this.itemOrder.length; i++) {
      const id = this.itemOrder[i];
      const st = this.itemStates.get(id);
      if (!st) continue;

      const { targetScale, targetLiftY } = this.computeItemTarget(id, i, hoveredIdx);
      const isRestTarget = targetScale === 1 && targetLiftY === 0;
      if (isRestTarget && st.scale.settled && st.liftY.settled && st.appliedIdle) {
        continue;
      }

      st.scale = stepAnalyticalSpring(st.scale, targetScale, this.profile.itemEmphasis, dtSeconds);
      st.liftY = stepAnalyticalSpring(st.liftY, targetLiftY, this.profile.itemEmphasis, dtSeconds);

      if (!st.scale.settled || !st.liftY.settled) {
        anyActive = true;
      }

      this.writeItemIcon(id, st, isRestTarget && st.scale.settled && st.liftY.settled);
    }

    return anyActive;
  }

  getSnapshot(): DockIndicatorSnapshot {
    return {
      activeX: this.activeX.value,
      activeWidth: this.activeW.value,
      activeScaleX: computeLiquidStretchScale(
        this.activeX.velocity,
        this.profile.enableLiquidStretch
      ),
      activeOpacity: this.activeOpacity.value,
      activeVelocity: this.activeX.velocity,
      hoverX: this.hoverX.value,
      hoverWidth: this.hoverW.value,
      hoverOpacity: this.hoverOpacity.value,
      running: this.rafId !== 0,
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.lastTimestamp = null;
    this.activeIndicatorEl = null;
    this.hoverIndicatorEl = null;
    this.buttonEls.clear();
    this.iconEls.clear();
    this.geometries.clear();
    this.itemStates.clear();
  }

  private computeItemTarget(
    id: string,
    index: number,
    hoveredIdx: number
  ): { targetScale: number; targetLiftY: number } {
    const isActive = id === this.activeId;
    const isHovered = id === this.hoveredId;
    const isPressed = id === this.pressedId;

    if (isPressed) {
      return {
        targetScale: 0.92,
        targetLiftY: isActive ? -0.6 : 0.4,
      };
    }
    if (isActive) {
      return {
        targetScale: isHovered ? 1.09 : 1.04,
        targetLiftY: -1.5,
      };
    }
    if (isHovered) {
      return {
        targetScale: 1.08,
        targetLiftY: -0.75,
      };
    }
    if (this.profile.enableNeighborEmphasis && hoveredIdx >= 0 && Math.abs(index - hoveredIdx) === 1) {
      return {
        targetScale: 1.03,
        targetLiftY: -0.3,
      };
    }
    return { targetScale: 1, targetLiftY: 0 };
  }

  private markItemsUnsettled(): void {
    for (const st of this.itemStates.values()) {
      st.scale.settled = false;
      st.liftY.settled = false;
    }
  }

  private snapToTargets(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.lastTimestamp = null;

    const activeGeom = this.activeId ? this.geometries.get(this.activeId) : undefined;
    if (activeGeom) {
      this.activeInitialized = true;
      this.activeX = { value: activeGeom.x, velocity: 0, settled: true };
      this.activeW = { value: activeGeom.width, velocity: 0, settled: true };
      this.activeOpacity = { value: 1, velocity: 0, settled: true };
    } else {
      this.activeOpacity = { ...SETTLED_ZERO };
    }

    const hoverGeom =
      this.profile.enableHoverGlide && this.hoveredId
        ? this.geometries.get(this.hoveredId)
        : undefined;
    if (hoverGeom) {
      this.hoverX = { value: hoverGeom.x, velocity: 0, settled: true };
      this.hoverW = { value: hoverGeom.width, velocity: 0, settled: true };
      this.hoverOpacity = { value: 1, velocity: 0, settled: true };
    } else {
      this.hoverOpacity = { ...SETTLED_ZERO };
    }

    this.snapItemStates();
    this.writeAll();
  }

  private snapItemStates(): void {
    const hoveredIdx =
      this.hoveredId !== null ? (this.geometries.get(this.hoveredId)?.index ?? -1) : -1;
    for (let i = 0; i < this.itemOrder.length; i++) {
      const id = this.itemOrder[i];
      const st = this.itemStates.get(id);
      if (!st) continue;
      const { targetScale, targetLiftY } = this.computeItemTarget(id, i, hoveredIdx);
      st.scale = { value: targetScale, velocity: 0, settled: true };
      st.liftY = { value: targetLiftY, velocity: 0, settled: true };
      this.writeItemIcon(id, st, targetScale === 1 && targetLiftY === 0);
    }
  }

  private writeAll(): void {
    this.writeActiveIndicator();
    this.writeHoverIndicator();
  }

  private writeActiveIndicator(): void {
    const el = this.activeIndicatorEl;
    if (!el) return;
    const op = Math.max(0, Math.min(1, this.activeOpacity.value));
    if (op <= 0.002) {
      el.style.opacity = '0';
      return;
    }
    const baseW = Math.max(1, this.activeIndicatorBaseW);
    const widthScale = this.activeW.value / baseW;
    const stretch = computeLiquidStretchScale(
      this.activeX.velocity,
      this.profile.enableLiquidStretch
    );
    const sx = widthScale * stretch;
    // Keep stretch centered on the pill's horizontal midpoint so edges expand symmetrically.
    const centerShift = (this.activeW.value * (1 - stretch)) / 2;
    const tx = this.activeX.value + centerShift;
    el.style.opacity = op >= 0.998 ? '1' : op.toFixed(3);
    el.style.transform = `translate3d(${tx.toFixed(2)}px, 0, 0) scaleX(${sx.toFixed(4)})`;
  }

  private writeHoverIndicator(): void {
    const el = this.hoverIndicatorEl;
    if (!el) return;
    const op = Math.max(0, Math.min(1, this.hoverOpacity.value));
    if (op <= 0.002) {
      el.style.opacity = '0';
      return;
    }
    const baseW = Math.max(1, this.hoverIndicatorBaseW);
    const sx = this.hoverW.value / baseW;
    el.style.opacity = op >= 0.998 ? '1' : op.toFixed(3);
    el.style.transform = `translate3d(${this.hoverX.value.toFixed(2)}px, 0, 0) scaleX(${sx.toFixed(4)})`;
  }

  private writeItemIcon(id: string, st: ItemAnimState, idle: boolean): void {
    const icon = this.iconEls.get(id);
    if (!icon) return;
    if (idle) {
      if (!st.appliedIdle) {
        icon.style.transform = '';
        st.appliedIdle = true;
      }
      return;
    }
    st.appliedIdle = false;
    icon.style.transform = `translate3d(0, ${st.liftY.value.toFixed(2)}px, 0) scale(${st.scale.value.toFixed(4)})`;
  }

  private wake(): void {
    if (this.disposed || this.rafId !== 0 || typeof requestAnimationFrame !== 'function') return;
    this.lastTimestamp = null;
    this.rafId = requestAnimationFrame(this.tick);
  }

  private tick = (now: number): void => {
    this.rafId = 0;
    if (this.disposed) return;
    // First frame after wake uses a nominal 8.33ms step only if no prior timestamp exists;
    // subsequent frames use the exact high-resolution rAF delta (sub-millisecond precision).
    const dt =
      this.lastTimestamp === null ? 1 / 120 : Math.max(0.0005, (now - this.lastTimestamp) / 1000);
    this.lastTimestamp = now;
    const keepGoing = this.step(dt);
    if (keepGoing && !this.disposed) {
      this.rafId = requestAnimationFrame(this.tick);
    } else {
      this.lastTimestamp = null;
    }
  };
}
