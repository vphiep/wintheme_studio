import { useCallback, useEffect, useState } from 'react';

export interface ShelfItem {
  path: string;
  name: string;
  ext: string;
  addedAt: number;
}

const STORAGE_KEY = 'wintheme.shelf.v1';
const MAX_ITEMS = 24;
const CHANGE_EVENT = 'wintheme:shelf-changed';

function readShelf(): ShelfItem[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as ShelfItem[]) : [];
    return Array.isArray(parsed) ? parsed.filter((i) => typeof i?.path === 'string') : [];
  } catch {
    return [];
  }
}

function writeShelf(items: ShelfItem[]) {
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function toItem(path: string): ShelfItem {
  const name = path.split(/[\\/]/).filter(Boolean).pop() ?? path;
  const dot = name.lastIndexOf('.');
  return {
    path,
    name,
    ext: dot > 0 ? name.slice(dot + 1).toLowerCase() : '',
    addedAt: Date.now(),
  };
}

/** NotchNook-style file shelf: paths dropped on the island, kept locally until removed. */
export function useFileShelf() {
  const [items, setItems] = useState<ShelfItem[]>(readShelf);

  useEffect(() => {
    const sync = () => setItems(readShelf());
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === STORAGE_KEY) sync();
    };
    window.addEventListener(CHANGE_EVENT, sync);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener(CHANGE_EVENT, sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  const add = useCallback((paths: string[]) => {
    const current = readShelf();
    const fresh = paths.filter((p) => !current.some((i) => i.path === p)).map(toItem);
    writeShelf([...fresh, ...current].slice(0, MAX_ITEMS));
  }, []);

  const remove = useCallback((path: string) => {
    writeShelf(readShelf().filter((i) => i.path !== path));
  }, []);

  const clear = useCallback(() => writeShelf([]), []);

  return { items, add, remove, clear };
}
