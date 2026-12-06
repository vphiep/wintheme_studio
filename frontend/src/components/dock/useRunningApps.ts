import { useEffect, useState } from 'react';
import { tauriClient } from '../../services/tauriClient';
import type { DockShortcutItem } from '../../types/liquidGlass';

const POLL_MS = 4000;

/** Launch targets whose running process has a different executable name. */
const PROCESS_ALIASES: Record<string, string[]> = {
  'wt.exe': ['windowsterminal.exe'],
  'ms-settings:': ['systemsettings.exe'],
  'notepad.exe': ['notepad.exe'],
  'calc.exe': ['calculatorapp.exe', 'calculator.exe'],
  'mspaint.exe': ['mspaint.exe'],
  'microsoft.windows.camera:': ['windowscamera.exe'],
  'spotify:': ['spotify.exe'],
};

/** Process names a dock target corresponds to (lower-case). */
export function processNamesForTarget(target: string): string[] {
  const t = target.trim().toLowerCase().replace(/^"|"$/g, '');
  if (PROCESS_ALIASES[t]) return PROCESS_ALIASES[t];
  const base = t.split(/[\/]/).pop() ?? t;
  if (PROCESS_ALIASES[base]) return PROCESS_ALIASES[base];
  return base.endsWith('.exe') ? [base] : [];
}

/** Real "running" indicators: polls the Windows process list while the page is visible. */
export function useRunningApps(shortcuts: DockShortcutItem[]): Record<string, boolean> {
  const [running, setRunning] = useState<Record<string, boolean>>({});
  const signature = shortcuts.map((s) => `${s.id}=${s.target}`).join('|');

  useEffect(() => {
    let cancelled = false;
    let timer: number | null = null;
    const poll = () => {
      timer = null;
      if (document.hidden) return;
      tauriClient
        .getRunningProcesses()
        .then((names) => {
          if (cancelled) return;
          const set = new Set(names);
          const next: Record<string, boolean> = {};
          for (const s of shortcuts) {
            next[s.id] = processNamesForTarget(s.target).some((n) => set.has(n));
          }
          setRunning(next);
        })
        .catch(() => undefined)
        .finally(() => {
          if (!cancelled && !document.hidden) timer = window.setTimeout(poll, POLL_MS);
        });
    };
    const onVisibility = () => {
      if (!document.hidden && timer === null) poll();
    };
    poll();
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibility);
      if (timer !== null) window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signature]);

  return running;
}
