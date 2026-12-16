import { Brain, Check, Coffee, Hourglass, Pause, Timer, X } from 'lucide-react';
import { useI18n } from '../../../localization';
import { formatCountdown, formatElapsed, type TimerActivity } from './islandActivityCoordinator';
import { useLiveTimerActivity } from './useTimerActivity';
import { useNotchTimers } from '../notch/notchStores';
import { POMODORO_ROUNDS } from '../notch/pomodoro';

export function timerDigits(a: TimerActivity): string {
  return a.kind === 'stopwatch' ? formatElapsed(a.valueMs) : formatCountdown(a.valueMs);
}

function ProgressRing({ progress, color, size = 22 }: { progress: number; color: string; size?: number }) {
  const r = size / 2 - 2.5;
  const c = 2 * Math.PI * r;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="currentColor" strokeOpacity={0.18} strokeWidth={2.5} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke={color}
        strokeWidth={2.5}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.min(1, Math.max(0, progress)))}
        style={{ transition: 'stroke-dashoffset 0.9s linear' }}
      />
    </svg>
  );
}

interface IslandTimerCompactProps {
  completionHoldMs: number;
  style: 'digits' | 'ring';
  accentHex: string;
  /** Reopen the timer panel with its current state. */
  onOpen: () => void;
  /** Clear a COMPLETED / CANCELLED indicator. */
  onAcknowledge?: () => void;
}

/**
 * Compact timer activity shown on the island while the timer panel is collapsed/closed:
 * countdown `mm:ss`, stopwatch `hh:mm:ss`, paused / completed / cancelled indicators.
 */
export function IslandTimerCompact({ completionHoldMs, style, accentHex, onOpen, onAcknowledge }: IslandTimerCompactProps) {
  const { t } = useI18n();
  const a = useLiveTimerActivity(completionHoldMs);
  const pomodoro = useNotchTimers((s) => s.pomodoro);
  if (!a) return null;
  const done = a.status === 'COMPLETED';
  const paused = a.status === 'PAUSED';
  const cancelled = a.status === 'CANCELLED';
  // Pomodoro: "Focus · 2/4" in the accent colour, breaks in a calm green.
  const pomo = a.kind === 'countdown' && !done && !cancelled ? pomodoro : null;
  const onBreak = pomo !== null && pomo.phase !== 'focus';
  const tint = done ? '#34D399' : cancelled ? '#F87171' : onBreak ? '#4ADE80' : accentHex;
  const pomoLabel = pomo
    ? `${t(
        pomo.phase === 'focus'
          ? 'dynamic-island:utilities.pomodoroFocus'
          : pomo.phase === 'long_break'
          ? 'dynamic-island:utilities.pomodoroLongBreak'
          : 'dynamic-island:utilities.pomodoroShortBreak'
      )} · ${t('dynamic-island:utilities.pomodoroRound', { round: pomo.round, total: POMODORO_ROUNDS })}`
    : null;
  const label =
    a.kind === 'stopwatch'
      ? t('dynamic-island:utilities.stopwatch')
      : pomoLabel && !paused
      ? pomoLabel
      : done
      ? t('dynamic-island:interaction.timerDone')
      : cancelled
      ? t('dynamic-island:interaction.timerCancelled')
      : paused
      ? t('dynamic-island:interaction.timerPaused')
      : t('dynamic-island:utilities.timer');
  const Icon = done
    ? Check
    : cancelled
    ? X
    : paused
    ? Pause
    : a.kind === 'stopwatch'
    ? Timer
    : pomo
    ? onBreak
      ? Coffee
      : Brain
    : Hourglass;

  return (
    <button
      type="button"
      data-island-activity="timer"
      data-timer-status={a.status}
      onClick={(e) => {
        e.stopPropagation();
        if (done || cancelled) onAcknowledge?.();
        onOpen();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      aria-label={`${label} ${timerDigits(a)}`}
      className="flex h-full w-full cursor-pointer items-center justify-between gap-3 px-4 text-xs"
    >
      <span className="flex min-w-0 items-center gap-2">
        {style === 'ring' && a.kind === 'countdown' ? (
          <span className="relative flex items-center justify-center">
            <ProgressRing progress={a.progress} color={tint} />
            <Icon className="absolute h-2.5 w-2.5" style={{ color: tint }} />
          </span>
        ) : (
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${done ? 'animate-pulse' : ''}`}
            style={{ background: `${tint}2e`, color: tint }}
          >
            <Icon className="h-3.5 w-3.5" />
          </span>
        )}
        <span className={`truncate text-[11px] font-semibold ${paused ? 'opacity-60' : 'opacity-85'}`}>{label}</span>
      </span>
      <span
        className={`font-tabular text-[15px] font-semibold tracking-tight ${paused ? 'opacity-55' : ''}`}
        style={{ color: done ? tint : undefined }}
      >
        {timerDigits(a)}
      </span>
    </button>
  );
}

/** Live digits for the minimal timer capsule. */
export function IslandTimerPillLabel({ completionHoldMs }: { completionHoldMs: number }) {
  const a = useLiveTimerActivity(completionHoldMs);
  if (!a) return null;
  return (
    <span className={`relative z-10 font-tabular text-[10px] font-semibold ${a.status === 'PAUSED' ? 'opacity-60' : ''}`}>
      {timerDigits(a)}
    </span>
  );
}
