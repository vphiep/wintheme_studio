import { useEffect, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../../../services/tauriClient';
import type { IslandHudEvent } from '../../../types/liquidGlass';
import { enqueueStatusToast, hudVisibleMs } from './islandHudQueue';

export interface ActiveIslandHud extends IslandHudEvent {
  seq: number;
}

/**
 * Latest island HUD, auto-hidden: volume / brightness levels (when `levelsEnabled`) and system
 * status toasts (gated by the backend's `system_alerts_enabled`). Level changes show at once;
 * status toasts queue so "Welcome back" is not overwritten by the Wi-Fi reconnect a second later.
 */
export function useIslandHud(levelsEnabled = true): ActiveIslandHud | null {
  const [hud, setHud] = useState<ActiveIslandHud | null>(null);
  const levelsRef = useRef(levelsEnabled);
  levelsRef.current = levelsEnabled;

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cancelled = false;
    let seq = 0;
    let timer: number | undefined;
    let current: IslandHudEvent | null = null;
    let queue: IslandHudEvent[] = [];

    const show = (next: IslandHudEvent | null) => {
      if (cancelled) return;
      window.clearTimeout(timer);
      current = next;
      if (!next) {
        setHud(null);
        return;
      }
      seq += 1;
      setHud({ ...next, seq });
      timer = window.setTimeout(() => show(queue.shift() ?? null), hudVisibleMs(next));
    };

    const pending = listen<IslandHudEvent>('island:hud', (ev) => {
      if (cancelled) return;
      const next = ev.payload;
      if (next.kind !== 'status') {
        if (levelsRef.current) show(next);
        return;
      }
      if (current) queue = enqueueStatusToast(queue, next);
      else show(next);
    });
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      queue = [];
      current = null;
      void pending.then((fn) => fn()).catch(() => undefined);
    };
  }, []);

  return hud;
}
