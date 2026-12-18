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

test('all sixteen presets resolve for both surfaces and map to distinct strategies', () => {
  assert.equal(ENTRANCE_PRESET_IDS.length, 16);
  assert.ok(ENTRANCE_PRESET_IDS.includes(TOP_EDGE_LIQUID_REVEAL));
  assert.ok(ENTRANCE_PRESET_IDS.includes('liquid_drip'));
  assert.ok(ENTRANCE_PRESET_IDS.includes('materialize'));
  assert.ok(ENTRANCE_PRESET_IDS.includes('magnetic_snap'));
  assert.ok(ENTRANCE_PRESET_IDS.includes('liquid_bloom'));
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
  assert.equal(materialModes.size, 16, 'every preset has a unique material choreography');
  assert.equal(contentModes.size, 16, 'every preset has a unique content choreography');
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

test('Gravity Pull and Tumble Drop prime their signature poses', () => {
  const mv = (v: number) => motionValue(v);
  const handles = {
    w: mv(476), h: mv(34), r: mv(17), x: mv(0), y: mv(0), sx: mv(1), sy: mv(1), rot: mv(0),
    attach: mv(0), bulge: mv(0), deform: mv(0), deformPhase: mv(0), revealMask: mv(-1),
    material: mv(1), content: mv(1), sweep: mv(-1),
  };
  let restAttach = 1;
  let contourMode: ContourDeformMode = 'standard';
  const ctrl = new EntranceAnimationController({
    ...handles,
    target: () => ({ w: 476, h: 34, r: 17 }),
    targetAttach: () => restAttach,
    topOffset: () => (restAttach ? 0 : 16),
    setContourMode: (m) => {
      contourMode = m;
    },
  });

  // Gravity Pull: shallow, narrower film, centre-led pull, already mostly glass, top attached.
  ctrl.prime(resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'notch', { presetOverride: 'GRAVITY_PULL' }));
  assert.equal(contourMode, 'gravity_pull');
  assert.equal(handles.attach.get(), 1);
  assert.equal(handles.deform.get(), 1);
  assert.ok(handles.h.get() < 34 * 0.3);
  assert.ok(handles.w.get() < 476 * 0.7);
  assert.ok(handles.material.get() >= 0.8);
  assert.equal(handles.content.get(), 0);

  // Tumble Drop on the notch: the same small square, hidden above the top edge.
  ctrl.prime(resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'notch', { presetOverride: 'tumble_drop' }));
  assert.equal(handles.w.get(), handles.h.get());
  assert.ok(handles.r.get() < handles.w.get() / 2);
  assert.ok(handles.y.get() < 0);

  // Loading Dots: full-size box, dots not yet emerged, nothing merged.
  ctrl.prime(resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'notch', { presetOverride: 'loading_dots' }));
  assert.equal(contourMode, 'loading_dots');
  assert.equal(handles.w.get(), 476);
  assert.equal(handles.deform.get(), 0);
  assert.equal(handles.deformPhase.get(), 0);

  // Tumble Drop on the island: a small square above the screen.
  restAttach = 0;
  ctrl.prime(resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, 'dynamic_island', { presetOverride: 'tumble_drop' }));
  assert.equal(handles.w.get(), handles.h.get());
  assert.ok(handles.r.get() < handles.w.get() / 2);
  assert.ok(handles.y.get() < -16);

  ctrl.cancel();
  assert.equal(handles.rot.get(), 0);
  assert.equal(handles.x.get(), 0);
  assert.equal(contourMode, 'standard');
});

test('exit starts from the resting surface (reverse timeline p = 1) and stays EXIT', () => {
  const mv = () => ({
    w: motionValue(0),
    h: motionValue(0),
    r: motionValue(0),
    x: motionValue(0),
    y: motionValue(0),
    sx: motionValue(1),
    sy: motionValue(1),
    rot: motionValue(0),
    attach: motionValue(0),
    bulge: motionValue(0),
    deform: motionValue(0),
    deformPhase: motionValue(0),
    revealMask: motionValue(-1),
    material: motionValue(1),
    content: motionValue(1),
    sweep: motionValue(-1),
    presence: motionValue(1),
  });
  const T = { w: 476, h: 34, r: 17 };
  for (const preset of ENTRANCE_PRESET_IDS) {
    if (getEntranceStrategy(preset).exit) continue; // dedicated exit, not a reversed timeline
    for (const notch of [true, false]) {
      const ch = mv();
      const stages: EntranceStage[] = [];
      const ctrl = new EntranceAnimationController(
        { ...ch, target: () => T, targetAttach: () => (notch ? 1 : 0), topOffset: () => (notch ? 0 : 16) },
        (s) => stages.push(s)
      );
      const cfg = resolveEntranceConfig(DEFAULT_ENTRANCE_SETTINGS, notch ? 'notch' : 'dynamic_island', {
        presetOverride: preset,
      });
      void ctrl.playExit(cfg); // the first reversed frame is drawn synchronously
      const tag = `${preset}/${notch ? 'notch' : 'island'}`;
      const near = (v: number, want: number, tol: number, what: string) =>
        assert.ok(Math.abs(v - want) <= tol, `${tag}: ${what} = ${v.toFixed(3)}, expected ≈ ${want}`);
      near(ch.w.get(), T.w, T.w * 0.03, 'w');
      near(ch.h.get(), T.h, T.h * 0.06, 'h');
      near(ch.x.get(), 0, 1, 'x');
      near(ch.y.get(), 0, 1, 'y');
      near(ch.sx.get(), 1, 0.03, 'sx');
      near(ch.sy.get(), 1, 0.03, 'sy');
      near(ch.rot.get(), 0, 1, 'rot');
      near(ch.material.get(), 1, 0.03, 'material');
      near(ch.content.get(), 1, 0.03, 'content');
      near(ch.presence.get(), 1, 1e-6, 'presence');
      assert.deepEqual(stages, ['EXIT'], `${tag}: stage marks must not run backwards`);
      ctrl.cancel();
      assert.equal(ch.presence.get(), 1, `${tag}: cancel restores the surface`);
    }
  }
});

test('refined and new entrance strategies have zero prime-to-frame0 jump and stay within HWND bottom pad', async () => {
  const checkedPresets = [
    'materialize',
    'magnetic_snap',
    'liquid_bloom',
    'gravity_pull',
    'liquid_drop',
    'tumble_drop',
    'top_edge_liquid_reveal',
    'elastic_spring',
  ] as const;

  const OVERLAY_PAD_BOTTOM = 26;
  const cases = [
    { name: 'compact-island', w: 264, h: 42, r: 21, notch: false },
    { name: 'compact-notch', w: 476, h: 34, r: 17, notch: true },
    { name: 'expanded-media', w: 448, h: 186, r: 32, notch: false },
  ];

  for (const preset of checkedPresets) {
    const strategy = getEntranceStrategy(preset);
    for (const sc of cases) {
      const ch = {
        w: motionValue(sc.w),
        h: motionValue(sc.h),
        r: motionValue(sc.r),
        x: motionValue(0),
        y: motionValue(0),
        sx: motionValue(1),
        sy: motionValue(1),
        rot: motionValue(0),
        attach: motionValue(sc.notch ? 1 : 0),
        bulge: motionValue(0),
        deform: motionValue(0),
        deformPhase: motionValue(0),
        revealMask: motionValue(-1),
        material: motionValue(1),
        content: motionValue(1),
        sweep: motionValue(-1),
        presence: motionValue(1),
        target: () => ({ w: sc.w, h: sc.h, r: sc.r }),
        targetAttach: () => (sc.notch ? 1 : 0),
        topOffset: () => (sc.notch ? 0 : 16),
        setContourMode: () => undefined,
      };
      const cfg = resolveEntranceConfig(
        { ...DEFAULT_ENTRANCE_SETTINGS, intensity: 1.0 },
        sc.notch ? 'notch' : 'dynamic_island',
        { presetOverride: preset }
      );
      strategy.prime(ch, cfg);
      const primeSnap = {
        w: ch.w.get(),
        h: ch.h.get(),
        x: ch.x.get(),
        y: ch.y.get(),
        rot: ch.rot.get(),
      };
      const tag = `${preset}/${sc.name}`;
      let checkedStart = false;
      let maxBottomOverhang = 0;

      await strategy.play(
        {
          h: ch,
          D: cfg.duration / 1000,
          k: cfg.deformationIntensity,
          alive: () => true,
          target: () => ({ w: sc.w, h: sc.h, r: sc.r }),
          setStage: () => undefined,
          run: () => Promise.resolve(),
          wait: () => Promise.resolve(),
          drive: (_sec, onFrame) => {
            for (let i = 0; i <= 120; i++) {
              const p = i / 120;
              onFrame(p);
              if (!checkedStart && i === 0) {
                checkedStart = true;
                assert.ok(
                  Math.abs(ch.w.get() - primeSnap.w) < 0.05,
                  `${tag}: w jumped at p=0 (${primeSnap.w} -> ${ch.w.get()})`
                );
                assert.ok(
                  Math.abs(ch.h.get() - primeSnap.h) < 0.05,
                  `${tag}: h jumped at p=0 (${primeSnap.h} -> ${ch.h.get()})`
                );
                assert.ok(
                  Math.abs(ch.y.get() - primeSnap.y) < 0.05,
                  `${tag}: y jumped at p=0 (${primeSnap.y} -> ${ch.y.get()})`
                );
                assert.ok(
                  Math.abs(ch.rot.get() - primeSnap.rot) < 0.05,
                  `${tag}: rot jumped at p=0 (${primeSnap.rot} -> ${ch.rot.get()})`
                );
              }
              const effBottom = ch.y.get() + ch.h.get() * ch.sy.get();
              const overhang = effBottom - sc.h;
              if (overhang > maxBottomOverhang) maxBottomOverhang = overhang;
            }
            return Promise.resolve();
          },
        },
        cfg
      );

      assert.ok(checkedStart, `${tag}: drive() must execute`);
      assert.ok(
        maxBottomOverhang <= OVERLAY_PAD_BOTTOM - 2,
        `${tag}: bottom overhang ${maxBottomOverhang.toFixed(1)}px exceeds safe pad (${OVERLAY_PAD_BOTTOM - 2}px)`
      );
      assert.ok(Math.abs(ch.w.get() - sc.w) < 0.1, `${tag}: w did not settle at p=1`);
      assert.ok(Math.abs(ch.h.get() - sc.h) < 0.1, `${tag}: h did not settle at p=1`);
      assert.ok(Math.abs(ch.y.get()) < 0.1, `${tag}: y did not settle at p=1`);
      assert.ok(Math.abs(ch.material.get() - 1) < 0.05, `${tag}: material did not settle at p=1`);
      assert.ok(Math.abs(ch.content.get() - 1) < 0.05, `${tag}: content did not settle at p=1`);
    }
  }
});
