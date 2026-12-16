import test from 'node:test';
import assert from 'node:assert/strict';
import {
  computeIslandWindowStateHint,
  computeStableLayoutBounds,
  OVERLAY_SIDE_PAD,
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
