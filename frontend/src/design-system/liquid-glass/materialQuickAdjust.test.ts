import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyMaterialQuickAdjustToTheme,
  BALANCED_QUICK_ADJUST_VALUES,
  blurAxisToBlurIntensity,
  blurAxisToCssBlurPx,
  blurAxisToOverlayBlurPx,
  blurAxisToWebGLBlurPx,
  blurIntensityToBlurAxis,
  buildDynamicPadSurfaceStyle,
  clamp01,
  clarityAxisToOptics,
  createLiquidGlassSyncWatermark,
  createMaterialQuickAdjustSession,
  cssOpacityToOpacityAxis,
  extractMaterialQuickAdjustFromTheme,
  MATERIAL_QUICK_ADJUST_PRESETS,
  matchMaterialPreset,
  normalizeQuickAdjustValues,
  opacityAxisToCssOpacity,
  opacityAxisToWebGLVeilBase,
  padPointerToValues,
  reduceMaterialQuickAdjustSession,
  shouldAcceptRemoteThemeSync,
  stepQuickAdjustPadKeyboard,
} from './materialQuickAdjust.ts';
import {
  DEFAULT_LIQUID_GLASS_THEME,
  LiquidGlassEngine,
  normalizeLiquidGlassTheme,
} from './LiquidGlassEngine.ts';
import { GLASS_ROLE_PRESETS } from './glass-presets.ts';
import { lensVeilAmount, resolveLensParams } from './liquidGlassLens.ts';
import { materialConfigFromSettings } from './LiquidGlassOptics.ts';

function themeFor(values: { x: number; y: number; blur: number }, base = DEFAULT_LIQUID_GLASS_THEME) {
  const patch = applyMaterialQuickAdjustToTheme(base, values);
  return normalizeLiquidGlassTheme({
    ...base,
    ...patch,
    globalOverrides: {
      ...base.globalOverrides,
      ...(patch.globalOverrides ?? {}),
    },
  });
}

// ============================================================================
// 1. PARAMETER NORMALIZATION & BOUNDARY CLAMPING
// ============================================================================

test('normalizes and clamps X, Y, and Blur safely including NaN and out-of-range inputs', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(1.8), 1);
  assert.equal(clamp01(Number.NaN, 0.42), 0.42);
  assert.equal(clamp01(Number.POSITIVE_INFINITY, 0.3), 0.3);

  const clamped = normalizeQuickAdjustValues({ x: -3, y: 9, blur: Number.NaN });
  assert.equal(clamped.x, 0);
  assert.equal(clamped.y, 1);
  assert.equal(clamped.blur, BALANCED_QUICK_ADJUST_VALUES.blur);

  // Opacity curve is strictly monotonic and lossless on round-trip
  for (const y of [0, 0.1, 0.24, 0.46, 0.78, 1]) {
    const cssOp = opacityAxisToCssOpacity(y);
    assert.ok(cssOp >= 0.04 && cssOp <= 0.78);
    assert.ok(Math.abs(cssOpacityToOpacityAxis(cssOp) - y) < 0.002, `round-trip failed for y=${y}`);
  }

  // Blur mapping spans exact minimum (0px) to engine maximum (48px CSS / 20px WebGL2 / 40px overlay)
  assert.equal(blurAxisToCssBlurPx(0), 0);
  assert.equal(blurAxisToCssBlurPx(1), 48);
  assert.equal(blurAxisToWebGLBlurPx(0), 0);
  assert.equal(blurAxisToWebGLBlurPx(1), 20);
  assert.equal(blurAxisToOverlayBlurPx(0), 0);
  assert.equal(blurAxisToOverlayBlurPx(1), 40);
  assert.equal(blurIntensityToBlurAxis(blurAxisToBlurIntensity(0.73)), 0.73);
});

// ============================================================================
// 2. STRICT PARAMETER INDEPENDENCE (X, Y, BLUR) ACROSS CSS & WEBGL2 ENGINE
// ============================================================================

test('Pad X (Frosted <-> Clear) changes clarity optics without altering Blur or Opacity', () => {
  const frostedTheme = themeFor({ x: 0.0, y: 0.5, blur: 0.5 });
  const midTheme = themeFor({ x: 0.5, y: 0.5, blur: 0.5 });
  const clearTheme = themeFor({ x: 1.0, y: 0.5, blur: 0.5 });

  const cssFrosted = LiquidGlassEngine.resolve({ preset: 'regular', canSampleBackdrop: true }, frostedTheme);
  const cssMid = LiquidGlassEngine.resolve({ preset: 'regular', canSampleBackdrop: true }, midTheme);
  const cssClear = LiquidGlassEngine.resolve({ preset: 'regular', canSampleBackdrop: true }, clearTheme);

  // Blur and Opacity remain strictly invariant when ONLY X moves
  assert.equal(cssFrosted.effectiveBlurPx, cssMid.effectiveBlurPx);
  assert.equal(cssMid.effectiveBlurPx, cssClear.effectiveBlurPx);
  assert.equal(cssFrosted.config.opacity, cssMid.config.opacity);
  assert.equal(cssMid.config.opacity, cssClear.config.opacity);

  // Clarity optics change distinctly across X (saturation, specular, family)
  assert.ok(cssClear.config.saturation > cssMid.config.saturation);
  assert.ok(cssMid.config.saturation > cssFrosted.config.saturation);
  assert.equal(cssFrosted.family, 'frosted');
  assert.equal(cssMid.family, 'regular');
  assert.equal(cssClear.family, 'clear');

  // Same strict independence on WebGL2 shader params
  const glFrosted = LiquidGlassEngine.resolveWebGLParams(cssFrosted.material, { isLightSurface: false }, 60, frostedTheme);
  const glMid = LiquidGlassEngine.resolveWebGLParams(cssMid.material, { isLightSurface: false }, 60, midTheme);
  const glClear = LiquidGlassEngine.resolveWebGLParams(cssClear.material, { isLightSurface: false }, 60, clearTheme);

  assert.equal(glFrosted.blurPx, glMid.blurPx);
  assert.equal(glMid.blurPx, glClear.blurPx);
  assert.equal(glFrosted.veilBase, glMid.veilBase);
  assert.equal(glMid.veilBase, glClear.veilBase);
  assert.ok(glFrosted.scatter > glMid.scatter && glMid.scatter > glClear.scatter);
  assert.ok(glFrosted.grain > glMid.grain && glMid.grain > glClear.grain);
  assert.ok(glClear.pullPx / glClear.bevelPx > glFrosted.pullPx / glFrosted.bevelPx);
  assert.ok(glClear.shine > glFrosted.shine);
  assert.equal(glFrosted.veilMax, 0);
  assert.equal(glClear.veilMax, 0);
});

test('Pad Y (Transparent <-> Opaque) changes opacity/veil without altering Blur or Clarity', () => {
  const transparentTheme = themeFor({ x: 0.6, y: 0.0, blur: 0.4 });
  const opaqueTheme = themeFor({ x: 0.6, y: 1.0, blur: 0.4 });

  const cssTrans = LiquidGlassEngine.resolve({ preset: 'regular', canSampleBackdrop: true }, transparentTheme);
  const cssOpaque = LiquidGlassEngine.resolve({ preset: 'regular', canSampleBackdrop: true }, opaqueTheme);

  assert.ok(cssOpaque.config.opacity > cssTrans.config.opacity + 0.6);
  assert.equal(cssTrans.effectiveBlurPx, cssOpaque.effectiveBlurPx);
  assert.equal(cssTrans.family, cssOpaque.family);

  const glTrans = LiquidGlassEngine.resolveWebGLParams(cssTrans.material, { isLightSurface: false }, 60, transparentTheme);
  const glOpaque = LiquidGlassEngine.resolveWebGLParams(cssOpaque.material, { isLightSurface: false }, 60, opaqueTheme);

  assert.ok(glOpaque.veilBase > glTrans.veilBase + 0.5);
  assert.equal(glTrans.blurPx, glOpaque.blurPx);
  assert.equal(glTrans.scatter, glOpaque.scatter);
  assert.equal(glTrans.grain, glOpaque.grain);
  assert.equal(glTrans.pullPx, glOpaque.pullPx);
  assert.equal(glTrans.veilMax, 0);
  assert.equal(glOpaque.veilMax, 0);
});

test('Blur slider (0%..100%) controls actual engine blur without altering Clarity or Opacity', () => {
  const minBlurTheme = themeFor({ x: 0.15, y: 0.55, blur: 0.0 });
  const maxBlurTheme = themeFor({ x: 0.15, y: 0.55, blur: 1.0 });

  const cssMin = LiquidGlassEngine.resolve({ preset: 'regular', canSampleBackdrop: true }, minBlurTheme);
  const cssMax = LiquidGlassEngine.resolve({ preset: 'regular', canSampleBackdrop: true }, maxBlurTheme);

  assert.equal(cssMin.effectiveBlurPx, 0);
  assert.equal(cssMax.effectiveBlurPx, 48);
  assert.equal(cssMin.config.opacity, cssMax.config.opacity);
  assert.equal(cssMin.family, cssMax.family);

  const glMin = LiquidGlassEngine.resolveWebGLParams(cssMin.material, { isLightSurface: false }, 60, minBlurTheme);
  const glMax = LiquidGlassEngine.resolveWebGLParams(cssMax.material, { isLightSurface: false }, 60, maxBlurTheme);

  assert.equal(glMin.blurPx, 0);
  assert.equal(glMax.blurPx, 20);
  assert.equal(glMin.veilBase, glMax.veilBase);
  assert.equal(glMin.scatter, glMax.scatter);
  assert.equal(glMin.pullPx, glMax.pullPx);
});

// ============================================================================
// 3. PRESETS, ROUND-TRIP EXTRACTION & ADAPTIVE TYPOGRAPHY CONTRAST
// ============================================================================

test('all four built-in presets produce visibly distinct engine materials and round-trip cleanly', () => {
  assert.deepEqual(
    MATERIAL_QUICK_ADJUST_PRESETS.map((p) => p.id),
    ['crystal', 'frosted', 'clear', 'balanced']
  );

  const resolvedByPreset = Object.fromEntries(
    MATERIAL_QUICK_ADJUST_PRESETS.map((p) => {
      const th = themeFor(p.values);
      const extracted = extractMaterialQuickAdjustFromTheme(th);
      assert.equal(matchMaterialPreset(extracted), p.id, `Preset ${p.id} should round-trip`);
      const css = LiquidGlassEngine.resolve({ preset: 'regular', canSampleBackdrop: true }, th);
      const gl = LiquidGlassEngine.resolveWebGLParams(css.material, { isLightSurface: false }, 60, th);
      return [p.id, { css, gl, th }];
    })
  );

  // Crystal is clearest & lowest blur/opacity; Frosted is highest blur/opacity/scatter
  assert.ok(resolvedByPreset.crystal.gl.blurPx < resolvedByPreset.clear.gl.blurPx);
  assert.ok(resolvedByPreset.clear.gl.blurPx < resolvedByPreset.balanced.gl.blurPx);
  assert.ok(resolvedByPreset.balanced.gl.blurPx < resolvedByPreset.frosted.gl.blurPx);

  assert.ok(resolvedByPreset.crystal.css.config.opacity < resolvedByPreset.clear.css.config.opacity);
  assert.ok(resolvedByPreset.clear.css.config.opacity < resolvedByPreset.balanced.css.config.opacity);
  assert.ok(resolvedByPreset.balanced.css.config.opacity < resolvedByPreset.frosted.css.config.opacity);

  assert.ok(resolvedByPreset.frosted.gl.scatter > resolvedByPreset.balanced.gl.scatter);
  assert.ok(resolvedByPreset.balanced.gl.scatter > resolvedByPreset.clear.gl.scatter);
  assert.ok(resolvedByPreset.clear.gl.scatter > resolvedByPreset.crystal.gl.scatter);

  // Presets are starting points, not locked modes: nudging any axis yields Custom (null)
  const nudged = { ...MATERIAL_QUICK_ADJUST_PRESETS[0].values, x: 0.72 };
  assert.equal(matchMaterialPreset(nudged), null);

  // Adaptive typography maintains WCAG AA contrast across all 4 presets on bright & dark scenes
  for (const preset of MATERIAL_QUICK_ADJUST_PRESETS) {
    const th = themeFor(preset.values);
    for (const bgLum of [0.1, 0.9]) {
      const surface = LiquidGlassEngine.resolve(
        { preset: 'regular', backgroundLuminance: bgLum, canSampleBackdrop: true },
        th
      );
      assert.ok(
        surface.appearanceInfo.primaryContrast >= 4.5,
        `${preset.id} over lum=${bgLum} failed AA contrast: ${surface.appearanceInfo.primaryContrast}`
      );
    }
  }
});

test('dynamic square pad surface gradient reacts live to X, Y, and Blur changes', () => {
  const a = buildDynamicPadSurfaceStyle({ x: 0.1, y: 0.8, blur: 0.9 });
  const b = buildDynamicPadSurfaceStyle({ x: 0.9, y: 0.1, blur: 0.1 });
  const c = buildDynamicPadSurfaceStyle({ x: 0.1, y: 0.8, blur: 0.2 });

  assert.notEqual(a.backgroundImage, b.backgroundImage);
  assert.notEqual(a.backgroundImage, c.backgroundImage);
  assert.equal(a.thumbLeftPct, 10);
  assert.equal(a.thumbTopPct, 20);
  assert.equal(b.thumbLeftPct, 90);
  assert.equal(b.thumbTopPct, 90);
});

// ============================================================================
// 4. INTERACTION TESTS (POINTER, BOUNDARY CLAMPING, KEYBOARD, DRAFT/APPLIED)
// ============================================================================

test('square pad pointer coordinate mapping clamps outside boundaries and preserves blur', () => {
  const rect = { left: 100, top: 200, width: 280, height: 280 };

  // Top-left -> Frosted (0) + Opaque (1)
  assert.deepEqual(padPointerToValues(100, 200, rect, 0.63), { x: 0, y: 1, blur: 0.63 });
  // Bottom-right -> Clear (1) + Transparent (0)
  assert.deepEqual(padPointerToValues(380, 480, rect, 0.63), { x: 1, y: 0, blur: 0.63 });
  // Exact center -> (0.5, 0.5)
  assert.deepEqual(padPointerToValues(240, 340, rect, 0.37), { x: 0.5, y: 0.5, blur: 0.37 });
  // Far beyond boundaries -> clamped strictly to [0, 1]
  assert.deepEqual(padPointerToValues(-500, -500, rect, 0.25), { x: 0, y: 1, blur: 0.25 });
  assert.deepEqual(padPointerToValues(9999, 9999, rect, 0.25), { x: 1, y: 0, blur: 0.25 });
});

test('square pad keyboard navigation handles arrows, Shift fine step, Home/End, and clamping', () => {
  const start = { x: 0.5, y: 0.5, blur: 0.42 };
  assert.deepEqual(stepQuickAdjustPadKeyboard(start, 'ArrowRight'), { x: 0.55, y: 0.5, blur: 0.42 });
  assert.deepEqual(stepQuickAdjustPadKeyboard(start, 'ArrowLeft'), { x: 0.45, y: 0.5, blur: 0.42 });
  assert.deepEqual(stepQuickAdjustPadKeyboard(start, 'ArrowUp'), { x: 0.5, y: 0.55, blur: 0.42 });
  assert.deepEqual(stepQuickAdjustPadKeyboard(start, 'ArrowDown'), { x: 0.5, y: 0.45, blur: 0.42 });
  assert.deepEqual(stepQuickAdjustPadKeyboard(start, 'ArrowRight', true), { x: 0.51, y: 0.5, blur: 0.42 });
  assert.deepEqual(stepQuickAdjustPadKeyboard(start, 'Home'), { x: 0, y: 0, blur: 0.42 });
  assert.deepEqual(stepQuickAdjustPadKeyboard(start, 'End'), { x: 1, y: 1, blur: 0.42 });
  assert.deepEqual(stepQuickAdjustPadKeyboard({ x: 0, y: 1, blur: 0.42 }, 'ArrowLeft'), {
    x: 0,
    y: 1,
    blur: 0.42,
  });
  assert.equal(stepQuickAdjustPadKeyboard(start, 'Enter'), null);
});

test('Draft / Applied session handles rapid drags, presets, Reset, Cancel, Apply, and reopen', () => {
  const initialApplied = themeFor({ x: 0.86, y: 0.24, blur: 0.28 }); // Clear
  let session = createMaterialQuickAdjustSession(initialApplied);
  assert.equal(session.dirty, false);
  assert.equal(matchMaterialPreset(session.draft), 'clear');

  // Rapid drag updates draft without mutating appliedTheme
  for (let i = 0; i <= 10; i++) {
    session = reduceMaterialQuickAdjustSession(session, { type: 'SET_PAD', x: i / 10, y: 1 - i / 10 });
  }
  assert.equal(session.dirty, true);
  assert.deepEqual(session.draft, { x: 1, y: 0, blur: 0.28 });
  assert.equal(session.appliedTheme.clarity, initialApplied.clarity);

  // Preset switch updates all 3 axes
  session = reduceMaterialQuickAdjustSession(session, { type: 'SELECT_PRESET', presetId: 'frosted' });
  assert.equal(matchMaterialPreset(session.draft), 'frosted');

  // Cancel restores previous applied state cleanly
  session = reduceMaterialQuickAdjustSession(session, { type: 'CANCEL' });
  assert.equal(session.dirty, false);
  assert.equal(matchMaterialPreset(session.draft), 'clear');

  // Reset sets Balanced default
  session = reduceMaterialQuickAdjustSession(session, { type: 'RESET' });
  assert.equal(session.dirty, true);
  assert.deepEqual(session.draft, BALANCED_QUICK_ADJUST_VALUES);

  // Apply commits new appliedTheme & survives reopen
  const nextApplied = themeFor(session.draft, session.appliedTheme);
  session = reduceMaterialQuickAdjustSession(session, { type: 'COMMIT', committedTheme: nextApplied });
  assert.equal(session.dirty, false);
  const reopened = reduceMaterialQuickAdjustSession(session, { type: 'OPEN', appliedTheme: nextApplied });
  assert.deepEqual(reopened.draft, BALANCED_QUICK_ADJUST_VALUES);
});

// ============================================================================
// 5. GLOBAL PROPAGATION INTEGRATION TESTS (ISLAND, CONTROL CENTER, QUICK, DOCK)
// ============================================================================

test('material changes propagate uniformly across Dynamic Island, Control Center, Quick Settings, and Page Dock', () => {
  const baseWithUserPrefs = normalizeLiquidGlassTheme({
    ...DEFAULT_LIQUID_GLASS_THEME,
    accentColor: '#F472B6',
    performanceQuality: 'high',
    appearance: 'dark',
  });

  const crystalTheme = themeFor({ x: 0.94, y: 0.1, blur: 0.12 }, baseWithUserPrefs);
  const frostedTheme = themeFor({ x: 0.08, y: 0.78, blur: 0.84 }, baseWithUserPrefs);

  // Preserves unrelated theme state (never overwrites accentColor, appearance, or quality)
  assert.equal(crystalTheme.accentColor, '#F472B6');
  assert.equal(frostedTheme.accentColor, '#F472B6');
  assert.equal(frostedTheme.performanceQuality, 'high');

  const roles = ['dynamic-island', 'control-center', 'quick-menu', 'dock', 'widget', 'panel'] as const;
  for (const role of roles) {
    const rolePreset = GLASS_ROLE_PRESETS[role];
    const crystalResolved = LiquidGlassEngine.resolve(
      { preset: rolePreset.variant, borderRadius: rolePreset.radiusPx, canSampleBackdrop: true },
      crystalTheme
    );
    const frostedResolved = LiquidGlassEngine.resolve(
      { preset: rolePreset.variant, borderRadius: rolePreset.radiusPx, canSampleBackdrop: true },
      frostedTheme
    );

    assert.equal(crystalResolved.family, 'clear', `${role} should receive Crystal family`);
    assert.equal(frostedResolved.family, 'frosted', `${role} should receive Frosted family`);
    assert.ok(
      frostedResolved.effectiveBlurPx > crystalResolved.effectiveBlurPx + 25,
      `${role} blur must propagate (${crystalResolved.effectiveBlurPx} -> ${frostedResolved.effectiveBlurPx})`
    );
    assert.ok(
      frostedResolved.config.opacity > crystalResolved.config.opacity + 0.4,
      `${role} opacity must propagate (${crystalResolved.config.opacity} -> ${frostedResolved.config.opacity})`
    );
  }

  // Dynamic Island WebGL2 lens path consumes the exact same clarity / directBlurPx / directVeilBase
  const baseCfg = materialConfigFromSettings(null, '#FFFFFF');
  const islandCrystal = resolveLensParams(
    baseCfg,
    {
      isLightSurface: false,
      clarity: crystalTheme.clarity,
      directBlurPx: blurAxisToWebGLBlurPx(0.12),
      directVeilBase: opacityAxisToWebGLVeilBase(0.1, false),
    },
    44
  );
  const islandFrosted = resolveLensParams(
    baseCfg,
    {
      isLightSurface: false,
      clarity: frostedTheme.clarity,
      directBlurPx: blurAxisToWebGLBlurPx(0.84),
      directVeilBase: opacityAxisToWebGLVeilBase(0.78, false),
    },
    44
  );

  assert.ok(islandFrosted.blurPx > islandCrystal.blurPx + 12);
  assert.ok(islandFrosted.veilBase > islandCrystal.veilBase + 0.35);
  assert.ok(islandFrosted.scatter > islandCrystal.scatter + 0.3);
  assert.equal(islandCrystal.veilMax, 0);
  assert.equal(islandFrosted.veilMax, 0);
  assert.equal(
    lensVeilAmount(islandFrosted, 0.1),
    lensVeilAmount(islandFrosted, 0.95),
    'veilMax=0 invariant preserved on Dynamic Island'
  );
  assert.equal(clarityAxisToOptics(0.94).family, 'clear');
});

// ============================================================================
// 6. CROSS-WINDOW SYNC ORDERING & STALE PREVIEW PROTECTION
// ============================================================================

test('stale preview messages cannot overwrite newer committed values or newer preview sequences', () => {
  const wm = createLiquidGlassSyncWatermark(2, 1000);

  // Own sender messages are always ignored
  assert.equal(
    shouldAcceptRemoteThemeSync(
      { sender: 'win-a', kind: 'commit', commitVersion: 5, seq: 1, sentAtMs: 2000, theme: { clarity: 0.9 } },
      wm,
      'win-a'
    ),
    false
  );

  // Preview based on older commitVersion (< 2) is rejected
  assert.equal(
    shouldAcceptRemoteThemeSync(
      { sender: 'win-b', kind: 'preview', commitVersion: 1, seq: 10, sentAtMs: 2500, theme: { clarity: 0.08 } },
      wm,
      'win-a'
    ),
    false
  );

  // Preview sent before lastCommitAtMs (< 1000) even with matching commitVersion is rejected
  assert.equal(
    shouldAcceptRemoteThemeSync(
      { sender: 'win-b', kind: 'preview', commitVersion: 2, seq: 11, sentAtMs: 900, theme: { clarity: 0.08 } },
      wm,
      'win-a'
    ),
    false
  );

  // Fresh preview at commitVersion 2, sentAtMs >= 1000, seq 12 is accepted
  assert.equal(
    shouldAcceptRemoteThemeSync(
      { sender: 'win-b', kind: 'preview', commitVersion: 2, seq: 12, sentAtMs: 1200, theme: { clarity: 0.5 } },
      wm,
      'win-a'
    ),
    true
  );

  // Out-of-order delayed preview (seq 11 <= 12) from same sender is rejected
  assert.equal(
    shouldAcceptRemoteThemeSync(
      { sender: 'win-b', kind: 'preview', commitVersion: 2, seq: 11, sentAtMs: 1250, theme: { clarity: 0.1 } },
      wm,
      'win-a'
    ),
    false
  );

  // Newer commit (commitVersion 3) is accepted and advances watermark
  assert.equal(
    shouldAcceptRemoteThemeSync(
      { sender: 'win-b', kind: 'commit', commitVersion: 3, seq: 13, sentAtMs: 1500, theme: { clarity: 0.94 } },
      wm,
      'win-a'
    ),
    true
  );
  assert.equal(wm.commitVersion, 3);

  // Any subsequent stale preview from commitVersion 2 is strictly rejected
  assert.equal(
    shouldAcceptRemoteThemeSync(
      { sender: 'win-b', kind: 'preview', commitVersion: 2, seq: 99, sentAtMs: 1600, theme: { clarity: 0.08 } },
      wm,
      'win-a'
    ),
    false
  );
});
