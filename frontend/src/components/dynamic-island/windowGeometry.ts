import type { DynamicIslandMode, RoundedHitRect } from '../../types/liquidGlass';

/** Side padding (CSS DIP) matching `OVERLAY_PAD_X` in `dynamic_window_manager.rs`. */
export const OVERLAY_SIDE_PAD = 24;
/** Bottom shadow & spring-overshoot padding (CSS DIP) matching `OVERLAY_PAD_BOTTOM`. */
export const OVERLAY_BOTTOM_PAD = 26;
/** Gap between the island and side accessory pills. */
export const ACCESSORY_GAP = 10;
/** Extra halo reserved around an accessory pill for its glass shadow. */
export const ACCESSORY_SHADOW = 8;
/**
 * Stable expanded-hub envelope (CSS DIP) covering all Page Dock hub tabs (widest: queue 536px;
 * tallest: utilities 336 + 36px top dock = 372px). Holding this transparent HWND envelope while
 * expanded eliminates mid-spring Win32 `SetWindowPos` / swapchain reallocations across tab
 * switches; everything outside the live visual pill stays click-through via `WM_NCHITTEST`.
 */
export const EXPANDED_HUB_MIN_WIDTH = 536;
export const EXPANDED_HUB_MIN_HEIGHT = 372;
/**
 * Stable horizontal content width (CSS DIP) held across visible Dynamic Island overlay states.
 * Covers idle compact (264), idle notch (476), compact hover + dismiss rail (556), notifications
 * (444 + 60), standard media + side HUDs (552), and all 13 expanded Page Dock tabs + notch ears +
 * dismiss rail (536 + 36 + 60 = 632). Keeping HWND horizontal origin & width invariant while
 * visible eliminates the 1–2 VSync Win32 `SetWindowPos` vs out-of-process WebView2 DirectComposition
 * race that otherwise shifts & right-clips the pill during collapse/expand; transparent side wings
 * remain 100% click-through via `WS_EX_TRANSPARENT | WS_EX_LAYERED` + `WM_NCHITTEST`.
 */
export const OVERLAY_STABLE_HORIZONTAL_WIDTH = 640;

export type IslandWindowStateHint = 'idle' | 'hover' | 'expanded' | 'closing';

export type IslandPresentationViewKey =
  | 'view-lighting'
  | 'view-smart-compact'
  | 'view-compact'
  | 'view-media'
  | 'view-expanded';

/**
 * Single authoritative selector for the Island's active foreground content view.
 * Guarantees mutual exclusion across all five presentation branches so two views can never
 * mount simultaneously on the same React render.
 */
export function resolveActiveIslandView(params: {
  inLightingStudio: boolean;
  smartCompactActive: boolean;
  effectiveMode: DynamicIslandMode;
}): IslandPresentationViewKey {
  if (params.inLightingStudio) return 'view-lighting';
  if (params.smartCompactActive) return 'view-smart-compact';
  if (params.effectiveMode === 'compact') return 'view-compact';
  if (params.effectiveMode === 'media') return 'view-media';
  return 'view-expanded';
}

export interface OverlayWindowBounds {
  w: number;
  h: number;
}

/**
 * Resolves the target OS overlay bounds from logical content bounds while enforcing horizontal
 * width monotonicity (`next.w >= max(target.w, committed.w, OVERLAY_STABLE_HORIZONTAL_WIDTH)`)
 * across all visible states. Height grows immediately and shrinks cleanly after settle because
 * `HWND.top` (`py = phys_my`) and top-aligned DOM (`items-start`) never shift vertically.
 */
export function resolveOverlayWindowBounds(
  target: OverlayWindowBounds,
  committed: OverlayWindowBounds,
  minStableWidth = OVERLAY_STABLE_HORIZONTAL_WIDTH
): OverlayWindowBounds {
  const rw = Math.max(0, Math.round(target.w));
  const rh = Math.max(0, Math.round(target.h));
  if (rw <= 0 || rh <= 0) {
    return { w: 0, h: 0 };
  }
  return {
    w: Math.max(rw, committed.w > 0 ? committed.w : 0, Math.round(minStableWidth)),
    h: rh,
  };
}

/**
 * Determines whether the Dynamic Island clip container actually requires a `data:image/svg+xml`
 * CSS backdrop mask. When the WebGL2 live lens (`glOn`) is active, zero CSS `backdrop-filter`
 * elements are mounted; when the silhouette is a pure rounded rectangle (`isPureRoundedRect`),
 * Chromium natively clips CSS `backdrop-filter` to `border-radius` + `overflow: hidden`.
 * Skipping unnecessary SVG data-URL masks prevents Blink from allocating hundreds of orphaned
 * `SVGImage` `Document` / `LocalFrame` objects and OS handles during hover/collapse cycles.
 */
export function shouldBuildClipSvgMask(params: {
  backdropEnabled: boolean;
  glOn: boolean;
  isPureRoundedRect: boolean;
}): boolean {
  return params.backdropEnabled && !params.glOn && !params.isPureRoundedRect;
}

export const ISLAND_BOUNDARY_SELECTOR =
  '[data-island-anchor], [data-island-hit], [data-island-portal], [data-island-popover]';

export const ISLAND_PORTAL_SELECTOR = '[data-island-portal], [data-island-popover]';

interface BoundaryNodeLike {
  closest?: (selector: string) => unknown;
  parentElement?: BoundaryNodeLike | null;
}

interface BoundaryRootLike {
  contains(node: never): boolean;
}

/**
 * Returns true if `target` lies inside the Island root wrapper OR any portalled surface that
 * logically belongs to the Island (`[data-island-portal]`, `[data-island-popover]`, etc.).
 * Prevents child-element and portalled-menu transitions from triggering Island-level unhover.
 */
export function isElementWithinIslandBoundary(
  target: unknown,
  root: BoundaryRootLike | { contains?: (node: unknown) => boolean } | null | undefined
): boolean {
  if (!target || typeof target !== 'object') return false;
  if (root && typeof root.contains === 'function') {
    try {
      if ((root.contains as (node: unknown) => boolean)(target)) return true;
    } catch {
      // Ignore non-Node / cross-realm targets
    }
  }
  const node = target as BoundaryNodeLike;
  if (typeof node.closest === 'function') {
    try {
      if (node.closest(ISLAND_BOUNDARY_SELECTOR)) return true;
    } catch {
      // Ignore
    }
  } else if (node.parentElement && typeof node.parentElement.closest === 'function') {
    try {
      if (node.parentElement.closest(ISLAND_BOUNDARY_SELECTOR)) return true;
    } catch {
      // Ignore
    }
  }
  return false;
}

export interface StableLayoutInputs {
  dimsWidth: number;
  dimsHeight: number;
  compactHoverWidth: number;
  effectiveMode: DynamicIslandMode;
  hovered: boolean;
  hoverExpandedVisual: boolean;
  smartCompactActive: boolean;
  inLightingStudio: boolean;
  showMusicSideHuds: boolean;
  musicSideHudExtra: number;
  silhouette: 'dynamic_island' | 'notch';
  dismissVisible: boolean;
  accessoryOffset: number;
  capsuleHeight: number;
  pillsAllowed: boolean;
  pillRailWidth: number;
}

/**
 * Computes the logical content footprint passed to `DynamicWindowManager`.
 * Unlike the previous fixed padding design, Idle compact state neither permanently reserves
 * `compactHoverWidth` nor reserves hidden left dismiss space.
 */
export function computeStableLayoutBounds(input: StableLayoutInputs): {
  width: number;
  height: number;
} {
  const sideHudExtra = input.showMusicSideHuds ? input.musicSideHudExtra : 0;
  const notchEarExtra = input.silhouette === 'notch' ? 36 : 0;
  const leftRail = input.dismissVisible
    ? input.accessoryOffset + input.capsuleHeight + ACCESSORY_SHADOW
    : 0;
  const rightRail =
    input.pillsAllowed && input.pillRailWidth > 0
      ? input.accessoryOffset + input.pillRailWidth + ACCESSORY_SHADOW
      : 0;
  const sideReserve = Math.max(0, Math.max(leftRail, rightRail) - OVERLAY_SIDE_PAD);

  const hoverActive =
    input.effectiveMode === 'compact' &&
    !input.smartCompactActive &&
    !input.inLightingStudio &&
    (input.hovered || input.hoverExpandedVisual);

  const expandedHubActive =
    (input.effectiveMode === 'expanded' || input.effectiveMode === 'interactive') &&
    !input.smartCompactActive &&
    !input.inLightingStudio;

  const stableBodyW = hoverActive
    ? Math.max(input.dimsWidth, input.compactHoverWidth)
    : expandedHubActive
    ? Math.max(input.dimsWidth, EXPANDED_HUB_MIN_WIDTH)
    : input.dimsWidth;

  const stableBodyH = expandedHubActive
    ? Math.max(input.dimsHeight, EXPANDED_HUB_MIN_HEIGHT)
    : input.dimsHeight;

  return {
    width: stableBodyW + sideHudExtra + notchEarExtra + 2 * sideReserve,
    height: stableBodyH,
  };
}

export function computeIslandWindowStateHint(params: {
  closing: boolean;
  quickSettingsOpen: boolean;
  expandedMode: boolean;
  hovered: boolean;
  hoverExpandedVisual: boolean;
}): IslandWindowStateHint {
  if (params.closing) return 'closing';
  if (params.quickSettingsOpen || params.expandedMode) return 'expanded';
  if (params.hovered || params.hoverExpandedVisual) return 'hover';
  return 'idle';
}

/**
 * Determines whether the top `IslandPageDock` bar should be mounted and add `TOP_DOCK_HEIGHT`.
 * On `iPhone Dynamic Island` (`dynamic_island`), dock page items only show while the user is
 * actively interacting (hovered, pressed, focused, popover open, or dragging files) and hide
 * cleanly on mouse leave. Also never renders inside `smartCompactActive` pills.
 */
export function shouldShowPageDock(params: {
  pageDockEnabled: boolean;
  islandOpenMode: boolean;
  inLightingStudio: boolean;
  isCompactMediaPill: boolean;
  smartCompactActive: boolean;
  isOverlayShowing: boolean;
  silhouette: 'dynamic_island' | 'notch';
  islandInteracting: boolean;
  openByDefault: boolean;
  /** Player pinned open: the dock steps aside until the pointer is back on the island. */
  pinnedOpen?: boolean;
}): boolean {
  if (
    !params.pageDockEnabled ||
    !params.islandOpenMode ||
    params.inLightingStudio ||
    params.isCompactMediaPill ||
    params.smartCompactActive ||
    !params.isOverlayShowing
  ) {
    return false;
  }
  if (params.silhouette === 'dynamic_island' || params.pinnedOpen) {
    return params.islandInteracting;
  }
  return params.openByDefault || params.islandInteracting;
}

/**
 * Samples live DOM bounding boxes for every interactive element and attaches its rounded corner
 * radius so `DynamicWindowManager` can perform exact rounded-rect Win32 hit-testing without
 * trapping clicks in outer shadows, top offsets, or corner triangles.
 */
export function measureInteractiveHitShapes(
  elements: Iterable<Element>,
  islandAnchor: Element | null,
  anchorRadius: number,
  popoverDefaultRadius = 20
): { regions: RoundedHitRect[]; popoverHeight: number | null; signature: string } {
  const regions: RoundedHitRect[] = [];
  let popoverHeight: number | null = null;
  const parts: string[] = [];

  for (const el of elements) {
    const rect = el.getBoundingClientRect();
    if (rect.width < 2 || rect.height < 2) continue;

    const isPopover = el.hasAttribute('data-island-popover');
    if (isPopover) {
      popoverHeight = rect.height;
    }

    let radius = 16;
    if (el === islandAnchor || el.hasAttribute('data-island-anchor')) {
      radius = anchorRadius;
    } else if (isPopover) {
      radius = popoverDefaultRadius;
    } else if (typeof window !== 'undefined' && typeof window.getComputedStyle === 'function') {
      const parsed = Number.parseFloat(window.getComputedStyle(el).borderTopLeftRadius);
      if (Number.isFinite(parsed) && parsed >= 0) {
        radius = parsed;
      } else {
        radius = Math.min(rect.width, rect.height) / 2;
      }
    }

    const r: RoundedHitRect = {
      x: Math.round(rect.left * 10) / 10,
      y: Math.round(rect.top * 10) / 10,
      width: Math.round(rect.width * 10) / 10,
      height: Math.round(rect.height * 10) / 10,
      radius: Math.round(Math.min(radius, rect.width / 2, rect.height / 2) * 10) / 10,
    };
    regions.push(r);
    parts.push(`${Math.round(r.x)},${Math.round(r.y)},${Math.round(r.width)},${Math.round(r.height)},${Math.round(r.radius)}`);
  }

  return {
    regions,
    popoverHeight,
    signature: `${parts.join(';')}|${popoverHeight !== null ? Math.round(popoverHeight) : ''}`,
  };
}
