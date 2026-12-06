import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime } from '../../../services/tauriClient';
import type { IslandHudEvent } from '../../../types/liquidGlass';

export interface ActiveIslandHud extends IslandHudEvent {
  seq: number;
}

const HUD_VISIBLE_MS = 1600;

/** Latest volume / brightness change raised by the backend OSD watcher, auto-hidden. */
export function useIslandHud(enabled = true): ActiveIslandHud | null {
  const [hud, setHud] = useState<ActiveIslandHud | null>(null);

  useEffect(() => {
    if (!enabled || !isTauriRuntime()) return;
    let seq = 0;
    let timer: number | undefined;
    const pending = listen<IslandHudEvent>('island:hud', (ev) => {
      seq += 1;
      setHud({ ...ev.payload, seq });
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setHud(null), HUD_VISIBLE_MS);
    });
    return () => {
      window.clearTimeout(timer);
      void pending.then((fn) => fn()).catch(() => undefined);
    };
  }, [enabled]);

  return hud;
}
