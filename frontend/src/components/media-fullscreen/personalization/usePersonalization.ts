import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FullscreenView } from '../fullscreenViews';
import { edit, redo, startDraft, undo, type Draft } from './history';
import { change, quickScope, sameLook, type ConfigPatch, type Look, type SettingId } from './schema';
import {
  addProfile,
  deleteProfile,
  importProfile,
  loadState,
  renameProfile,
  saveState,
  updateProfile,
  type ImportResult,
  type PersonalizationState,
} from './storage';

/** A slider in the quick settings is written once it rests, not while it moves. */
const SAVE_AFTER_MS = 350;

/** What the Studio works on: a copy of the look that only becomes the player's when applied. */
export interface Session {
  draft: Draft;
  /** The profile the draft was opened from or saved to. */
  profileId: string | null;
}

export interface Personalization {
  /** What is saved. */
  state: PersonalizationState;
  /** What is on the screen: the draft while the Studio is open, the saved look otherwise. */
  look: Look;
  session: Session | null;
  /** The draft differs from what the player uses. */
  dirty: boolean;
  /** Showing the saved look for a moment, to compare. */
  comparing: boolean;
  saveFailed: boolean;
  compare: (on: boolean) => void;
  open: () => void;
  close: () => void;
  /** `key` joins the steps of one gesture into one undo step. */
  edit: (next: Look | ((now: Look) => Look), key?: string) => void;
  undo: () => void;
  redo: () => void;
  discard: () => void;
  apply: () => void;
  openProfile: (id: string) => void;
  saveAs: (name: string) => void;
  /** Applies the draft and stores it in the profile it belongs to. */
  saveProfile: () => void;
  rename: (id: string, name: string) => void;
  duplicate: (id: string, name: string) => void;
  remove: (id: string) => void;
  setDefault: (id: string | null) => void;
  importText: (text: string) => ImportResult;
  /** A change made in the player itself, applied right away. */
  quick: (patch: ConfigPatch, view: FullscreenView) => void;
}

export function usePersonalization(calm: boolean): Personalization {
  const [state, setState] = useState(() => loadState(window.localStorage, calm));
  const [session, setSession] = useState<Session | null>(null);
  const [comparing, setComparing] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const latest = useRef(state);
  const timer = useRef<number | null>(null);

  const flush = useCallback(() => {
    if (timer.current === null) return;
    window.clearTimeout(timer.current);
    timer.current = null;
    setSaveFailed(!saveState(window.localStorage, latest.current));
  }, []);
  const commit = useCallback(
    (next: PersonalizationState, soon = false) => {
      if (next === latest.current) return;
      latest.current = next;
      setState(next);
      if (timer.current !== null) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(flush, SAVE_AFTER_MS);
      if (!soon) flush();
    },
    [flush]
  );
  // The window is destroyed when the player closes: nothing may still be waiting then.
  useEffect(() => {
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  const actions = useMemo(() => {
    const withDraft = (f: (d: Draft) => Draft) => setSession((s) => (s ? { ...s, draft: f(s.draft) } : s));
    return {
      compare: setComparing,
      open: () => setSession({ draft: startDraft(latest.current.look), profileId: latest.current.activeId }),
      close: () => {
        setSession(null);
        setComparing(false);
      },
      edit: (next: Look | ((now: Look) => Look), key?: string) =>
        withDraft((d) => edit(d, typeof next === 'function' ? next(d.now) : next, key ?? null, performance.now())),
      undo: () => withDraft(undo),
      redo: () => withDraft(redo),
      discard: () =>
        setSession((s) => s && { draft: edit(s.draft, latest.current.look, null, performance.now()), profileId: latest.current.activeId }),
      rename: (id: string, name: string) => commit(renameProfile(latest.current, id, name)),
      duplicate: (id: string, name: string) => {
        const from = latest.current.profiles.find((p) => p.id === id);
        if (from) commit({ ...addProfile(latest.current, name, from.look), activeId: latest.current.activeId });
      },
      remove: (id: string) => {
        commit(deleteProfile(latest.current, id));
        setSession((s) => (s?.profileId === id ? { ...s, profileId: null } : s));
      },
      setDefault: (id: string | null) => commit({ ...latest.current, defaultId: id }),
      openProfile: (id: string) => {
        const profile = latest.current.profiles.find((p) => p.id === id);
        if (profile) setSession((s) => s && { draft: edit(s.draft, profile.look, null, performance.now()), profileId: id });
      },
      importText: (text: string): ImportResult => {
        const result = importProfile(text);
        if (!result.ok) return result;
        const next = addProfile(latest.current, result.name, result.look);
        // Listed right away, shown in the preview, and not applied before the user says so.
        commit({ ...next, activeId: latest.current.activeId });
        if (next !== latest.current) {
          setSession((s) => s && { draft: edit(s.draft, result.look, null, performance.now()), profileId: next.activeId });
        }
        return result;
      },
      quick: (patch: ConfigPatch, view: FullscreenView) => {
        let { look } = latest.current;
        for (const id of Object.keys(patch) as SettingId[]) look = change(look, quickScope(look, view, id), { [id]: patch[id] });
        commit({ ...latest.current, look }, true);
      },
    };
  }, [commit]);

  const apply = useCallback(() => {
    if (session) commit({ ...latest.current, look: session.draft.now, activeId: session.profileId });
  }, [session, commit]);
  const saveAs = useCallback(
    (name: string) => {
      if (!session) return;
      const { now } = session.draft;
      const next = addProfile({ ...latest.current, look: now }, name, now);
      commit(next);
      setSession((s) => s && { ...s, profileId: next.activeId });
    },
    [session, commit]
  );
  const saveProfile = useCallback(() => {
    if (!session?.profileId) return;
    const { now } = session.draft;
    commit(updateProfile({ ...latest.current, look: now, activeId: session.profileId }, session.profileId, now));
  }, [session, commit]);

  const look = session && !comparing ? session.draft.now : state.look;
  return {
    state,
    look,
    session,
    comparing,
    saveFailed,
    dirty: Boolean(session && (!sameLook(session.draft.now, state.look) || session.profileId !== state.activeId)),
    apply,
    saveAs,
    saveProfile,
    ...actions,
  };
}

