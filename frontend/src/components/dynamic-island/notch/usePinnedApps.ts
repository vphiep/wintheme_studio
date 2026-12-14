import { useCallback, useEffect, useState } from 'react';
import type { ApplicationInfo } from '../../../types/liquidGlass';
import { mergeResolvedIconsIntoPinned } from './appIconDisplay.ts';

export type PinnedAppIconKey =
  | 'folder'
  | 'terminal'
  | 'notes'
  | 'calc'
  | 'activity'
  | 'settings'
  | 'browser'
  | 'code'
  | 'music'
  | 'chat'
  | 'game'
  | 'app';

export interface PinnedAppItem {
  id: string;
  label: string;
  target: string;
  iconKey: PinnedAppIconKey;
  accent: string;
  appId?: string;
  iconUri?: string;
}

const STORAGE_KEY = 'wintheme.notch.pinnedApps.v1';
const CHANGE_EVENT = 'wintheme:pinned-apps-changed';
const MAX_PINNED_APPS = 24;

export const DEFAULT_PINNED_APPS: PinnedAppItem[] = [
  { id: 'builtin-explorer', label: 'Explorer', target: 'explorer.exe', iconKey: 'folder', accent: '#38BDF8' },
  { id: 'builtin-terminal', label: 'Terminal', target: 'wt.exe', iconKey: 'terminal', accent: '#22D3EE' },
  { id: 'builtin-notepad', label: 'Notepad', target: 'notepad.exe', iconKey: 'notes', accent: '#A78BFA' },
  { id: 'builtin-calc', label: 'Calculator', target: 'calc.exe', iconKey: 'calc', accent: '#34D399' },
  { id: 'builtin-taskmgr', label: 'Task Mgr', target: 'taskmgr.exe', iconKey: 'activity', accent: '#F59E0B' },
  { id: 'builtin-settings', label: 'Settings', target: 'ms-settings:', iconKey: 'settings', accent: '#60A5FA' },
];

const PALETTE = ['#38BDF8', '#22D3EE', '#A78BFA', '#34D399', '#F59E0B', '#F472B6', '#60A5FA', '#FB7185'];

export function inferAppMeta(label: string, target: string): { iconKey: PinnedAppIconKey; accent: string } {
  const s = `${label} ${target}`.toLowerCase();
  if (/explorer|folder|files/.test(s)) return { iconKey: 'folder', accent: '#38BDF8' };
  if (/terminal|wt\.exe|cmd|powershell|bash|wezterm|alacritty/.test(s)) return { iconKey: 'terminal', accent: '#22D3EE' };
  if (/code|vscode|cursor|windsurf|studio|intellij|idea|pycharm|sublime|zed/.test(s)) return { iconKey: 'code', accent: '#60A5FA' };
  if (/chrome|edge|firefox|brave|arc|opera|browser/.test(s)) return { iconKey: 'browser', accent: '#38BDF8' };
  if (/spotify|music|vlc|foobar|itunes|tidal/.test(s)) return { iconKey: 'music', accent: '#34D399' };
  if (/discord|slack|telegram|teams|zalo|messenger|whatsapp/.test(s)) return { iconKey: 'chat', accent: '#A78BFA' };
  if (/steam|epic|game|riot|xbox|battle\.net/.test(s)) return { iconKey: 'game', accent: '#FB7185' };
  if (/notepad|obsidian|notion|word|onenote/.test(s)) return { iconKey: 'notes', accent: '#A78BFA' };
  if (/calc/.test(s)) return { iconKey: 'calc', accent: '#34D399' };
  if (/taskmgr|monitor/.test(s)) return { iconKey: 'activity', accent: '#F59E0B' };
  if (/setting|control/.test(s)) return { iconKey: 'settings', accent: '#60A5FA' };

  let hash = 0;
  for (let i = 0; i < label.length; i++) hash = (hash * 31 + label.charCodeAt(i)) | 0;
  return { iconKey: 'app', accent: PALETTE[Math.abs(hash) % PALETTE.length] };
}

export function cleanAppLabelFromPath(target: string): string {
  const trimmed = target.trim().replace(/^["']|["']$/g, '');
  if (!trimmed) return 'App';
  if (trimmed.startsWith('ms-settings:')) return 'Settings';
  const base = trimmed.split(/[\\/]/).filter(Boolean).pop() ?? trimmed;
  return base.replace(/\.(lnk|exe)$/i, '') || base;
}

function readApps(): PinnedAppItem[] {
  if (typeof window === 'undefined') return DEFAULT_PINNED_APPS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_PINNED_APPS;
    const parsed = JSON.parse(raw) as PinnedAppItem[];
    if (!Array.isArray(parsed)) return DEFAULT_PINNED_APPS;
    return parsed.filter((i) => typeof i?.target === 'string' && typeof i?.label === 'string');
  } catch {
    return DEFAULT_PINNED_APPS;
  }
}

function writeApps(items: PinnedAppItem[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(items));
    window.dispatchEvent(new Event(CHANGE_EVENT));
  } catch {
    // ignore storage quota errors
  }
}

/** Pinned quick-launch application shortcuts stored locally (Taskbar-style inside the Notch). */
export function usePinnedApps() {
  const [apps, setApps] = useState<PinnedAppItem[]>(readApps);

  useEffect(() => {
    const sync = () => setApps(readApps());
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

  const pinApp = useCallback(
    (target: string, label?: string, meta?: { appId?: string; iconUri?: string }) => {
      const cleanTarget = target.trim().replace(/^["']|["']$/g, '');
      if (!cleanTarget) return;
      const cleanLabel = (label?.trim() || cleanAppLabelFromPath(cleanTarget)).slice(0, 32);
      const current = readApps();
      if (current.some((a) => a.target.toLowerCase() === cleanTarget.toLowerCase())) return;
      const { iconKey, accent } = inferAppMeta(cleanLabel, cleanTarget);
      const next: PinnedAppItem = {
        id: `app-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        label: cleanLabel,
        target: cleanTarget,
        iconKey,
        accent,
        appId: meta?.appId,
        iconUri: meta?.iconUri,
      };
      writeApps([...current, next].slice(0, MAX_PINNED_APPS));
    },
    [],
  );

  const updateAppIcons = useCallback((resolved: readonly ApplicationInfo[]) => {
    const current = readApps();
    const { items, changed } = mergeResolvedIconsIntoPinned(current, resolved);
    if (changed) {
      writeApps(items);
    }
  }, []);

  const unpinApp = useCallback((id: string) => {
    writeApps(readApps().filter((a) => a.id !== id));
  }, []);

  const resetApps = useCallback(() => {
    writeApps(DEFAULT_PINNED_APPS);
  }, []);

  return { apps, pinApp, unpinApp, resetApps, updateAppIcons };
}
