import { DEFAULTS, SETTING_IDS, change, effective, groupOf, release, sectionOf, type ConfigPatch, type FullscreenConfig, type Look, type Scope, type SettingId } from './schema.ts';
import type { FullscreenView } from '../fullscreenViews.tsx';

/*
 * Starting points. A preset owns a set of settings: choosing it puts all of them back to their
 * defaults and then applies its own values, so presets of the same kind never mix. After that
 * every value can be changed as usual.
 */

export type PresetKind = 'theme' | 'layout' | 'lyrics' | 'motion';

const inSection = (section: string, ...groups: string[]) =>
  SETTING_IDS.filter((id) => sectionOf(id) === section && (!groups.length || groups.includes(groupOf(id))));

/** What each kind of preset owns. */
export const PRESET_SCOPE: Record<PresetKind, readonly SettingId[]> = {
  theme: [
    ...inSection('appearance').filter((id) => id !== 'artwork.size' && id !== 'artwork.spin'),
    'viz.level', 'viz.mode', 'viz.silkStyle', 'viz.colors', 'viz.variation', 'viz.glow', 'viz.opacity',
  ],
  layout: [...inSection('layout'), 'artwork.size', 'controls.style', 'controls.size', 'controls.gap'],
  lyrics: inSection('lyrics'),
  motion: inSection('motion'),
};

export const PRESETS = {
  theme: {
    liquid: { 'theme.skin': 'liquid_glass', 'background.type': 'fluid', 'viz.level': 'soft', 'viz.mode': 'satin', 'viz.silkStyle': 'mist' },
    minimal: { 'background.type': 'plain', 'background.glow': 60, 'viz.level': 'off', 'artwork.shadow': 40, 'type.weight': '600' },
    cinema: {
      'background.type': 'artwork', 'background.blur': 36, 'background.shade': 145, 'background.saturation': 80,
      'viz.level': 'soft', 'viz.mode': 'satin', 'viz.silkStyle': 'strands', 'viz.opacity': 80, 'artwork.shadow': 160, 'artwork.radius': 10,
    },
    aurora: {
      'theme.skin': 'liquid_glass', 'color.mode': 'aurora', 'background.type': 'gradient', 'background.angle': 160, 'background.gradient': 60,
      'viz.level': 'vivid', 'viz.mode': 'satin', 'viz.silkStyle': 'veils',
    },
    ambient: { 'background.type': 'fluid', 'background.movement': 130, 'viz.level': 'off', 'artwork.gloss': 25 },
    mono: { 'color.mode': 'mono', 'background.type': 'ambient', 'background.saturation': 0, 'viz.level': 'soft', 'viz.mode': 'satin', 'viz.silkStyle': 'loop' },
    vibrant: { 'theme.skin': 'liquid_glass', 'background.type': 'fluid', 'background.saturation': 150, 'viz.level': 'vivid', 'viz.mode': 'nebula', 'viz.variation': 140, 'viz.glow': 130 },
  },
  layout: {
    balanced: {},
    artwork: { 'artwork.size': 125, 'layout.metaScale': 90, 'show.volume': false, 'show.source': false, 'controls.style': 'minimal' },
    minimal: {
      'show.album': false, 'show.volume': false, 'show.modes': false, 'show.source': false, 'show.lyricsButton': false, 'show.queueButton': false, 'show.favorite': false,
      'show.header': false, 'show.nav': false, 'controls.style': 'minimal',
    },
    cinema: { 'layout.arrangement': 'art_left', 'layout.align': 'left', 'artwork.size': 115, 'layout.metaScale': 120, 'layout.gapX': 120, 'show.nav': false },
    immersive: {
      'show.artwork': false, 'show.volume': false, 'show.modes': false, 'layout.vertical': 'bottom', 'layout.horizontal': 'left', 'layout.align': 'left',
      'layout.scale': 85, 'show.nav': false, 'show.source': false, 'controls.style': 'minimal',
    },
    lyrics: { 'artwork.size': 70, 'layout.metaScale': 80, 'layout.gapY': 70, 'show.volume': false, 'controls.style': 'compact', 'controls.size': 85 },
    compact: { 'controls.style': 'compact', 'controls.size': 80, 'controls.gap': 70, 'layout.navScale': 80, 'layout.gapY': 80 },
  },
  lyrics: {
    standard: {},
    karaoke: { 'lyrics.highlight': 'fill', 'lyrics.lines': 1, 'lyrics.size': 120, 'lyrics.weight': '700', 'lyrics.align': 'center', 'lyrics.lineSpacing': 130 },
    minimal: { 'lyrics.highlight': 'plain', 'lyrics.lines': 1, 'lyrics.size': 80, 'lyrics.weight': '500', 'lyrics.lineSpacing': 140 },
    cinematic: { 'lyrics.font': 'georgia', 'lyrics.weight': '400', 'lyrics.lines': 0, 'lyrics.size': 105, 'lyrics.align': 'center', 'lyrics.scroll': 900 },
    typography: { 'lyrics.font': 'bahnschrift', 'lyrics.weight': '700', 'lyrics.activeScale': 140, 'lyrics.align': 'left', 'lyrics.lines': 2, 'lyrics.highlight': 'plain', 'lyrics.lineSpacing': 80 },
  },
  motion: {
    balanced: {},
    subtle: { 'motion.intensity': 50, 'motion.duration': 90, 'motion.hover': false, 'motion.viewSwitch': 'fade', 'motion.trackChange': 'fade' },
    expressive: { 'motion.intensity': 200, 'motion.duration': 130, 'motion.stiffness': 200, 'motion.damping': 17, 'motion.viewSwitch': 'zoom', 'motion.trackChange': 'slide' },
    reduced: { 'motion.reduce': 'always', 'motion.intensity': 0, 'motion.entrance': false, 'motion.hover': false, 'motion.viewSwitch': 'cut', 'motion.trackChange': 'cut' },
  },
} as const satisfies Record<PresetKind, Record<string, ConfigPatch>>;

export const presetIds = (kind: PresetKind) => Object.keys(PRESETS[kind]);
const presetPatch = (kind: PresetKind, id: string) => (PRESETS[kind] as Record<string, ConfigPatch>)[id];

export function applyPreset(look: Look, scope: Scope, kind: PresetKind, id: string): Look {
  const patch = presetPatch(kind, id);
  if (!patch) return look;
  const ids = PRESET_SCOPE[kind];
  if (scope === 'global') return change(release(look, scope, ids), scope, patch);
  // A view gets every value the preset stands for, or the shared ones would shine through.
  return change(look, scope, { ...Object.fromEntries(ids.map((k) => [k, DEFAULTS[k]])), ...patch });
}

/** The preset a view shows right now, or null once a value has been changed ("Custom"). */
export function currentPreset(look: Look, scope: Scope, kind: PresetKind, view: FullscreenView): string | null {
  const cfg: FullscreenConfig = scope === 'global' ? { ...DEFAULTS, ...look.global } : effective(look, view);
  return (
    presetIds(kind).find((id) => {
      const want = { ...DEFAULTS, ...presetPatch(kind, id) };
      return PRESET_SCOPE[kind].every((k) => cfg[k] === want[k]);
    }) ?? null
  );
}
