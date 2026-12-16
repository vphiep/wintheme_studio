import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { CheckCircle2, AlertTriangle, Sparkles, Sliders, Check } from 'lucide-react';
import { LiquidGlassLensRenderer } from '../design-system/liquid-glass/LiquidGlassLensRenderer.ts';
import {
  LENS_MARGIN_PX,
  lensLabelShadow,
  backdropLightness,
  lensShapeFor,
  lensVeilAmount,
  lensSpillStyle,
  resolveLensForeground,
  resolveLensParams,
  type GlassFamily,
  type LensParams,
} from '../design-system/liquid-glass/liquidGlassLens.ts';
import {
  LiquidGlassEngine,
  type GlassAppearanceMode,
  type GlassMaterialPresetId,
} from '../design-system/liquid-glass/LiquidGlassEngine.ts';
import { useLiquidGlass } from '../design-system/liquid-glass';
import type { GlassMaterialCategory } from '../design-system/liquid-glass/foregroundContrast.ts';
import { materialConfigFromSettings } from '../design-system/liquid-glass/LiquidGlassOptics.ts';
import {
  StudioButton,
  StudioPageHeader,
  StudioSection,
  StudioSelect,
  StudioSlider,
  StudioToggle,
} from '../components/studio/StudioPrimitives';
import { isTauriRuntime } from '../services/tauriClient';

/**
 * Glass Test Lab — the island's Liquid Glass engine (same renderer, same parameters, same
 * background-input path) drawn over chosen backgrounds, all material families side by side.
 *
 * One WebGL2 context draws every sample: each surface samples its own rectangle of one shared
 * background texture into its own viewport. "Desktop (live)" feeds it the real desktop behind
 * this window through the island's native capture (`capture_rect`); the synthetic scenes feed
 * it a canvas. Nothing is drawn at rest: only on a change, or while a background moves.
 */

type Scene = 'colorful' | 'light-ui' | 'dark-ui' | 'swatches' | 'contrast' | 'apps' | 'desktop';

const SCENES: Array<{ id: Scene; label: string }> = [
  { id: 'colorful', label: 'Colorful wallpaper' },
  { id: 'light-ui', label: 'Light app UI' },
  { id: 'dark-ui', label: 'Dark app UI' },
  { id: 'swatches', label: 'Solid colors' },
  { id: 'contrast', label: 'High contrast' },
  { id: 'apps', label: 'Desktop vs applications (same material)' },
  { id: 'desktop', label: 'Desktop behind this window (live)' },
];

const FAMILIES: GlassFamily[] = ['clear', 'regular', 'frosted'];
const FAMILY_LABEL: Record<GlassFamily, string> = {
  clear: 'Clear',
  regular: 'Regular',
  frosted: 'Frosted',
};

const SCENE_BG_ESTIMATE: Record<Scene, { luminance: number; color: string }> = {
  colorful: { luminance: 0.42, color: '#5E5CE6' },
  'light-ui': { luminance: 0.88, color: '#F1F4F8' },
  'dark-ui': { luminance: 0.11, color: '#1A1D24' },
  swatches: { luminance: 0.46, color: '#78718C' },
  contrast: { luminance: 0.50, color: '#808080' },
  apps: { luminance: 0.5, color: '#808080' },
  desktop: { luminance: 0.35, color: '#3B4252' },
};

interface ContrastLabSurfaceCase {
  id: string;
  label: string;
  category: 'surface' | 'wallpaper' | 'material';
  defaultMaterial: GlassMaterialCategory;
  preset: GlassMaterialPresetId;
  appearance: GlassAppearanceMode;
  tint: string;
  opacityOverride?: number;
  backgroundLuminance: number;
  backgroundColor: string;
  backdropCss: string;
  description: string;
}

const CONTRAST_SURFACE_CASES: ContrastLabSurfaceCase[] = [
  {
    id: 'white-glass',
    label: 'White Glass',
    category: 'surface',
    defaultMaterial: 'frosted',
    preset: 'light',
    appearance: 'light',
    tint: '#FFFFFF',
    opacityOverride: 0.62,
    backgroundLuminance: 0.94,
    backgroundColor: '#F8FAFC',
    backdropCss: 'linear-gradient(135deg, #F8FAFC 0%, #E2E8F0 100%)',
    description: 'High-luminance white frosted panel',
  },
  {
    id: 'black-glass',
    label: 'Black Glass',
    category: 'surface',
    defaultMaterial: 'regular',
    preset: 'dark',
    appearance: 'dark',
    tint: '#090C14',
    opacityOverride: 0.72,
    backgroundLuminance: 0.04,
    backgroundColor: '#05070B',
    backdropCss: 'linear-gradient(135deg, #05070B 0%, #111827 100%)',
    description: 'Deep obsidian smoked glass panel',
  },
  {
    id: 'light-gray-glass',
    label: 'Light Gray Glass',
    category: 'surface',
    defaultMaterial: 'regular',
    preset: 'light',
    appearance: 'light',
    tint: '#D8DDE6',
    opacityOverride: 0.46,
    backgroundLuminance: 0.72,
    backgroundColor: '#D8DDE6',
    backdropCss: 'linear-gradient(135deg, #CBD5E1 0%, #E2E8F0 100%)',
    description: 'Neutral neutral-light mid-bright glass',
  },
  {
    id: 'dark-gray-glass',
    label: 'Dark Gray Glass',
    category: 'surface',
    defaultMaterial: 'frosted',
    preset: 'dark',
    appearance: 'dark',
    tint: '#2B313D',
    opacityOverride: 0.56,
    backgroundLuminance: 0.16,
    backgroundColor: '#2B313D',
    backdropCss: 'linear-gradient(135deg, #1E2430 0%, #334155 100%)',
    description: 'Slate charcoal frosted glass',
  },
  {
    id: 'colorful-background',
    label: 'Colorful Background',
    category: 'wallpaper',
    defaultMaterial: 'regular',
    preset: 'regular',
    appearance: 'adaptive',
    tint: '#8B5CF6',
    backgroundLuminance: 0.36,
    backgroundColor: '#6D28D9',
    backdropCss: 'linear-gradient(135deg, #06B6D4 0%, #7C3AED 52%, #EC4899 100%)',
    description: 'High-saturation prism backdrop',
  },
  {
    id: 'bright-wallpaper',
    label: 'Bright Wallpaper',
    category: 'wallpaper',
    defaultMaterial: 'clear',
    preset: 'clear',
    appearance: 'adaptive',
    tint: '#FFFFFF',
    backgroundLuminance: 0.89,
    backgroundColor: '#E0F2FE',
    backdropCss: 'linear-gradient(135deg, #BAE6FD 0%, #F8FAFC 55%, #FEF3C7 100%)',
    description: 'Daylight sky & bright pastel cloud wallpaper',
  },
  {
    id: 'dark-wallpaper',
    label: 'Dark Wallpaper',
    category: 'wallpaper',
    defaultMaterial: 'clear',
    preset: 'clear',
    appearance: 'adaptive',
    tint: '#0F172A',
    backgroundLuminance: 0.09,
    backgroundColor: '#1E113A',
    backdropCss: 'linear-gradient(135deg, #090617 0%, #3B1674 60%, #1E1B4B 100%)',
    description: 'Purple Glow midnight wallpaper',
  },
  {
    id: 'clear-material',
    label: 'Clear Material',
    category: 'material',
    defaultMaterial: 'clear',
    preset: 'clear',
    appearance: 'adaptive',
    tint: '#FFFFFF',
    backgroundLuminance: 0.64,
    backgroundColor: '#7DD3FC',
    backdropCss: 'linear-gradient(135deg, #38BDF8 0%, #FDE047 52%, #F472B6 100%)',
    description: 'Low-fill clear optical glass over vivid scene',
  },
  {
    id: 'regular-material',
    label: 'Regular Material',
    category: 'material',
    defaultMaterial: 'regular',
    preset: 'regular',
    appearance: 'adaptive',
    tint: '#FFFFFF',
    backgroundLuminance: 0.24,
    backgroundColor: '#3730A3',
    backdropCss: 'linear-gradient(135deg, #1E293B 0%, #4F46E5 55%, #0EA5E9 100%)',
    description: 'Balanced standard Liquid Glass surface',
  },
  {
    id: 'frosted-material',
    label: 'Frosted Material',
    category: 'material',
    defaultMaterial: 'frosted',
    preset: 'thick',
    appearance: 'light',
    tint: '#FFFFFF',
    opacityOverride: 0.56,
    backgroundLuminance: 0.78,
    backgroundColor: '#E2E8F0',
    backdropCss: 'linear-gradient(135deg, #CBD5E1 0%, #FFFFFF 52%, #E2E8F0 100%)',
    description: 'Thick diffused frost surface',
  },
];

const MATERIAL_PRESET_FOR_CATEGORY: Record<GlassMaterialCategory, GlassMaterialPresetId> = {
  clear: 'clear',
  regular: 'regular',
  frosted: 'thick',
};

interface Tuning {
  transmission: number;
  tint: number;
  blur: number;
  refraction: number;
  thickness: number;
  specular: number;
  edge: number;
  adaptation: number;
  size: number;
}

const DEFAULT_TUNING: Tuning = {
  transmission: 1,
  tint: 0.34,
  blur: 18,
  refraction: 0.72,
  thickness: 0.65,
  specular: 0.82,
  edge: 0.86,
  // Off: the material must not change with what is behind it (see resolveLensParams).
  adaptation: 0,
  size: 1,
};

interface Tile {
  key: string;
  family: GlassFamily;
  light: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  label: string;
  sub?: string;
}

const STAGE_H = 600;

/**
 * "Desktop vs applications": what sits under the island at the top of the screen in each case.
 * The island's material must look like the same glass over every one of them.
 */
interface AppBand {
  id: string;
  label: string;
  /** Approximate backdrop for the foreground (label colour) resolution. */
  luminance: number;
  color: string;
  paint: (g: CanvasRenderingContext2D, y: number, W: number, h: number) => void;
}

const APP_BANDS: AppBand[] = [
  {
    id: 'desktop',
    label: 'Windows desktop',
    luminance: 0.22,
    color: '#1F3A5F',
    paint: (g, y, W, h) => {
      const grad = g.createLinearGradient(0, y, W, y + h);
      grad.addColorStop(0, '#0b2a4a');
      grad.addColorStop(0.5, '#1d4f8a');
      grad.addColorStop(1, '#3a2a6b');
      g.fillStyle = grad;
      g.fillRect(0, y, W, h);
      const rg = g.createRadialGradient(W * 0.62, y + h * 0.3, 0, W * 0.62, y + h * 0.3, h * 1.4);
      rg.addColorStop(0, 'rgba(120,180,255,0.55)');
      rg.addColorStop(1, 'rgba(120,180,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, y, W, h);
    },
  },
  {
    id: 'browser-light',
    label: 'Browser (bright)',
    luminance: 0.95,
    color: '#F3F3F3',
    paint: (g, y, W, h) => {
      g.fillStyle = '#dfe3e8';
      g.fillRect(0, y, W, 34);
      g.fillStyle = '#ffffff';
      g.fillRect(W * 0.05, y + 6, 190, 28);
      g.fillRect(0, y + 34, W, h - 34);
      g.fillStyle = '#f1f3f4';
      g.fillRect(W * 0.18, y + 40, W * 0.64, 24);
      g.font = '500 13px Segoe UI, sans-serif';
      g.fillStyle = '#3c4043';
      g.fillText('New Tab', W * 0.05 + 12, y + 25);
      g.fillText('example.com/articles/liquid-glass', W * 0.18 + 12, y + 57);
      g.fillStyle = '#1a73e8';
      g.fillRect(W * 0.18, y + 74, W * 0.3, 10);
    },
  },
  {
    id: 'browser-dark',
    label: 'Browser (dark)',
    luminance: 0.1,
    color: '#202124',
    paint: (g, y, W, h) => {
      g.fillStyle = '#202124';
      g.fillRect(0, y, W, h);
      g.fillStyle = '#35363a';
      g.fillRect(W * 0.05, y + 6, 190, 28);
      g.fillRect(W * 0.18, y + 40, W * 0.64, 24);
      g.font = '500 13px Segoe UI, sans-serif';
      g.fillStyle = '#e8eaed';
      g.fillText('YouTube', W * 0.05 + 12, y + 25);
      g.fillText('youtube.com/watch', W * 0.18 + 12, y + 57);
      g.fillStyle = '#ff0033';
      g.fillRect(W * 0.18, y + 74, W * 0.22, 10);
    },
  },
  {
    id: 'explorer',
    label: 'File Explorer',
    luminance: 0.92,
    color: '#F9F9F9',
    paint: (g, y, W, h) => {
      g.fillStyle = '#f3f3f3';
      g.fillRect(0, y, W, h);
      g.fillStyle = '#ffffff';
      g.fillRect(0, y + 34, W, h - 34);
      g.fillStyle = '#e5e5e5';
      g.fillRect(0, y + 33, W, 1);
      g.font = '400 12px Segoe UI, sans-serif';
      g.fillStyle = '#1b1b1b';
      g.fillText('Home   ›   Documents   ›   Projects', 16, y + 22);
      ['New', 'Cut', 'Copy', 'Paste', 'Rename', 'Share', 'Sort', 'View'].forEach((t, i) => g.fillText(t, 16 + i * 64, y + 56));
      g.fillStyle = '#f0c040';
      for (let i = 0; i < 6; i++) g.fillRect(16 + i * 110, y + 70, 22, 18);
    },
  },
  {
    id: 'colorful-app',
    label: 'Colorful app',
    luminance: 0.45,
    color: '#B3398A',
    paint: (g, y, W, h) => {
      const grad = g.createLinearGradient(0, y, W, y);
      grad.addColorStop(0, '#1db954');
      grad.addColorStop(0.5, '#b3398a');
      grad.addColorStop(1, '#f29f05');
      g.fillStyle = grad;
      g.fillRect(0, y, W, h);
      g.font = '700 18px Segoe UI, sans-serif';
      g.fillStyle = '#ffffff';
      g.fillText('Daily Mix 1  ·  Made for you', 16, y + 30);
    },
  },
  {
    id: 'neutral-app',
    label: 'Neutral app',
    luminance: 0.55,
    color: '#8E8E93',
    paint: (g, y, W, h) => {
      g.fillStyle = '#8e8e93';
      g.fillRect(0, y, W, h);
      g.fillStyle = '#a1a1a6';
      for (let i = 0; i < 8; i++) g.fillRect(16 + i * 120, y + 46, 96, 40);
      g.font = '500 13px Segoe UI, sans-serif';
      g.fillStyle = '#1c1c1e';
      g.fillText('Settings  ›  System  ›  Display', 16, y + 26);
    },
  },
];

const APP_BAND_H = STAGE_H / APP_BANDS.length;

/** One island (the default: Clear glass, dark appearance) at the top of each environment. */
function layoutAppTiles(stageW: number, size: number): Tile[] {
  const w = Math.round(Math.min(340 * size, stageW * 0.44));
  const h = Math.round(Math.min(40 * size, APP_BAND_H - 24));
  return APP_BANDS.map((band, i) => ({
    key: `apps-${band.id}`,
    family: 'clear' as GlassFamily,
    light: false,
    x: Math.round(stageW - w - 28),
    y: Math.round(i * APP_BAND_H + (APP_BAND_H - h) / 2),
    w,
    h,
    r: h / 2,
    label: '08:10   CPU 4%   RAM 62%',
  }));
}

function layoutTiles(stageW: number, stageH: number, size: number): Tile[] {
  const pad = 22;
  const colW = (stageW - pad * 3) / 2;
  const rowH = (stageH - pad * 4) / 3;
  const tiles: Tile[] = [];
  FAMILIES.forEach((family, row) => {
    [false, true].forEach((light, col) => {
      const x0 = pad + col * (colW + pad);
      const y0 = pad + row * (rowH + pad);
      const pillH = Math.round(44 * size);
      const pillW = Math.round(Math.min(colW * 0.46, 230 * size));
      const panelW = Math.round(Math.min(colW * 0.46, 250 * size));
      const panelH = Math.round(Math.min(rowH - 8, 130 * size));
      const name = `${FAMILY_LABEL[family]} · ${light ? 'Light' : 'Dark'}`;
      tiles.push({
        key: `${family}-${light}-pill`,
        family,
        light,
        x: Math.round(x0 + colW * 0.02),
        y: Math.round(y0 + (rowH - pillH) / 2),
        w: pillW,
        h: pillH,
        r: pillH / 2,
        label: name,
      });
      tiles.push({
        key: `${family}-${light}-panel`,
        family,
        light,
        x: Math.round(x0 + colW - panelW - colW * 0.02),
        y: Math.round(y0 + (rowH - panelH) / 2),
        w: panelW,
        h: panelH,
        r: Math.min(30, panelH / 2),
        label: '08:10  Now Playing',
        sub: name,
      });
    });
  });
  return tiles;
}

/** Synthetic backgrounds, drawn in CSS px; `t` (seconds) moves them. */
function paintScene(g: CanvasRenderingContext2D, scene: Scene, W: number, H: number, t: number) {
  const ox = (t * 40) % 240;
  if (scene === 'colorful') {
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#0a84ff');
    grad.addColorStop(0.3, '#5e5ce6');
    grad.addColorStop(0.55, '#bf5af2');
    grad.addColorStop(0.8, '#ff375f');
    grad.addColorStop(1, '#ff9f0a');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 9; i++) {
      const cx = ((i * 197 + t * (20 + i * 6)) % (W + 200)) - 100;
      const cy = (i * 131) % H;
      const rg = g.createRadialGradient(cx, cy, 0, cx, cy, 120 + (i % 3) * 40);
      const c = ['#30d158', '#ffd60a', '#64d2ff', '#ff6482', '#ffffff'][i % 5];
      rg.addColorStop(0, c);
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, W, H);
    }
    g.font = '600 26px Segoe UI, sans-serif';
    g.fillStyle = 'rgba(255,255,255,0.9)';
    for (let y = 60; y < H; y += 92) g.fillText('Liquid Glass — the quick brown fox 0123456789', 24 - ox, y);
  } else if (scene === 'light-ui' || scene === 'dark-ui') {
    const light = scene === 'light-ui';
    g.fillStyle = light ? '#e9ecf0' : '#16181d';
    g.fillRect(0, 0, W, H);
    g.fillStyle = light ? '#f8f9fb' : '#1f2228';
    g.fillRect(W * 0.18, 0, W * 0.82, H);
    for (let i = 0; i < 12; i++) {
      const x = W * 0.2 + ((i % 4) * (W * 0.19)) - (ox % (W * 0.19));
      const y = 40 + Math.floor(i / 4) * 190;
      g.fillStyle = light ? '#d6dae0' : '#2a2e36';
      g.fillRect(x, y, W * 0.17, 150);
      g.fillStyle = ['#ff9f0a', '#0a84ff', '#30d158', '#bf5af2'][i % 4];
      g.fillRect(x, y, W * 0.17, 70);
    }
    g.font = '600 24px Segoe UI, sans-serif';
    g.fillStyle = light ? '#7c818a' : '#9aa0aa';
    g.fillText('Home', 20, 40);
    g.font = '500 15px Segoe UI, sans-serif';
    for (let y = 80; y < H; y += 26) g.fillText('About   Music   Library', 20, y);
  } else if (scene === 'swatches') {
    const cols = ['#ffffff', '#f2f2f7', '#8e8e93', '#1c1c1e', '#000000', '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#007aff', '#5856d6', '#af52de'];
    const bw = W / cols.length;
    cols.forEach((c, i) => {
      g.fillStyle = c;
      g.fillRect(i * bw - (ox % bw), 0, bw + 1, H);
      g.fillRect(i * bw - (ox % bw) + W, 0, bw + 1, H);
    });
  } else if (scene === 'apps') {
    APP_BANDS.forEach((band, i) => band.paint(g, i * APP_BAND_H, W, APP_BAND_H));
  } else if (scene === 'contrast') {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#000000';
    for (let x = -ox; x < W; x += 24) g.fillRect(x, 0, 12, H * 0.4);
    for (let y = H * 0.4; y < H * 0.7; y += 20)
      for (let x = ((y / 20) % 2) * 20 - ox; x < W; x += 40) g.fillRect(x, y, 20, 20);
    g.font = '800 44px Segoe UI, sans-serif';
    for (let y = H * 0.78; y < H + 40; y += 54) g.fillText('CONTRAST  Aa  0123  CONTRAST', 10 - ox, y);
  }
}

export function GlassLabPage() {
  const { theme } = useLiquidGlass();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bgRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<LiquidGlassLensRenderer | null>(null);
  const [stageW, setStageW] = useState(900);
  const [scene, setScene] = useState<Scene>('colorful');
  const [moving, setMoving] = useState(false);
  const [tuning, setTuning] = useState<Tuning>(DEFAULT_TUNING);
  const [glOk, setGlOk] = useState(true);
  const [desktopState, setDesktopState] = useState<'off' | 'live' | 'unavailable'>('off');
  const [stats, setStats] = useState({ drawMs: 0, uploadMs: 0, fps: 0 });
  const statsRef = useRef({ draw: 0, upload: 0, frames: 0, since: performance.now() });
  const desktopReadyRef = useRef(false);
  const timeRef = useRef(0);
  const [labMaterialFilter, setLabMaterialFilter] = useState<'all' | GlassMaterialCategory>('all');
  const [labHighContrast, setLabHighContrast] = useState(false);

  const tiles = useMemo(
    () => (scene === 'apps' ? layoutAppTiles(stageW, tuning.size) : layoutTiles(stageW, STAGE_H, tuning.size)),
    [scene, stageW, tuning.size]
  );
  // Desktop vs applications: the backdrop measured behind each island (from the uploaded pixels).
  const [bandLightness, setBandLightness] = useState<Record<string, number>>({});

  const tileForegrounds = useMemo(() => {
    const out = new Map<string, ReturnType<typeof resolveLensForeground>>();
    for (const t of tiles) {
      const band = scene === 'apps' ? APP_BANDS.find((b) => `apps-${b.id}` === t.key) : undefined;
      const bgEst = band ? { luminance: band.luminance, color: band.color } : SCENE_BG_ESTIMATE[scene];
      out.set(
        t.key,
        resolveLensForeground({
          family: t.family,
          isLightSurface: t.light,
          veilAlpha: tuning.tint * 0.45,
          backgroundLuminance: bgEst.luminance,
          backgroundColor: bgEst.color,
        })
      );
    }
    return out;
  }, [tiles, scene, tuning.tint]);

  const contrastLabResults = useMemo(() => {
    return CONTRAST_SURFACE_CASES.map((item) => {
      const materialCategory =
        labMaterialFilter === 'all' ? item.defaultMaterial : labMaterialFilter;
      const preset =
        labMaterialFilter === 'all'
          ? item.preset
          : MATERIAL_PRESET_FOR_CATEGORY[labMaterialFilter];
      const resolved = LiquidGlassEngine.resolve(
        {
          preset,
          appearance: item.appearance,
          tint: item.tint,
          ...(item.opacityOverride !== undefined && labMaterialFilter === 'all'
            ? { opacity: item.opacityOverride }
            : {}),
          borderRadius: 16,
          backgroundLuminance: item.backgroundLuminance,
          backgroundColor: item.backgroundColor,
          highContrast: labHighContrast,
          shadowIntensity: 0,
        },
        theme
      );
      return {
        item,
        materialCategory,
        resolved,
      };
    });
  }, [labMaterialFilter, labHighContrast, theme]);

  const aaPassCount = useMemo(
    () => contrastLabResults.filter((r) => r.resolved.appearanceInfo.primaryContrast >= 4.5).length,
    [contrastLabResults]
  );

  const params = useMemo(() => {
    const cfg = materialConfigFromSettings(
      {
        opacity: tuning.tint,
        blur: tuning.blur,
        refraction: tuning.refraction,
        thickness: tuning.thickness,
        specular_intensity: tuning.specular,
        edge_lighting_intensity: tuning.edge,
      },
      '#38BDF8'
    );
    const out = new Map<string, LensParams>();
    for (const t of tiles) {
      out.set(
        t.key,
        resolveLensParams(
          cfg,
          {
            isLightSurface: t.light,
            family: t.family,
            transmission: tuning.transmission,
            adaptation: tuning.adaptation,
          },
          Math.min(t.w, t.h)
        )
      );
    }
    return out;
  }, [tiles, tuning]);

  // Stage width follows the page.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageW(Math.max(560, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // One renderer (one WebGL2 context) for every sample.
  useEffect(() => {
    const canvas = glRef.current;
    if (!canvas) return;
    const r = new LiquidGlassLensRenderer(canvas);
    if (!r.ok) {
      setGlOk(false);
      r.dispose();
      return;
    }
    rendererRef.current = r;
    return () => {
      rendererRef.current = null;
      r.dispose();
    };
  }, []);

  /** Paints the background (synthetic scenes) and the glass. */
  const render = useCallback(
    (uploadBackground: boolean) => {
      const r = rendererRef.current;
      const bg = bgRef.current;
      if (!r || !r.usable || !bg) return;
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const W = stageW;
      const H = STAGE_H;
      if (scene !== 'desktop' && uploadBackground) {
        const bw = Math.round(W * dpr);
        const bh = Math.round(H * dpr);
        if (bg.width !== bw) bg.width = bw;
        if (bg.height !== bh) bg.height = bh;
        const g = bg.getContext('2d');
        if (!g) return;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintScene(g, scene, W, H, timeRef.current);
        const t0 = performance.now();
        r.uploadSource(bg, bg.width, bg.height);
        statsRef.current.upload += performance.now() - t0;
      }
      if (scene === 'apps' && uploadBackground && !moving) {
        // The backdrop each island actually sits on, measured like the island measures its capture.
        const g = bg.getContext('2d');
        const next: Record<string, number> = {};
        for (const t of tiles) {
          const sx = Math.round(t.x * dpr);
          const sy = Math.round(t.y * dpr);
          const sw = Math.max(1, Math.round(t.w * dpr));
          const sh = Math.max(1, Math.round(t.h * dpr));
          const img = g?.getImageData(sx, sy, sw, sh);
          if (img) next[t.key] = backdropLightness(img.data, sw, sh);
        }
        setBandLightness(next);
      }
      if (scene === 'desktop' && !desktopReadyRef.current) return;
      const t0 = performance.now();
      r.beginFrame(W * dpr, H * dpr);
      for (const t of tiles) {
        const p = params.get(t.key);
        if (!p) continue;
        r.draw({
          width: t.w,
          height: t.h,
          dpr,
          margin: LENS_MARGIN_PX,
          shape: lensShapeFor(t.w, t.h, t.r, 0),
          params: p,
          reveal: 1,
          viewport: { x: t.x * dpr, y: t.y * dpr },
          texRect: {
            x: (t.x - LENS_MARGIN_PX) / W,
            y: (t.y - LENS_MARGIN_PX) / H,
            w: (t.w + 2 * LENS_MARGIN_PX) / W,
            h: (t.h + 2 * LENS_MARGIN_PX) / H,
          },
          mask: true,
        });
      }
      const s = statsRef.current;
      s.draw += performance.now() - t0;
      s.frames += 1;
      const now = performance.now();
      if (now - s.since > 1000) {
        setStats({
          drawMs: s.draw / s.frames,
          uploadMs: s.upload / s.frames,
          fps: (s.frames * 1000) / (now - s.since),
        });
        statsRef.current = { draw: 0, upload: 0, frames: 0, since: now };
      }
    },
    [stageW, scene, tiles, params, moving]
  );
  // Effects that must not restart on every parameter change (the desktop capture loop) call
  // the latest render through this ref.
  const renderRef = useRef(render);
  renderRef.current = render;

  // On demand: redraw when anything changes; a moving background animates (and stops).
  useEffect(() => {
    if (scene === 'desktop') return;
    let raf = 0;
    if (moving) {
      const start = performance.now() - timeRef.current * 1000;
      const loop = (ts: number) => {
        timeRef.current = (ts - start) / 1000;
        render(true);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    } else {
      raf = requestAnimationFrame(() => render(true));
    }
    return () => cancelAnimationFrame(raf);
  }, [render, moving, scene]);

  // Desktop (live): the island's own capture path, event-paced like the island's lens.
  useEffect(() => {
    if (scene !== 'desktop') return;
    desktopReadyRef.current = false;
    if (!isTauriRuntime()) {
      setDesktopState('unavailable');
      return;
    }
    let cancelled = false;
    let timer = 0;
    let interval = 33;
    let fresh = true;
    const tick = async () => {
      if (cancelled) return;
      const stage = stageRef.current;
      const r = rendererRef.current;
      const bg = bgRef.current;
      if (!stage || !r || !bg) return;
      const rect = stage.getBoundingClientRect();
      try {
        const buf = await invoke<ArrayBuffer>('capture_lab_backdrop', {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: STAGE_H,
          scale: 0.75,
          fresh,
        });
        fresh = false;
        if (cancelled) return;
        if (buf.byteLength > 8) {
          interval = 33;
          const dv = new DataView(buf);
          const w = dv.getUint32(0, true);
          const h = dv.getUint32(4, true);
          if (w && h && buf.byteLength >= 8 + w * h * 4) {
            const t0 = performance.now();
            r.upload(new Uint8Array(buf, 8, w * h * 4), w, h);
            statsRef.current.upload += performance.now() - t0;
            if (bg.width !== w) bg.width = w;
            if (bg.height !== h) bg.height = h;
            bg.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h), 0, 0);
            desktopReadyRef.current = true;
            setDesktopState('live');
            renderRef.current(false);
          }
        } else {
          interval = Math.min(250, interval + 36);
        }
      } catch {
        setDesktopState('unavailable');
        cancelled = true;
        return;
      }
      timer = window.setTimeout(tick, interval);
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      desktopReadyRef.current = false;
      setDesktopState('off');
      void invoke('release_lab_backdrop').catch(() => undefined);
    };
  }, [scene]);

  // Desktop source: parameters changed while the desktop is still -> redraw from the texture.
  useEffect(() => {
    if (scene === 'desktop') render(false);
  }, [scene, render]);

  const set = (k: keyof Tuning) => (v: number) => setTuning((t) => ({ ...t, [k]: v }));

  return (
    <div className="space-y-6">
      <StudioPageHeader
        title="Glass Test Lab"
        description="The Dynamic Island's WebGL Liquid Glass engine, drawn with the same renderer and parameters over chosen backgrounds. Clear, Regular and Frosted, dark and light, side by side."
        actions={
          <StudioButton size="sm" onClick={() => setTuning(DEFAULT_TUNING)}>
            Reset
          </StudioButton>
        }
      />

      <StudioSection
        title="Background"
        description={
          scene === 'desktop'
            ? desktopState === 'unavailable'
              ? 'Live desktop capture needs the desktop app (Windows 10 2004 or later).'
              : 'The real desktop behind this window, through the island’s native capture. This window is hidden from screenshots and screen sharing while this source is on.'
            : 'Synthetic background input, uploaded to the same texture path as the desktop capture.'
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <StudioSelect value={scene} onChange={(e) => setScene(e.target.value as Scene)}>
            {SCENES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </StudioSelect>
          <StudioToggle
            checked={moving}
            onChange={setMoving}
            disabled={scene === 'desktop'}
            label="Moving background"
            description="Animates the scene; the glass redraws only while it moves."
          />
        </div>
      </StudioSection>

      <div
        ref={stageRef}
        data-glass-lab-stage
        className="relative w-full overflow-hidden rounded-2xl border border-[var(--border-default)]"
        style={{ height: STAGE_H }}
      >
        <canvas
          ref={bgRef}
          aria-hidden
          className="absolute inset-0"
          style={{ width: stageW, height: STAGE_H }}
        />
        {tiles.map((t) => {
          const p = params.get(t.key);
          return p ? (
            <div
              key={`${t.key}-spill`}
              aria-hidden
              className="pointer-events-none absolute"
              style={{
                left: t.x + t.w * 0.12,
                top: t.y + t.h - 3,
                width: t.w * 0.76,
                height: 18,
                filter: 'blur(3px)',
                ...lensSpillStyle(p),
              }}
            />
          ) : null;
        })}
        <canvas
          ref={glRef}
          aria-hidden
          data-glass-lab-gl={glOk ? 'webgl2' : 'unavailable'}
          className="pointer-events-none absolute inset-0"
          style={{ width: stageW, height: STAGE_H }}
        />
        {tiles.map((t) => {
          const fg = tileForegrounds.get(t.key);
          return (
            <div
              key={`${t.key}-label`}
              data-foreground-scheme={fg?.appearanceInfo.foregroundScheme}
              className="pointer-events-none absolute flex flex-col items-center justify-center text-center"
              style={{
                ...(fg?.cssVars as React.CSSProperties),
                left: t.x,
                top: t.y,
                width: t.w,
                height: t.h,
                color: fg?.tokens.primary ?? (t.light ? '#0F172A' : '#F8FAFC'),
                textShadow: lensLabelShadow(fg ? fg.appearanceInfo.foregroundScheme === 'dark-content' : t.light),
              }}
            >
              <span className="text-[13px] font-semibold leading-tight text-fg-primary">
                {t.label}
              </span>
              {t.sub && (
                <span className="mt-1 text-[11px] font-medium text-fg-secondary">
                  {t.sub}
                  {fg ? ` · ${fg.appearanceInfo.primaryContrast.toFixed(1)}:1` : ''}
                </span>
              )}
            </div>
          );
        })}
        {scene === 'apps' &&
          tiles.map((t, i) => {
            const band = APP_BANDS[i];
            const p = params.get(t.key);
            if (!band || !p) return null;
            const lightness = bandLightness[t.key];
            const veil = lensVeilAmount(p, lightness ?? band.luminance);
            return (
              <div
                key={`${t.key}-diag`}
                data-glass-lab-diag={band.id}
                data-veil-applied={veil.toFixed(4)}
                className="pointer-events-none absolute rounded-md bg-black/60 px-2 py-1 font-mono text-[10px] leading-snug text-white"
                style={{ left: 12, top: i * APP_BAND_H + APP_BAND_H - 40 }}
              >
                <span className="font-sans text-[11px] font-semibold">{band.label}</span>
                {` · backdrop L ${lightness !== undefined ? lightness.toFixed(2) : '—'}`}
                <br />
                {`clear/dark · veil ${(veil * 100).toFixed(1)}% · blur ${p.blurPx.toFixed(1)} · sat ${p.saturation} · path webgl-lens`}
              </div>
            );
          })}
        {!glOk && (
          <div className="absolute inset-0 grid place-items-center bg-black/60 text-sm text-white">
            WebGL2 is unavailable: the glass falls back to its CSS look.
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StudioSection title="Optics" description="Shared material settings, applied to every family.">
          <div className="space-y-3.5">
            <StudioSlider label="Transmission" value={tuning.transmission} min={0} max={1} step={0.01} onChange={set('transmission')} valueLabel={`${Math.round(tuning.transmission * 100)}%`} />
            <StudioSlider label="Tint intensity" value={tuning.tint} min={0} max={1} step={0.01} onChange={set('tint')} valueLabel={tuning.tint.toFixed(2)} />
            <StudioSlider label="Blur radius" value={tuning.blur} min={0} max={40} step={1} onChange={set('blur')} valueLabel={`${tuning.blur}`} />
            <StudioSlider label="Refraction strength" value={tuning.refraction} min={0} max={1} step={0.01} onChange={set('refraction')} valueLabel={tuning.refraction.toFixed(2)} />
            <StudioSlider label="Lens thickness" value={tuning.thickness} min={0} max={1} step={0.01} onChange={set('thickness')} valueLabel={tuning.thickness.toFixed(2)} />
          </div>
        </StudioSection>
        <StudioSection title="Light & adaptation" description="Reflections. Brightness adaptation is off by default: the material must not change with what is behind it.">
          <div className="space-y-3.5">
            <StudioSlider label="Specular intensity" value={tuning.specular} min={0} max={1} step={0.01} onChange={set('specular')} valueLabel={tuning.specular.toFixed(2)} />
            <StudioSlider label="Edge lighting" value={tuning.edge} min={0} max={1} step={0.01} onChange={set('edge')} valueLabel={tuning.edge.toFixed(2)} />
            <StudioSlider label="Background brightness adaptation" value={tuning.adaptation} min={0} max={2} step={0.05} onChange={set('adaptation')} valueLabel={`${Math.round(tuning.adaptation * 100)}%`} />
            <StudioSlider label="Component size" value={tuning.size} min={0.7} max={1.4} step={0.05} onChange={set('size')} valueLabel={`${Math.round(tuning.size * 100)}%`} />
            <p className="pt-1 text-[11px] text-[var(--text-tertiary)]" data-glass-lab-stats>
              {tiles.length} surfaces, 1 WebGL2 context · draw {stats.drawMs.toFixed(2)} ms · upload{' '}
              {stats.uploadMs.toFixed(2)} ms · {stats.fps.toFixed(0)} frames/s
            </p>
          </div>
        </StudioSection>
      </div>

      <StudioSection
        title="Typography & Adaptive Contrast Lab"
        description="Live verification using LiquidGlassEngine.resolve() and semantic CSS tokens across white, black, gray, colorful, wallpaper, and Clear/Regular/Frosted glass surfaces."
      >
        <div data-contrast-lab className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--app-bg)] p-1">
              {(['all', 'clear', 'regular', 'frosted'] as const).map((mat) => {
                const active = labMaterialFilter === mat;
                return (
                  <button
                    key={mat}
                    type="button"
                    data-lab-material={mat}
                    onClick={() => setLabMaterialFilter(mat)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-medium capitalize transition ${
                      active
                        ? 'bg-[var(--accent)] text-white shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-white'
                    }`}
                  >
                    {mat === 'all' ? 'All Materials (Spec Matrix)' : `${mat} Over All Surfaces`}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-3">
              <span
                data-lab-summary
                className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-500/12 px-2.5 py-1 text-[11px] font-semibold text-emerald-300"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                {aaPassCount}/{contrastLabResults.length} WCAG AA Pass (&gt;= 4.5:1)
              </span>
              <div className="min-w-[180px]">
                <StudioToggle
                  checked={labHighContrast}
                  onChange={setLabHighContrast}
                  label="High Contrast"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {contrastLabResults.map(({ item, materialCategory, resolved }) => {
              const info = resolved.appearanceInfo;
              const passPrimary = info.primaryContrast >= 4.5;
              const passSecondary = info.secondaryContrast >= 3.0;
              return (
                <div
                  key={item.id}
                  data-contrast-card={item.id}
                  className="overflow-hidden rounded-2xl border border-[var(--border-subtle)] p-3"
                  style={{ background: item.backdropCss }}
                >
                  <div
                    data-foreground-scheme={info.foregroundScheme}
                    data-glass-material={info.material}
                    data-contrast-mode={info.contrastMode}
                    style={resolved.containerStyle}
                    className="relative space-y-2.5 p-3.5"
                  >
                    {/* Specimen 1 & 2 & 6: Primary Heading, Secondary Heading, Icon */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="text-[13px] font-bold leading-tight text-fg-primary">
                          {item.label}
                        </h4>
                        <p className="text-[11px] font-semibold text-fg-secondary">
                          {materialCategory.toUpperCase()} · {info.foregroundScheme}
                        </p>
                      </div>
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-glass-subtle text-fg-icon">
                        <Sparkles className="h-3.5 w-3.5" />
                      </span>
                    </div>

                    {/* Specimen 3, 4, 5: Body text, Description, Metadata */}
                    <div className="space-y-1">
                      <p className="text-[12px] font-medium leading-snug text-fg-primary">
                        Primary body text remains crisp on every surface.
                      </p>
                      <p className="text-[11px] leading-snug text-fg-secondary">
                        {item.description}
                      </p>
                      <p className="text-[10px] font-medium text-fg-tertiary">
                        Metadata · Lum {info.effectiveLuminance.toFixed(2)} · {info.contrastMode} contrast
                      </p>
                    </div>

                    {/* Specimen 7, 8, 9: Button, Selected Item, Disabled Item */}
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 rounded-lg border border-glass-border bg-glass-subtle px-2.5 py-1 text-[10.5px] font-medium text-fg-primary transition hover:bg-glass-hover"
                      >
                        <Sliders className="h-3 w-3 text-fg-icon" />
                        Button
                      </button>
                      <span className="inline-flex items-center gap-1 rounded-lg border border-glass-border-strong bg-glass-active px-2.5 py-1 text-[10.5px] font-semibold text-fg-primary">
                        <Check className="h-3 w-3 text-fg-interactive" />
                        Selected
                      </span>
                      <span
                        aria-disabled="true"
                        className="inline-flex items-center rounded-lg px-2 py-1 text-[10.5px] font-medium text-fg-disabled"
                      >
                        Disabled
                      </span>
                    </div>

                    {/* Live WCAG Contrast Telemetry Bar */}
                    <div className="flex items-center justify-between gap-2 border-t border-glass-border pt-2 text-[10px] font-tabular">
                      <span className="inline-flex items-center gap-1 font-semibold text-fg-primary">
                        {passPrimary ? (
                          <CheckCircle2 className="h-3 w-3 text-fg-success" />
                        ) : (
                          <AlertTriangle className="h-3 w-3 text-fg-warning" />
                        )}
                        Primary {info.primaryContrast.toFixed(1)}:1 ({passPrimary ? 'AA' : 'Low'})
                      </span>
                      <span className="text-fg-secondary">
                        Secondary {info.secondaryContrast.toFixed(1)}:1 ({passSecondary ? 'Pass' : 'Warn'})
                      </span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </StudioSection>
    </div>
  );
}
