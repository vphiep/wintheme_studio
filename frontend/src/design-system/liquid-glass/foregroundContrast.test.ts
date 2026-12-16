import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  alphaBlendRgb,
  contrastRatio,
  parseColorRgb,
  relativeLuminance,
  resolveGlassAppearance,
  type GlassMaterialCategory,
} from './foregroundContrast.ts';
import {
  DEFAULT_LIQUID_GLASS_THEME,
  LiquidGlassEngine,
} from './LiquidGlassEngine.ts';
import {
  materialConfigFromSettings,
  resolveLiquidGlassOptics,
} from './LiquidGlassOptics.ts';
import { resolveLensForeground } from './liquidGlassLens.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC_ROOT = join(HERE, '..', '..');

function resolveTokenColorContrast(tokenValue: string, bgHex: string): number {
  const bg = parseColorRgb(bgHex);
  const rgbaMatch = tokenValue.match(/rgba\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)/i);
  if (rgbaMatch) {
    const fg = alphaBlendRgb(
      [Number(rgbaMatch[1]), Number(rgbaMatch[2]), Number(rgbaMatch[3])],
      Number(rgbaMatch[4]),
      bg
    );
    return contrastRatio(fg, bg);
  }
  return contrastRatio(parseColorRgb(tokenValue), bg);
}

test('WCAG relative luminance and contrast ratio match specification benchmarks', () => {
  assert.equal(relativeLuminance([0, 0, 0]), 0);
  assert.equal(Number(relativeLuminance([255, 255, 255]).toFixed(4)), 1);
  assert.equal(Number(contrastRatio([255, 255, 255], [0, 0, 0]).toFixed(2)), 21);
  assert.equal(Number(contrastRatio([0, 0, 0], [0, 0, 0]).toFixed(2)), 1);
});

test('all defined glass test surfaces meet WCAG AA primary contrast and proper polarity', () => {
  const scenarios: Array<{
    name: string;
    material: GlassMaterialCategory;
    explicitSurfaceMode: 'light' | 'dark' | 'adaptive';
    backgroundLuminance: number;
    backgroundColor: string;
    surfaceColor?: string;
    surfaceAlpha?: number;
    expectedScheme: 'dark-content' | 'light-content';
  }> = [
    {
      name: 'White frosted glass',
      material: 'frosted',
      explicitSurfaceMode: 'light',
      backgroundLuminance: 0.94,
      backgroundColor: '#F8FAFC',
      surfaceColor: '#FFFFFF',
      surfaceAlpha: 0.62,
      expectedScheme: 'dark-content',
    },
    {
      name: 'Black regular glass',
      material: 'regular',
      explicitSurfaceMode: 'dark',
      backgroundLuminance: 0.04,
      backgroundColor: '#05070B',
      surfaceColor: '#090C14',
      surfaceAlpha: 0.72,
      expectedScheme: 'light-content',
    },
    {
      name: 'Light gray glass',
      material: 'regular',
      explicitSurfaceMode: 'light',
      backgroundLuminance: 0.72,
      backgroundColor: '#D8DDE6',
      surfaceColor: '#D8DDE6',
      surfaceAlpha: 0.46,
      expectedScheme: 'dark-content',
    },
    {
      name: 'Dark gray frosted glass',
      material: 'frosted',
      explicitSurfaceMode: 'dark',
      backgroundLuminance: 0.16,
      backgroundColor: '#2B313D',
      surfaceColor: '#2B313D',
      surfaceAlpha: 0.56,
      expectedScheme: 'light-content',
    },
    {
      name: 'Colorful saturated purple backdrop',
      material: 'regular',
      explicitSurfaceMode: 'adaptive',
      backgroundLuminance: 0.24,
      backgroundColor: '#6D28D9',
      expectedScheme: 'light-content',
    },
    {
      name: 'Bright Daylight wallpaper with Clear glass',
      material: 'clear',
      explicitSurfaceMode: 'adaptive',
      backgroundLuminance: 0.89,
      backgroundColor: '#E0F2FE',
      expectedScheme: 'dark-content',
    },
    {
      name: 'Dark Purple Glow wallpaper with Clear glass',
      material: 'clear',
      explicitSurfaceMode: 'adaptive',
      backgroundLuminance: 0.09,
      backgroundColor: '#1E113A',
      expectedScheme: 'light-content',
    },
  ];

  for (const s of scenarios) {
    for (const mat of ['clear', 'regular', 'frosted'] as const) {
      const bundle = resolveGlassAppearance({
        material: mat,
        explicitSurfaceMode: s.explicitSurfaceMode,
        backgroundLuminance: s.backgroundLuminance,
        backgroundColor: s.backgroundColor,
        surfaceColor: s.surfaceColor,
        surfaceAlpha: mat === s.material ? s.surfaceAlpha : undefined,
      });

      if (mat === s.material) {
        assert.equal(
          bundle.appearanceInfo.foregroundScheme,
          s.expectedScheme,
          `${s.name} expected ${s.expectedScheme}`
        );
      }

      assert.ok(
        bundle.appearanceInfo.primaryContrast >= 4.5,
        `${s.name} (${mat}) primary contrast ${bundle.appearanceInfo.primaryContrast} < 4.5`
      );
      assert.ok(
        bundle.appearanceInfo.secondaryContrast >= 3.0,
        `${s.name} (${mat}) secondary contrast ${bundle.appearanceInfo.secondaryContrast} < 3.0`
      );

      // Verify hierarchical readability ordering: primary >= secondary > muted > disabled
      const cPrimary = resolveTokenColorContrast(bundle.tokens.primary, bundle.effectiveSurfaceHex);
      const cSecondary = resolveTokenColorContrast(bundle.tokens.secondary, bundle.effectiveSurfaceHex);
      const cTertiary = resolveTokenColorContrast(bundle.tokens.tertiary, bundle.effectiveSurfaceHex);
      const cDisabled = resolveTokenColorContrast(bundle.tokens.disabled, bundle.effectiveSurfaceHex);

      assert.ok(
        cPrimary >= cSecondary && cSecondary >= cTertiary && cTertiary > cDisabled,
        `${s.name} (${mat}) hierarchy broken: primary=${cPrimary.toFixed(2)} secondary=${cSecondary.toFixed(2)} tertiary=${cTertiary.toFixed(2)} disabled=${cDisabled.toFixed(2)}`
      );
    }
  }
});

test('Clear over white wallpaper never produces white text and Clear over dark never produces black text', () => {
  const clearOverWhite = resolveLensForeground({
    family: 'clear',
    isLightSurface: false,
    veilAlpha: 0.08,
    backgroundLuminance: 0.96,
    backgroundColor: '#FFFFFF',
  });
  assert.equal(clearOverWhite.appearanceInfo.foregroundScheme, 'dark-content');
  assert.notEqual(clearOverWhite.tokens.primary, '#FFFFFF');
  assert.notEqual(clearOverWhite.tokens.primary, '#F8FAFC');

  const clearOverBlack = resolveLensForeground({
    family: 'clear',
    isLightSurface: true,
    veilAlpha: 0.08,
    backgroundLuminance: 0.03,
    backgroundColor: '#050608',
  });
  assert.equal(clearOverBlack.appearanceInfo.foregroundScheme, 'light-content');
  assert.notEqual(clearOverBlack.tokens.primary, '#0F172A');
  assert.notEqual(clearOverBlack.tokens.primary, '#020617');
});

test('shared optics, engine, and CSS var output stay synchronized across consumers', () => {
  const engineLight = LiquidGlassEngine.resolve(
    { preset: 'light', backgroundLuminance: 0.9, backgroundColor: '#F0F9FF' },
    { ...DEFAULT_LIQUID_GLASS_THEME, appearance: 'light', desktopLuminance: 0.9 }
  );
  assert.equal(engineLight.appearanceInfo.foregroundScheme, 'dark-content');
  assert.equal(engineLight.foregroundCssVars['--foreground-primary'], engineLight.textColor);
  assert.equal(
    engineLight.foregroundCssVars['--glass-foreground-secondary'],
    engineLight.foregroundTokens.glassSecondary
  );

  const cfgLight = materialConfigFromSettings(
    { variant: 'frosted_glass', surface_style: 'frosted', opacity: 0.65 },
    '#38BDF8'
  );
  const opticsLight = resolveLiquidGlassOptics(cfgLight, {
    isLightSurface: true,
    backdrop: { luminance: 0.9, color: '#E8F6FF', contrast: 0.4 },
  });
  assert.equal(opticsLight.appearanceInfo.foregroundScheme, 'dark-content');
  assert.equal(opticsLight.textColor, opticsLight.foregroundTokens.primary);
});

test('Page Dock & migrated overlay components contain zero unapproved hardcoded text colors or legacy --text-* vars', () => {
  const notchDir = join(SRC_ROOT, 'components', 'dynamic-island', 'notch');
  const notchFiles = readdirSync(notchDir)
    .filter((f) => f.endsWith('.tsx') && !f.endsWith('.test.tsx'))
    .map((f) => join(notchDir, f));

  const extraMigrated = [
    join(SRC_ROOT, 'components', 'dynamic-island', 'QuickLightingPopover.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'SideHudPill.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'MinimalActivityPill.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'smart', 'SmartRecenterPill.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'activity', 'PinnedMediaControls.tsx'),
    join(SRC_ROOT, 'components', 'queue', 'UpNextHoverChip.tsx'),
    join(SRC_ROOT, 'components', 'motion', 'SpringPanel.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'MusicControlRow.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'LyricsPanel.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'CompactVinylTimeline.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'compactTelemetryWidgets.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'smart', 'SmartCompactContent.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'DynamicIslandCompact.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'DynamicIslandExpanded.tsx'),
  ];

  // Intentional semantic highlights over fixed accent/scrim pills (not glass text):
  // - emerald/rose/amber pill badges or camera live preview scrims
  const allowedHardcodedLinePatterns = [
    /bg-emerald-500.*text-(white|slate-950)/,
    /bg-rose-500.*text-white/,
    /hover:bg-rose-500.*hover:text-white/,
    /bg-amber-500.*text-slate-950/,
    /bg-black\/65.*text-white/,
    /ring-1 ring-white\/15/,
    /text-slate-950 shadow-md/,
    /fallback.*textColor|lightText \?/,
  ];

  for (const filePath of [...notchFiles, ...extraMigrated]) {
    const content = readFileSync(filePath, 'utf8');
    const lines = content.split(/\r?\n/);

    lines.forEach((line, idx) => {
      assert.ok(
        !/--text-(primary|secondary|tertiary|muted)\b/.test(line),
        `${filePath}:${idx + 1} uses deprecated --text-* variable instead of --foreground-*`
      );

      if (/\b(text-white|placeholder:text-white|placeholder-white|text-slate-900|text-slate-800)\b/.test(line)) {
        const isAllowed = allowedHardcodedLinePatterns.some((re) => re.test(line));
        assert.ok(
          isAllowed,
          `${filePath}:${idx + 1} has unapproved hardcoded foreground color: ${line.trim()}`
        );
      }
    });
  }
});

test('final seven migrated components comply with shared LiquidGlassEngine & transient lifecycle guards', () => {
  const sevenComponents = [
    join(SRC_ROOT, 'components', 'dynamic-island', 'SideHudPill.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'notch', 'IslandSystemHud.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'DynamicIslandPlayer.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'RadialMediaStudioView.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'activity', 'PinnedMediaControls.tsx'),
    join(SRC_ROOT, 'components', 'queue', 'UpNextHoverChip.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'MinimalActivityPill.tsx'),
    join(SRC_ROOT, 'components', 'dynamic-island', 'smart', 'SmartRecenterPill.tsx'),
    join(SRC_ROOT, 'components', 'motion', 'SpringPanel.tsx'),
  ];

  for (const filePath of sevenComponents) {
    const src = readFileSync(filePath, 'utf8');
    assert.match(src, /\buseGlassSurface\s*\(/, `${filePath} must resolve surfaces via useGlassSurface`);
    assert.match(src, /data-glass-material=/, `${filePath} must expose data-glass-material`);
    assert.match(src, /data-glass-backend=/, `${filePath} must expose data-glass-backend`);
    assert.doesNotMatch(src, /data-pin-menu[\s\S]{0,600}shadow-2xl/, `${filePath} must not override glass shadow with shadow-2xl`);
  }

  const glassCss = readFileSync(join(SRC_ROOT, 'design-system', 'liquid-glass', 'liquid-glass.css'), 'utf8');
  assert.match(glassCss, /:where\(\.lg-surface\)/, 'liquid-glass.css must keep .lg-surface at zero specificity');
  assert.match(glassCss, /\.lg-specular-layer[\s\S]*?margin:\s*0\s*!important/, '.lg-specular-layer must resist space-y-* margins');
  assert.match(glassCss, /\.lg-edge-ring[\s\S]*?margin:\s*0\s*!important/, '.lg-edge-ring must resist space-y-* margins');

  const hudHook = readFileSync(join(SRC_ROOT, 'components', 'dynamic-island', 'notch', 'useIslandHud.ts'), 'utf8');
  assert.match(hudHook, /let cancelled = false;/, 'useIslandHud must guard async Tauri listen against unmount');
  assert.match(hudHook, /cancelled = true;/, 'useIslandHud cleanup must mark cancelled');

  const fgHook = readFileSync(join(SRC_ROOT, 'design-system', 'liquid-glass', 'useForegroundTransition.ts'), 'utf8');
  assert.match(fgHook, /active = true/, 'useForegroundTransition must support active lifecycle flag for AnimatePresence surfaces');
  assert.match(fgHook, /appliedRef\.current = null/, 'useForegroundTransition must release detached element refs on unmount');
});
