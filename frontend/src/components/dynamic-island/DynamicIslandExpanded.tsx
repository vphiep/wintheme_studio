import { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  CalendarDays,
  Cpu,
  Disc3,
  ExternalLink,
  Inbox,
  Layers,
  Mic,
  MicOff,
  Moon,
  Music2,
  Pin,
  PinOff,
  Sliders,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  type AmbientModePreset,
  useAmbientColor,
} from '../../design-system/ambient-color';
import { useI18n } from '../../localization';
import { tauriClient } from '../../services/tauriClient';
import { GlassButton, GlassSlider } from '../glass';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  DynamicIslandState,
} from '../../types/liquidGlass';
import { CalendarPanel } from './notch/CalendarPanel';
import { type NotchHubPage } from './notch/NotchChrome';
import { NotchAppsView } from './notch/NotchAppsView';
import { NotchAudioStudioView } from './notch/NotchAudioStudioView';
import { NotchClipboardView } from './notch/NotchClipboardView';
import { NotchTodoView } from './notch/NotchTodoView';
import { NotchUtilitiesView } from './notch/NotchUtilitiesView';
import { NotchWidgetsView } from './notch/NotchWidgetsView';
import { ShelfPanel } from './notch/ShelfPanel';
import { PlaybackQueuePanel } from '../queue/PlaybackQueuePanel';
import { MarqueeText } from './MarqueeText';

export type HubTab =
  | 'media'
  | 'queue'
  | 'apps'
  | 'utilities'
  | 'widgets'
  | 'clipboard'
  | 'audio_studio'
  | 'todolist'
  | 'lighting'
  | 'quick'
  | 'shelf'
  | 'calendar'
  | 'system';

interface DynamicIslandExpandedProps {
  state: DynamicIslandState;
  silhouette?: 'notch' | 'dynamic_island';
  spectrum?: AudioSpectrumFrame;
  accentHex: string;
  darkMode: boolean;
  localVol: number;
  localMuted: boolean;
  localMic: boolean;
  localBrightness: number;
  clockText: string;
  onModeChange: (mode: DynamicIslandMode) => void;
  onVolumeChange: (val: number) => void;
  onBrightnessChange?: (val: number) => void;
  onToggleMute: () => void;
  onToggleMic: () => void;
  onToggleThemeMode?: () => void;
  onSelectSession?: (sessionId: string | null) => void;
  onToggleQuickSettings?: () => void;
  onOpenLightingStudioInIsland?: () => void;
  onDismissNotification?: (notificationId?: string | null) => void;
  onOpenFullLightingStudio?: () => void;
  onActiveTabChange?: (tab: HubTab) => void;
  onActivity: () => void;
  /** Ask the hub to jump to a tab (e.g. Shelf after a file drop). `nonce` re-triggers. */
  requestedTab?: { tab: HubTab; nonce: number } | null;
  /** Persistence flag for keeping Expanded open across pointer-leave / auto-collapse. */
  pinned?: boolean;
  onTogglePinned?: () => void;
  /** Grouped notification count from ActivityManager when multiple notifications share a group. */
  notificationGroupCount?: number;
}

const PRESETS: AmbientModePreset[] = [
  'youtube-ambient',
  'apple-music-ambient',
  'liquid-glass-ambient',
  'minimal-ambient',
];

export function DynamicIslandExpanded({
  state,
  silhouette: _silhouette = 'dynamic_island',
  spectrum,
  accentHex,
  darkMode,
  localVol,
  localMuted,
  localMic,
  localBrightness,
  clockText,
  onModeChange,
  onVolumeChange,
  onBrightnessChange,
  onToggleMute,
  onToggleMic,
  onToggleThemeMode,
  onSelectSession,
  onToggleQuickSettings,
  onOpenLightingStudioInIsland,
  onDismissNotification,
  onOpenFullLightingStudio,
  onActiveTabChange,
  onActivity,
  requestedTab,
  pinned = false,
  onTogglePinned,
  notificationGroupCount = 0,
}: DynamicIslandExpandedProps) {
  const { t, formatTime } = useI18n();
  const [hubTab, setHubTab] = useState<HubTab>(
    requestedTab?.tab ?? (state.media.has_session ? 'media' : 'widgets')
  );
  useEffect(() => {
    if (requestedTab) setHubTab(requestedTab.tab);
  }, [requestedTab]);
  useEffect(() => {
    onActiveTabChange?.(hubTab);
  }, [hubTab, onActiveTabChange]);
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const aCfg = ambient.config;

  const handleSelectNotchPage = (page: NotchHubPage) => {
    onActivity();
    if (page === 'media' && state.media.has_session) {
      onModeChange('media');
      return;
    }
    setHubTab(page);
  };

  if (state.mode === 'system_status') {
    return (
      <div
        className="flex h-full items-center justify-between px-4 text-xs"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-3 font-tabular">
          <div className="flex items-center gap-1.5">
            <BatteryCharging className="h-4 w-4 text-emerald-400" />
            <span>{state.telemetry.battery_percent ?? 100}%</span>
          </div>
          <button
            onClick={() => {
              onActivity();
              onToggleMute();
            }}
            className="flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 hover:bg-white/15"
          >
            {localVol === 0 || localMuted ? (
              <VolumeX className="h-4 w-4 text-rose-400" />
            ) : (
              <Volume2 className="h-4 w-4" style={{ color: accentHex }} />
            )}
            <span>{localVol}%</span>
          </button>
          <button
            onClick={() => {
              onActivity();
              onToggleMic();
            }}
            className="flex items-center gap-1 rounded-lg px-1.5 py-0.5 hover:bg-white/15"
          >
            {localMic ? (
              <Mic className="h-3.5 w-3.5 text-amber-300" />
            ) : (
              <MicOff className="h-3.5 w-3.5 opacity-60" />
            )}
            <span className="opacity-80">
              {localMic ? t('dynamic-island:expanded.micOn') : t('dynamic-island:expanded.muted')}
            </span>
          </button>
        </div>
        <button
          onClick={() => onModeChange('compact')}
          aria-label={t('dynamic-island:expanded.collapse')}
          className="rounded-full bg-white/15 p-1 hover:bg-white/25"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    );
  }

  if (state.mode === 'notification') {
    const notif = state.active_notification;
    const queueCount = Math.max(
      state.notification_queue?.length ?? 0,
      notificationGroupCount > 1 ? notificationGroupCount - 1 : 0
    );
    const timeLabel = notif?.timestamp ? formatTime(notif.timestamp) : '';
    const severityTone =
      notif?.severity === 'warning' || notif?.severity === 'error' ? '#F59E0B' : '#A78BFA';

    const handleDismiss = () => {
      onActivity();
      if (onDismissNotification) {
        onDismissNotification(notif?.id ?? null);
      } else {
        onModeChange('compact');
      }
    };

    const handleSnooze10Min = () => {
      onActivity();
      const title = notif?.title ?? t('dynamic-island:notifications.defaultTitle');
      const body = notif?.body ?? t('dynamic-island:notifications.defaultBody');
      const appName = notif?.app_name ?? t('common:appName');
      const severity = notif?.severity ?? 'info';
      window.setTimeout(() => {
        void tauriClient.pushIslandNotification(title, body, appName, severity);
      }, 10 * 60 * 1000);
      handleDismiss();
    };

    return (
      <div
        className="flex h-full items-center justify-between gap-3 px-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <div className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border border-violet-300/20 bg-violet-400/15">
            <Bell className="h-4.5 w-4.5" style={{ color: severityTone }} />
            {queueCount > 0 && (
              <span className="absolute -right-1 -top-1 rounded-full bg-white/90 px-1 text-[9px] font-bold text-slate-900 shadow">
                +{queueCount}
              </span>
            )}
          </div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold leading-snug text-white">
              {notif?.title ?? t('dynamic-island:notifications.defaultTitle')}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-white/60">
              {notif?.app_name ?? t('dynamic-island:notifications.reminderMeta')}
              {timeLabel ? ` · ${timeLabel}` : ''}
              {notif?.body ? ` · ${notif.body}` : ''}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={handleSnooze10Min}
            onPointerDown={(e) => e.stopPropagation()}
            className="whitespace-nowrap rounded-full bg-white/12 px-3 py-1.5 text-[11px] font-medium text-white/90 transition hover:bg-white/22"
          >
            {t('dynamic-island:notifications.snooze10')}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            onPointerDown={(e) => e.stopPropagation()}
            className="whitespace-nowrap rounded-full bg-violet-300 px-3.5 py-1.5 text-[11px] font-semibold text-slate-950 shadow transition hover:bg-violet-200"
          >
            {t('dynamic-island:notifications.done')}
          </button>
        </div>
      </div>
    );
  }

  if (hubTab === 'utilities') {
    return (
      <NotchUtilitiesView
        state={state}
        clockText={clockText}
        accentHex={accentHex}
        activePage="utilities"
        onSelectPage={handleSelectNotchPage}
        onOpenQuickSettings={onToggleQuickSettings}
        onCollapse={() => onModeChange('compact')}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'widgets') {
    return (
      <NotchWidgetsView
        state={state}
        clockText={clockText}
        accentHex={accentHex}
        activePage="widgets"
        onSelectPage={handleSelectNotchPage}
        onToggleQuickSettings={onToggleQuickSettings}
        onCollapse={() => onModeChange('compact')}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'apps') {
    return (
      <NotchAppsView
        accentHex={accentHex}
        activePage="apps"
        onSelectPage={handleSelectNotchPage}
        onOpenQuickSettings={onToggleQuickSettings}
        onCollapse={() => onModeChange('compact')}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'queue') {
    return (
      <PlaybackQueuePanel
        density="island"
        accentHex={accentHex}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'clipboard') {
    return (
      <NotchClipboardView
        state={state}
        accentHex={accentHex}
        activePage="clipboard"
        onSelectPage={handleSelectNotchPage}
        onOpenQuickSettings={onToggleQuickSettings}
        onCollapse={() => onModeChange('compact')}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'audio_studio') {
    return (
      <NotchAudioStudioView
        state={state}
        localMic={localMic}
        onToggleMic={onToggleMic}
        accentHex={accentHex}
        activePage="audio_studio"
        onSelectPage={handleSelectNotchPage}
        onOpenQuickSettings={onToggleQuickSettings}
        onCollapse={() => onModeChange('compact')}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'todolist') {
    return (
      <NotchTodoView
        state={state}
        clockText={clockText}
        accentHex={accentHex}
        spectrum={spectrum}
        activePage="todolist"
        onSelectPage={handleSelectNotchPage}
        onToggleQuickSettings={onToggleQuickSettings}
        onCollapse={() => onModeChange('compact')}
        onActivity={onActivity}
      />
    );
  }

  const sessions = state.media.sessions ?? [];
  const hubHeaderMeta: Record<
    'media' | 'lighting' | 'quick' | 'shelf' | 'calendar' | 'system',
    { icon: typeof Music2; label: string }
  > = {
    media: { icon: Music2, label: t('dynamic-island:expanded.hubTabs.media') },
    lighting: { icon: Sparkles, label: t('dynamic-island:expanded.hubTabs.lighting') },
    quick: { icon: Sliders, label: t('dynamic-island:expanded.hubTabs.quick') },
    shelf: { icon: Inbox, label: t('dynamic-island:expanded.hubTabs.shelf') },
    calendar: { icon: CalendarDays, label: t('dynamic-island:expanded.hubTabs.calendar') },
    system: { icon: Cpu, label: t('dynamic-island:expanded.hubTabs.system') },
  };
  const activeMeta =
    hubHeaderMeta[hubTab as keyof typeof hubHeaderMeta] ?? hubHeaderMeta.quick;
  const ActiveHeaderIcon = activeMeta.icon;

  return (
    <div
      className="flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* COMPACT MODULE HEADER (unified bottom dock handles all tab switching) */}
      <div className="flex items-center justify-between gap-2 pb-1">
        <div className="flex items-center gap-2">
          <ActiveHeaderIcon className="h-3.5 w-3.5" style={{ color: accentHex }} />
          <span className="text-[13px] font-bold tracking-tight">{activeMeta.label}</span>
        </div>

        <div className="flex items-center gap-2 font-tabular text-[10.5px] opacity-65">
          <span>
            {t('dynamic-island:expanded.cpuRam', {
              cpu: state.telemetry.cpu_usage_percent.toFixed(0),
              ram: state.telemetry.memory_usage_percent.toFixed(0),
            })}
          </span>
          <span>·</span>
          <span>{clockText}</span>
          {onTogglePinned && (
            <button
              type="button"
              data-island-pin-toggle
              aria-pressed={pinned}
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onTogglePinned();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={pinned ? t('dynamic-island:interaction.unpin') : t('dynamic-island:interaction.pin')}
              aria-label={pinned ? t('dynamic-island:interaction.unpin') : t('dynamic-island:interaction.pin')}
              className={`ml-0.5 rounded-full p-1 transition ${
                pinned
                  ? 'bg-white/25 text-white opacity-100 ring-1 ring-white/30'
                  : 'opacity-70 hover:bg-white/15 hover:opacity-100'
              }`}
            >
              {pinned ? <PinOff className="h-3 w-3" /> : <Pin className="h-3 w-3" />}
            </button>
          )}
        </div>
      </div>

      {/* HUB MODULE CONTENT */}
      {hubTab === 'media' && (
        <div className="space-y-2.5 py-1">
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/12 bg-white/8 p-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              {state.media.artwork_data_url && state.media.has_session ? (
                <img
                  src={state.media.artwork_data_url}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-xl object-cover ring-1 ring-white/20"
                />
              ) : (
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-white/10">
                  <Disc3 className="h-5 w-5 opacity-75" />
                </div>
              )}
              <div className="min-w-0">
                <MarqueeText className="text-xs font-semibold">
                  {state.media.has_session ? state.media.title : t('media:noActiveMedia')}
                </MarqueeText>
                <p className="truncate text-[10px] opacity-70">
                  {state.media.has_session
                    ? `${state.media.artist || state.media.source_app_name}`
                    : t('media:windowsMediaSession')}
                </p>
              </div>
            </div>

            <GlassButton
              size="sm"
              variant="primary"
              accentHex={accentHex}
              onClick={() => onModeChange('media')}
            >
              {t('dynamic-island:expanded.mediaShort')}
            </GlassButton>
          </div>

          <div className="max-h-24 space-y-1 overflow-y-auto pr-0.5">
            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider opacity-65">
              <Layers className="h-3 w-3" />
              {t('media:sessions')} ({sessions.length})
            </p>
            {sessions.length > 0 ? (
              sessions.map((s) => (
                <button
                  key={s.session_id}
                  type="button"
                  onClick={() => {
                    onActivity();
                    onSelectSession?.(s.session_id);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left text-[11px] transition ${
                    state.media.active_session_id === s.session_id
                      ? 'bg-white/20 font-medium'
                      : 'bg-white/5 opacity-80 hover:bg-white/12'
                  }`}
                >
                  <span className="truncate">
                    {s.title} · <span className="opacity-65">{s.source_app_name}</span>
                  </span>
                  {s.is_playing && (
                    <span
                      className="h-1.5 w-1.5 shrink-0 rounded-full"
                      style={{ backgroundColor: accentHex }}
                    />
                  )}
                </button>
              ))
            ) : (
              <p className="text-[11px] opacity-60">{t('media:noActiveMedia')}</p>
            )}
          </div>
        </div>
      )}

      {hubTab === 'lighting' && (
        <div className="space-y-2.5 py-1">
          <div className="grid grid-cols-2 gap-1.5">
            {PRESETS.map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => {
                  onActivity();
                  ambient.setPreset(p);
                }}
                className={`rounded-xl border px-2.5 py-1.5 text-left text-[10px] font-medium transition ${
                  aCfg.preset === p
                    ? 'border-white/40 bg-white/20'
                    : 'border-white/10 bg-white/5 opacity-80 hover:bg-white/12'
                }`}
              >
                {t(`lighting:modes.${p}.short`)}
              </button>
            ))}
          </div>

          <GlassSlider
            label={t('lighting:sliders.ambientIntensity')}
            valueLabel={`${Math.round(aCfg.ambientIntensity * 100)}%`}
            min={0}
            max={1}
            step={0.01}
            value={aCfg.ambientIntensity}
            onChange={(v) => {
              onActivity();
              ambient.updateConfig({ ambientIntensity: v });
            }}
            accentHex={ambient.palette.primary}
          />

          <div className="flex items-center justify-between gap-2 pt-0.5">
            <GlassButton
              size="sm"
              variant="glass"
              onClick={() => {
                onActivity();
                ambient.setEnabled(!aCfg.enabled);
              }}
            >
              {aCfg.enabled ? t('common:actions.enabled') : t('common:actions.disabled')}
            </GlassButton>
            <div className="flex items-center gap-1.5">
              {onOpenLightingStudioInIsland && (
                <GlassButton
                  size="sm"
                  variant="glass"
                  onClick={() => {
                    onActivity();
                    onOpenLightingStudioInIsland();
                  }}
                >
                  <Sparkles className="h-3 w-3" />
                  {t('common:actions.preview')}
                </GlassButton>
              )}
              {onOpenFullLightingStudio && (
                <GlassButton
                  size="sm"
                  variant="primary"
                  accentHex={ambient.palette.primary}
                  onClick={() => onOpenFullLightingStudio()}
                >
                  <ExternalLink className="h-3 w-3" />
                  {t('lighting:quickSettings.openFullStudio')}
                </GlassButton>
              )}
            </div>
          </div>
        </div>
      )}

      {hubTab === 'quick' && (
        <div className="space-y-2.5 py-1">
          <div className="grid grid-cols-3 gap-2 text-[11px]">
            <button
              onClick={() => {
                onActivity();
                onToggleMic();
              }}
              className={`flex flex-col items-start gap-1 rounded-2xl border p-2.5 transition ${
                localMic
                  ? 'border-amber-400/40 bg-amber-400/15'
                  : 'border-white/15 bg-white/10 hover:bg-white/15'
              }`}
            >
              {localMic ? <Mic className="h-4 w-4 text-amber-300" /> : <MicOff className="h-4 w-4" />}
              <span className="font-medium">
                {localMic
                  ? t('dynamic-island:expanded.micActive')
                  : t('dynamic-island:expanded.micMuted')}
              </span>
            </button>

            <button
              onClick={() => {
                onActivity();
                onToggleThemeMode?.();
              }}
              className="flex flex-col items-start gap-1 rounded-2xl border border-white/15 bg-white/10 p-2.5 transition hover:bg-white/15"
            >
              {darkMode ? (
                <Moon className="h-4 w-4" style={{ color: accentHex }} />
              ) : (
                <Sun className="h-4 w-4 text-amber-300" />
              )}
              <span className="font-medium">
                {darkMode ? t('common:desktop.darkMode') : t('common:desktop.lightMode')}
              </span>
            </button>

            <button
              onClick={() => {
                onActivity();
                onModeChange('media');
              }}
              className="flex flex-col items-start gap-1 rounded-2xl border border-white/15 bg-white/10 p-2.5 transition hover:bg-white/15"
            >
              <Music2 className="h-4 w-4" style={{ color: accentHex }} />
              <span className="font-medium">{t('dynamic-island:expanded.mediaShort')}</span>
            </button>
          </div>

          <div className="space-y-2 rounded-2xl border border-white/12 bg-white/8 px-3 py-2">
            <div className="flex items-center gap-2.5">
              <button
                onClick={() => {
                  onActivity();
                  onToggleMute();
                }}
                className="shrink-0 hover:opacity-80"
              >
                {localMuted || localVol === 0 ? (
                  <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" style={{ color: accentHex }} />
                )}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                value={localVol}
                onChange={(e) => onVolumeChange(Number(e.target.value))}
                className="h-1.5 flex-1 accent-sky-300"
              />
              <span className="w-8 text-right font-tabular text-[11px]">{localVol}%</span>
            </div>

            {onBrightnessChange && (
              <div className="flex items-center gap-2.5">
                <Sun className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <input
                  type="range"
                  min={10}
                  max={100}
                  value={localBrightness}
                  onChange={(e) => onBrightnessChange(Number(e.target.value))}
                  className="h-1.5 flex-1 accent-amber-300"
                />
                <span className="w-8 text-right font-tabular text-[11px]">{localBrightness}%</span>
              </div>
            )}
          </div>
        </div>
      )}

      {hubTab === 'shelf' && <ShelfPanel onActivity={onActivity} />}

      {hubTab === 'calendar' && <CalendarPanel accentHex={accentHex} onActivity={onActivity} />}

      {hubTab === 'system' && (
        <div className="grid grid-cols-3 gap-2 py-2 text-[11px] font-tabular">
          <div className="rounded-2xl border border-white/12 bg-white/8 p-3">
            <p className="text-[10px] opacity-65">CPU</p>
            <p className="mt-1 text-base font-bold">
              {state.telemetry.cpu_usage_percent.toFixed(0)}%
            </p>
          </div>
          <div className="rounded-2xl border border-white/12 bg-white/8 p-3">
            <p className="text-[10px] opacity-65">RAM</p>
            <p className="mt-1 text-base font-bold">
              {state.telemetry.memory_usage_percent.toFixed(0)}%
            </p>
          </div>
          <div className="rounded-2xl border border-white/12 bg-white/8 p-3">
            <p className="text-[10px] opacity-65">
              {state.telemetry.on_ac_power
                ? t('dynamic-island:expanded.powerAc')
                : t('dynamic-island:expanded.powerBattery')}
            </p>
            <p className="mt-1 text-base font-bold">
              {state.telemetry.battery_percent ?? 100}%
            </p>
          </div>
        </div>
      )}

    </div>
  );
}
