import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveDockMotionProfile } from '../../../animations/spring-physics.ts';
import { DockSpringController, type DockItemGeometry } from './dockSpringController.ts';

const MOCK_ITEMS: DockItemGeometry[] = [
  { id: 'media', index: 0, x: 2, width: 28 },
  { id: 'apps', index: 1, x: 32, width: 28 },
  { id: 'calendar', index: 2, x: 62, width: 28 },
  { id: 'todolist', index: 3, x: 92, width: 28 },
  { id: 'widgets', index: 4, x: 122, width: 28 },
  { id: 'utilities', index: 5, x: 152, width: 28 },
  { id: 'quick', index: 6, x: 182, width: 28 },
];

test('initial active item snaps cleanly into place without sliding from x=0', () => {
  const ctrl = new DockSpringController(resolveDockMotionProfile('ultra', 1, false));
  ctrl.setGeometries(MOCK_ITEMS);
  ctrl.setActiveItem('widgets');

  const snap = ctrl.getSnapshot();
  assert.equal(snap.activeX, 122);
  assert.equal(snap.activeWidth, 28);
  assert.equal(snap.activeOpacity, 1);
  assert.equal(snap.activeVelocity, 0);
  ctrl.dispose();
});

test('interrupting and reversing direction mid-flight preserves exact position and velocity', () => {
  const ctrl = new DockSpringController(resolveDockMotionProfile('ultra', 1, false));
  ctrl.setGeometries(MOCK_ITEMS);
  ctrl.setActiveItem('media');

  // Switch long distance to 'quick' (x=182) and step 6 frames at 120Hz (~50ms)
  ctrl.setActiveItem('quick');
  for (let i = 0; i < 6; i++) ctrl.step(1 / 120);

  const midFlight = ctrl.getSnapshot();
  assert.ok(midFlight.activeX > 15 && midFlight.activeX < 160, `expected mid-flight x, got ${midFlight.activeX}`);
  assert.ok(midFlight.activeVelocity > 200, `expected positive rightward velocity, got ${midFlight.activeVelocity}`);

  // Interrupt mid-flight and reverse target back to 'apps' (x=32)
  ctrl.setActiveItem('apps');
  const rightAfterInterrupt = ctrl.getSnapshot();
  assert.equal(rightAfterInterrupt.activeX, midFlight.activeX, 'must not snap or reset position on retarget');
  assert.equal(rightAfterInterrupt.activeVelocity, midFlight.activeVelocity, 'must preserve momentum on retarget');

  // Step 1 frame (8.33ms): momentum carries slightly forward before smoothly turning back (no snap!)
  ctrl.step(1 / 120);
  const oneFrameLater = ctrl.getSnapshot();
  assert.ok(Math.abs(oneFrameLater.activeX - midFlight.activeX) < 25, 'no abrupt single-frame jump on reversal');

  // Settle cleanly onto final target 'apps' (x=32)
  let running = true;
  for (let i = 0; i < 120 && running; i++) {
    running = ctrl.step(1 / 120);
  }
  const settled = ctrl.getSnapshot();
  assert.equal(running, false);
  assert.equal(settled.activeX, 32);
  assert.equal(settled.activeVelocity, 0);
  ctrl.dispose();
});

test('rapid 6-item switching converges deterministically to the latest target', () => {
  const ctrl = new DockSpringController(resolveDockMotionProfile('ultra', 1, false));
  ctrl.setGeometries(MOCK_ITEMS);
  ctrl.setActiveItem('media');

  const sequence = ['apps', 'calendar', 'todolist', 'widgets', 'utilities', 'quick'];
  for (const id of sequence) {
    ctrl.setActiveItem(id);
    // Advance only ~40ms between rapid clicks (5 frames @ 120Hz)
    for (let f = 0; f < 5; f++) ctrl.step(1 / 120);
  }

  let running = true;
  for (let i = 0; i < 150 && running; i++) {
    running = ctrl.step(1 / 120);
  }
  const finalSnap = ctrl.getSnapshot();
  assert.equal(running, false);
  assert.equal(finalSnap.activeX, 182);
  ctrl.dispose();
});

test('hover pill appears in place from rest and glides smoothly across adjacent items', () => {
  const ctrl = new DockSpringController(resolveDockMotionProfile('ultra', 1, false));
  ctrl.setGeometries(MOCK_ITEMS);
  ctrl.setActiveItem('media');

  // Enter 'widgets' from rest: hoverX snaps immediately to 122 while opacity fades in
  ctrl.setHoveredItem('widgets');
  assert.equal(ctrl.getSnapshot().hoverX, 122);
  for (let i = 0; i < 10; i++) ctrl.step(1 / 120);
  assert.ok(ctrl.getSnapshot().hoverOpacity > 0.5);

  // Move pointer to 'quick' (x=182): hoverX glides continuously from 122 instead of snapping
  ctrl.setHoveredItem('quick');
  ctrl.step(1 / 120);
  const gliding = ctrl.getSnapshot();
  assert.ok(gliding.hoverX > 122 && gliding.hoverX < 182, `expected smooth hover glide, got ${gliding.hoverX}`);

  // Pointer leaves dock: hoverOpacity fades back to 0 cleanly
  ctrl.setHoveredItem(null);
  let running = true;
  for (let i = 0; i < 120 && running; i++) running = ctrl.step(1 / 120);
  assert.equal(ctrl.getSnapshot().hoverOpacity, 0);
  ctrl.dispose();
});

test('reducedMotion snaps active indicator immediately without running animation steps', () => {
  const ctrl = new DockSpringController(resolveDockMotionProfile('ultra', 1, true));
  ctrl.setGeometries(MOCK_ITEMS);
  ctrl.setActiveItem('media');
  ctrl.setActiveItem('quick');

  const snap = ctrl.getSnapshot();
  assert.equal(snap.activeX, 182);
  assert.equal(snap.activeVelocity, 0);
  assert.equal(ctrl.step(1 / 120), false);
  ctrl.dispose();
});
