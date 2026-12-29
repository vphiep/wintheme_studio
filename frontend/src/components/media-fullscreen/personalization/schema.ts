import { BACKDROP_BLUR_DEFAULT, BACKDROP_BLUR_MAX } from '../fullscreenBackdrop.ts';
import type { FullscreenView } from '../fullscreenViews.tsx';
import { FULLSCREEN_VISUALIZER_MODES, SILK_STYLES } from '../fullscreenVisualizerPresets.ts';

/*
 * Every setting of the fullscreen player, declared once. The editor, the validation of saved and
 * imported looks, the reset buttons and the tests all read this table, so a setting cannot exist
 * in one of them and be missing in another.
 *
 * A look is stored as differences only: `global` against the defaults below, `modes[view]`
 * against `global`. What nobody touched keeps following the level above it.
 */

export const VIEWS: readonly FullscreenView[] = [
  'compact_bar',
  'lyrics_card',
  'radial_studio',
  'vinyl_deck',
  'artwork_hero',
  'glass_card',
];

export type SectionId = 'appearance' | 'layout' | 'playback' | 'visualizer' | 'lyrics' | 'motion';
export const SECTIONS: readonly SectionId[] = ['appearance', 'layout', 'playback', 'visualizer', 'lyrics', 'motion'];

export type Unit = '%' | 'px' | 'ms' | '°' | '';

interface Common {
  /** `section.group`: where the setting lives in the editor. */
  at: `${SectionId}.${string}`;
  /** Views it does something in (all of them when left out). */
  views?: readonly FullscreenView[];
  /** Shown only after "More". */
  more?: boolean;
  /** Other settings it depends on: greyed out until every one has one of the listed values. */
  needs?: Readonly<Record<string, readonly unknown[]>>;
}
export interface NumberSetting<T extends number | null = number> extends Common {
  kind: 'number';
  def: T;
  min: number;
  max: number;
  step: number;
  unit: Unit;
  /** Where the slider rests while the value is automatic. */
  rest?: number;
}
export interface ChoiceSetting<T extends string = string> extends Common {
  kind: 'choice';
  def: T;
  options: readonly T[];
}
export interface ToggleSetting extends Common {
  kind: 'toggle';
  def: boolean;
}
export interface ColorSetting<T extends string | null = string | null> extends Common {
  kind: 'color';
  def: T;
  /** The colour the picker starts with while the value is automatic. */
  rest: string;
}
export type Setting = NumberSetting<number> | NumberSetting<number | null> | ChoiceSetting | ToggleSetting | ColorSetting;

type Extra = Omit<Common, 'at'>;
const num = (at: Common['at'], def: number, range: [number, number, number?], unit: Unit = '%', extra: Extra = {}): NumberSetting => ({
  kind: 'number', at, def, min: range[0], max: range[1], step: range[2] ?? 5, unit, ...extra,
});
/** A number that follows the design of each view until it is set. */
const auto = (at: Common['at'], rest: number, range: [number, number, number?], unit: Unit, extra: Extra = {}): NumberSetting<number | null> => ({
  kind: 'number', at, def: null, rest, min: range[0], max: range[1], step: range[2] ?? 5, unit, ...extra,
});
const pick = <const T extends string>(at: Common['at'], options: readonly T[], def: NoInfer<T>, extra: Extra = {}): ChoiceSetting<T> => ({
  kind: 'choice', at, options, def, ...extra,
});
const flag = (at: Common['at'], def: boolean, extra: Extra = {}): ToggleSetting => ({ kind: 'toggle', at, def, ...extra });
const tone = (at: Common['at'], rest: string, extra: Extra = {}): ColorSetting<string | null> => ({ kind: 'color', at, def: null, rest, ...extra });
const paint = (at: Common['at'], def: string, extra: Extra = {}): ColorSetting<string> => ({ kind: 'color', at, def, rest: def, ...extra });

const COVER_VIEWS: readonly FullscreenView[] = ['compact_bar', 'lyrics_card', 'radial_studio', 'vinyl_deck', 'artwork_hero'];
const SQUARE_VIEWS: readonly FullscreenView[] = ['compact_bar', 'lyrics_card', 'artwork_hero', 'glass_card'];
const BLOCK_VIEWS: readonly FullscreenView[] = ['compact_bar', 'lyrics_card', 'radial_studio', 'artwork_hero', 'glass_card'];
const SCENE_ON = { 'viz.level': ['soft', 'vivid'] } as const;
const OWN_SCENES = { ...SCENE_ON, 'viz.mode': FULLSCREEN_VISUALIZER_MODES.filter((m) => m !== 'studio_sync') };
const SILKS = { ...SCENE_ON, 'viz.mode': ['silk', 'satin'] } as const;
const GLASS_ON = { 'theme.skin': ['liquid_glass'] } as const;
const FROM_COVER = ['artwork', 'image'] as const;

/** Fonts that come with Windows 10 and 11 (or with the app) and carry Vietnamese letters. */
export const FONTS = ['app', 'segoe', 'bahnschrift', 'georgia', 'cambria', 'times', 'consolas'] as const;
export const WEIGHTS = ['auto', '400', '500', '600', '700'] as const;

export const SETTINGS = {
  // ------------------------------------------------------------------------------- appearance
  'theme.skin': pick('appearance.surface', ['classic', 'liquid_glass'], 'classic'),

  'color.mode': pick('appearance.color', ['artwork', 'manual', 'gradient', 'aurora', 'mono'], 'artwork'),
  'color.primary': paint('appearance.color', '#5EA8FF', { needs: { 'color.mode': ['manual', 'gradient'] } }),
  'color.secondary': paint('appearance.color', '#B26BFF', { needs: { 'color.mode': ['manual', 'gradient'] } }),
  'color.highlight': tone('appearance.color', '#FFD166'),
  'color.text': tone('appearance.color', '#FFFFFF', { more: true }),
  'color.tint': tone('appearance.color', '#1B3A6B', { more: true }),
  'color.tintStrength': num('appearance.color', 30, [5, 80], '%', { more: true }),

  'background.type': pick('appearance.background', ['ambient', 'fluid', 'artwork', 'gradient', 'plain', 'image'], 'ambient'),
  'background.opacity': num('appearance.background', 100, [10, 100], '%', { needs: { 'background.type': ['ambient', 'fluid', 'artwork', 'gradient', 'image'] } }),
  'background.blur': num('appearance.background', BACKDROP_BLUR_DEFAULT, [0, BACKDROP_BLUR_MAX, 1], 'px', { needs: { 'background.type': FROM_COVER } }),
  'background.movement': num('appearance.background', 100, [0, 300, 10], '%', { needs: { 'background.type': ['fluid'] } }),
  'background.angle': num('appearance.background', 135, [0, 360], '°', { needs: { 'background.type': ['gradient'] } }),
  'background.gradient': num('appearance.background', 70, [10, 100], '%', { needs: { 'background.type': ['gradient'] } }),
  'background.saturation': num('appearance.background', 100, [0, 200], '%', { more: true, needs: { 'background.type': ['ambient', 'fluid', 'artwork', 'image'] } }),
  'background.shade': num('appearance.background', 100, [40, 160], '%', { more: true }),
  'background.glow': num('appearance.background', 100, [0, 300, 10], '%', { more: true, needs: { 'background.type': ['ambient', 'artwork', 'gradient', 'plain', 'image'] } }),

  'artwork.size': num('appearance.artwork', 100, [50, 140], '%', { views: COVER_VIEWS }),
  'artwork.radius': auto('appearance.artwork', 28, [0, 240, 2], 'px', { views: SQUARE_VIEWS }),
  'artwork.shadow': num('appearance.artwork', 100, [0, 200], '%', { views: ['compact_bar', 'radial_studio', 'artwork_hero'] }),
  'artwork.border': num('appearance.artwork', 0, [0, 100], '%'),
  'artwork.gloss': num('appearance.artwork', 0, [0, 100], '%'),
  'artwork.tilt': num('appearance.artwork', 0, [-35, 35, 1], '°', { more: true, views: ['compact_bar', 'lyrics_card', 'artwork_hero'] }),
  'artwork.motion': pick('appearance.artwork', ['still', 'float', 'pulse'], 'still', { more: true, views: ['compact_bar', 'lyrics_card', 'artwork_hero'] }),
  'artwork.spin': num('appearance.artwork', 100, [0, 300, 10], '%', { more: true, views: ['radial_studio', 'vinyl_deck'] }),

  'glass.family': pick('appearance.glass', ['auto', 'clear', 'regular', 'frosted', 'tinted'], 'auto', { needs: GLASS_ON }),
  'glass.density': num('appearance.glass', 100, [20, 250, 10], '%', { needs: GLASS_ON }),
  'glass.blur': num('appearance.glass', 100, [0, 200], '%', { needs: GLASS_ON }),
  'glass.specular': num('appearance.glass', 100, [0, 150], '%', { needs: GLASS_ON }),
  'glass.edge': auto('appearance.glass', 28, [0, 100], '%', { needs: GLASS_ON }),
  'glass.tint': tone('appearance.glass', '#60A5FA', { more: true, needs: GLASS_ON }),
  'glass.saturation': auto('appearance.glass', 134, [100, 260], '%', { more: true, needs: GLASS_ON }),
  'glass.depth': num('appearance.glass', 100, [0, 150], '%', { more: true, needs: GLASS_ON }),
  'glass.shadow': num('appearance.glass', 100, [0, 160], '%', { more: true, needs: GLASS_ON }),

  'type.font': pick('appearance.type', FONTS, 'app'),
  'type.weight': pick('appearance.type', WEIGHTS, 'auto'),
  'type.muted': num('appearance.type', 100, [50, 150], '%', { more: true }),

  // ----------------------------------------------------------------------------------- layout
  'show.artwork': flag('layout.visibility', true),
  'show.title': flag('layout.visibility', true),
  'show.artist': flag('layout.visibility', true),
  'show.album': flag('layout.visibility', true, { views: BLOCK_VIEWS }),
  'show.controls': flag('layout.visibility', true),
  'show.modes': flag('layout.visibility', true, { needs: { 'show.controls': [true] } }),
  'show.progress': flag('layout.visibility', true),
  'show.volume': flag('layout.visibility', true),
  'show.lyricsButton': flag('layout.visibility', true, { views: ['compact_bar', 'radial_studio', 'vinyl_deck', 'artwork_hero', 'glass_card'] }),
  'show.queueButton': flag('layout.visibility', true),
  'show.favorite': flag('layout.visibility', true, { views: ['vinyl_deck', 'glass_card'] }),
  'show.source': flag('layout.visibility', true),
  'show.header': flag('layout.visibility', true),
  'show.nav': flag('layout.visibility', true),

  'layout.arrangement': pick('layout.position', ['stacked', 'art_left', 'art_right'], 'stacked', { views: ['radial_studio', 'artwork_hero'] }),
  'layout.horizontal': pick('layout.position', ['auto', 'left', 'center', 'right'], 'auto', { views: BLOCK_VIEWS }),
  'layout.vertical': pick('layout.position', ['auto', 'top', 'center', 'bottom'], 'auto', { views: ['compact_bar', 'radial_studio', 'artwork_hero', 'glass_card'] }),
  'layout.align': pick('layout.position', ['auto', 'left', 'center', 'right'], 'auto'),

  'layout.scale': num('layout.size', 100, [60, 140], '%', { views: BLOCK_VIEWS }),
  'layout.metaScale': num('layout.size', 100, [60, 160]),
  'layout.navScale': num('layout.size', 100, [60, 130]),
  'layout.gapY': num('layout.size', 100, [30, 200]),
  'layout.gapX': num('layout.size', 100, [30, 200]),

  // --------------------------------------------------------------------------------- playback
  'controls.style': pick('playback.controls', ['classic', 'minimal', 'glass', 'floating', 'circular', 'compact'], 'classic'),
  'controls.icons': pick('playback.controls', ['filled', 'outline'], 'filled'),
  'controls.size': num('playback.controls', 100, [60, 150]),
  'controls.gap': num('playback.controls', 100, [30, 220, 10]),
  'controls.opacity': num('playback.controls', 100, [30, 100]),
  'controls.bar': pick('playback.controls', ['bottom', 'top'], 'bottom', { views: ['lyrics_card'] }),

  'progress.style': pick('playback.progress', ['auto', 'line', 'gradient', 'glow', 'wave'], 'auto'),
  'progress.thickness': auto('playback.progress', 6, [2, 16, 1], 'px'),
  'progress.thumb': flag('playback.progress', true),
  'progress.time': pick('playback.progress', ['auto', 'remaining', 'duration', 'hidden'], 'auto'),

  // ------------------------------------------------------------------------------- visualizer
  'viz.level': pick('visualizer.scene', ['off', 'soft', 'vivid'], 'soft'),
  'viz.mode': pick('visualizer.scene', FULLSCREEN_VISUALIZER_MODES, 'silk', { needs: SCENE_ON }),
  'viz.silkStyle': pick('visualizer.scene', SILK_STYLES, 'loop', { needs: { ...SCENE_ON, 'viz.mode': ['satin'] } }),
  'viz.opacity': num('visualizer.scene', 100, [10, 140], '%', { needs: SCENE_ON }),
  'viz.speed': num('visualizer.scene', 100, [20, 250, 10], '%', { needs: OWN_SCENES }),
  'viz.amplitude': num('visualizer.scene', 100, [0, 200, 10], '%', { needs: SCENE_ON }),

  'silk.count': auto('visualizer.silk', 3, [1, 8, 1], '', { needs: SILKS }),
  'silk.width': num('visualizer.silk', 100, [40, 180], '%', { needs: SILKS }),
  'silk.depth': num('visualizer.silk', 100, [0, 180, 10], '%', { needs: SILKS }),
  'silk.spread': num('visualizer.silk', 100, [0, 200, 10], '%', { needs: SILKS }),
  'silk.sheen': num('visualizer.silk', 100, [0, 250, 10], '%', { needs: SILKS }),
  'silk.smooth': num('visualizer.silk', 100, [40, 300, 10], '%', { more: true, needs: { ...SCENE_ON, 'viz.mode': ['satin'] } }),

  'audio.gain': num('visualizer.audio', 100, [20, 250, 10], '%', { needs: SCENE_ON }),
  'audio.bass': num('visualizer.audio', 100, [0, 250, 10], '%', { needs: SCENE_ON }),
  'audio.mid': num('visualizer.audio', 100, [0, 250, 10], '%', { needs: SCENE_ON }),
  'audio.treble': num('visualizer.audio', 100, [0, 250, 10], '%', { needs: SCENE_ON }),
  'audio.attack': num('visualizer.audio', 16, [4, 250, 2], 'ms', { more: true, needs: SCENE_ON }),
  'audio.release': num('visualizer.audio', 150, [40, 1200, 10], 'ms', { more: true, needs: SCENE_ON }),

  'viz.colors': pick('visualizer.light', ['match', 'artwork', 'custom'], 'match', { needs: SCENE_ON }),
  'viz.color1': paint('visualizer.light', '#7CE7FF', { needs: { ...SCENE_ON, 'viz.colors': ['custom'] } }),
  'viz.color2': paint('visualizer.light', '#9B5CFF', { needs: { ...SCENE_ON, 'viz.colors': ['custom'] } }),
  'viz.variation': num('visualizer.light', 100, [0, 200, 10], '%', { needs: SCENE_ON }),
  'viz.glow': num('visualizer.light', 100, [0, 250, 10], '%', { needs: SCENE_ON }),
  'viz.shield': num('visualizer.light', 100, [0, 130, 10], '%', { more: true, needs: OWN_SCENES }),

  'viz.quality': pick('visualizer.quality', ['auto', 'performance', 'balanced', 'high', 'ultra'], 'auto', { needs: SCENE_ON }),
  'viz.fps': pick('visualizer.quality', ['auto', '30', '60', '120'], 'auto', { needs: SCENE_ON }),

  // ----------------------------------------------------------------------------------- lyrics
  'lyrics.font': pick('lyrics.type', ['match', ...FONTS], 'match'),
  'lyrics.size': num('lyrics.type', 100, [60, 170]),
  'lyrics.weight': pick('lyrics.type', WEIGHTS, 'auto'),
  'lyrics.activeScale': num('lyrics.type', 100, [60, 160]),
  'lyrics.activeColor': tone('lyrics.type', '#FFFFFF'),
  'lyrics.inactiveColor': tone('lyrics.type', '#C9D4E5'),

  'lyrics.align': pick('lyrics.layout', ['auto', 'left', 'center', 'right'], 'auto'),
  'lyrics.lines': num('lyrics.layout', 3, [0, 6, 1], ''),
  'lyrics.lineSpacing': num('lyrics.layout', 100, [40, 260, 10]),
  'lyrics.panel': num('lyrics.layout', 0, [0, 90]),
  'lyrics.panelBlur': num('lyrics.layout', 0, [0, 40, 1], 'px'),

  'lyrics.highlight': pick('lyrics.sync', ['glow', 'fill', 'plain'], 'glow'),
  'lyrics.scroll': num('lyrics.sync', 550, [0, 1500, 50], 'ms'),

  // ----------------------------------------------------------------------------------- motion
  'motion.reduce': pick('motion.feel', ['system', 'always'], 'system'),
  'motion.intensity': num('motion.feel', 100, [0, 250, 10]),
  'motion.duration': num('motion.feel', 100, [30, 300, 10]),
  'motion.stiffness': num('motion.feel', 240, [60, 600, 10], '', { more: true }),
  'motion.damping': num('motion.feel', 30, [8, 60, 1], '', { more: true }),

  'motion.entrance': flag('motion.moments', true),
  'motion.hover': flag('motion.moments', true),
  'motion.viewSwitch': pick('motion.moments', ['slide', 'fade', 'zoom', 'cut'], 'slide'),
  'motion.trackChange': pick('motion.moments', ['cut', 'fade', 'slide', 'zoom'], 'cut'),
} as const satisfies Record<string, Setting>;

export type SettingId = keyof typeof SETTINGS;
type ValueOf<S> = S extends { kind: 'choice'; options: readonly (infer T)[] }
  ? T
  : S extends { kind: 'number'; def: infer T }
  ? T
  : S extends { kind: 'color'; def: infer T }
  ? T
  : boolean;
export type FullscreenConfig = { [K in SettingId]: ValueOf<(typeof SETTINGS)[K]> };
export type ConfigPatch = Partial<FullscreenConfig>;

/** What a user has set: for every view, and for single views on top of that. */
export interface Look {
  global: ConfigPatch;
  modes: Partial<Record<FullscreenView, ConfigPatch>>;
}
export type Scope = 'global' | FullscreenView;

export const SETTING_IDS = Object.keys(SETTINGS) as SettingId[];
export const setting = (id: SettingId): Setting => SETTINGS[id] as Setting;
export const DEFAULTS = Object.freeze(
  Object.fromEntries(SETTING_IDS.map((id) => [id, SETTINGS[id].def]))
) as Readonly<FullscreenConfig>;
export const emptyLook = (): Look => ({ global: {}, modes: {} });

export const sectionOf = (id: SettingId) => setting(id).at.split('.')[0] as SectionId;
export const groupOf = (id: SettingId) => setting(id).at.split('.')[1];

/** The values a view is drawn with. */
export function effective(look: Look, view: FullscreenView): FullscreenConfig {
  return { ...DEFAULTS, ...look.global, ...look.modes[view] };
}

/** Whether a setting does anything right now, given the others and the view. */
export function isActive(id: SettingId, cfg: FullscreenConfig, view: FullscreenView): boolean {
  const s = setting(id);
  if (s.views && !s.views.includes(view)) return false;
  // The glass card is glass in both themes.
  if (s.needs === GLASS_ON && view === 'glass_card') return true;
  return Object.entries(s.needs ?? {}).every(([other, values]) => values.includes(cfg[other as SettingId]));
}

const HEX = /^#[0-9a-f]{6}$/i;

/** A usable value for the setting, or `undefined` when nothing sensible can be made of it. */
export function cleanValue(id: SettingId, value: unknown): FullscreenConfig[SettingId] | undefined {
  const s = setting(id);
  switch (s.kind) {
    case 'toggle':
      return typeof value === 'boolean' ? value : undefined;
    case 'choice':
      return typeof value === 'string' && s.options.includes(value) ? (value as FullscreenConfig[SettingId]) : undefined;
    case 'color':
      if (value === null) return s.def === null ? null : undefined;
      return typeof value === 'string' && HEX.test(value) ? value.toUpperCase() : undefined;
    default: {
      if (value === null) return s.def === null ? null : undefined;
      if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
      const stepped = s.min + Math.round((value - s.min) / s.step) * s.step;
      return Math.min(s.max, Math.max(s.min, stepped));
    }
  }
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Keeps what is valid, corrects what is out of range, and lists what had to be dropped or changed. */
export function cleanPatch(raw: unknown, problems: string[] = []): ConfigPatch {
  const out: Record<string, unknown> = {};
  if (!isRecord(raw)) return {};
  for (const [id, value] of Object.entries(raw)) {
    if (!Object.hasOwn(SETTINGS, id)) {
      problems.push(id);
      continue;
    }
    const clean = cleanValue(id as SettingId, value);
    if (clean === undefined || (clean !== value && !(typeof value === 'string' && clean === value.toUpperCase()))) problems.push(id);
    if (clean !== undefined) out[id] = clean;
  }
  return out as ConfigPatch;
}

export function cleanLook(raw: unknown, problems: string[] = []): Look {
  if (!isRecord(raw)) return emptyLook();
  const look: Look = { global: dropDefaults(cleanPatch(raw.global, problems)), modes: {} };
  if (isRecord(raw.modes)) {
    for (const [view, patch] of Object.entries(raw.modes)) {
      if (!VIEWS.includes(view as FullscreenView)) {
        problems.push(view);
        continue;
      }
      const clean = cleanPatch(patch, problems);
      if (Object.keys(clean).length) look.modes[view as FullscreenView] = clean;
    }
  }
  return look;
}

function dropDefaults(patch: ConfigPatch): ConfigPatch {
  return Object.fromEntries(Object.entries(patch).filter(([id, v]) => v !== DEFAULTS[id as SettingId])) as ConfigPatch;
}

// ------------------------------------------------------------------------------------- editing
// All of these return a new look and leave the one they are given alone.

const withMode = (look: Look, view: FullscreenView, patch: ConfigPatch): Look => {
  const modes = { ...look.modes };
  if (Object.keys(patch).length) modes[view] = patch;
  else delete modes[view];
  return { ...look, modes };
};

/** Sets one or several values. A view keeps them even when they equal the shared ones: it was asked to. */
export function change(look: Look, scope: Scope, patch: ConfigPatch): Look {
  const clean = cleanPatch(patch);
  if (scope === 'global') return { ...look, global: dropDefaults({ ...look.global, ...clean }) };
  return withMode(look, scope, { ...look.modes[scope], ...clean });
}

/** Takes values back to the level above: the shared ones for a view, the defaults for `global`. */
export function release(look: Look, scope: Scope, ids: readonly SettingId[]): Look {
  const without = (patch: ConfigPatch = {}) =>
    Object.fromEntries(Object.entries(patch).filter(([id]) => !ids.includes(id as SettingId))) as ConfigPatch;
  if (scope === 'global') return { ...look, global: without(look.global) };
  return withMode(look, scope, without(look.modes[scope]));
}

export const idsIn = (section: SectionId, group?: string) =>
  SETTING_IDS.filter((id) => sectionOf(id) === section && (!group || groupOf(id) === group));

/** Where a value comes from in a view. */
export function originOf(look: Look, view: FullscreenView, id: SettingId): 'default' | 'global' | 'mode' {
  if (Object.hasOwn(look.modes[view] ?? {}, id)) return 'mode';
  return Object.hasOwn(look.global, id) ? 'global' : 'default';
}

/** The scope a quick change in the player goes to: wherever the value on screen comes from. */
export const quickScope = (look: Look, view: FullscreenView, id: SettingId): Scope =>
  originOf(look, view, id) === 'mode' ? view : 'global';

const stable = (patch: ConfigPatch = {}) => JSON.stringify(Object.entries(patch).sort(([a], [b]) => (a < b ? -1 : 1)));
export function sameLook(a: Look, b: Look): boolean {
  return stable(a.global) === stable(b.global) && VIEWS.every((v) => stable(a.modes[v]) === stable(b.modes[v]));
}
