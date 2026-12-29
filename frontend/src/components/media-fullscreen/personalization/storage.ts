import { FULLSCREEN_BACKDROP_BLUR_KEY, FULLSCREEN_BACKDROP_KEY, parseBackdrop, parseBackdropBlur } from '../fullscreenBackdrop.ts';
import { FULLSCREEN_VIZ_KEY, SILK_STYLE_KEY, parseFullscreenVizMode, parseSilkStyle } from '../fullscreenVisualizerPresets.ts';
import { change, cleanLook, emptyLook, sameLook, type ConfigPatch, type Look } from './schema.ts';

/*
 * The saved state of the player's look: what is applied, and the profiles. It lives in
 * `localStorage` like the player's earlier settings (one atomic write per key), and is written
 * when something is applied, never while a slider moves.
 */

export const STORAGE_KEY = 'wintheme.fullscreenPlayer.personalization';
/** The last state that could not be used as it was: unreadable, or saved by a newer version. */
export const RESCUE_KEY = 'wintheme.fullscreenPlayer.personalization.rescue';
export const IMAGE_KEY = 'wintheme.fullscreenPlayer.backgroundImage.v1';

/** Version 1 was one key per setting (`wintheme.fullscreenPlayer.*.v1`). */
export const SCHEMA_VERSION = 2;
const LEGACY_THEME_KEY = 'wintheme.fullscreenPlayer.theme.v1';
const LEGACY_LIGHTING_KEY = 'wintheme.fullscreenPlayer.lighting.v1';

export interface Profile {
  id: string;
  name: string;
  look: Look;
}
export interface PersonalizationState {
  version: number;
  look: Look;
  profiles: Profile[];
  /** The profile that was opened or saved last. */
  activeId: string | null;
  /** The profile every new session starts with; null keeps the last look. */
  defaultId: string | null;
}
export type Store = Pick<Storage, 'getItem' | 'setItem'>;

export const MAX_PROFILES = 40;
export const MAX_NAME = 48;

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
export const newState = (look: Look = emptyLook()): PersonalizationState => ({
  version: SCHEMA_VERSION, look, profiles: [], activeId: null, defaultId: null,
});

/** Steps from one saved version to the next: `MIGRATIONS[n]` turns version n into n + 1. */
const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>> = {
  1: (keys) => {
    const text = (key: string) => (typeof keys[key] === 'string' ? (keys[key] as string) : null);
    const patch: ConfigPatch = {};
    if (text(LEGACY_THEME_KEY) === 'liquid_glass') patch['theme.skin'] = 'liquid_glass';
    if (text(FULLSCREEN_BACKDROP_KEY)) patch['background.type'] = parseBackdrop(text(FULLSCREEN_BACKDROP_KEY));
    if (text(FULLSCREEN_BACKDROP_BLUR_KEY)) patch['background.blur'] = parseBackdropBlur(text(FULLSCREEN_BACKDROP_BLUR_KEY));
    const level = text(LEGACY_LIGHTING_KEY);
    if (level === 'off' || level === 'soft' || level === 'vivid') patch['viz.level'] = level;
    if (text(FULLSCREEN_VIZ_KEY)) patch['viz.mode'] = parseFullscreenVizMode(text(FULLSCREEN_VIZ_KEY));
    if (text(SILK_STYLE_KEY)) patch['viz.silkStyle'] = parseSilkStyle(text(SILK_STYLE_KEY));
    return { ...newState(change(emptyLook(), 'global', patch)), version: 2 };
  },
};

export const LEGACY_KEYS = [
  LEGACY_THEME_KEY, FULLSCREEN_BACKDROP_KEY, FULLSCREEN_BACKDROP_BLUR_KEY, LEGACY_LIGHTING_KEY, FULLSCREEN_VIZ_KEY, SILK_STYLE_KEY,
];

function migrate(raw: Record<string, unknown>, from: number): Record<string, unknown> {
  let state = raw;
  for (let v = from; v < SCHEMA_VERSION; v++) state = MIGRATIONS[v]?.(state) ?? state;
  return state;
}

function cleanName(raw: unknown): string {
  return typeof raw === 'string' ? raw.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_NAME).trim() : '';
}

/** Any stored or imported state as one this version can use. */
export function cleanState(raw: unknown): PersonalizationState {
  if (!isRecord(raw)) return newState();
  const profiles: Profile[] = [];
  for (const p of Array.isArray(raw.profiles) ? raw.profiles : []) {
    if (!isRecord(p) || typeof p.id !== 'string' || !p.id || profiles.some((q) => q.id === p.id)) continue;
    if (profiles.length < MAX_PROFILES) profiles.push({ id: p.id, name: cleanName(p.name) || '—', look: cleanLook(p.look) });
  }
  const known = (id: unknown) => (typeof id === 'string' && profiles.some((p) => p.id === id) ? id : null);
  return { version: SCHEMA_VERSION, look: cleanLook(raw.look), profiles, activeId: known(raw.activeId), defaultId: known(raw.defaultId) };
}

/** `calm`: the system asks for less motion; a first start then comes without the moving light. */
export function loadState(store: Store, calm = false): PersonalizationState {
  let saved: string | null = null;
  try {
    saved = store.getItem(STORAGE_KEY);
    if (saved !== null) {
      const raw: unknown = JSON.parse(saved);
      if (!isRecord(raw)) throw new Error('not a state');
      const version = typeof raw.version === 'number' ? raw.version : SCHEMA_VERSION;
      // Saved by a newer app: what this one understands is used, the original is kept aside.
      if (version > SCHEMA_VERSION) store.setItem(RESCUE_KEY, saved);
      return start(cleanState(migrate(raw, version)));
    }
  } catch {
    try {
      if (saved !== null) store.setItem(RESCUE_KEY, saved);
    } catch {
      // Storage unavailable or full: nothing more can be saved from here.
    }
  }
  try {
    const keys = Object.fromEntries(LEGACY_KEYS.map((k) => [k, store.getItem(k)]));
    const state = cleanState(migrate(keys, 1));
    if (calm && keys[LEGACY_LIGHTING_KEY] === null) state.look = change(state.look, 'global', { 'viz.level': 'off' });
    return state;
  } catch {
    return newState();
  }
}

function start(state: PersonalizationState): PersonalizationState {
  const first = state.profiles.find((p) => p.id === state.defaultId);
  return first ? { ...state, look: first.look, activeId: first.id } : state;
}

/** False when the browser refused (storage full or blocked); the state in memory is still good. */
export function saveState(store: Store, state: PersonalizationState): boolean {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify({ ...state, version: SCHEMA_VERSION }));
    return true;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------------------------ profiles

const newId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

/** `name`, or `name 2`, `name 3`… when it is taken. */
export function freeName(profiles: readonly Profile[], wanted: string, except?: string): string {
  const base = cleanName(wanted) || 'Profile';
  const taken = new Set(profiles.filter((p) => p.id !== except).map((p) => p.name.toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) {
    const next = `${base.slice(0, MAX_NAME - 4)} ${n}`;
    if (!taken.has(next.toLowerCase())) return next;
  }
}

export function addProfile(state: PersonalizationState, name: string, look: Look): PersonalizationState {
  if (state.profiles.length >= MAX_PROFILES) return state;
  const profile = { id: newId(), name: freeName(state.profiles, name), look };
  return { ...state, profiles: [...state.profiles, profile], activeId: profile.id };
}

export function renameProfile(state: PersonalizationState, id: string, name: string): PersonalizationState {
  if (!cleanName(name)) return state;
  return { ...state, profiles: state.profiles.map((p) => (p.id === id ? { ...p, name: freeName(state.profiles, name, id) } : p)) };
}

export const updateProfile = (state: PersonalizationState, id: string, look: Look): PersonalizationState => ({
  ...state, profiles: state.profiles.map((p) => (p.id === id ? { ...p, look } : p)),
});

/** The look on screen stays; only the saved copy goes. */
export const deleteProfile = (state: PersonalizationState, id: string): PersonalizationState => ({
  ...state,
  profiles: state.profiles.filter((p) => p.id !== id),
  activeId: state.activeId === id ? null : state.activeId,
  defaultId: state.defaultId === id ? null : state.defaultId,
});

export const isModified = (state: PersonalizationState, look: Look): boolean => {
  const active = state.profiles.find((p) => p.id === state.activeId);
  return Boolean(active && !sameLook(active.look, look));
};

// ------------------------------------------------------------------------------- import, export

const FILE_KIND = 'wintheme-fullscreen-profile';
/** A look with every setting in every view is about 30 KB. */
const MAX_FILE = 200_000;

export function exportProfile(profile: Pick<Profile, 'name' | 'look'>): string {
  return JSON.stringify({ kind: FILE_KIND, version: SCHEMA_VERSION, name: profile.name, look: profile.look }, null, 2);
}

export type ImportResult =
  | { ok: true; name: string; look: Look; /** Settings that were unknown or had to be corrected. */ problems: string[] }
  | { ok: false; reason: 'too_big' | 'not_json' | 'not_profile' | 'newer' };

export function importProfile(text: string): ImportResult {
  if (text.length > MAX_FILE) return { ok: false, reason: 'too_big' };
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: 'not_json' };
  }
  if (!isRecord(raw) || raw.kind !== FILE_KIND || !isRecord(raw.look) || typeof raw.version !== 'number') {
    return { ok: false, reason: 'not_profile' };
  }
  if (raw.version > SCHEMA_VERSION) return { ok: false, reason: 'newer' };
  const problems: string[] = [];
  const look = cleanLook(raw.look, problems);
  return { ok: true, name: cleanName(raw.name) || 'Profile', look, problems: [...new Set(problems)] };
}
