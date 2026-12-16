import { useCallback, useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isTauriRuntime, tauriClient } from '../../../services/tauriClient';
import {
  captureClipboardNow,
  stopwatchElapsedMs,
  timerRemainingMs,
  useClipboardHistory,
  useNotchTimers,
  useSleepSchedule,
  type ClipboardHistoryItem as StoredClipboardItem,
  type SleepSchedule,
} from './notchStores';
import {
  classifyClipboardText,
  computeSleepDurationMinutes,
  formatMinutesAsClock,
  formatStopwatchMs,
  formatTimerMs,
  type ClipboardCategory,
} from './notchUtilsMath';

export {
  classifyClipboardText,
  computeSleepDurationMinutes,
  formatMinutesAsClock,
  formatStopwatchMs,
  formatTimerMs,
  type ClipboardCategory,
  type SleepSchedule,
};

export interface ClipboardHistoryItem extends StoredClipboardItem {
  timestampLabel: string;
}

const WORLD_CITY_KEY = 'wintheme.notch.worldCity.v1';

function relativeLabel(createdAt: number, now: number): string {
  const sec = Math.max(0, Math.round((now - createdAt) / 1000));
  if (sec < 45) return 'now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min}m`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h}h`;
  return `${Math.round(h / 24)}d`;
}

/** Re-render every `ms` while `active` (live timer / stopwatch digits). */
function useTicker(active: boolean, ms: number) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active) return;
    const id = window.setInterval(() => setTick((n) => n + 1), ms);
    return () => window.clearInterval(id);
  }, [active, ms]);
}

export const WORLD_TIMEZONES = [
  { label: 'Tokyo', timeZone: 'Asia/Tokyo' },
  { label: 'London', timeZone: 'Europe/London' },
  { label: 'New York', timeZone: 'America/New_York' },
  { label: 'Ho Chi Minh', timeZone: 'Asia/Ho_Chi_Minh' },
] as const;

export function playPleasantChime(freq = 660) {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const notes = [freq, freq * 1.25, freq * 1.5];
    notes.forEach((f, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = f;
      const startAt = ctx.currentTime + idx * 0.09;
      gain.gain.setValueAtTime(0.001, startAt);
      gain.gain.exponentialRampToValueAtTime(0.14, startAt + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(startAt);
      osc.stop(startAt + 0.36);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 900);
  } catch {
    // Ignore autoplay restriction
  }
}

/**
 * View-facing facade over the long-lived notch stores (timer, stopwatch, sleep, clipboard)
 * plus the real full-screen "flashlight" window.
 */
export function useNotchUtilities() {
  const { sleep, setSleep } = useSleepSchedule();
  const timers = useNotchTimers();
  const timerRunning = timers.endsAt !== null;
  const stopwatchRunning = timers.stopwatchStartedAt !== null;
  useTicker(timerRunning, 250);
  useTicker(stopwatchRunning, 50);
  const now = Date.now();

  // Flashlight = real full-screen warm-white window managed by the backend.
  const [flashlightOn, setFlashlightState] = useState(false);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const pending = listen<boolean>('screen-light:changed', (ev) => setFlashlightState(Boolean(ev.payload)));
    return () => void pending.then((fn) => fn()).catch(() => undefined);
  }, []);
  const setFlashlightOn = useCallback((next: boolean | ((prev: boolean) => boolean)) => {
    setFlashlightState((prev) => {
      const value = typeof next === 'function' ? next(prev) : next;
      void tauriClient.setScreenLight(value).catch(() => undefined);
      return value;
    });
  }, []);

  // World clock city
  const [worldCityIdx, setWorldCityIdx] = useState<number>(() => {
    const n = Number(window.localStorage.getItem(WORLD_CITY_KEY) ?? '0');
    return Number.isFinite(n) ? n % WORLD_TIMEZONES.length : 0;
  });
  const cycleWorldCity = () => {
    setWorldCityIdx((i) => {
      const next = (i + 1) % WORLD_TIMEZONES.length;
      window.localStorage.setItem(WORLD_CITY_KEY, String(next));
      return next;
    });
  };

  // Clipboard history (auto-captured by the backend watcher)
  const storedItems = useClipboardHistory((s) => s.items);
  const clearClipboard = useClipboardHistory((s) => s.clear);
  const clipboardItems: ClipboardHistoryItem[] = storedItems.map((item) => ({
    ...item,
    timestampLabel: relativeLabel(item.createdAt, now),
  }));
  const syncSystemClipboard = useCallback(() => captureClipboardNow(), []);
  const copyItemBack = useCallback(async (item: ClipboardHistoryItem) => {
    if (item.category === 'image' && (item.imagePath || item.imageDataUrl)) {
      await tauriClient.writeClipboardImage(item.imagePath, item.imageDataUrl).catch(() => undefined);
      return;
    }
    await tauriClient.writeClipboardText(item.content).catch(() => undefined);
  }, []);

  return {
    sleep,
    setSleep,
    timerPresetMin: timers.presetMin,
    timerRemainingMs: timerRemainingMs(timers, now),
    timerRunning,
    stepTimerPreset: timers.stepPreset,
    toggleTimer: timers.toggleTimer,
    resetTimer: timers.resetTimer,
    pomodoro: timers.pomodoro,
    startPomodoro: timers.startPomodoro,
    stopwatchMs: stopwatchElapsedMs(timers, now),
    stopwatchRunning,
    toggleStopwatch: timers.toggleStopwatch,
    resetStopwatch: timers.resetStopwatch,
    flashlightOn,
    setFlashlightOn,
    worldCity: WORLD_TIMEZONES[worldCityIdx],
    cycleWorldCity,
    clipboardItems,
    syncSystemClipboard,
    copyItemBack,
    clearClipboard,
  };
}
