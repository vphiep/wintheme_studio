import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeIslandWindowStateHint,
  computeStableLayoutBounds,
  EXPANDED_HUB_MIN_HEIGHT,
  EXPANDED_HUB_MIN_WIDTH,
  ISLAND_BOUNDARY_SELECTOR,
  isElementWithinIslandBoundary,
  OVERLAY_SIDE_PAD,
  OVERLAY_STABLE_HORIZONTAL_WIDTH,
  resolveActiveIslandView,
  resolveOverlayWindowBounds,
  shouldBuildClipSvgMask,
  shouldShowPageDock,
} from './windowGeometry.ts';

test('Idle compact state does not reserve compactHoverWidth or hidden dismiss button space', () => {
  const idle = computeStableLayoutBounds({
    dimsWidth: 264,
    dimsHeight: 42,
    compactHoverWidth: 352,
    effectiveMode: 'compact',
    hovered: false,
    hoverExpandedVisual: false,
    smartCompactActive: false,
    inLightingStudio: false,
    showMusicSideHuds: false,
    musicSideHudExtra: 184,
    silhouette: 'dynamic_island',
    dismissVisible: false,
    accessoryOffset: 10,
    capsuleHeight: 34,
    pillsAllowed: false,
    pillRailWidth: 0,
  });

  assert.equal(idle.width, 264);
  assert.equal(idle.height, 42);
  assert.equal(OVERLAY_SIDE_PAD, 24);
});

test('Hover state expands layout bounds to compactHoverWidth and visible dismiss rail', () => {
  const hovered = computeStableLayoutBounds({
    dimsWidth: 264,
    dimsHeight: 42,
    compactHoverWidth: 352,
    effectiveMode: 'compact',
    hovered: true,
    hoverExpandedVisual: true,
    smartCompactActive: false,
    inLightingStudio: false,
    showMusicSideHuds: false,
    musicSideHudExtra: 184,
    silhouette: 'dynamic_island',
    dismissVisible: true,
    accessoryOffset: 10,
    capsuleHeight: 34,
    pillsAllowed: false,
    pillRailWidth: 0,
  });

  // dismiss rail = 10 + 34 + 8 = 52; sideReserve = 52 - 24 = 28 each side => 352 + 56 = 408
  assert.equal(hovered.width, 408);
  assert.equal(hovered.height, 42);
});

test('State hints map idle, hover, expanded, and closing deterministically', () => {
  assert.equal(
    computeIslandWindowStateHint({
      closing: true,
      quickSettingsOpen: true,
      expandedMode: true,
      hovered: true,
      hoverExpandedVisual: true,
    }),
    'closing'
  );
  assert.equal(
    computeIslandWindowStateHint({
      closing: false,
      quickSettingsOpen: true,
      expandedMode: false,
      hovered: false,
      hoverExpandedVisual: false,
    }),
    'expanded'
  );
  assert.equal(
    computeIslandWindowStateHint({
      closing: false,
      quickSettingsOpen: false,
      expandedMode: false,
      hovered: true,
      hoverExpandedVisual: true,
    }),
    'hover'
  );
  assert.equal(
    computeIslandWindowStateHint({
      closing: false,
      quickSettingsOpen: false,
      expandedMode: false,
      hovered: false,
      hoverExpandedVisual: false,
    }),
    'idle'
  );
});

test('iPhone Dynamic Island hides page dock items on mouse leave and when smartCompactActive', () => {
  const base = {
    pageDockEnabled: true,
    islandOpenMode: true,
    inLightingStudio: false,
    isCompactMediaPill: false,
    smartCompactActive: false,
    isOverlayShowing: true,
    silhouette: 'dynamic_island' as const,
    islandInteracting: true,
    openByDefault: true,
  };

  // Hovering iPhone Dynamic Island shows dock items
  assert.equal(shouldShowPageDock(base), true);

  // Mouse leave (!islandInteracting) hides dock items on iPhone Dynamic Island even when openByDefault=true
  assert.equal(shouldShowPageDock({ ...base, islandInteracting: false }), false);

  // Smart compact pill never displays dock items
  assert.equal(shouldShowPageDock({ ...base, smartCompactActive: true }), false);

  // Notch expanded mode retains top dock when openByDefault=true
  assert.equal(
    shouldShowPageDock({ ...base, silhouette: 'notch', islandInteracting: false }),
    true
  );
  assert.equal(
    shouldShowPageDock({
      ...base,
      silhouette: 'notch',
      islandInteracting: false,
      openByDefault: false,
    }),
    false
  );

  // Player pinned open (Notch too): the dock hides on mouse leave and returns on hover
  assert.equal(
    shouldShowPageDock({ ...base, silhouette: 'notch', islandInteracting: false, pinnedOpen: true }),
    false
  );
  assert.equal(shouldShowPageDock({ ...base, silhouette: 'notch', pinnedOpen: true }), true);
});

test('Expanded hub holds a stable transparent HWND envelope across Page Dock tabs without bloating compact mode', () => {
  const base = {
    compactHoverWidth: 352,
    effectiveMode: 'expanded' as const,
    hovered: true,
    hoverExpandedVisual: false,
    smartCompactActive: false,
    inLightingStudio: false,
    showMusicSideHuds: false,
    musicSideHudExtra: 184,
    silhouette: 'dynamic_island' as const,
    dismissVisible: false,
    accessoryOffset: 10,
    capsuleHeight: 34,
    pillsAllowed: false,
    pillRailWidth: 0,
  };

  const apps = computeStableLayoutBounds({ ...base, dimsWidth: 484, dimsHeight: 272 });
  const calendar = computeStableLayoutBounds({ ...base, dimsWidth: 504, dimsHeight: 250 });
  const utilities = computeStableLayoutBounds({ ...base, dimsWidth: 404, dimsHeight: 372 });
  const queue = computeStableLayoutBounds({ ...base, dimsWidth: 536, dimsHeight: 356 });

  for (const b of [apps, calendar, utilities, queue]) {
    assert.equal(b.width, EXPANDED_HUB_MIN_WIDTH);
    assert.equal(b.height, EXPANDED_HUB_MIN_HEIGHT);
  }

  // Collapsing back to compact restores the exact tight footprint (no leftover reservation).
  const compact = computeStableLayoutBounds({
    ...base,
    effectiveMode: 'compact',
    hovered: false,
    dimsWidth: 264,
    dimsHeight: 42,
  });
  assert.equal(compact.width, 264);
  assert.equal(compact.height, 42);
});

test('isElementWithinIslandBoundary treats child elements and portalled Island menus as inside, outside targets as outside', () => {
  const childBtn = { id: 'child-btn' };
  const outsideBody = { id: 'outside', closest: () => null };
  const portalMenuItem = {
    id: 'portal-item',
    closest: (sel: string) => (sel === ISLAND_BOUNDARY_SELECTOR ? { id: 'portal' } : null),
  };
  const textNodeInsidePortal = {
    parentElement: portalMenuItem,
  };
  const root = {
    contains: (node: unknown) => node === childBtn,
  };

  assert.equal(isElementWithinIslandBoundary(childBtn, root), true, 'direct descendant stays inside');
  assert.equal(isElementWithinIslandBoundary(portalMenuItem, root), true, 'portalled menu stays inside');
  assert.equal(
    isElementWithinIslandBoundary(textNodeInsidePortal, root),
    true,
    'text node inside portal stays inside'
  );
  assert.equal(isElementWithinIslandBoundary(outsideBody, root), false, 'outside target exits boundary');
  assert.equal(isElementWithinIslandBoundary(null, root), false, 'null relatedTarget exits boundary');
});

test('resolveOverlayWindowBounds holds horizontal HWND width invariant across idle, notification, hover, and collapse while height shrinks cleanly', () => {
  const sequence = [
    { label: 'idle', w: 264, h: 42 },
    { label: 'notification', w: 444, h: 92 },
    { label: 'collapse-from-notif', w: 264, h: 42 },
    { label: 'hover-compact', w: 408, h: 44 },
    { label: 'expanded-widgets', w: 596, h: 372 },
    { label: 'expanded-queue-notch', w: 632, h: 372 },
    { label: 'auto-collapse-idle', w: 264, h: 42 },
  ];

  let committed = { w: 0, h: 0 };
  const widths: number[] = [];
  for (const step of sequence) {
    const next = resolveOverlayWindowBounds({ w: step.w, h: step.h }, committed);
    widths.push(next.w);
    assert.equal(
      next.w,
      OVERLAY_STABLE_HORIZONTAL_WIDTH,
      `step "${step.label}" must preserve stable horizontal width (zero SetWindowPos dx)`
    );
    assert.equal(next.h, step.h, `step "${step.label}" must still update height dynamically`);
    committed = next;
  }

  // Even after a rare ultra-wide mode (e.g. radial_studio 720px), collapsing back keeps horizontal
  // width monotonic while visible so Win32 SetWindowPos never shifts HWND.left rightward.
  const wide = resolveOverlayWindowBounds({ w: 720, h: 236 }, committed);
  assert.equal(wide.w, 720);
  assert.equal(wide.h, 236);
  const afterWideCollapse = resolveOverlayWindowBounds({ w: 264, h: 42 }, wide);
  assert.equal(afterWideCollapse.w, 720, 'width must not shrink while visible');
  assert.equal(afterWideCollapse.h, 42, 'height shrinks cleanly back to compact');

  // Re-initializing from hidden state (committed = {0, 0}) resets back to the baseline stable band.
  const afterUnpark = resolveOverlayWindowBounds({ w: 264, h: 42 }, { w: 0, h: 0 });
  assert.equal(afterUnpark.w, OVERLAY_STABLE_HORIZONTAL_WIDTH);
  assert.equal(afterUnpark.h, 42);
});

test('resolveActiveIslandView guarantees strict mutual exclusion across all five presentation branches', () => {
  assert.equal(
    resolveActiveIslandView({
      inLightingStudio: true,
      smartCompactActive: true,
      effectiveMode: 'expanded',
    }),
    'view-lighting'
  );
  assert.equal(
    resolveActiveIslandView({
      inLightingStudio: false,
      smartCompactActive: true,
      effectiveMode: 'system_status',
    }),
    'view-smart-compact',
    'smartCompactActive must never overlap with view-expanded'
  );
  assert.equal(
    resolveActiveIslandView({
      inLightingStudio: false,
      smartCompactActive: false,
      effectiveMode: 'compact',
    }),
    'view-compact'
  );
  assert.equal(
    resolveActiveIslandView({
      inLightingStudio: false,
      smartCompactActive: false,
      effectiveMode: 'media',
    }),
    'view-media'
  );
  for (const mode of ['expanded', 'interactive', 'notification', 'system_status'] as const) {
    assert.equal(
      resolveActiveIslandView({
        inLightingStudio: false,
        smartCompactActive: false,
        effectiveMode: mode,
      }),
      'view-expanded'
    );
  }
});

test('shouldBuildClipSvgMask skips SVG data-URL document allocation on WebGL2 live lens and pure rounded rects', () => {
  // Desktop overlay WebGL2 live lens: zero CSS backdrop-filter mounted -> NEVER allocate SVG mask
  assert.equal(
    shouldBuildClipSvgMask({ backdropEnabled: true, glOn: true, isPureRoundedRect: false }),
    false
  );
  assert.equal(
    shouldBuildClipSvgMask({ backdropEnabled: true, glOn: true, isPureRoundedRect: true }),
    false
  );
  // CSS fallback floating rounded pill: border-radius + overflow:hidden clips natively
  assert.equal(
    shouldBuildClipSvgMask({ backdropEnabled: true, glOn: false, isPureRoundedRect: true }),
    false
  );
  // CSS fallback concave Notch / deformed entrance: requires SVG mask
  assert.equal(
    shouldBuildClipSvgMask({ backdropEnabled: true, glOn: false, isPureRoundedRect: false }),
    true
  );
  // Backdrop disabled: never build mask
  assert.equal(
    shouldBuildClipSvgMask({ backdropEnabled: false, glOn: false, isPureRoundedRect: false }),
    false
  );
});
