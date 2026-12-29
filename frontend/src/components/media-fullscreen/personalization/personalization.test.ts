import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NEUTRAL_TUNING } from '../vizTuning.ts';
import { greyPalette, luminance, ramp, readable, spreadPalette } from './colors.ts';
import { MAX_STEPS, edit, redo, startDraft, undo } from './history.ts';
import { PRESETS, PRESET_SCOPE, applyPreset, currentPreset, presetIds, type PresetKind } from './presets.ts';
import { resolveLook, type CoverColors } from './resolve.ts';
import {
  DEFAULTS,
  SECTIONS,
  SETTINGS,
  SETTING_IDS,
  VIEWS,
  change,
  cleanLook,
  cleanPatch,
  cleanValue,
  effective,
  emptyLook,
  groupOf,
  idsIn,
  isActive,
  originOf,
  quickScope,
  release,
  sameLook,
  sectionOf,
  setting,
  type SettingId,
} from './schema.ts';
import {
  MAX_PROFILES,
  RESCUE_KEY,
  SCHEMA_VERSION,
  STORAGE_KEY,
  addProfile,
  cleanState,
  deleteProfile,
  exportProfile,
  importProfile,
  isModified,
  loadState,
  newState,
  renameProfile,
  saveState,
  updateProfile,
} from './storage.ts';

const KINDS = Object.keys(PRESETS) as PresetKind[];
const COVER: CoverColors = { accent: [240, 83, 45], palette: [[240, 83, 45], [120, 40, 90], [255, 209, 102], [59, 17, 97]], light: 0.2 };
const store = (start: Record<string, string> = {}) => {
  const data = new Map(Object.entries(start));
  const writes: string[] = [];
  return {
    data,
    writes,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => {
      writes.push(k);
      data.set(k, v);
    },
  };
};

// -------------------------------------------------------------------------------------- schema

test('every default is a value its own setting accepts', () => {
  for (const id of SETTING_IDS) {
    assert.deepEqual(cleanValue(id, DEFAULTS[id]), DEFAULTS[id], id);
    const s = setting(id);
    if (s.kind === 'number') {
      assert.ok(s.min < s.max && s.step > 0, id);
      if (s.def === null) assert.ok(s.rest! >= s.min && s.rest! <= s.max, id);
    }
  }
});

test('every setting belongs to a section, and what it needs can be chosen', () => {
  for (const id of SETTING_IDS) {
    assert.ok(SECTIONS.some((s) => s === sectionOf(id)), id);
    for (const [other, values] of Object.entries(setting(id).needs ?? {})) {
      for (const v of values) assert.equal(cleanValue(other as SettingId, v), v, `${id} needs ${other}=${String(v)}`);
    }
  }
});

test('numbers are kept in range and on their steps, anything else is refused', () => {
  assert.equal(cleanValue('layout.scale', 9999), 140);
  assert.equal(cleanValue('layout.scale', -5), 60);
  assert.equal(cleanValue('layout.scale', 101.7), 100);
  for (const bad of ['100', Number.NaN, Infinity, null, {}, undefined]) assert.equal(cleanValue('layout.scale', bad), undefined);
  assert.equal(cleanValue('artwork.radius', null), null);
  assert.equal(cleanValue('color.primary', null), undefined);
  assert.equal(cleanValue('color.primary', '#abcdef'), '#ABCDEF');
  assert.equal(cleanValue('color.primary', 'red; background: url(x)'), undefined);
  assert.equal(cleanValue('controls.style', 'evil'), undefined);
  assert.equal(cleanValue('show.title', 'false'), undefined);
});

test('unknown keys and views are dropped and reported', () => {
  const problems: string[] = [];
  const raw = JSON.parse('{"global":{"layout.scale":9999,"no.such":1,"__proto__":{"x":1}},"modes":{"queue":{},"glass_card":{"controls.style":"glass"}}}');
  const look = cleanLook(raw, problems);
  assert.deepEqual(look, { global: { 'layout.scale': 140 }, modes: { glass_card: { 'controls.style': 'glass' } } });
  assert.deepEqual(problems.sort(), ['__proto__', 'layout.scale', 'no.such', 'queue']);
  for (const junk of [null, 5, 'x', [], undefined]) assert.deepEqual(cleanLook(junk), emptyLook());
  assert.deepEqual(cleanPatch([1, 2]), {});
});

// ------------------------------------------------------------------------- global and per view

test('a view follows the shared values except where it has its own', () => {
  let look = change(emptyLook(), 'global', { 'controls.size': 120, 'show.volume': false });
  look = change(look, 'glass_card', { 'controls.size': 80 });
  assert.equal(effective(look, 'glass_card')['controls.size'], 80);
  assert.equal(effective(look, 'glass_card')['show.volume'], false);
  assert.equal(effective(look, 'vinyl_deck')['controls.size'], 120);
  assert.equal(effective(look, 'vinyl_deck')['controls.gap'], DEFAULTS['controls.gap']);
  assert.deepEqual(['glass_card', 'vinyl_deck'].map((v) => originOf(look, v as 'glass_card', 'controls.size')), ['mode', 'global']);
  assert.equal(originOf(look, 'vinyl_deck', 'controls.gap'), 'default');
});

test('a view keeps a value of its own that equals the shared one', () => {
  const look = change(emptyLook(), 'lyrics_card', { 'show.volume': true });
  assert.deepEqual(look.modes, { lyrics_card: { 'show.volume': true } });
  assert.equal(effective(change(look, 'global', { 'show.volume': false }), 'lyrics_card')['show.volume'], true);
});

test('changes and resets leave everything else, and the look they were given, alone', () => {
  const before = change(change(emptyLook(), 'global', { 'controls.size': 120, 'type.weight': '600' }), 'glass_card', { 'controls.size': 80 });
  const copy = structuredClone(before);
  assert.deepEqual(release(before, 'glass_card', ['controls.size']), { global: before.global, modes: {} });
  assert.deepEqual(release(before, 'global', idsIn('playback')), { global: { 'type.weight': '600' }, modes: before.modes });
  // Back at its default a shared value is not stored any more.
  assert.deepEqual(change(before, 'global', { 'controls.size': 100 }).global, { 'type.weight': '600' });
  assert.deepEqual(before, copy);
});

test('a quick change in the player goes where the value on screen comes from', () => {
  const look = change(emptyLook(), 'glass_card', { 'viz.mode': 'satin' });
  assert.equal(quickScope(look, 'glass_card', 'viz.mode'), 'glass_card');
  assert.equal(quickScope(look, 'vinyl_deck', 'viz.mode'), 'global');
});

test('settings are offered only where they do something', () => {
  assert.equal(isActive('silk.smooth', { ...DEFAULTS, 'viz.mode': 'silk' }, 'artwork_hero'), false);
  assert.equal(isActive('silk.smooth', { ...DEFAULTS, 'viz.mode': 'satin' }, 'artwork_hero'), true);
  assert.equal(isActive('silk.smooth', { ...DEFAULTS, 'viz.mode': 'satin', 'viz.level': 'off' }, 'artwork_hero'), false);
  assert.equal(isActive('glass.blur', DEFAULTS, 'artwork_hero'), false);
  assert.equal(isActive('glass.blur', DEFAULTS, 'glass_card'), true);
  assert.equal(isActive('artwork.spin', DEFAULTS, 'artwork_hero'), false);
});

// ------------------------------------------------------------------------------------- presets

test('presets only use valid values of the settings they own', () => {
  for (const kind of KINDS) {
    for (const id of presetIds(kind)) {
      const patch = (PRESETS[kind] as Record<string, object>)[id];
      const problems: string[] = [];
      assert.deepEqual(cleanPatch(patch, problems), patch, `${kind}.${id}`);
      assert.deepEqual(problems, []);
      for (const key of Object.keys(patch)) assert.ok(PRESET_SCOPE[kind].includes(key as SettingId), `${kind}.${id} sets ${key}`);
    }
  }
});

test('a chosen preset is recognised, replaces the one before and touches nothing else', () => {
  for (const kind of KINDS) {
    for (const scope of ['global', 'vinyl_deck'] as const) {
      const other = SETTING_IDS.find((id) => !PRESET_SCOPE[kind].includes(id) && setting(id).kind === 'toggle')!;
      let look = change(emptyLook(), scope, { [other]: !DEFAULTS[other] });
      for (const id of presetIds(kind)) {
        look = applyPreset(look, scope, kind, id);
        assert.equal(currentPreset(look, scope, kind, 'vinyl_deck'), id, `${kind}.${id} ${scope}`);
        assert.equal(effective(look, 'vinyl_deck')[other], !DEFAULTS[other]);
      }
    }
  }
  const edited = change(applyPreset(emptyLook(), 'global', 'theme', 'aurora'), 'global', { 'color.mode': 'mono' });
  assert.equal(currentPreset(edited, 'global', 'theme', 'artwork_hero'), null);
});

test('a preset for one view is not changed by the shared values', () => {
  const shared = applyPreset(emptyLook(), 'global', 'theme', 'aurora');
  const look = applyPreset(shared, 'glass_card', 'theme', 'minimal');
  assert.equal(currentPreset(look, 'glass_card', 'theme', 'glass_card'), 'minimal');
  assert.equal(effective(look, 'glass_card')['color.mode'], 'artwork');
  assert.equal(effective(look, 'artwork_hero')['color.mode'], 'aurora');
});

// ------------------------------------------------------------------------------- undo and redo

test('undo and redo walk the changes, one step per gesture', () => {
  const at = (n: number) => change(emptyLook(), 'global', { 'layout.scale': n });
  let d = startDraft(emptyLook());
  for (let i = 0; i <= 8; i++) d = edit(d, at(100 + i * 5), 'layout.scale', 1000 + i * 40);
  assert.equal(d.past.length, 1);
  d = edit(d, at(60), 'layout.scale', 9000);
  assert.equal(d.past.length, 2);
  d = undo(d);
  assert.equal(d.now.global['layout.scale'], 140);
  d = undo(undo(d));
  assert.ok(sameLook(d.now, emptyLook()));
  d = redo(redo(d));
  assert.equal(d.now.global['layout.scale'], 60);
  d = edit(undo(d), at(80), null, 9999);
  assert.equal(d.future.length, 0);
  assert.equal(edit(d, at(80), null, 10_000), d);
});

test('the undo history does not grow without end', () => {
  let d = startDraft(emptyLook());
  for (let i = 0; i < MAX_STEPS * 2; i++) d = edit(d, change(emptyLook(), 'global', { 'show.title': i % 2 === 0 ? false : true, 'layout.scale': 60 + (i % 16) * 5 }), null, i);
  assert.equal(d.past.length, MAX_STEPS);
});

// -------------------------------------------------------------------------------- saved state

test('what is saved comes back the same', () => {
  const s = store();
  let state = newState(change(emptyLook(), 'glass_card', { 'controls.style': 'circular' }));
  state = addProfile(state, 'Đêm nhạc', state.look);
  assert.ok(saveState(s, state));
  assert.deepEqual(loadState(s), state);
  assert.deepEqual(s.writes, [STORAGE_KEY]);
});

test('settings of the player before the Studio are taken over and not touched', () => {
  const old = {
    'wintheme.fullscreenPlayer.theme.v1': 'liquid_glass',
    'wintheme.fullscreenPlayer.lighting.v1': 'vivid',
  };
  const s = store(old);
  const state = loadState(s);
  assert.deepEqual(state.look, { global: { 'theme.skin': 'liquid_glass', 'viz.level': 'vivid' }, modes: {} });
  assert.equal(state.version, SCHEMA_VERSION);
  assert.deepEqual(s.writes, []);
  assert.deepEqual(loadState(store()).look, emptyLook());
  // A first start on a system that asks for less motion comes without the moving light.
  assert.equal(loadState(store(), true).look.global['viz.level'], 'off');
  assert.equal(loadState(store(old), true).look.global['viz.level'], 'vivid');
});

test('a broken or newer state is put aside, never lost, and the player still starts', () => {
  for (const broken of ['{oops', '[]', '"text"', 'null']) {
    const s = store({ [STORAGE_KEY]: broken });
    assert.deepEqual(loadState(s).look, emptyLook(), broken);
    assert.equal(s.data.get(RESCUE_KEY), broken);
  }
  const newer = JSON.stringify({ version: 99, look: { global: { 'layout.scale': 120, 'from.later': 1 }, modes: {} } });
  const s = store({ [STORAGE_KEY]: newer });
  assert.deepEqual(loadState(s).look.global, { 'layout.scale': 120 });
  assert.equal(s.data.get(RESCUE_KEY), newer);
});

test('storage that refuses is reported, not thrown', () => {
  const full = { getItem: () => { throw new Error('blocked'); }, setItem: () => { throw new Error('full'); } };
  assert.deepEqual(loadState(full), newState());
  assert.equal(saveState(full, newState()), false);
});

test('profiles: names stay apart, one can be deleted, the default starts the session', () => {
  const a = change(emptyLook(), 'global', { 'controls.style': 'minimal' });
  let state = addProfile(addProfile(newState(), 'Mine', a), 'mine', emptyLook());
  assert.deepEqual(state.profiles.map((p) => p.name), ['Mine', 'mine 2']);
  const [first, second] = state.profiles;
  state = renameProfile(state, second.id, 'MINE');
  assert.equal(state.profiles[1].name, 'MINE 2');
  assert.equal(renameProfile(state, second.id, '   '), state);
  state = updateProfile(state, second.id, change(emptyLook(), 'global', { 'show.title': false }));
  assert.deepEqual(state.profiles[0].look, a);
  assert.equal(isModified({ ...state, activeId: first.id }, emptyLook()), true);

  const s = store();
  saveState(s, { ...state, defaultId: first.id });
  assert.deepEqual(loadState(s).look, a);
  assert.equal(loadState(s).activeId, first.id);
  const left = deleteProfile({ ...state, defaultId: first.id, activeId: first.id }, first.id);
  assert.deepEqual([left.profiles.length, left.activeId, left.defaultId], [1, null, null]);

  let many = newState();
  for (let i = 0; i < MAX_PROFILES + 5; i++) many = addProfile(many, 'x', emptyLook());
  assert.equal(many.profiles.length, MAX_PROFILES);
  assert.equal(new Set(many.profiles.map((p) => p.name)).size, MAX_PROFILES);
});

test('a state edited by hand loses only what is wrong', () => {
  const state = cleanState({
    look: { global: { 'layout.scale': 'big', 'show.title': false } },
    profiles: [{ id: 'a', name: 'A\u0000\n', look: null }, { id: 'a', name: 'twice' }, { name: 'no id' }, 7],
    activeId: 'gone',
    defaultId: 'a',
  });
  assert.deepEqual(state, {
    version: SCHEMA_VERSION,
    look: { global: { 'show.title': false }, modes: {} },
    profiles: [{ id: 'a', name: 'A', look: emptyLook() }],
    activeId: null,
    defaultId: 'a',
  });
});

test('export and import give the same profile; anything else is refused with a reason', () => {
  const look = change(change(emptyLook(), 'global', { 'color.tint': '#112233' }), 'vinyl_deck', { 'show.volume': false });
  const text = exportProfile({ name: 'Lụa', look });
  assert.deepEqual(importProfile(text), { ok: true, name: 'Lụa', look, problems: [] });
  const reason = (t: string) => {
    const r = importProfile(t);
    return r.ok ? 'ok' : r.reason;
  };
  assert.equal(reason('{oops'), 'not_json');
  assert.equal(reason('{"hello":1}'), 'not_profile');
  assert.equal(reason('null'), 'not_profile');
  assert.equal(reason(JSON.stringify({ ...JSON.parse(text), version: 99 })), 'newer');
  assert.equal(reason(`"${'x'.repeat(200_001)}"`), 'too_big');
  const odd = JSON.parse(text);
  odd.look.global['layout.scale'] = 5000;
  odd.look.global.nope = true;
  const fixed = importProfile(JSON.stringify(odd));
  assert.ok(fixed.ok);
  assert.equal(fixed.look.global['layout.scale'], 140);
  assert.deepEqual(fixed.problems.sort(), ['layout.scale', 'nope']);
});

// ------------------------------------------------------------------------------------ resolver

test('with nothing changed the player looks as it did before the Studio', () => {
  const look = resolveLook({ ...DEFAULTS }, 'artwork_hero', COVER, false);
  assert.deepEqual(look.accent, COVER.accent);
  assert.deepEqual(look.mark, COVER.accent);
  assert.deepEqual(look.ink, [255, 255, 255]);
  assert.equal(look.palette, COVER.palette);
  assert.equal(look.vizPalette, null);
  assert.equal(look.tuning, NEUTRAL_TUNING);
  assert.equal(look.scrim, 0);
  assert.equal(look.tint, null);
  assert.equal(look.vars['--fs-radius'], undefined);
  for (const key of ['--fs-art', '--fs-shadow', '--fs-gap-x', '--fs-gap-y', '--fs-meta', '--fs-muted']) assert.equal(look.vars[key as '--fs-art'], '1', key);
  assert.equal(look.motion.time(0.28), 0.28);
  assert.deepEqual(look.motion.spring(240, 30), { type: 'spring', stiffness: 240, damping: 30 });
});

test('no colour the user picks makes marks or text unreadable', () => {
  const room = luminance([26, 26, 34]);
  const contrast = (c: [number, number, number]) => (luminance(c) + 0.05) / (room + 0.05);
  for (const dark of ['#000000', '#0A0A40', '#400000', '#123456', '#7F7F7F', '#FFFFFF']) {
    const look = resolveLook(
      { ...DEFAULTS, 'color.mode': 'manual', 'color.primary': dark, 'color.secondary': dark, 'color.highlight': dark, 'color.text': dark },
      'artwork_hero', COVER, false
    );
    assert.ok(contrast(look.mark) >= 3, `mark ${dark}`);
    assert.ok(contrast(look.accent) >= 3, `accent ${dark}`);
    assert.ok(contrast(look.ink) >= 7, `text ${dark}`);
  }
  assert.deepEqual(readable([255, 255, 255], 3), [255, 255, 255]);
});

test('a bright cover behind bright text is darkened, a dark one is not', () => {
  const cfg = { ...DEFAULTS, 'background.type': 'artwork', 'background.shade': 40 } as const;
  const white = resolveLook(cfg, 'artwork_hero', { ...COVER, light: 1 }, false).scrim;
  assert.ok(white > 0.2 && white <= 0.75, String(white));
  assert.equal(resolveLook(cfg, 'artwork_hero', { ...COVER, light: 0.05 }, false).scrim, 0);
});

test('Windows asking for less motion wins over every setting', () => {
  const wild = { ...DEFAULTS, 'motion.intensity': 250, 'motion.duration': 300 };
  const calm = resolveLook(wild, 'artwork_hero', COVER, true).motion;
  assert.deepEqual([calm.reduced, calm.intensity, calm.time(1), calm.entrance], [true, 0, 0.01, false]);
  assert.deepEqual(calm.spring(240, 30), { duration: 0.01 });
  assert.equal(resolveLook({ ...DEFAULTS, 'motion.reduce': 'always' }, 'artwork_hero', COVER, false).motion.reduced, true);
  assert.equal(resolveLook(wild, 'artwork_hero', COVER, false).motion.time(1), 3);
});

test('palettes: one colour, further apart, grey, two of your own', () => {
  const p = COVER.palette!;
  assert.deepEqual(spreadPalette(p, 0), [p[0], p[0], p[0], p[0]]);
  assert.equal(spreadPalette(p, 1), p);
  for (const c of [...spreadPalette(p, 2), ...greyPalette(p), ...ramp([0, 0, 0], [255, 255, 255])]) {
    for (const v of c) assert.ok(Number.isInteger(v) && v >= 0 && v <= 255, c.join());
  }
  for (const [r, g] of greyPalette(p)) assert.equal(r, g);
  const own = resolveLook({ ...DEFAULTS, 'viz.colors': 'custom', 'viz.color1': '#FF0000', 'viz.color2': '#0000FF' }, 'artwork_hero', COVER, false);
  assert.deepEqual([own.vizPalette![0], own.vizPalette![3]], [[255, 0, 0], [0, 0, 255]]);
  // Without a cover there is no palette to spread, and nothing breaks.
  assert.equal(resolveLook({ ...DEFAULTS, 'viz.variation': 200 }, 'artwork_hero', { ...COVER, palette: null }, false).vizPalette, null);
});

// --------------------------------------------------------------------------------------- texts

test('every setting, option, group and preset has a name in both languages', () => {
  const at = (o: unknown, path: string): unknown => path.split('.').reduce<unknown>((v, k) => (v as Record<string, unknown> | undefined)?.[k], o);
  for (const lang of ['vi-VN', 'en-US']) {
    const read = (ns: string) => JSON.parse(readFileSync(new URL(`../../../localization/locales/${lang}/${ns}.json`, import.meta.url), 'utf8')) as unknown;
    const studio = read('player-studio');
    const island = read('dynamic-island');
    const need = (from: unknown, path: string) => {
      const text = at(from, path);
      assert.ok(typeof text === 'string' && text.length > 0, `${lang} ${path}`);
    };
    for (const id of SETTING_IDS) {
      need(studio, `set.${id}.label`);
      need(studio, `tab.${sectionOf(id)}`);
      need(studio, `group.${sectionOf(id)}.${groupOf(id)}`);
      const s = SETTINGS[id];
      if (s.kind !== 'choice') continue;
      for (const v of s.options) {
        if (id === 'viz.mode') need(island, `fullscreenPlayer.vizModes.${v}`);
        else if (id === 'viz.silkStyle') need(island, `fullscreenPlayer.silkStyles.${v}`);
        else if (id === 'lyrics.weight' || (id === 'lyrics.font' && v !== 'match')) need(studio, `set.type.${id.split('.')[1]}.opt.${v}`);
        else need(studio, `set.${id}.opt.${v}`);
      }
    }
    for (const kind of KINDS) for (const id of ['title', ...presetIds(kind)]) need(studio, `presets.${kind}.${id}`);
  }
  assert.equal(VIEWS.length, 6);
});
