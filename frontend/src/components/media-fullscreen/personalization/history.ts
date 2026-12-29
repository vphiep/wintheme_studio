import { sameLook, type Look } from './schema.ts';

/**
 * The look being edited, with its undo and redo steps. Values that follow each other quickly
 * under the same `key` (a slider on its way) are one step.
 */
export interface Draft {
  past: readonly Look[];
  now: Look;
  future: readonly Look[];
  key: string | null;
  at: number;
}

export const MAX_STEPS = 100;
const SAME_GESTURE_MS = 700;

export const startDraft = (look: Look): Draft => ({ past: [], now: look, future: [], key: null, at: 0 });

export function edit(draft: Draft, next: Look, key: string | null, time: number): Draft {
  if (sameLook(draft.now, next)) return draft;
  const goesOn = key !== null && key === draft.key && time - draft.at < SAME_GESTURE_MS && draft.past.length > 0;
  return {
    past: goesOn ? draft.past : [...draft.past, draft.now].slice(-MAX_STEPS),
    now: next,
    future: [],
    key,
    at: time,
  };
}

export function undo(draft: Draft): Draft {
  if (!draft.past.length) return draft;
  return { past: draft.past.slice(0, -1), now: draft.past[draft.past.length - 1], future: [draft.now, ...draft.future], key: null, at: 0 };
}

export function redo(draft: Draft): Draft {
  if (!draft.future.length) return draft;
  return { past: [...draft.past, draft.now], now: draft.future[0], future: draft.future.slice(1), key: null, at: 0 };
}
