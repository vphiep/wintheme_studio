import { useCallback, useEffect, useState } from 'react';

export interface ShelfItem {
  path: string;
  name: string;
  ext: string;
  addedAt: number;
}

export type IslandDropTarget = 'none' | 'shelf' | 'queue' | 'apps';

export interface IslandDropResolution {
  target: IslandDropTarget;
  paths: string[];
}

export const SHELF_STORAGE_KEY = 'wintheme.shelf.v1';
export const SHELF_MAX_ITEMS = 24;
const CHANGE_EVENT = 'wintheme:shelf-changed';

const WINDOWS_DRIVE_ABS_RE = /^[A-Za-z]:[\\/]/;
const WINDOWS_UNC_OR_EXTENDED_RE = /^\\\\(?:\?\\)?[^\\/]+\\[^\\/]+/;
const APP_SHORTCUT_RE = /\.(exe|lnk)$/i;

/** Normalizes whitespace and redundant trailing directory separators while preserving drive roots. */
export function normalizeShelfPath(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^[A-Za-z]:[\\/]+$/.test(trimmed)) {
    return `${trimmed[0]}:\\`;
  }
  return trimmed.replace(/[\\/]+$/, '');
}

/** Validates that a dropped path is an absolute local/UNC file-system path (matches Rust open_shelf_item). */
export function isValidShelfPath(raw: string): boolean {
  const normalized = normalizeShelfPath(raw);
  if (!normalized || /[\0\r\n]/.test(normalized)) return false;
  return (
    WINDOWS_DRIVE_ABS_RE.test(normalized) ||
    WINDOWS_UNC_OR_EXTENDED_RE.test(normalized) ||
    normalized.startsWith('/')
  );
}

/** Canonical case-insensitive deduplication key for Windows file paths. */
export function shelfPathKey(path: string): string {
  return normalizeShelfPath(path).replace(/\//g, '\\').toLowerCase();
}

function toItem(path: string, now: number): ShelfItem {
  const normalized = normalizeShelfPath(path);
  const name = normalized.split(/[\\/]/).filter(Boolean).pop() ?? normalized;
  const dot = name.lastIndexOf('.');
  return {
    path: normalized,
    name,
    ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
    addedAt: now,
  };
}

/**
 * Validates, deduplicates (both within `incomingPaths` and against `current`), and prepends
 * new items while capping the shelf at `SHELF_MAX_ITEMS`.
 */
export function mergeShelfItems(
  current: ShelfItem[],
  incomingPaths: readonly string[],
  now = Date.now(),
): { items: ShelfItem[]; added: ShelfItem[] } {
  const seen = new Set(current.map((item) => shelfPathKey(item.path)));
  const added: ShelfItem[] = [];
  for (const raw of incomingPaths) {
    if (typeof raw !== 'string' || !isValidShelfPath(raw)) continue;
    const normalized = normalizeShelfPath(raw);
    const key = shelfPathKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    added.push(toItem(normalized, now));
  }
  if (added.length === 0) {
    return { items: current, added };
  }
  return {
    items: [...added, ...current].slice(0, SHELF_MAX_ITEMS),
    added,
  };
}

/**
 * Resolves where a native OS file drop on the Dynamic Island should be routed without ever
 * silently discarding valid files in mixed drops.
 */
export function resolveIslandDropAction(
  incomingPaths: readonly string[],
  activeHubTab: string,
  isAudioPath: (path: string) => boolean,
): IslandDropResolution {
  const seen = new Set<string>();
  const validPaths: string[] = [];
  for (const raw of incomingPaths) {
    if (typeof raw !== 'string' || !isValidShelfPath(raw)) continue;
    const normalized = normalizeShelfPath(raw);
    const key = shelfPathKey(normalized);
    if (seen.has(key)) continue;
    seen.add(key);
    validPaths.push(normalized);
  }
  if (validPaths.length === 0) {
    return { target: 'none', paths: [] };
  }
  const allAudio = validPaths.every((p) => isAudioPath(p));
  if (allAudio && activeHubTab !== 'shelf') {
    return { target: 'queue', paths: validPaths };
  }
  const allApps = validPaths.every((p) => APP_SHORTCUT_RE.test(p));
  if (activeHubTab === 'apps' && allApps) {
    return { target: 'apps', paths: validPaths };
  }
  return { target: 'shelf', paths: validPaths };
}

export type NativeDragDropPayload =
  | { type: 'enter'; paths: string[] }
  | { type: 'over' }
  | { type: 'drop'; paths: string[] }
  | { type: 'leave' };

export interface IslandDragDropSubscriptionOptions {
  subscribe: (
    handler: (event: { payload: NativeDragDropPayload }) => void,
  ) => Promise<() => void>;
  onDragActiveChange: (active: boolean) => void;
  onDropPaths: (paths: string[]) => void;
}

/**
 * Manages a native Tauri drag-drop listener with unmount safety (including teardown before
 * the async `onDragDropEvent` promise resolves) and guaranteed drag-over state cleanup.
 */
export function attachIslandDragDropListener(
  options: IslandDragDropSubscriptionOptions,
): () => void {
  let disposed = false;
  let unlisten: (() => void) | null = null;
  let enterValid = false;

  const setActive = (active: boolean) => {
    options.onDragActiveChange(active);
  };

  void options
    .subscribe((ev) => {
      if (disposed) return;
      const payload = ev.payload;
      if (payload.type === 'enter') {
        enterValid = Array.isArray(payload.paths) && payload.paths.some(isValidShelfPath);
        setActive(enterValid);
      } else if (payload.type === 'over') {
        if (enterValid) {
          setActive(true);
        }
      } else if (payload.type === 'leave') {
        enterValid = false;
        setActive(false);
      } else if (payload.type === 'drop') {
        enterValid = false;
        setActive(false);
        if (Array.isArray(payload.paths) && payload.paths.length > 0) {
          options.onDropPaths(payload.paths);
        }
      }
    })
    .then((fn) => {
      if (disposed) {
        fn();
      } else {
        unlisten = fn;
      }
    })
    .catch(() => undefined);

  return () => {
    if (disposed) return;
    disposed = true;
    if (enterValid) {
      enterValid = false;
      setActive(false);
    }
    if (unlisten) {
      const fn = unlisten;
      unlisten = null;
      fn();
    }
  };
}

export function readShelfItems(): ShelfItem[] {
  try {
    const raw = window.localStorage.getItem(SHELF_STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as ShelfItem[]) : [];
    return Array.isArray(parsed)
      ? parsed.filter((i) => typeof i?.path === 'string' && isValidShelfPath(i.path))
      : [];
  } catch {
    return [];
  }
}

export function writeShelfItems(items: ShelfItem[]) {
  window.localStorage.setItem(SHELF_STORAGE_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** NotchNook-style file shelf: paths dropped on the island, kept locally until removed. */
export function useFileShelf() {
  const [items, setItems] = useState<ShelfItem[]>(readShelfItems);

  useEffect(() => {
    const sync = () => setItems(readShelfItems());
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === SHELF_STORAGE_KEY) sync();
    };
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const add = useCallback((paths: string[]) => {
    const current = readShelfItems();
    const { items: next, added } = mergeShelfItems(current, paths);
    if (added.length > 0) {
      writeShelfItems(next);
    }
  }, []);

  const remove = useCallback((path: string) => {
    const targetKey = shelfPathKey(path);
    writeShelfItems(readShelfItems().filter((i) => shelfPathKey(i.path) !== targetKey));
  }, []);

  const clear = useCallback(() => writeShelfItems([]), []);

  return { items, add, remove, clear };
}
