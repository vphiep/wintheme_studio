import { FONT_STACK_UI } from '../../../design-system/typography.ts';
import {
  DEFAULT_LIQUID_GLASS_THEME,
  type LiquidGlassThemeConfig,
} from '../../../design-system/liquid-glass/LiquidGlassEngine.ts';
import type { ArtworkPalette } from '../artworkPalette.ts';
import type { FullscreenView, Rgb } from '../fullscreenViews.tsx';
import { NEUTRAL_TUNING, type VizTuning } from '../vizTuning.ts';
import { AURORA, deep, greyPalette, hexRgb, luminance, mixRgb, ramp, readable, spreadPalette } from './colors.ts';
import { DEFAULTS, type FONTS, type FullscreenConfig } from './schema.ts';

/*
 * From the values of a view to what the player draws with. Pure, and the only place where a
 * setting gets its meaning: components read the result (or its CSS variables), never raw storage.
 * With the default values everything here is the design as it was before it could be changed.
 */

/** What the current cover brings along. */
export interface CoverColors {
  accent: Rgb;
  /** Null without a cover. */
  palette: ArtworkPalette | null;
  /** Average luminance of the cover, 0..1. */
  light: number;
}

export interface MotionLook {
  reduced: boolean;
  /** Distances of slides and depth of zooms. */
  intensity: number;
  /** Seconds, scaled by the user's duration. */
  time: (seconds: number) => number;
  /** A spring of the design, made stiffer or softer the way the user asked for. */
  spring: (stiffness: number, damping: number) => { type: 'spring'; stiffness: number; damping: number } | { duration: number };
  entrance: boolean;
}

export interface ResolvedLook {
  view: FullscreenView;
  cfg: FullscreenConfig;
  motion: MotionLook;
  /** Glow and shadows; active buttons and progress; the other end of gradients. */
  accent: Rgb;
  mark: Rgb;
  mark2: Rgb;
  /** The highlight was picked by hand: views must not make it more vivid by themselves. */
  markFixed: boolean;
  ink: Rgb;
  /** Colours for the gradient background and the visualizer. */
  palette: ArtworkPalette | null;
  /** Set when the visualizer must not simply follow the cover. */
  vizPalette: ArtworkPalette | null;
  tint: string | null;
  /** Extra darkness that keeps text readable where the user made the picture lighter (0..1). */
  scrim: number;
  glass: LiquidGlassThemeConfig;
  tuning: VizTuning;
  /** CSS variables for the player's root. */
  vars: Record<string, string>;
}

const FONT_STACKS: Record<(typeof FONTS)[number], string> = {
  app: FONT_STACK_UI,
  segoe: `"Segoe UI Variable Display", "Segoe UI", ${FONT_STACK_UI}`,
  bahnschrift: `Bahnschrift, ${FONT_STACK_UI}`,
  georgia: `Georgia, ${FONT_STACK_UI}`,
  cambria: `Cambria, ${FONT_STACK_UI}`,
  times: `"Times New Roman", ${FONT_STACK_UI}`,
  consolas: `Consolas, "Cascadia Mono", ${FONT_STACK_UI}`,
};
export const fontStack = (font: (typeof FONTS)[number]) => FONT_STACKS[font];

export const css = (c: Rgb, alpha = 1) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${alpha})`;
export const hex = (c: Rgb) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`.toUpperCase();

const WHITE: Rgb = [255, 255, 255];
const MIN_TEXT_CONTRAST = 4.5;

/** Share of the cover's light that reaches the text through each background and its shade. */
const REACHES: Record<FullscreenConfig['background.type'], number> = {
  ambient: 0.2,
  fluid: 0.24,
  artwork: 0.26,
  image: 0.26,
  gradient: 0,
  plain: 0,
};

function scrimFor(cfg: FullscreenConfig, light: number, ink: Rgb): number {
  const untouched = (['background.shade', 'color.text', 'background.saturation', 'background.type'] as const).every(
    (id) => cfg[id] === DEFAULTS[id]
  );
  if (untouched) return 0;
  const shade = cfg['background.shade'] / 100;
  const reaches = REACHES[cfg['background.type']] * (cfg['background.opacity'] / 100) * (shade < 1 ? 1 + (1 - shade) * 0.8 : 1);
  const behind = light * reaches;
  const most = (luminance(ink) + 0.05) / MIN_TEXT_CONTRAST - 0.05;
  return behind <= most ? 0 : Math.min(0.75, 1 - (most / behind) ** (1 / 2.2));
}

function colorsOf(cfg: FullscreenConfig, cover: CoverColors) {
  const primary = hexRgb(cfg['color.primary']);
  const secondary = hexRgb(cfg['color.secondary']);
  switch (cfg['color.mode']) {
    case 'manual':
      return {
        accent: readable(primary, 3),
        second: readable(secondary, 3),
        palette: [primary, secondary, mixRgb(primary, WHITE, 0.35), mixRgb(secondary, WHITE, 0.35)] as ArtworkPalette,
      };
    case 'gradient':
      return { accent: readable(primary, 3), second: readable(secondary, 3), palette: ramp(primary, secondary) };
    case 'aurora':
      return { accent: AURORA[0], second: AURORA[2], palette: AURORA };
    case 'mono':
      return {
        accent: [226, 230, 236] as Rgb,
        second: [150, 156, 166] as Rgb,
        palette: greyPalette(cover.palette ?? [[230, 230, 230], [170, 170, 170], [120, 120, 120], [80, 80, 80]]),
      };
    default:
      return { accent: cover.accent, second: cover.palette ? readable(cover.palette[1], 3) : cover.accent, palette: cover.palette };
  }
}

function glassTheme(cfg: FullscreenConfig, accent: Rgb): LiquidGlassThemeConfig {
  const pct = (id: 'glass.density' | 'glass.blur' | 'glass.specular' | 'glass.depth') => cfg[id] / 100;
  const tint = cfg['glass.tint'];
  return {
    ...DEFAULT_LIQUID_GLASS_THEME,
    materialFamily: cfg['glass.family'],
    materialIntensity: pct('glass.density'),
    blurIntensity: pct('glass.blur'),
    specularIntensity: pct('glass.specular'),
    depthIntensity: pct('glass.depth'),
    // Only tinted glass takes the player's own colour when no tint was picked.
    ...(cfg['glass.family'] === 'tinted' ? { accentColor: hex(accent) } : null),
    ...(tint ? { glassTint: tint, tintStrength: 0.4 } : null),
    globalOverrides: {
      ...(cfg['glass.edge'] === null ? null : { borderOpacity: cfg['glass.edge'] / 100 }),
      ...(cfg['glass.saturation'] === null ? null : { saturation: cfg['glass.saturation'] }),
    },
  };
}

function tuningOf(cfg: FullscreenConfig): VizTuning {
  const k = (id: { [K in keyof FullscreenConfig]: FullscreenConfig[K] extends number ? K : never }[keyof FullscreenConfig]) => cfg[id] / 100;
  return {
    speed: k('viz.speed'),
    amplitude: k('viz.amplitude'),
    ribbons: cfg['silk.count'],
    width: k('silk.width'),
    depth: k('silk.depth'),
    spread: k('silk.spread'),
    sheen: k('silk.sheen'),
    smooth: k('silk.smooth'),
    gain: k('audio.gain'),
    bass: k('audio.bass'),
    mid: k('audio.mid'),
    treble: k('audio.treble'),
    attack: cfg['audio.attack'] / 1000,
    release: cfg['audio.release'] / 1000,
    glow: k('viz.glow'),
    shield: k('viz.shield'),
  };
}
const sameTuning = (a: VizTuning, b: VizTuning) => (Object.keys(a) as (keyof VizTuning)[]).every((k) => a[k] === b[k]);

export function motionOf(cfg: FullscreenConfig, systemReduced: boolean): MotionLook {
  const reduced = systemReduced || cfg['motion.reduce'] === 'always';
  const pace = cfg['motion.duration'] / 100;
  return {
    reduced,
    intensity: reduced ? 0 : cfg['motion.intensity'] / 100,
    time: (seconds) => (reduced ? 0.01 : seconds * pace),
    spring: (stiffness, damping) =>
      reduced
        ? { duration: 0.01 }
        : {
            type: 'spring',
            stiffness: (stiffness * cfg['motion.stiffness']) / DEFAULTS['motion.stiffness'],
            damping: (damping * cfg['motion.damping']) / DEFAULTS['motion.damping'],
          },
    entrance: !reduced && cfg['motion.entrance'],
  };
}

export function resolveLook(cfg: FullscreenConfig, view: FullscreenView, cover: CoverColors, systemReduced: boolean): ResolvedLook {
  const { accent, second, palette } = colorsOf(cfg, cover);
  const highlight = cfg['color.highlight'];
  const mark = highlight ? readable(hexRgb(highlight), 3) : accent;
  const ink = cfg['color.text'] ? readable(hexRgb(cfg['color.text']), 7) : WHITE;
  const tint = cfg['color.tint'];

  // The visualizer: the player's colours, the cover's, or two of its own.
  let viz: ArtworkPalette | null = null;
  if (cfg['viz.colors'] === 'custom') viz = ramp(hexRgb(cfg['viz.color1']), hexRgb(cfg['viz.color2']));
  else if (cfg['viz.colors'] === 'match' && cfg['color.mode'] !== 'artwork') viz = palette;
  const variation = cfg['viz.variation'] / 100;
  if (variation !== 1 && (viz ?? cover.palette)) viz = spreadPalette((viz ?? cover.palette)!, variation);

  const tuning = tuningOf(cfg);
  const pct = (id: 'artwork.size' | 'artwork.border' | 'artwork.gloss' | 'artwork.shadow' | 'type.muted' | 'layout.gapX' | 'layout.gapY' | 'layout.metaScale') =>
    String(cfg[id] / 100);
  const radius = cfg['artwork.radius'];
  return {
    view,
    cfg,
    motion: motionOf(cfg, systemReduced),
    accent,
    mark,
    mark2: highlight ? mixRgb(mark, WHITE, 0.45) : second,
    markFixed: Boolean(highlight) || cfg['color.mode'] !== 'artwork',
    ink,
    palette,
    vizPalette: viz,
    tint: tint ? css(deep(hexRgb(tint)), cfg['color.tintStrength'] / 100) : null,
    scrim: scrimFor(cfg, cover.light, ink),
    glass: glassTheme(cfg, accent),
    // The same object while nothing is tuned: the engine is only told about real changes.
    tuning: sameTuning(tuning, NEUTRAL_TUNING) ? NEUTRAL_TUNING : tuning,
    vars: {
      '--fs-ink': ink.join(' '),
      '--fs-muted': pct('type.muted'),
      '--fs-font': fontStack(cfg['type.font']),
      '--fs-art': pct('artwork.size'),
      '--fs-shadow': pct('artwork.shadow'),
      '--fs-border': pct('artwork.border'),
      '--fs-gloss': pct('artwork.gloss'),
      '--fs-gap-x': pct('layout.gapX'),
      '--fs-gap-y': pct('layout.gapY'),
      '--fs-meta': pct('layout.metaScale'),
      '--fs-tilt': `${cfg['artwork.tilt']}deg`,
      ...(radius === null ? null : { '--fs-radius': `${radius}px` }),
    },
  };
}
