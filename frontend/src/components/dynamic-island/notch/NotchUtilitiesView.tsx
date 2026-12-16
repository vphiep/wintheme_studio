import { useEffect, useRef, useState } from 'react';
import {
  AlarmClock,
  BatteryCharging,
  Brain,
  Camera,
  ChevronLeft,
  Crop,
  Flashlight,
  Lock,
  Minus,
  Monitor,
  Moon,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Timer as TimerIcon,
  X,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { formatIpcError, tauriClient } from '../../../services/tauriClient';
import { captureClipboardNow } from './notchStores';
import { POMODORO_ROUNDS } from './pomodoro';
import type { DynamicIslandState } from '../../../types/liquidGlass';
import type { NotchHubPage } from './NotchIconNavBar';
import {
  computeSleepDurationMinutes,
  formatMinutesAsClock,
  formatStopwatchMs,
  formatTimerMs,
  useNotchUtilities,
} from './useNotchUtilities';

export type UtilitiesSubMode = 'hub' | 'sleep' | 'stopwatch';

interface NotchUtilitiesViewProps {
  state: DynamicIslandState;
  clockText: string;
  accentHex: string;
  activePage: NotchHubPage;
  initialSubMode?: UtilitiesSubMode;
  onSelectPage: (page: NotchHubPage) => void;
  onOpenQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity: () => void;
}

/**
 * Combines Image 1 (Clock, Alarm, Battery, Countdown Timer, Stopwatch, Flashlight, Screenshot, Camera, Lock),
 * Image 2 (Circular Sleep / Wake Alarm Dial), and Image 3 (Live Centisecond Stopwatch).
 */
export function NotchUtilitiesView({
  state,
  clockText,
  initialSubMode = 'hub',
  onActivity,
}: NotchUtilitiesViewProps) {
  const { locale, t } = useI18n();
  const [subMode, setSubMode] = useState<UtilitiesSubMode>(initialSubMode);
  const [capturingScreenshot, setCapturingScreenshot] = useState(false);
  const [screenshotFeedback, setScreenshotFeedback] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current !== null) {
        window.clearTimeout(feedbackTimerRef.current);
      }
    };
  }, []);

  const showScreenshotStatus = (tone: 'ok' | 'error', text: string) => {
    setScreenshotFeedback({ tone, text });
    if (feedbackTimerRef.current !== null) {
      window.clearTimeout(feedbackTimerRef.current);
    }
    feedbackTimerRef.current = window.setTimeout(() => {
      setScreenshotFeedback(null);
      feedbackTimerRef.current = null;
    }, 3600);
  };

  const handleScreenshot = (mode: 'snip' | 'screen') => {
    onActivity();
    if (capturingScreenshot) return;
    setCapturingScreenshot(true);
    void tauriClient
      .triggerScreenshot(mode)
      .then((res) => {
        if (res.method === 'capture') {
          const dims =
            res.width && res.height ? `${res.width}×${res.height}` : 'PNG';
          showScreenshotStatus(
            'ok',
            res.copied_to_clipboard
              ? t('dynamic-island:utilities.screenshotCaptured', { dims })
              : t('dynamic-island:utilities.screenshotSavedOnly', { dims })
          );
          if (res.copied_to_clipboard) {
            void captureClipboardNow();
          }
        } else {
          showScreenshotStatus('ok', t('dynamic-island:utilities.screenshotSnipOpened'));
        }
      })
      .catch((err: unknown) => {
        showScreenshotStatus(
          'error',
          t('dynamic-island:utilities.screenshotFailed', { error: formatIpcError(err) })
        );
      })
      .finally(() => {
        setCapturingScreenshot(false);
      });
  };

  const utils = useNotchUtilities();

  const today = new Date();
  const fullDateLabel = new Intl.DateTimeFormat(locale, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  }).format(today);

  const sleepMins = computeSleepDurationMinutes(
    utils.sleep.bedtimeMinutes,
    utils.sleep.wakeMinutes
  );
  const sleepHours = Math.floor(sleepMins / 60);
  const sleepRemMins = sleepMins % 60;

  // Time until wake alarm from real local clock
  const nowMinutes = today.getHours() * 60 + today.getMinutes();
  let untilWake = utils.sleep.wakeMinutes - nowMinutes;
  if (untilWake <= 0) untilWake += 1440;
  const untilH = Math.floor(untilWake / 60);
  const untilM = untilWake % 60;

  // =========================================================================
  // IMAGE 2: SLEEP / BEDTIME ALARM DIAL
  // =========================================================================
  if (subMode === 'sleep') {
    const startAngle = ((utils.sleep.bedtimeMinutes % 720) / 720) * 360 - 90;
    const sweepAngle = Math.min(340, Math.max(40, (sleepMins / 720) * 360));
    const endAngle = startAngle + sweepAngle;

    const polar = (deg: number, r = 36) => {
      const rad = (deg * Math.PI) / 180;
      return { x: 50 + r * Math.cos(rad), y: 50 + r * Math.sin(rad) };
    };
    const pStart = polar(startAngle);
    const pEnd = polar(endAngle);
    const largeArc = sweepAngle > 180 ? 1 : 0;
    const arcD = `M ${pStart.x.toFixed(1)} ${pStart.y.toFixed(1)} A 36 36 0 ${largeArc} 1 ${pEnd.x.toFixed(1)} ${pEnd.y.toFixed(1)}`;

    return (
      <div
        className="flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
        onClick={(e) => {
          e.stopPropagation();
          onActivity();
        }}
      >
        

        <div className="flex flex-1 items-center gap-4 py-1">
          {/* Interactive Sleep Clock Arc Dial */}
          <div className="relative flex h-[112px] w-[112px] shrink-0 items-center justify-center">
            <svg viewBox="0 0 100 100" className="h-full w-full">
              <defs>
                <linearGradient id="sleepArcGrad" x1="0%" y1="0%" x2="100%" y2="0%">
                  <stop offset="0%" stopColor="#818CF8" />
                  <stop offset="100%" stopColor="#F59E0B" />
                </linearGradient>
              </defs>
              <circle
                cx="50"
                cy="50"
                r="36"
                fill="var(--glass-surface-subtle)"
                stroke="var(--glass-border-subtle)"
                strokeWidth="10"
              />
              {/* Subtle clock ticks */}
              {Array.from({ length: 12 }).map((_, i) => {
                const a = (i / 12) * Math.PI * 2;
                const x1 = 50 + 25 * Math.cos(a);
                const y1 = 50 + 25 * Math.sin(a);
                const x2 = 50 + 28 * Math.cos(a);
                const y2 = 50 + 28 * Math.sin(a);
                return (
                  <line
                    key={i}
                    x1={x1}
                    y1={y1}
                    x2={x2}
                    y2={y2}
                    stroke="var(--glass-border-strong)"
                    strokeWidth={i % 3 === 0 ? 1.6 : 0.9}
                  />
                );
              })}
              <path
                d={arcD}
                fill="none"
                stroke="url(#sleepArcGrad)"
                strokeWidth="10"
                strokeLinecap="round"
              />
              <circle cx={pStart.x} cy={pStart.y} r="5.5" fill="#818CF8" />
              <circle cx={pEnd.x} cy={pEnd.y} r="5.5" fill="#F59E0B" />
            </svg>
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="font-tabular text-[13px] font-bold leading-none text-fg-primary">
                {sleepHours}:{String(sleepRemMins).padStart(2, '0')}
              </span>
              <span className="mt-0.5 text-[8.5px] text-fg-secondary">
                {t('dynamic-island:utilities.ofSleep')}
              </span>
            </div>
          </div>

          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-fg-secondary">
                {t('dynamic-island:utilities.wakeUpTomorrow')}
              </span>
              <button
                type="button"
                onClick={() => setSubMode('hub')}
                className="inline-flex items-center gap-0.5 rounded-full bg-glass-subtle px-2 py-0.5 text-[10px] text-fg-interactive transition hover:bg-glass-hover hover:text-fg-interactive-hover"
              >
                <ChevronLeft className="h-3 w-3" />
                {t('common:actions.back')}
              </button>
            </div>
            <p className="font-tabular text-[32px] font-bold leading-none tracking-tight text-fg-primary">
              {formatMinutesAsClock(utils.sleep.wakeMinutes)}
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium text-fg-warning">
                <Moon className="h-3 w-3 text-fg-info" />
                {t('dynamic-island:utilities.sleepDuration', {
                  hours: sleepHours,
                  mins: sleepRemMins,
                })}
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() =>
                    utils.setSleep((s) => ({ ...s, wakeMinutes: (s.wakeMinutes + 1425) % 1440 }))
                  }
                  className="rounded-full bg-glass-subtle px-2 py-0.5 text-[10px] text-fg-interactive transition hover:bg-glass-hover"
                >
                  -15m
                </button>
                <button
                  type="button"
                  onClick={() =>
                    utils.setSleep((s) => ({ ...s, wakeMinutes: (s.wakeMinutes + 15) % 1440 }))
                  }
                  className="rounded-full bg-glass-subtle px-2 py-0.5 text-[10px] text-fg-interactive transition hover:bg-glass-hover"
                >
                  +15m
                </button>
              </div>
            </div>
          </div>
        </div>

      </div>
    );
  }

  // =========================================================================
  // IMAGE 3: LIVE CENTISECOND STOPWATCH
  // =========================================================================
  if (subMode === 'stopwatch') {
    return (
      <div
        className="flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
        onClick={(e) => {
          e.stopPropagation();
          onActivity();
        }}
      >
        

        <div className="flex flex-1 items-center justify-between gap-3 py-1">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setSubMode('hub')}
              title={t('common:actions.back')}
              className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-amber-400 transition hover:bg-amber-500/30"
            >
              <TimerIcon className="h-6 w-6" />
            </button>
            <div>
              <p className="text-[11px] text-fg-secondary">
                {t('dynamic-island:utilities.stopwatch')} ·{' '}
                {utils.stopwatchRunning
                  ? t('dynamic-island:utilities.running')
                  : t('dynamic-island:utilities.paused')}
              </p>
              <p className="font-tabular text-[32px] font-bold leading-none text-fg-warning">
                {formatStopwatchMs(utils.stopwatchMs)}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                onActivity();
                utils.resetStopwatch();
              }}
              aria-label={t('common:actions.reset')}
              className="flex h-11 w-11 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover"
            >
              <RotateCcw className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => {
                onActivity();
                utils.toggleStopwatch();
              }}
              aria-label={
                utils.stopwatchRunning ? t('media:controls.pause') : t('media:controls.play')
              }
              className="flex h-11 w-11 items-center justify-center rounded-full bg-amber-500 text-slate-950 shadow-lg transition hover:bg-amber-400"
            >
              {utils.stopwatchRunning ? (
                <Pause className="h-5 w-5 fill-current" />
              ) : (
                <Play className="h-5 w-5 translate-x-[1px] fill-current" />
              )}
            </button>
          </div>
        </div>

      </div>
    );
  }

  // =========================================================================
  // IMAGE 1: UTILITIES HUB (CLOCK, ALARM, BATTERY, TIMER, ACTIONS, LOCK)
  // =========================================================================
  return (
    <div
      className="flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      

      <div className="flex flex-1 flex-col justify-between gap-2 py-0.5">
        {/* Top Row: Large Clock + Date + Sleep Alarm Status | Battery */}
        <div className="flex items-start justify-between">
          <div>
            <p className="font-tabular text-[28px] font-bold leading-none tracking-tight text-fg-primary">
              {clockText}
            </p>
            <p className="mt-1 text-[11px] capitalize text-fg-secondary">{fullDateLabel}</p>
            <button
              type="button"
              onClick={() => {
                onActivity();
                setSubMode('sleep');
              }}
              className="mt-0.5 inline-flex items-center gap-1 text-[10.5px] font-medium text-fg-warning hover:underline"
            >
              <AlarmClock className="h-3 w-3" />
              {formatMinutesAsClock(utils.sleep.wakeMinutes)} ·{' '}
              {t('dynamic-island:utilities.inHoursMins', {
                hours: untilH,
                mins: untilM,
              })}
            </button>
          </div>

          <div className="flex items-center gap-1.5 rounded-full border border-glass-border bg-glass-subtle px-2.5 py-1 font-tabular text-[11px] font-semibold text-fg-primary">
            <BatteryCharging className="h-3.5 w-3.5 text-fg-success" />
            <span>{state.telemetry.battery_percent ?? 80}%</span>
          </div>
        </div>

        {/* Countdown Timer Row */}
        <div className="flex items-center justify-between gap-2 rounded-full border border-glass-border bg-glass-subtle p-1">
          <button
            type="button"
            onClick={() => {
              onActivity();
              utils.stepTimerPreset(-1);
            }}
            aria-label="Decrease timer"
            className="flex h-8 w-8 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>

          <span className="font-tabular text-[13px] font-semibold text-fg-primary">
            {utils.timerRunning || utils.timerRemainingMs !== utils.timerPresetMin * 60_000
              ? formatTimerMs(utils.timerRemainingMs)
              : `${utils.timerPresetMin} min`}
          </span>

          <div className="flex items-center gap-1.5">
            {utils.timerRemainingMs !== utils.timerPresetMin * 60_000 && (
              <button
                type="button"
                onClick={() => {
                  onActivity();
                  utils.resetTimer();
                }}
                aria-label={t('common:actions.reset')}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover"
              >
                <RotateCcw className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onActivity();
                utils.stepTimerPreset(1);
              }}
              aria-label="Increase timer"
              className="flex h-8 w-8 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                onActivity();
                utils.toggleTimer();
              }}
              className="inline-flex h-8 items-center gap-1.5 rounded-full bg-amber-500 px-3.5 text-[11px] font-bold text-slate-950 shadow transition hover:bg-amber-400"
            >
              {utils.timerRunning ? (
                <Pause className="h-3 w-3 fill-current" />
              ) : (
                <Play className="h-3 w-3 fill-current" />
              )}
              {t('dynamic-island:utilities.timer')}
            </button>
          </div>
        </div>

        {/* Pomodoro: 25 min focus / 5 min breaks / a long break after 4 rounds, on the timer above */}
        <button
          type="button"
          onClick={() => {
            onActivity();
            if (utils.pomodoro) utils.resetTimer();
            else utils.startPomodoro();
          }}
          title={t('dynamic-island:utilities.pomodoroHint')}
          className={`flex items-center justify-center gap-2 rounded-full py-2 text-[11px] font-semibold transition ${
            utils.pomodoro
              ? 'bg-rose-500/20 text-rose-100 ring-1 ring-rose-400/45 hover:bg-rose-500/28'
              : 'bg-white/10 hover:bg-white/18'
          }`}
        >
          <Brain className="h-3.5 w-3.5" />
          <span>
            {utils.pomodoro
              ? `${t(
                  utils.pomodoro.phase === 'focus'
                    ? 'dynamic-island:utilities.pomodoroFocus'
                    : utils.pomodoro.phase === 'long_break'
                    ? 'dynamic-island:utilities.pomodoroLongBreak'
                    : 'dynamic-island:utilities.pomodoroShortBreak'
                )} · ${t('dynamic-island:utilities.pomodoroRound', {
                  round: utils.pomodoro.round,
                  total: POMODORO_ROUNDS,
                })}`
              : t('dynamic-island:utilities.pomodoroStart')}
          </span>
          {utils.pomodoro && <X className="h-3 w-3 opacity-70" />}
        </button>

        {/* 2x2 Utility Quick Action Grid */}
        <div className="grid grid-cols-2 gap-1.5 text-[11px] font-medium">
          <button
            type="button"
            onClick={() => {
              onActivity();
              setSubMode('stopwatch');
            }}
            className="flex items-center justify-center gap-2 rounded-full border border-glass-border bg-glass-subtle py-2 text-fg-interactive transition hover:bg-glass-hover hover:text-fg-interactive-hover"
          >
            <TimerIcon className="h-3.5 w-3.5" />
            <span>{t('dynamic-island:utilities.stopwatch')}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              onActivity();
              utils.setFlashlightOn((v) => !v);
            }}
            className={`flex items-center justify-center gap-2 rounded-full border py-2 transition ${
              utils.flashlightOn
                ? 'border-amber-400/50 bg-amber-400/20 text-fg-warning'
                : 'border-glass-border bg-glass-subtle text-fg-interactive hover:bg-glass-hover hover:text-fg-interactive-hover'
            }`}
          >
            <Flashlight className="h-3.5 w-3.5" />
            <span>{t('dynamic-island:utilities.flashlight')}</span>
          </button>

          <div className="flex items-stretch overflow-hidden rounded-full border border-glass-border bg-glass-subtle text-fg-interactive">
            <button
              type="button"
              data-utilities-screenshot
              disabled={capturingScreenshot}
              onClick={() => handleScreenshot('snip')}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('dynamic-island:utilities.screenshotSnipHint')}
              className="flex flex-1 items-center justify-center gap-1.5 py-2 pl-3 pr-2 transition hover:bg-glass-hover hover:text-fg-interactive-hover disabled:opacity-55"
            >
              <Crop className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">{t('dynamic-island:utilities.screenshot')}</span>
            </button>
            <button
              type="button"
              data-utilities-screenshot-screen
              disabled={capturingScreenshot}
              onClick={() => handleScreenshot('screen')}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('dynamic-island:utilities.screenshotScreen')}
              aria-label={t('dynamic-island:utilities.screenshotScreen')}
              className="flex items-center justify-center border-l border-glass-border px-2.5 py-2 transition hover:bg-glass-hover hover:text-fg-interactive-hover disabled:opacity-55"
            >
              <Monitor className="h-3.5 w-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              onActivity();
              void tauriClient.launchAppShortcut('microsoft.windows.camera:');
            }}
            className="flex items-center justify-center gap-2 rounded-full border border-glass-border bg-glass-subtle py-2 text-fg-interactive transition hover:bg-glass-hover hover:text-fg-interactive-hover"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>{t('dynamic-island:utilities.camera')}</span>
          </button>
        </div>

        {/* Full-Width Lock Screen Action */}
        <button
          type="button"
          onClick={() => {
            onActivity();
            void tauriClient.lockWorkstation();
          }}
          className="flex w-full items-center justify-center gap-2 rounded-full border border-glass-border bg-glass-subtle py-2 text-[11px] font-semibold text-fg-interactive transition hover:bg-glass-hover hover:text-fg-danger"
        >
          <Lock className="h-3.5 w-3.5" />
          <span>{t('dynamic-island:utilities.lock')}</span>
        </button>

        {screenshotFeedback && (
          <p
            data-utilities-screenshot-status
            className={`truncate text-center text-[10px] font-medium ${
              screenshotFeedback.tone === 'error' ? 'text-fg-danger' : 'text-fg-success'
            }`}
          >
            {screenshotFeedback.text}
          </p>
        )}
      </div>

    </div>
  );
}
