import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { AppWindow, ExternalLink, Search, X } from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import type { SystemMonitorSnapshot, SystemTelemetry } from '../../../types/liquidGlass';
import { AppIcon } from './AppIcon';
import { filterAndSortProcesses, formatThroughputBps } from './panelFormatters';
import { getQuickActiveTone, hexWithAlpha } from './quickColor';

const HISTORY_LEN = 28;

interface SparkCardProps {
  label: string;
  valueText: string;
  color: string;
  samples: number[];
  maxVal: number;
}

function SparklineStatCard({ label, valueText, color, samples, maxVal }: SparkCardProps) {
  const gradId = useId();
  const safeMax = Math.max(maxVal, 1);
  const pts = samples.length >= 2 ? samples : [samples[0] ?? 0, samples[0] ?? 0];
  const stepX = 100 / Math.max(1, pts.length - 1);

  const coords = pts.map((v, idx) => {
    const x = idx * stepX;
    const norm = Math.max(0, Math.min(1, v / safeMax));
    const y = 30 - norm * 25;
    return [x, y] as const;
  });

  const linePath = coords
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L100,32 L0,32 Z`;
  const lastPt = coords[coords.length - 1] ?? [100, 30];

  return (
    <div className="flex h-[62px] flex-col justify-between overflow-hidden rounded-xl border border-glass-border bg-glass-subtle px-2.5 pb-1 pt-2">
      <div className="flex items-baseline justify-between gap-1">
        <span className="text-[9.5px] font-semibold uppercase tracking-wide text-fg-secondary">
          {label}
        </span>
        <span className="truncate font-tabular text-[10.5px] font-bold text-fg-primary">
          {valueText}
        </span>
      </div>

      <svg
        aria-hidden
        viewBox="0 0 100 32"
        preserveAspectRatio="none"
        className="h-[28px] w-full overflow-visible"
      >
        <defs>
          <linearGradient id={gradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity="0.28" />
            <stop offset="100%" stopColor={color} stopOpacity="0.02" />
          </linearGradient>
        </defs>
        <path d={areaPath} fill={`url(#${gradId})`} />
        <path
          d={linePath}
          fill="none"
          stroke={color}
          strokeWidth="1.65"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <circle cx={lastPt[0]} cy={lastPt[1]} r="2.2" fill={color} />
      </svg>
    </div>
  );
}

interface MetricHistory {
  cpu: number[];
  ram: number[];
  gpu: number[];
  disk: number[];
  net: number[];
}

function pushSample(arr: number[], next: number): number[] {
  const trimmed = arr.length >= HISTORY_LEN ? arr.slice(arr.length - HISTORY_LEN + 1) : arr;
  return [...trimmed, Number.isFinite(next) ? next : 0];
}

export function SystemMonitorPanel({
  initialTelemetry,
  activeColor,
  onActivity,
}: {
  initialTelemetry: SystemTelemetry;
  activeColor?: string;
  onActivity: () => void;
}) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const [snapshot, setSnapshot] = useState<SystemMonitorSnapshot>(() => ({
    cpu_percent: initialTelemetry.cpu_usage_percent,
    ram_percent: initialTelemetry.memory_usage_percent,
    gpu_percent: null,
    gpu_temp_c: null,
    disk_bytes_per_sec: 0,
    net_bytes_per_sec: 0,
    processes: [],
  }));
  const [history, setHistory] = useState<MetricHistory>(() => ({
    cpu: Array(12).fill(initialTelemetry.cpu_usage_percent),
    ram: Array(12).fill(initialTelemetry.memory_usage_percent),
    gpu: Array(12).fill(0),
    disk: Array(12).fill(0),
    net: Array(12).fill(0),
  }));
  const [query, setQuery] = useState('');
  const [sortBy, setSortBy] = useState<'cpu' | 'memory'>('cpu');
  const [killingKey, setKillingKey] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    let timerId: number | null = null;

    const sample = async () => {
      try {
        const next = await tauriClient.getSystemMonitorSnapshot();
        if (!mountedRef.current) return;
        setSnapshot(next);
        setHistory((prev) => ({
          cpu: pushSample(prev.cpu, next.cpu_percent),
          ram: pushSample(prev.ram, next.ram_percent),
          gpu: pushSample(prev.gpu, next.gpu_percent ?? 0),
          disk: pushSample(prev.disk, next.disk_bytes_per_sec),
          net: pushSample(prev.net, next.net_bytes_per_sec),
        }));
      } catch {
        // Ignore transient sampling failures
      } finally {
        if (mountedRef.current) {
          timerId = window.setTimeout(sample, 1200);
        }
      }
    };

    void sample();
    return () => {
      mountedRef.current = false;
      if (timerId !== null) window.clearTimeout(timerId);
    };
  }, []);

  const visibleProcesses = useMemo(
    () => filterAndSortProcesses(snapshot.processes, query, sortBy, 16),
    [snapshot.processes, query, sortBy]
  );

  const gpuValueText =
    snapshot.gpu_percent !== null
      ? `${Math.round(snapshot.gpu_percent)}%${
          snapshot.gpu_temp_c !== null ? ` ${Math.round(snapshot.gpu_temp_c)}°` : ''
        }`
      : '--';

  const diskMax = Math.max(1024 * 64, ...history.disk);
  const netMax = Math.max(1024 * 64, ...history.net);

  const handleKill = async (pids: number[], key: string) => {
    onActivity();
    if (killingKey) return;
    setKillingKey(key);
    try {
      await tauriClient.terminateProcessGroup(pids, key);
      const refreshed = await tauriClient.getSystemMonitorSnapshot();
      if (mountedRef.current) setSnapshot(refreshed);
    } catch {
      // Protected or already exited
    } finally {
      if (mountedRef.current) setKillingKey(null);
    }
  };

  return (
    <div
      className="flex h-full w-full flex-col gap-2 px-4 pb-3 pt-1"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Top 5 sparkline cards */}
      <div className="grid shrink-0 grid-cols-5 gap-1.5">
        <SparklineStatCard
          label="CPU"
          valueText={`${Math.round(snapshot.cpu_percent)}%`}
          color={activeTone.hex}
          samples={history.cpu}
          maxVal={100}
        />
        <SparklineStatCard
          label="RAM"
          valueText={`${Math.round(snapshot.ram_percent)}%`}
          color={hexWithAlpha(activeTone.hex, 0.72)}
          samples={history.ram}
          maxVal={100}
        />
        <SparklineStatCard
          label="GPU"
          valueText={gpuValueText}
          color="#22C55E"
          samples={history.gpu}
          maxVal={100}
        />
        <SparklineStatCard
          label="DISK"
          valueText={formatThroughputBps(snapshot.disk_bytes_per_sec)}
          color="#F59E0B"
          samples={history.disk}
          maxVal={diskMax}
        />
        <SparklineStatCard
          label="NET"
          valueText={formatThroughputBps(snapshot.net_bytes_per_sec)}
          color="#38BDF8"
          samples={history.net}
          maxVal={netMax}
        />
      </div>

      {/* Search + CPU/Memory Sort + Task Manager button */}
      <div className="flex shrink-0 items-center justify-between gap-2">
        <div className="flex w-[184px] items-center gap-1.5 rounded-full border border-glass-border bg-glass-subtle px-2.5 py-1 focus-within:border-glass-border-strong">
          <Search className="h-3 w-3 shrink-0 text-fg-icon-muted" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              onActivity();
              setQuery(e.target.value);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation();
                if (query) setQuery('');
                else (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            placeholder={t('dynamic-island:systemMonitor.searchPlaceholder')}
            className="min-w-0 flex-1 bg-transparent text-[11px] text-fg-primary outline-none placeholder:text-fg-placeholder"
          />
        </div>

        <div className="flex items-center gap-1.5">
          <div className="flex items-center rounded-full bg-glass-subtle p-0.5 text-[10.5px]">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setSortBy('cpu');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                sortBy === 'cpu' ? '' : 'text-fg-secondary hover:text-fg-interactive-hover'
              }`}
              style={
                sortBy === 'cpu'
                  ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                  : undefined
              }
            >
              CPU
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setSortBy('memory');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                sortBy === 'memory' ? '' : 'text-fg-secondary hover:text-fg-interactive-hover'
              }`}
              style={
                sortBy === 'memory'
                  ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                  : undefined
              }
            >
              {t('dynamic-island:systemMonitor.memory')}
            </button>
          </div>

          <button
            type="button"
            title={t('dynamic-island:systemMonitor.openTaskManager')}
            aria-label={t('dynamic-island:systemMonitor.openTaskManager')}
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              void tauriClient.openTaskManager();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="rounded-lg p-1 text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-interactive-hover"
          >
            <ExternalLink className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Process table */}
      <div className="min-h-0 flex-1 space-y-0.5 overflow-y-auto pr-0.5">
        {visibleProcesses.length === 0 ? (
          <p className="py-4 text-center text-[11px] text-fg-muted">
            {t('dynamic-island:systemMonitor.noProcesses')}
          </p>
        ) : (
          visibleProcesses.map((proc) => (
            <div
              key={proc.key}
              className="flex items-center gap-2.5 rounded-lg px-1.5 py-[3px] transition hover:bg-glass-subtle"
            >
              <div className="flex h-4 w-4 shrink-0 items-center justify-center">
                <AppIcon
                  name={proc.name}
                  iconUri={proc.icon_uri}
                  size={15}
                  className="rounded-[3px]"
                  fallback={<AppWindow className="h-3.5 w-3.5 text-fg-icon-muted" />}
                />
              </div>

              <span className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-fg-primary">
                {proc.name}
              </span>

              <div className="flex shrink-0 items-center gap-2.5 font-tabular text-[11px]">
                <span className="w-[42px] text-right font-semibold text-fg-primary">
                  {proc.cpu_percent.toFixed(1)}%
                </span>
                <span className="w-[50px] text-right text-fg-secondary">
                  {proc.memory_mb} MB
                </span>
                <div className="flex w-[32px] justify-end">
                  {proc.is_admin_or_protected ? (
                    <span className="text-[9.5px] font-medium text-fg-disabled">
                      {proc.key === 'dwm.exe' || proc.key === 'system' ? '' : 'admin'}
                    </span>
                  ) : (
                    <button
                      type="button"
                      disabled={killingKey === proc.key}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handleKill(proc.pids, proc.key);
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      title={t('dynamic-island:systemMonitor.endTask', { name: proc.name })}
                      aria-label={t('dynamic-island:systemMonitor.endTask', { name: proc.name })}
                      className="flex h-4 w-6 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-rose-500/80 hover:text-white disabled:opacity-40"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
