import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  CheckCircle2,
  AlertTriangle,
  Sparkles,
  Sliders,
  Check,
  RotateCcw,
  Save,
  Layers,
  SplitSquareHorizontal,
} from 'lucide-react';
import { LiquidGlassLensRenderer } from '../design-system/liquid-glass/LiquidGlassLensRenderer.ts';
import {
  LENS_MARGIN_PX,
  lensLabelShadow,
  backdropLightness,
  lensShapeFor,
  lensVeilAmount,
  lensSpillStyle,
  resolveLensForeground,
  type LensParams,
} from '../design-system/liquid-glass/liquidGlassLens.ts';
import {
  LiquidGlassEngine,
  useLiquidGlass,
  GLASS_MATERIAL_FAMILIES,
  MATERIAL_FAMILY_META,
  MATERIAL_FAMILY_PRESETS,
  createGlassMaterial,
  type GlassAppearanceMode,
  type GlassMaterialFamily,
  type GlassMaterialPresetId,
  type LiquidGlassThemeConfig,
} from '../design-system/liquid-glass';
import type { LiquidGlassMaterial } from '../design-system/liquid-glass/LiquidGlassMaterialModel.ts';
import type { GlassMaterialCategory } from '../design-system/liquid-glass/foregroundContrast.ts';
import {
  StudioBadge,
  StudioButton,
  StudioPageHeader,
  StudioSection,
  StudioSelect,
  StudioSlider,
  StudioToggle,
} from '../components/studio/StudioPrimitives';
import { MotionTestLabPanel } from '../components/glass-lab/MotionTestLabPanel';
import { LiquidGlassMaterialQuickAdjust } from '../components/glass';
import { isTauriRuntime } from '../services/tauriClient';

/**
 * Glass Test Lab — primary verification & tuning environment for the shared LiquidGlassEngine.
 *
 * All controls drive the actual `LiquidGlassEngine` (same optical model, WebGL2 shader, CSS
 * fallback resolver, and adaptive foreground tokens used by Dynamic Island and migrated surfaces).
 * Preview edits remain isolated from persisted global theme settings until explicitly applied.
 */

type Scene =
  | 'colorful'
  | 'bright-desktop'
  | 'dark-desktop'
  | 'text-heavy'
  | 'contrast'
  | 'apps'
  | 'desktop';

type ComparisonMode = 'families' | 'webgl-vs-fallback' | 'before-after' | 'single';

const SCENES: Array<{ id: Scene; label: string }> = [
  { id: 'colorful', label: 'Colorful wallpaper' },
  { id: 'bright-desktop', label: 'Bright desktop' },
  { id: 'dark-desktop', label: 'Dark desktop' },
  { id: 'text-heavy', label: 'Text-heavy UI (code & article)' },
  { id: 'contrast', label: 'High-contrast pattern' },
  { id: 'apps', label: 'Application environments (same material)' },
  { id: 'desktop', label: 'Live desktop behind this window' },
];

const COMPARISON_MODES: Array<{ id: ComparisonMode; label: string }> = [
  { id: 'families', label: 'All 4 Families (Clear / Regular / Frosted / Tinted)' },
  { id: 'webgl-vs-fallback', label: 'WebGL2 vs CSS Fallback' },
  { id: 'before-after', label: 'Before (App Theme) vs After (Preview)' },
  { id: 'single', label: 'Single Family Focus' },
];

const SCENE_BG_ESTIMATE: Record<Scene, { luminance: number; color: string }> = {
  colorful: { luminance: 0.42, color: '#5E5CE6' },
  'bright-desktop': { luminance: 0.88, color: '#E8F2FC' },
  'dark-desktop': { luminance: 0.11, color: '#161B26' },
  'text-heavy': { luminance: 0.84, color: '#F1F5F9' },
  contrast: { luminance: 0.5, color: '#808080' },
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
    description: 'Midnight nebula wallpaper',
  },
  {
    id: 'clear-material',
    label: 'Clear Glass',
    category: 'material',
    defaultMaterial: 'clear',
    preset: 'clear',
    appearance: 'adaptive',
    tint: '#FFFFFF',
    backgroundLuminance: 0.64,
    backgroundColor: '#7DD3FC',
    backdropCss: 'linear-gradient(135deg, #38BDF8 0%, #FDE047 52%, #F472B6 100%)',
    description: 'High-transmission clear optical glass over vivid scene',
  },
  {
    id: 'regular-material',
    label: 'Regular Glass',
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
    label: 'Frosted Glass',
    category: 'material',
    defaultMaterial: 'frosted',
    preset: 'frosted',
    appearance: 'light',
    tint: '#F8FAFC',
    backgroundLuminance: 0.78,
    backgroundColor: '#E2E8F0',
    backdropCss: 'linear-gradient(135deg, #CBD5E1 0%, #FFFFFF 52%, #E2E8F0 100%)',
    description: 'Strong wide-area diffusion with calm translucency',
  },
  {
    id: 'tinted-material',
    label: 'Tinted Glass',
    category: 'material',
    defaultMaterial: 'tinted',
    preset: 'tinted',
    appearance: 'adaptive',
    tint: '#38BDF8',
    backgroundLuminance: 0.28,
    backgroundColor: '#1E293B',
    backdropCss: 'linear-gradient(135deg, #0F172A 0%, #0369A1 50%, #312E81 100%)',
    description: 'Controlled chromatic tint with preserved transparency',
  },
];

const MATERIAL_PRESET_FOR_CATEGORY: Record<GlassMaterialCategory, GlassMaterialPresetId> = {
  clear: 'clear',
  regular: 'regular',
  frosted: 'frosted',
  tinted: 'tinted',
};

interface Tile {
  key: string;
  family: GlassMaterialFamily;
  light: boolean;
  backend: 'webgl' | 'css-fallback';
  source: 'preview' | 'persisted';
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  label: string;
  sub?: string;
}

const STAGE_H = 620;

interface AppBand {
  id: string;
  label: string;
  luminance: number;
  color: string;
  paint: (g: CanvasRenderingContext2D, y: number, W: number, h: number) => void;
}

const APP_BANDS: AppBand[] = [
  {
    id: 'desktop',
    label: 'Windows Desktop',
    luminance: 0.22,
    color: '#1F3A5F',
    paint: (g, y, W, h) => {
      const grad = g.createLinearGradient(0, y, W, y + h);
      grad.addColorStop(0, '#0b2a4a');
      grad.addColorStop(0.5, '#1d4f8a');
      grad.addColorStop(1, '#3a2a6b');
      g.fillStyle = grad;
      g.fillRect(0, y, W, h);
    },
  },
  {
    id: 'browser-light',
    label: 'Browser (Light)',
    luminance: 0.95,
    color: '#F3F3F3',
    paint: (g, y, W, h) => {
      g.fillStyle = '#dfe3e8';
      g.fillRect(0, y, W, 32);
      g.fillStyle = '#ffffff';
      g.fillRect(0, y + 32, W, h - 32);
      g.font = '500 13px Segoe UI, sans-serif';
      g.fillStyle = '#3c4043';
      g.fillText('New Tab  ·  example.com/liquid-glass', 18, y + 22);
    },
  },
  {
    id: 'browser-dark',
    label: 'Browser (Dark)',
    luminance: 0.1,
    color: '#202124',
    paint: (g, y, W, h) => {
      g.fillStyle = '#202124';
      g.fillRect(0, y, W, h);
      g.fillStyle = '#35363a';
      g.fillRect(16, y + 8, 220, 24);
      g.font = '500 13px Segoe UI, sans-serif';
      g.fillStyle = '#e8eaed';
      g.fillText('YouTube  ·  Dark Mode', 26, y + 25);
    },
  },
  {
    id: 'explorer',
    label: 'File Explorer',
    luminance: 0.92,
    color: '#F9F9F9',
    paint: (g, y, W, h) => {
      g.fillStyle = '#f3f3f3';
      g.fillRect(0, y, W, 32);
      g.fillStyle = '#ffffff';
      g.fillRect(0, y + 32, W, h - 32);
      g.font = '400 12px Segoe UI, sans-serif';
      g.fillStyle = '#1b1b1b';
      g.fillText('Home  ›  Documents  ›  WinTheme Studio', 16, y + 21);
    },
  },
  {
    id: 'vscode',
    label: 'VS Code Dark+',
    luminance: 0.12,
    color: '#1E1E1E',
    paint: (g, y, W, h) => {
      g.fillStyle = '#1e1e1e';
      g.fillRect(0, y, W, h);
      g.fillStyle = '#252526';
      g.fillRect(0, y, 160, h);
      g.font = '500 12px Consolas, monospace';
      g.fillStyle = '#9cdcfe';
      g.fillText('export class LiquidGlassEngine {', 180, y + 34);
      g.fillStyle = '#ce9178';
      g.fillText("  family: 'clear' | 'regular' | 'frosted' | 'tinted';", 180, y + 54);
    },
  },
  {
    id: 'colorful-app',
    label: 'Colorful App',
    luminance: 0.48,
    color: '#B3398A',
    paint: (g, y, W, h) => {
      const grad = g.createLinearGradient(0, y, W, y);
      grad.addColorStop(0, '#0ea5e9');
      grad.addColorStop(0.5, '#a855f7');
      grad.addColorStop(1, '#f43f5e');
      g.fillStyle = grad;
      g.fillRect(0, y, W, h);
      g.font = '700 16px Segoe UI, sans-serif';
      g.fillStyle = '#ffffff';
      g.fillText('Daily Mix 1  ·  Chromatic Media Stage', 16, y + 32);
    },
  },
];

const APP_BAND_H = STAGE_H / APP_BANDS.length;

function layoutTilesForMode(
  mode: ComparisonMode,
  scene: Scene,
  selectedFamily: GlassMaterialFamily,
  stageW: number,
  stageH: number,
  size: number
): Tile[] {
  if (scene === 'apps') {
    const w = Math.round(Math.min(340 * size, stageW * 0.44));
    const h = Math.round(Math.min(42 * size, APP_BAND_H - 22));
    return APP_BANDS.map((band, i) => ({
      key: `apps-${band.id}`,
      family: selectedFamily,
      light: false,
      backend: 'webgl',
      source: 'preview',
      x: Math.round(stageW - w - 28),
      y: Math.round(i * APP_BAND_H + (APP_BAND_H - h) / 2),
      w,
      h,
      r: h / 2,
      label: '08:10   CPU 4%   RAM 62%',
    }));
  }

  const pad = 18;
  if (mode === 'families') {
    const colW = (stageW - pad * 3) / 2;
    const rowH = (stageH - pad * 5) / 4;
    const tiles: Tile[] = [];
    GLASS_MATERIAL_FAMILIES.forEach((family, row) => {
      [false, true].forEach((light, col) => {
        const x0 = pad + col * (colW + pad);
        const y0 = pad + row * (rowH + pad);
        const pillH = Math.round(Math.min(42 * size, rowH * 0.48));
        const pillW = Math.round(Math.min(colW * 0.46, 210 * size));
        const panelW = Math.round(Math.min(colW * 0.48, 240 * size));
        const panelH = Math.round(Math.min(rowH - 4, 118 * size));
        const name = `${MATERIAL_FAMILY_META[family].shortLabel} · ${light ? 'Light' : 'Dark'}`;
        tiles.push({
          key: `${family}-${light}-pill`,
          family,
          light,
          backend: 'webgl',
          source: 'preview',
          x: Math.round(x0 + colW * 0.015),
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
          backend: 'webgl',
          source: 'preview',
          x: Math.round(x0 + colW - panelW - colW * 0.015),
          y: Math.round(y0 + (rowH - panelH) / 2),
          w: panelW,
          h: panelH,
          r: Math.min(26, panelH / 2),
          label: '08:10  Now Playing',
          sub: name,
        });
      });
    });
    return tiles;
  }

  if (mode === 'webgl-vs-fallback' || mode === 'before-after') {
    const colW = (stageW - pad * 3) / 2;
    const cardW = Math.round(Math.min(colW - 24, 340 * size));
    const pillH = Math.round(46 * size);
    const panelH = Math.round(170 * size);
    const leftX = Math.round(pad + (colW - cardW) / 2);
    const rightX = Math.round(pad * 2 + colW + (colW - cardW) / 2);
    const leftTag = mode === 'webgl-vs-fallback' ? 'WebGL2 Lens' : 'Before · Persisted Theme';
    const rightTag = mode === 'webgl-vs-fallback' ? 'CSS Fallback' : 'After · Preview Draft';
    const rightBackend: 'webgl' | 'css-fallback' =
      mode === 'webgl-vs-fallback' ? 'css-fallback' : 'webgl';
    const leftSource: 'preview' | 'persisted' =
      mode === 'before-after' ? 'persisted' : 'preview';

    return [
      {
        key: 'cmp-left-dark-pill',
        family: selectedFamily,
        light: false,
        backend: 'webgl',
        source: leftSource,
        x: leftX,
        y: 52,
        w: cardW,
        h: pillH,
        r: pillH / 2,
        label: `${leftTag} · Dark Pill`,
      },
      {
        key: 'cmp-right-dark-pill',
        family: selectedFamily,
        light: false,
        backend: rightBackend,
        source: 'preview',
        x: rightX,
        y: 52,
        w: cardW,
        h: pillH,
        r: pillH / 2,
        label: `${rightTag} · Dark Pill`,
      },
      {
        key: 'cmp-left-dark-panel',
        family: selectedFamily,
        light: false,
        backend: 'webgl',
        source: leftSource,
        x: leftX,
        y: 126,
        w: cardW,
        h: panelH,
        r: 26,
        label: `${leftTag} · Panel`,
        sub: `${MATERIAL_FAMILY_META[selectedFamily].label} · Dark`,
      },
      {
        key: 'cmp-right-dark-panel',
        family: selectedFamily,
        light: false,
        backend: rightBackend,
        source: 'preview',
        x: rightX,
        y: 126,
        w: cardW,
        h: panelH,
        r: 26,
        label: `${rightTag} · Panel`,
        sub: `${MATERIAL_FAMILY_META[selectedFamily].label} · Dark`,
      },
      {
        key: 'cmp-left-light-panel',
        family: selectedFamily,
        light: true,
        backend: 'webgl',
        source: leftSource,
        x: leftX,
        y: 332,
        w: cardW,
        h: panelH,
        r: 26,
        label: `${leftTag} · Light`,
        sub: `${MATERIAL_FAMILY_META[selectedFamily].label} · Light`,
      },
      {
        key: 'cmp-right-light-panel',
        family: selectedFamily,
        light: true,
        backend: rightBackend,
        source: 'preview',
        x: rightX,
        y: 332,
        w: cardW,
        h: panelH,
        r: 26,
        label: `${rightTag} · Light`,
        sub: `${MATERIAL_FAMILY_META[selectedFamily].label} · Light`,
      },
    ];
  }

  // Single Family Focus: Compact Pill + Expanded Island + Light Panel
  const pillW = Math.round(Math.min(320 * size, stageW * 0.45));
  const pillH = Math.round(44 * size);
  const expW = Math.round(Math.min(440 * size, stageW * 0.56));
  const expH = Math.round(210 * size);
  const lightW = Math.round(Math.min(440 * size, stageW * 0.56));
  const lightH = Math.round(160 * size);
  return [
    {
      key: 'single-pill',
      family: selectedFamily,
      light: false,
      backend: 'webgl',
      source: 'preview',
      x: Math.round((stageW - pillW) / 2),
      y: 44,
      w: pillW,
      h: pillH,
      r: pillH / 2,
      label: `12°  |  08:10 PM  ·  ${MATERIAL_FAMILY_META[selectedFamily].shortLabel}`,
    },
    {
      key: 'single-expanded',
      family: selectedFamily,
      light: false,
      backend: 'webgl',
      source: 'preview',
      x: Math.round((stageW - expW) / 2),
      y: 120,
      w: expW,
      h: expH,
      r: 28,
      label: `${MATERIAL_FAMILY_META[selectedFamily].label} · Expanded Surface`,
      sub: MATERIAL_FAMILY_META[selectedFamily].recommendedFor,
    },
    {
      key: 'single-light',
      family: selectedFamily,
      light: true,
      backend: 'webgl',
      source: 'preview',
      x: Math.round((stageW - lightW) / 2),
      y: 370,
      w: lightW,
      h: lightH,
      r: 24,
      label: `${MATERIAL_FAMILY_META[selectedFamily].label} · Light Polarity`,
      sub: 'Balanced luminance & crisp dark ink readability',
    },
  ];
}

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
    g.font = '600 24px Segoe UI, sans-serif';
    g.fillStyle = 'rgba(255,255,255,0.88)';
    for (let y = 56; y < H; y += 92) g.fillText('Liquid Glass — Optical Material Engine 0123456789', 24 - ox, y);
  } else if (scene === 'bright-desktop' || scene === 'dark-desktop') {
    const light = scene === 'bright-desktop';
    const grad = g.createLinearGradient(0, 0, W, H);
    if (light) {
      grad.addColorStop(0, '#dceeff');
      grad.addColorStop(0.5, '#f4f7fb');
      grad.addColorStop(1, '#fde8d7');
    } else {
      grad.addColorStop(0, '#090e1a');
      grad.addColorStop(0.5, '#13203b');
      grad.addColorStop(1, '#1d1536');
    }
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 8; i++) {
      const x = ((i * 140 - ox) % (W + 160)) + 20;
      const y = 36 + (i % 3) * 185;
      g.fillStyle = light ? 'rgba(255,255,255,0.75)' : 'rgba(30,41,59,0.75)';
      g.fillRect(x, y, 190, 130);
      g.fillStyle = ['#0ea5e9', '#8b5cf6', '#10b981', '#f59e0b'][i % 4];
      g.fillRect(x, y, 190, 44);
    }
  } else if (scene === 'text-heavy') {
    g.fillStyle = '#f8fafc';
    g.fillRect(0, 0, W * 0.5, H);
    g.fillStyle = '#0f172a';
    g.fillRect(W * 0.5, 0, W * 0.5, H);
    g.font = '500 13px Segoe UI, sans-serif';
    const lines = [
      'Liquid Glass combines linear-light transmission, beveled refraction, and crisp specular rims.',
      'Typography adapts independently in OKLab so foreground contrast never darkens the glass.',
      'Clear, Regular, Frosted, and Tinted families all resolve from one shared optical model.',
      'function resolveLensParamsFromMaterial(material, env, shortSidePx) -> LensParams',
    ];
    for (let y = 26; y < H; y += 24) {
      const line = lines[(Math.floor(y / 24) % lines.length)];
      g.fillStyle = '#1e293b';
      g.fillText(line, 16 - (ox % 80), y);
      g.fillStyle = '#e2e8f0';
      g.fillText(line, W * 0.5 + 16 - (ox % 80), y);
    }
  } else if (scene === 'apps') {
    APP_BANDS.forEach((band, i) => band.paint(g, i * APP_BAND_H, W, APP_BAND_H));
  } else if (scene === 'contrast') {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#000000';
    for (let x = -ox; x < W; x += 24) g.fillRect(x, 0, 12, H * 0.4);
    for (let y = H * 0.4; y < H * 0.7; y += 20)
      for (let x = ((y / 20) % 2) * 20 - ox; x < W; x += 40) g.fillRect(x, y, 20, 20);
    g.font = '800 42px Segoe UI, sans-serif';
    for (let y = H * 0.78; y < H + 40; y += 52) g.fillText('CONTRAST  Aa  0123  CONTRAST', 10 - ox, y);
  }
}

function themeFromMaterialDraft(
  baseTheme: LiquidGlassThemeConfig,
  draft: LiquidGlassMaterial
): LiquidGlassThemeConfig {
  const preset = MATERIAL_FAMILY_PRESETS[draft.family];
  const materialIntensity = Math.min(
    1.6,
    Math.max(0.4, (1 - draft.transmission) / Math.max(0.08, 1 - preset.transmission))
  );
  const blurIntensity = Math.min(
    1.6,
    Math.max(0.4, draft.diffusion / Math.max(0.08, preset.diffusion))
  );
  const specularIntensity = Math.min(
    1.5,
    Math.max(0, draft.specular / Math.max(0.1, preset.specular))
  );
  const refractionIntensity = Math.min(
    1.5,
    Math.max(0, draft.refraction / Math.max(0.1, preset.refraction))
  );
  const depthIntensity = Math.min(
    1.5,
    Math.max(0, draft.depth / Math.max(0.1, preset.depth))
  );
  return {
    ...baseTheme,
    materialFamily: draft.family,
    glassTint: draft.tint,
    tintStrength: draft.tintStrength,
    materialIntensity: Number(materialIntensity.toFixed(2)),
    blurIntensity: Number(blurIntensity.toFixed(2)),
    specularIntensity: Number(specularIntensity.toFixed(2)),
    refractionIntensity: Number(refractionIntensity.toFixed(2)),
    depthIntensity: Number(depthIntensity.toFixed(2)),
    environmentAdaptation: { ...draft.environmentAdaptation },
  };
}

export function GlassLabPage() {
  const { theme: persistedTheme, setTheme: setPersistedTheme, resetTheme: resetPersistedTheme } =
    useLiquidGlass();
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bgRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<LiquidGlassLensRenderer | null>(null);

  const [stageW, setStageW] = useState(900);
  const [scene, setScene] = useState<Scene>('colorful');
  const [comparison, setComparison] = useState<ComparisonMode>('families');
  const [moving, setMoving] = useState(false);
  const [sizeScale, setSizeScale] = useState(1);

  // Preview Draft (decoupled from persisted global theme until user clicks "Apply to App Theme").
  const [selectedFamily, setSelectedFamily] = useState<GlassMaterialFamily>(() =>
    persistedTheme.materialFamily === 'auto' ? 'regular' : persistedTheme.materialFamily
  );
  const [draftMaterial, setDraftMaterial] = useState<LiquidGlassMaterial>(() =>
    LiquidGlassEngine.resolveDescriptor(
      { family: persistedTheme.materialFamily === 'auto' ? 'regular' : persistedTheme.materialFamily },
      persistedTheme
    )
  );
  const [hasUnsavedPreview, setHasUnsavedPreview] = useState(false);

  const [glOk, setGlOk] = useState(true);
  const [materialQuickAdjustOpen, setMaterialQuickAdjustOpen] = useState(false);
  const [desktopState, setDesktopState] = useState<'off' | 'live' | 'unavailable'>('off');
  const [stats, setStats] = useState({ drawMs: 0, uploadMs: 0, fps: 0 });
  const statsRef = useRef({ draw: 0, upload: 0, frames: 0, since: performance.now() });
  const desktopReadyRef = useRef(false);
  const timeRef = useRef(0);
  const [bandLightness, setBandLightness] = useState<Record<string, number>>({});
  const [labMaterialFilter, setLabMaterialFilter] = useState<'all' | GlassMaterialCategory>('all');
  const [labHighContrast, setLabHighContrast] = useState(false);

  const selectFamily = (nextFamily: GlassMaterialFamily) => {
    setSelectedFamily(nextFamily);
    setDraftMaterial(createGlassMaterial(nextFamily));
    setHasUnsavedPreview(true);
  };

  const patchDraft = (patch: Partial<LiquidGlassMaterial>) => {
    setDraftMaterial((prev) =>
      createGlassMaterial(patch.family ?? prev.family, {
        ...prev,
        ...patch,
        environmentAdaptation: patch.environmentAdaptation
          ? { ...prev.environmentAdaptation, ...patch.environmentAdaptation }
          : prev.environmentAdaptation,
      })
    );
    setHasUnsavedPreview(true);
  };

  const resetPreviewToDefaults = () => {
    setDraftMaterial(createGlassMaterial(selectedFamily));
    setSizeScale(1);
    setHasUnsavedPreview(true);
  };

  const applyDraftToGlobalTheme = () => {
    const nextTheme = themeFromMaterialDraft(persistedTheme, draftMaterial);
    setPersistedTheme(nextTheme);
    setHasUnsavedPreview(false);
  };

  const previewTheme = useMemo(
    () => themeFromMaterialDraft(persistedTheme, draftMaterial),
    [persistedTheme, draftMaterial]
  );

  const tiles = useMemo(
    () => layoutTilesForMode(comparison, scene, selectedFamily, stageW, STAGE_H, sizeScale),
    [comparison, scene, selectedFamily, stageW, sizeScale]
  );

  // Resolve canonical LiquidGlassMaterial + WebGL LensParams + CSS fallback for every tile
  // through ONE shared LiquidGlassEngine.
  const tileResolved = useMemo(() => {
    const map = new Map<
      string,
      {
        material: LiquidGlassMaterial;
        lensParams: LensParams;
        cssFallback: ReturnType<typeof LiquidGlassEngine.resolve>;
        fg: ReturnType<typeof resolveLensForeground>;
      }
    >();
    for (const t of tiles) {
      const band = scene === 'apps' ? APP_BANDS.find((b) => `apps-${b.id}` === t.key) : undefined;
      const bgEst = band ? { luminance: band.luminance, color: band.color } : SCENE_BG_ESTIMATE[scene];

      let material: LiquidGlassMaterial;
      if (t.source === 'persisted') {
        material = LiquidGlassEngine.resolveDescriptor(
          { family: t.family, lockFamily: false },
          persistedTheme
        );
      } else if (comparison === 'families' && t.family !== selectedFamily) {
        // Show each foundational family with its authentic preset modulated by the draft's
        // environment adaptation & tint color for true side-by-side comparison.
        material = createGlassMaterial(t.family, {
          ...(t.family === 'tinted' && draftMaterial.tint !== '#FFFFFF'
            ? { tint: draftMaterial.tint, tintStrength: draftMaterial.tintStrength }
            : {}),
          environmentAdaptation: draftMaterial.environmentAdaptation,
        });
      } else {
        material = createGlassMaterial(t.family, {
          ...draftMaterial,
          family: t.family,
        });
      }

      const lensParams = LiquidGlassEngine.resolveWebGLParams(
        material,
        {
          isLightSurface: t.light,
          ambientHex: material.family === 'tinted' ? material.tint : null,
        },
        Math.min(t.w, t.h)
      );

      const cssFallback = LiquidGlassEngine.resolve(
        {
          family: material.family,
          lockFamily: true,
          appearance: t.light ? 'light' : 'dark',
          borderRadius: t.r,
          transmission: material.transmission,
          refraction: material.refraction,
          diffusion: material.diffusion,
          specular: material.specular,
          tint: material.tint,
          tintStrength: material.tintStrength,
          depth: material.depth,
          environmentAdaptation: material.environmentAdaptation,
          backgroundLuminance: bgEst.luminance,
          backgroundColor: bgEst.color,
          canSampleBackdrop: true,
        },
        t.source === 'persisted' ? persistedTheme : previewTheme
      );

      const fg = resolveLensForeground({
        family: material.family,
        isLightSurface: t.light,
        veilAlpha: lensVeilAmount(lensParams, bgEst.luminance),
        backgroundLuminance: bgEst.luminance,
        backgroundColor: bgEst.color,
        tintColor: material.tint,
        tintMix: lensParams.ambientMix,
      });

      map.set(t.key, { material, lensParams, cssFallback, fg });
    }
    return map;
  }, [tiles, scene, comparison, selectedFamily, draftMaterial, persistedTheme, previewTheme]);

  // Representative active diagnostics from the primary preview tile.
  const activeDiag = useMemo(() => {
    const first = tiles.find((t) => t.source === 'preview' && t.backend === 'webgl') ?? tiles[0];
    const r = first ? tileResolved.get(first.key) : undefined;
    const bgLum = SCENE_BG_ESTIMATE[scene].luminance;
    const veilApplied = r ? lensVeilAmount(r.lensParams, bgLum) : 0;
    return {
      backend: glOk ? 'webgl-lens' : 'css-fallback',
      family: r?.material.family ?? draftMaterial.family,
      backdropSource:
        scene === 'desktop'
          ? desktopState === 'live'
            ? 'desktop-capture'
            : 'unavailable'
          : 'synthetic-canvas',
      captureStatus: scene === 'desktop' ? desktopState : 'synthetic',
      lensParams: r?.lensParams ?? null,
      veilApplied,
      adaptation: draftMaterial.environmentAdaptation,
    };
  }, [tiles, tileResolved, scene, glOk, desktopState, draftMaterial]);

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
          family: materialCategory,
          lockFamily: true,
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
        previewTheme
      );
      return { item, materialCategory, resolved };
    });
  }, [labMaterialFilter, labHighContrast, previewTheme]);

  const aaPassCount = useMemo(
    () => contrastLabResults.filter((r) => r.resolved.appearanceInfo.primaryContrast >= 4.5).length,
    [contrastLabResults]
  );

  // Stage width observer.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageW(Math.max(560, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Single WebGL2 renderer shared by all WebGL tiles on the stage.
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
        if (t.backend !== 'webgl') continue;
        const entry = tileResolved.get(t.key);
        if (!entry) continue;
        r.draw({
          width: t.w,
          height: t.h,
          dpr,
          margin: LENS_MARGIN_PX,
          shape: lensShapeFor(t.w, t.h, t.r, 0),
          params: entry.lensParams,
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
    [stageW, scene, tiles, tileResolved, moving]
  );
  const renderRef = useRef(render);
  renderRef.current = render;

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
            bg.getContext('2d')?.putImageData(
              new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h),
              0,
              0
            );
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

  useEffect(() => {
    if (scene === 'desktop') render(false);
  }, [scene, render]);

  return (
    <div className="space-y-6">
      <StudioPageHeader
        title="Glass Test Lab"
        description="Unified LiquidGlassEngine workbench — tune Clear, Regular, Frosted, and Tinted optics, compare WebGL2 vs CSS fallback and persisted theme vs preview draft, and verify contrast telemetry."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <StudioBadge
              active={!hasUnsavedPreview}
              label={hasUnsavedPreview ? 'Preview Draft (Unsaved)' : 'Synced with App Theme'}
            />
            <StudioButton
              size="sm"
              variant="ghost"
              data-testid="glass-lab-material-quick-adjust"
              onClick={() => setMaterialQuickAdjustOpen(true)}
            >
              <Sliders className="h-3.5 w-3.5" />
              Material Quick Adjust
            </StudioButton>
            <StudioButton size="sm" variant="ghost" onClick={resetPreviewToDefaults}>
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Preview
            </StudioButton>
            <StudioButton
              size="sm"
              variant="ghost"
              onClick={() => {
                resetPersistedTheme();
                setSelectedFamily('regular');
                setDraftMaterial(createGlassMaterial('regular'));
                setHasUnsavedPreview(false);
              }}
            >
              Reset App Theme
            </StudioButton>
            <StudioButton size="sm" onClick={applyDraftToGlobalTheme} data-glass-lab-apply>
              <Save className="h-3.5 w-3.5" />
              Apply to App Theme
            </StudioButton>
          </div>
        }
      />

      {/* Scene & Comparison Toolbar */}
      <StudioSection
        title="Environment & Comparison Mode"
        description={
          scene === 'desktop'
            ? desktopState === 'unavailable'
              ? 'Live desktop capture requires the desktop app on Windows 10 2004+.'
              : 'Live native desktop capture behind this window via the shared overlay capture pipeline.'
            : 'All surfaces render through the single shared LiquidGlassEngine over the active environment.'
        }
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
              <Layers className="h-3.5 w-3.5" />
              Environment Scene
            </label>
            <StudioSelect value={scene} onChange={(e) => setScene(e.target.value as Scene)}>
              {SCENES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </StudioSelect>
          </div>

          <div className="space-y-1.5">
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
              <SplitSquareHorizontal className="h-3.5 w-3.5" />
              Comparison Tool
            </label>
            <StudioSelect
              value={comparison}
              disabled={scene === 'apps'}
              onChange={(e) => setComparison(e.target.value as ComparisonMode)}
            >
              {COMPARISON_MODES.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </StudioSelect>
          </div>

          <div className="flex items-end">
            <StudioToggle
              checked={moving}
              onChange={setMoving}
              disabled={scene === 'desktop'}
              label="Moving background"
              description="Continuously animates the scene to measure frame stability."
            />
          </div>
        </div>
      </StudioSection>

      {/* Main Optical Stage */}
      <div
        ref={stageRef}
        data-glass-lab-stage
        data-comparison-mode={comparison}
        className="relative w-full overflow-hidden rounded-2xl border border-[var(--border-default)]"
        style={{ height: STAGE_H }}
      >
        <canvas
          ref={bgRef}
          aria-hidden
          className="absolute inset-0"
          style={{ width: stageW, height: STAGE_H }}
        />

        {/* Light spill under WebGL tiles */}
        {tiles.map((t) => {
          if (t.backend !== 'webgl') return null;
          const entry = tileResolved.get(t.key);
          return entry ? (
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
                ...lensSpillStyle(entry.lensParams),
              }}
            />
          ) : null;
        })}

        {/* Shared single WebGL2 canvas */}
        <canvas
          ref={glRef}
          aria-hidden
          data-glass-lab-gl={glOk ? 'webgl2' : 'unavailable'}
          className="pointer-events-none absolute inset-0"
          style={{ width: stageW, height: STAGE_H }}
        />

        {/* CSS Fallback tiles (WebGL vs Fallback comparison mode, or when WebGL2 is unavailable) */}
        {tiles.map((t) => {
          const entry = tileResolved.get(t.key);
          if (!entry) return null;
          const useCssFallback = t.backend === 'css-fallback' || !glOk;
          if (!useCssFallback) return null;
          const res = entry.cssFallback;
          return (
            <div
              key={`${t.key}-css`}
              data-lab-backend="css-fallback"
              data-glass-family={res.family}
              className="lg-surface pointer-events-none absolute overflow-hidden"
              style={{
                ...res.containerStyle,
                position: 'absolute',
                left: t.x,
                top: t.y,
                width: t.w,
                height: t.h,
                borderRadius: t.r,
              }}
            >
              {res.renderSpecularLayer && (
                <div aria-hidden className="lg-specular-layer" style={res.specularStyle} />
              )}
              {res.renderEdgeRing && (
                <div aria-hidden className="lg-edge-ring" style={res.edgeRingStyle} />
              )}
            </div>
          );
        })}

        {/* Foreground Typography & Labels */}
        {tiles.map((t) => {
          const entry = tileResolved.get(t.key);
          if (!entry) return null;
          const useCssFallback = t.backend === 'css-fallback' || !glOk;
          const fg = useCssFallback ? entry.cssFallback.appearanceInfo : entry.fg.appearanceInfo;
          const cssVars = useCssFallback ? entry.cssFallback.foregroundCssVars : entry.fg.cssVars;
          const primaryColor = useCssFallback
            ? entry.cssFallback.foregroundTokens.primary
            : entry.fg.tokens.primary;
          const isDarkInk = fg.foregroundScheme === 'dark-content';
          return (
            <div
              key={`${t.key}-label`}
              data-foreground-scheme={fg.foregroundScheme}
              data-glass-family={entry.material.family}
              data-tile-backend={useCssFallback ? 'css-fallback' : 'webgl-lens'}
              className="pointer-events-none absolute flex flex-col items-center justify-center px-3 text-center"
              style={{
                ...(cssVars as React.CSSProperties),
                left: t.x,
                top: t.y,
                width: t.w,
                height: t.h,
                color: primaryColor,
                textShadow: useCssFallback ? undefined : lensLabelShadow(isDarkInk),
              }}
            >
              <span className="text-[12.5px] font-semibold leading-tight text-fg-primary">
                {t.label}
              </span>
              {t.sub && (
                <span className="mt-1 text-[10.5px] font-medium text-fg-secondary">
                  {t.sub} · {fg.primaryContrast.toFixed(1)}:1
                </span>
              )}
            </div>
          );
        })}

        {/* Per-band telemetry in Application Environments scene */}
        {scene === 'apps' &&
          tiles.map((t, i) => {
            const band = APP_BANDS[i];
            const entry = tileResolved.get(t.key);
            if (!band || !entry) return null;
            const lightness = bandLightness[t.key];
            const veil = lensVeilAmount(entry.lensParams, lightness ?? band.luminance);
            return (
              <div
                key={`${t.key}-diag`}
                data-glass-lab-diag={band.id}
                data-veil-applied={veil.toFixed(4)}
                className="pointer-events-none absolute rounded-md bg-black/65 px-2 py-1 font-mono text-[10px] leading-snug text-white"
                style={{ left: 12, top: i * APP_BAND_H + APP_BAND_H - 42 }}
              >
                <span className="font-sans text-[11px] font-semibold">{band.label}</span>
                {` · L ${lightness !== undefined ? lightness.toFixed(2) : band.luminance.toFixed(2)}`}
                <br />
                {`${entry.material.family} · veil ${(veil * 100).toFixed(1)}% · blur ${entry.lensParams.blurPx.toFixed(1)} · sat ${entry.lensParams.saturation} · webgl-lens`}
              </div>
            );
          })}
      </div>

      {/* Live Engine Diagnostics Strip */}
      <StudioSection
        title="Engine Diagnostics"
        description="Live runtime inspection of the active shared LiquidGlassEngine backend, optical outputs, and frame performance."
      >
        <div
          data-glass-lab-diagnostics
          className="grid grid-cols-2 gap-3 text-[11px] sm:grid-cols-4 xl:grid-cols-7"
        >
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">Backend</p>
            <p className="mt-0.5 font-mono font-semibold text-white">{activeDiag.backend}</p>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">Material Family</p>
            <p className="mt-0.5 font-mono font-semibold capitalize text-white">{activeDiag.family}</p>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">Backdrop / Capture</p>
            <p className="mt-0.5 font-mono font-semibold text-white">
              {activeDiag.backdropSource} ({activeDiag.captureStatus})
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">Frame Perf</p>
            <p className="mt-0.5 font-mono font-semibold text-white" data-glass-lab-stats>
              {stats.drawMs.toFixed(2)}ms · {stats.fps.toFixed(0)} fps
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">Veil / Scatter</p>
            <p className="mt-0.5 font-mono font-semibold text-white">
              {(activeDiag.veilApplied * 100).toFixed(1)}% /{' '}
              {((activeDiag.lensParams?.scatter ?? 0) * 100).toFixed(0)}%
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">Blur / Refraction</p>
            <p className="mt-0.5 font-mono font-semibold text-white">
              {(activeDiag.lensParams?.blurPx ?? 0).toFixed(1)}px /{' '}
              {(activeDiag.lensParams?.pullPx ?? 0).toFixed(1)}px
            </p>
          </div>
          <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-2.5">
            <p className="text-[10px] uppercase tracking-wider text-[var(--text-tertiary)]">Env Adaptation</p>
            <p className="mt-0.5 font-mono font-semibold text-white">
              {activeDiag.adaptation.enabled
                ? `ON (${Math.round(activeDiag.adaptation.intensity * 100)}%)`
                : 'OFF (Invariant)'}
            </p>
          </div>
        </div>
      </StudioSection>

      {/* Unified Material Controls */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StudioSection
          title="Material Family & Optical Properties"
          description="Drives the canonical LiquidGlassMaterial descriptor shared across WebGL2 and CSS fallback."
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {GLASS_MATERIAL_FAMILIES.map((fam) => {
                const active = selectedFamily === fam;
                return (
                  <button
                    key={fam}
                    type="button"
                    data-lab-family={fam}
                    onClick={() => selectFamily(fam)}
                    className={`rounded-xl border px-3 py-2 text-left transition ${
                      active
                        ? 'border-white bg-[var(--surface-2)] text-white'
                        : 'border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-white'
                    }`}
                  >
                    <p className="text-xs font-semibold">{MATERIAL_FAMILY_META[fam].shortLabel}</p>
                    <p className="mt-0.5 truncate text-[10px] opacity-70">
                      T {Math.round(MATERIAL_FAMILY_PRESETS[fam].transmission * 100)}% · D{' '}
                      {Math.round(MATERIAL_FAMILY_PRESETS[fam].diffusion * 100)}%
                    </p>
                  </button>
                );
              })}
            </div>

            <StudioSlider
              label="Transmission"
              value={draftMaterial.transmission}
              min={0.1}
              max={1}
              step={0.01}
              onChange={(v) => patchDraft({ transmission: v })}
              valueLabel={`${Math.round(draftMaterial.transmission * 100)}%`}
            />
            <StudioSlider
              label="Refraction"
              value={draftMaterial.refraction}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => patchDraft({ refraction: v })}
              valueLabel={`${Math.round(draftMaterial.refraction * 100)}%`}
            />
            <StudioSlider
              label="Diffusion (Frosting)"
              value={draftMaterial.diffusion}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => patchDraft({ diffusion: v })}
              valueLabel={`${Math.round(draftMaterial.diffusion * 100)}%`}
            />
            <StudioSlider
              label="Specular Intensity"
              value={draftMaterial.specular}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => patchDraft({ specular: v })}
              valueLabel={`${Math.round(draftMaterial.specular * 100)}%`}
            />
          </div>
        </StudioSection>

        <StudioSection
          title="Tint, Depth & Environment Adaptation"
          description="Adaptive Typography adapts independently; keep material brightness adaptation OFF to preserve invariant glass identity."
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--app-bg)] px-3 py-2">
              <div>
                <p className="text-xs font-medium text-white">Material Tint</p>
                <p className="text-[10.5px] text-[var(--text-secondary)]">
                  Neutral or chromatic tint contribution (bounded to preserve transparency).
                </p>
              </div>
              <div className="flex items-center gap-2">
                {['#FFFFFF', '#38BDF8', '#A855F7', '#10B981', '#F59E0B'].map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Tint ${hex}`}
                    onClick={() => patchDraft({ tint: hex })}
                    className={`h-5 w-5 rounded-full border ${
                      draftMaterial.tint.toUpperCase() === hex
                        ? 'scale-110 border-white ring-2 ring-white/40'
                        : 'border-white/25'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
                <input
                  type="color"
                  aria-label="Custom material tint"
                  value={draftMaterial.tint}
                  onChange={(e) => patchDraft({ tint: e.target.value.toUpperCase() })}
                  className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                />
              </div>
            </div>

            <StudioSlider
              label="Tint Strength"
              value={draftMaterial.tintStrength}
              min={0}
              max={0.65}
              step={0.01}
              onChange={(v) => patchDraft({ tintStrength: v })}
              valueLabel={`${Math.round(draftMaterial.tintStrength * 100)}%`}
            />
            <StudioSlider
              label="Optical Depth"
              value={draftMaterial.depth}
              min={0}
              max={1}
              step={0.01}
              onChange={(v) => patchDraft({ depth: v })}
              valueLabel={`${Math.round(draftMaterial.depth * 100)}%`}
            />
            <StudioToggle
              checked={draftMaterial.environmentAdaptation.enabled}
              onChange={(enabled) =>
                patchDraft({
                  environmentAdaptation: {
                    enabled,
                    intensity: enabled
                      ? Math.max(0.25, draftMaterial.environmentAdaptation.intensity || 0.5)
                      : 0,
                  },
                })
              }
              label="Environment Veil Adaptation (Experimental)"
              description="Off by default so the glass never darkens unexpectedly over bright apps."
            />
            {draftMaterial.environmentAdaptation.enabled && (
              <StudioSlider
                label="Adaptation Intensity"
                value={draftMaterial.environmentAdaptation.intensity}
                min={0}
                max={1}
                step={0.05}
                onChange={(intensity) =>
                  patchDraft({ environmentAdaptation: { enabled: true, intensity } })
                }
                valueLabel={`${Math.round(draftMaterial.environmentAdaptation.intensity * 100)}%`}
              />
            )}
            <StudioSlider
              label="Preview Surface Scale"
              value={sizeScale}
              min={0.75}
              max={1.3}
              step={0.05}
              onChange={setSizeScale}
              valueLabel={`${Math.round(sizeScale * 100)}%`}
            />
          </div>
        </StudioSection>
      </div>

      {/* Adaptive Typography & WCAG Contrast Matrix */}
      <StudioSection
        title="Typography & Adaptive Contrast Lab"
        description="Live verification using LiquidGlassEngine.resolve() across Clear, Regular, Frosted, and Tinted materials — confirming Adaptive Typography stays independent from material opacity."
      >
        <div data-contrast-lab className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--app-bg)] p-1">
              {(['all', 'clear', 'regular', 'frosted', 'tinted'] as const).map((mat) => {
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
                    {mat === 'all' ? 'All 4 Families (Matrix)' : `${mat} Glass`}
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
              <div className="min-w-[160px]">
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

                    <div className="space-y-1">
                      <p className="text-[12px] font-medium leading-snug text-fg-primary">
                        Primary body text remains crisp on every surface.
                      </p>
                      <p className="text-[11px] leading-snug text-fg-secondary">
                        {item.description}
                      </p>
                      <p className="text-[10px] font-medium text-fg-tertiary">
                        Lum {info.effectiveLuminance.toFixed(2)} · Trans{' '}
                        {Math.round(resolved.material.transmission * 100)}% · Diff{' '}
                        {Math.round(resolved.material.diffusion * 100)}%
                      </p>
                    </div>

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

      {/* Production Dynamic Island Motion & Entrance Lab (Draft-only, A/B comparison) */}
      <MotionTestLabPanel />

      <LiquidGlassMaterialQuickAdjust
        open={materialQuickAdjustOpen}
        onClose={() => setMaterialQuickAdjustOpen(false)}
        onApplied={(_values, committedTheme) => {
          const nextFamily =
            committedTheme.materialFamily === 'auto' ? 'regular' : committedTheme.materialFamily;
          setSelectedFamily(nextFamily);
          setDraftMaterial(
            LiquidGlassEngine.resolveDescriptor({ family: nextFamily }, committedTheme)
          );
          setHasUnsavedPreview(false);
        }}
      />
    </div>
  );
}
