import test from 'node:test';
import assert from 'node:assert/strict';
import { motionValue } from 'framer-motion';
import {
  DEFAULT_ENTRANCE_SETTINGS,
  ENTRANCE_PRESET_IDS,
  TOP_EDGE_LIQUID_REVEAL,
  normalizeEntranceSettings,
  resolveEntranceConfig,
  type EntranceStage,
} from './entrance-presets.ts';
import {
  EntranceAnimationController,
  getEntranceStrategy,
  type ContentChoreographyMode,
  type MaterialChoreographyMode,
} from './EntranceAnimationController.ts';
import type { ContourDeformMode } from '../../components/dynamic-island/notch/notchGeometry.ts';

test('all ten presets resolve for both surfaces and map to distinct strategies', () => {
  assert.equal(ENTRANCE_PRESET_IDS.length, 10);
  assert.ok(ENTRANCE_PRESET_IDS.includes(TOP_EDGE_LIQUID_REVEAL));
  assert.ok(ENTRANCE_PRESET_IDS.includes('liquid_drip'));
  const materialModes = new Set<MaterialChoreographyMode>();
  const contentModes = new Set<ContentChoreographyMode>();
  for (const preset of ENTRANCE_PRESET_IDS) {
    const strategy = getEntranceStrategy(preset);
    assert.equal(strategy.id, preset);
    materialModes.add(strategy.materialMode);
    contentModes.add(strategy.contentMode);
    for (const surface of ['notch', 'dynamic_island'] as const) {
      const c = resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, surface, { presetOverride: preset });
      assert.equal(c.preset, preset);
      assert.ok(c.duration >= 300 && c.springStiffness > 0 && c.springDamping > 0);
    }
  }
  assert.equal(materialModes.size, 10, 'every preset has a unique material choreography');
  assert.equal(contentModes.size, 10, 'every preset has a unique content choreography');
});

test('TOP_EDGE_LIQUID_REVEAL uppercase alias resolves to canonical preset', () => {
  const c = resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'notch', {
    presetOverride: 'TOP_EDGE_LIQUID_REVEAL',
  });
  assert.equal(c.preset, 'top_edge_liquid_reveal');
  assert.equal(c.enableSpecularReveal, true);
  assert.equal(c.enableContentReveal, true);
});

test('notch and island use their own preset', () => {
  const s = { ...DEFAULT_ENTRANCE_SETTINGS, notch_preset: 'liquid_wave' as const, island_preset: 'elastic_spring' as const };
  assert.equal(resolveEntranceConfig(s, 'notch').preset, 'liquid_wave');
  assert.equal(resolveEntranceConfig(s, 'dynamic_island').preset, 'elastic_spring');
});

test('reduced motion falls back to a short minimal fade with no deformation', () => {
  const c = resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'dynamic_island', { reducedMotion: true });
  assert.equal(c.preset, 'minimal_fade');
  assert.ok(c.duration <= 260);
  assert.equal(c.deformationIntensity, 0);
  assert.equal(c.enableSpecularReveal, false);
});

test('intensity scales deformation and bounce', () => {
  const lo = resolveEntranceConfig({ intensity: 0 }, 'dynamic_island', { presetOverride: 'liquid_drop' });
  const hi = resolveEntranceConfig({ intensity: 1 }, 'dynamic_island', { presetOverride: 'liquid_drop' });
  assert.ok(hi.deformationIntensity > lo.deformationIntensity);
  assert.ok(hi.springDamping < lo.springDamping, 'higher intensity -> less damping -> more overshoot');
});

test('settings are validated', () => {
  const s = normalizeEntranceSettings({ notch_preset: 'nope' as never, duration_ms: 99999, intensity: -1 });
  assert.equal(s.notch_preset, DEFAULT_ENTRANCE_SETTINGS.notch_preset);
  assert.equal(s.duration_ms, 2000);
  assert.equal(s.intensity, 0);
});

test('EntranceAnimationController delegates distinct prime states per strategy', () => {
  const w = motionValue(476);
  const h = motionValue(34);
  const r = motionValue(17);
  const x = motionValue(0);
  const y = motionValue(0);
  const sx = motionValue(1);
  const sy = motionValue(1);
  const attach = motionValue(0);
  const bulge = motionValue(0);
  const deform = motionValue(0);
  const deformPhase = motionValue(0);
  const revealMask = motionValue(-1);
  const material = motionValue(1);
  const content = motionValue(1);
  const sweep = motionValue(-1);
  const stages: EntranceStage[] = [];
  let contourMode: ContourDeformMode = 'standard';
  let restAttach = 1;
  let offset = 0;

  const ctrl = new EntranceAnimationController(
    {
      w,
      h,
      r,
      x,
      y,
      sx,
      sy,
      attach,
      bulge,
      deform,
      deformPhase,
      revealMask,
      material,
      content,
      sweep,
      target: () => ({ w: 476, h: 34, r: 17 }),
      targetAttach: () => restAttach,
      topOffset: () => offset,
      setContourMode: (m) => {
        contourMode = m;
      },
    },
    (s) => stages.push(s)
  );

  // Light Sweep: full size in resting position, concealed via revealMask = 0.
  ctrl.prime(resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'notch', { presetOverride: 'light_sweep' }));
  assert.equal(w.get(), 476);
  assert.equal(h.get(), 34);
  assert.equal(revealMask.get(), 0);
  assert.equal(material.get(), 0);

  // Glass Unfold: ultra-thin horizontal sheet (h = 3).
  ctrl.prime(resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'notch', { presetOverride: 'glass_unfold' }));
  assert.equal(h.get(), 3);
  assert.equal(contourMode, 'glass_unfold');

  // Liquid Drip: top-attached with active multi-lobe drip contour.
  ctrl.prime(resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'notch', { presetOverride: 'liquid_drip' }));
  assert.equal(contourMode, 'liquid_drip');
  assert.equal(attach.get(), 1);
  assert.equal(deform.get(), 1);

  // Top-Edge Liquid Reveal: narrow centered meniscus at y = -topOffset for dynamic island.
  restAttach = 0;
  offset = 16;
  ctrl.prime(
    resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'dynamic_island', {
      presetOverride: 'TOP_EDGE_LIQUID_REVEAL',
    })
  );
  assert.equal(attach.get(), 1);
  assert.equal(y.get(), -16);
  assert.ok(w.get() >= 24 && w.get() <= 40);
  assert.ok(h.get() >= 6 && h.get() <= 10);
  assert.ok(bulge.get() > 0);
  assert.equal(content.get(), 0);

  ctrl.cancel();
  assert.equal(ctrl.stage, 'COMPLETE');
  assert.equal(attach.get(), 0);
  assert.equal(y.get(), 0);
  assert.equal(deform.get(), 0);
  assert.equal(revealMask.get(), -1);
  assert.equal(contourMode, 'standard');
  assert.ok(stages.includes('INITIALIZE') && stages.includes('COMPLETE'));
});
