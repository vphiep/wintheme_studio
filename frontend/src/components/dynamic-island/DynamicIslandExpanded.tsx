import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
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
  Music2,
  Pin,
  PinOff,
  Sliders,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  type AmbientModePreset,
  useAmbientColor,
} from '../../design-system/ambient-color';
import { useI18n } from '../../localization';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import { tauriClient } from '../../services/tauriClient';
import { GlassButton, GlassSlider } from '../glass';
import { MediaArtworkThumb } from './MediaArtworkThumb';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  DynamicIslandState,
} from '../../types/liquidGlass';
import { NOTCH_HUB_PAGES, type NotchHubPage } from './notch/NotchChrome';
import { AppIcon } from './notch/AppIcon';
import { MarqueeText } from './MarqueeText';
import { getQuickActiveTone } from './notch/quickColor';
import { formatNotificationCount, resolveIslandControlTokens } from './islandThemes';
import { useIslandAppearanceContext } from './islandAppearanceContext';
import { interactionTracer } from './interactionTrace';

function ExpandedContentReadyMarker({ tab }: { tab: string }) {
  useEffect(() => {
    interactionTracer.markExpandedContentMounted(tab);
  }, [tab]);
  return null;
}

// Lazy-load each Page Dock module on demand so expanding the Island parses only the active tab.
const CalendarPanel = lazy(() =>
  import('./notch/CalendarPanel').then((m) => ({ default: m.CalendarPanel }))
);
const QuickControlsPanel = lazy(() =>
  import('./notch/QuickControlsPanel').then((m) => ({ default: m.QuickControlsPanel }))
);
const ScreenTimePanel = lazy(() =>
  import('./notch/ScreenTimePanel').then((m) => ({ default: m.ScreenTimePanel }))
);
const SystemMonitorPanel = lazy(() =>
  import('./notch/SystemMonitorPanel').then((m) => ({ default: m.SystemMonitorPanel }))
);
const NotchAppsView = lazy(() =>
  import('./notch/NotchAppsView').then((m) => ({ default: m.NotchAppsView }))
);
const NotchAudioStudioView = lazy(() =>
  import('./notch/NotchAudioStudioView').then((m) => ({ default: m.NotchAudioStudioView }))
);
const NotchClipboardView = lazy(() =>
  import('./notch/NotchClipboardView').then((m) => ({ default: m.NotchClipboardView }))
);
const NotchTodoView = lazy(() =>
  import('./notch/NotchTodoView').then((m) => ({ default: m.NotchTodoView }))
);
const NotchUtilitiesView = lazy(() =>
  import('./notch/NotchUtilitiesView').then((m) => ({ default: m.NotchUtilitiesView }))
);
const NotchWidgetsView = lazy(() =>
  import('./notch/NotchWidgetsView').then((m) => ({ default: m.NotchWidgetsView }))
);
const NotificationCenterView = lazy(() =>
  import('./notch/NotificationCenterView').then((m) => ({ default: m.NotificationCenterView }))
);
const ShelfPanel = lazy(() =>
  import('./notch/ShelfPanel').then((m) => ({ default: m.ShelfPanel }))
);
const PlaybackQueuePanel = lazy(() =>
  import('../queue/PlaybackQueuePanel').then((m) => ({ default: m.PlaybackQueuePanel }))
);

export type HubTab =
  | 'media'
  | 'queue'
  | 'apps'
  | 'notifications'
  | 'utilities'
  | 'widgets'
  | 'clipboard'
  | 'audio_studio'
  | 'todolist'
  | 'lighting'
  | 'quick'
  | 'shelf'
  | 'calendar'
  | 'screen_time'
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
  onChangeQuickActiveColor?: (color: string) => void;
  onSelectSession?: (sessionId: string | null) => void;
  onToggleQuickSettings?: () => void;
  onOpenLightingStudioInIsland?: () => void;
  onDismissNotification?: (notificationId?: string | null) => void;
  onOpenFullLightingStudio?: () => void;
  onActiveTabChange?: (tab: HubTab) => void;
  onActivity: () => void;
  /** Authoritative active tab owned by DynamicIsland (prevents stale useEffect bounce races). */
  activeTab?: HubTab;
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
  onChangeQuickActiveColor,
  onSelectSession,
  onToggleQuickSettings,
  onOpenLightingStudioInIsland,
  onDismissNotification,
  onOpenFullLightingStudio,
  onActiveTabChange,
  onActivity,
  activeTab,
  requestedTab,
  pinned = false,
  onTogglePinned,
  notificationGroupCount = 0,
}: DynamicIslandExpandedProps) {
  const { t, formatTime } = useI18n();
  const { reducedMotion } = useMotionEngine();
  useEffect(() => {
    interactionTracer.markExpandedShellMounted();
  }, []);
  const [internalHubTab, setInternalHubTab] = useState<HubTab>(
    activeTab ?? requestedTab?.tab ?? (state.media.has_session ? 'media' : 'widgets')
  );
  useEffect(() => {
    if (activeTab === undefined && requestedTab) {
      setInternalHubTab(requestedTab.tab);
    }
  }, [activeTab, requestedTab]);

  // Single authoritative active tab: controlled by DynamicIsland when `activeTab` is provided,
  // eliminating the stale useEffect bounce race (`old -> new -> old -> new`) on rapid switching.
  const hubTab: HubTab = activeTab ?? internalHubTab;

  // Track navigation direction along the dock rail for a subtle GPU-only crossfade slide.
  const prevTabRef = useRef<HubTab>(hubTab);
  const slideDirRef = useRef<number>(1);
  if (prevTabRef.current !== hubTab) {
    const prevIdx = NOTCH_HUB_PAGES.indexOf(prevTabRef.current as NotchHubPage);
    const nextIdx = NOTCH_HUB_PAGES.indexOf(hubTab as NotchHubPage);
    if (prevIdx >= 0 && nextIdx >= 0 && prevIdx !== nextIdx) {
      slideDirRef.current = nextIdx > prevIdx ? 1 : -1;
    }
    prevTabRef.current = hubTab;
  }

  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const aCfg = ambient.config;
  const activeTone = getQuickActiveTone(state.config.quick_active_color);
  const appearanceCtx = useIslandAppearanceContext();
  const expandedCtrl =
    appearanceCtx?.controlTokens ??
    resolveIslandControlTokens(state.config.theme_id, {
      tone: darkMode ? 'dark' : 'light',
      accentHex,
    });

  const handleSelectNotchPage = (page: NotchHubPage) => {
    onActivity();
    if (page === 'media' && state.media.has_session) {
      onModeChange('media');
      return;
    }
    if (activeTab === undefined) {
      setInternalHubTab(page);
    }
    onActiveTabChange?.(page);
  };

  const wrapPageMotion = (node: ReactNode) => (
    <motion.div
      key={hubTab}
      initial={
        reducedMotion
          ? { opacity: 0.92 }
          : { opacity: 0, x: slideDirRef.current * 8 }
      }
      animate={{ opacity: 1, x: 0 }}
      transition={
        reducedMotion
          ? { duration: 0.06, ease: 'linear' }
          : { duration: 0.15, ease: [0.22, 1, 0.36, 1] }
      }
      className="h-full w-full min-w-0"
    >
      <Suspense fallback={null}>
        {node}
        <ExpandedContentReadyMarker tab={hubTab} />
      </Suspense>
    </motion.div>
  );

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
            className="flex items-center gap-1.5 rounded-lg px-1.5 py-0.5 hover:bg-glass-hover"
          >
            {localVol === 0 || localMuted ? (
              <VolumeX className="h-4 w-4" style={{ color: expandedCtrl.controlDangerColor }} />
            ) : (
              <Volume2 className="h-4 w-4" style={{ color: expandedCtrl.controlIconAccent }} />
            )}
            <span>{localVol}%</span>
          </button>
          <button
            onClick={() => {
              onActivity();
              onToggleMic();
            }}
            className="flex items-center gap-1 rounded-lg px-1.5 py-0.5 hover:bg-glass-hover"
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
          className="rounded-full bg-glass-subtle p-1 hover:bg-glass-hover"
        >
          <X className="h-3 w-3" />
        </button>
      </div>
    );
  }

  // Preserve the latest real notification snapshot across exit animations so dismissing a
  // notification never flashes the static fallback title ("Theme Snapshot Saved / Reminder")
  // while the card fades out.
  const lastActiveNotifRef = useRef(state.active_notification);
  if (state.active_notification) {
    lastActiveNotifRef.current = state.active_notification;
  }

  if (state.mode === 'notification') {
    const notif = state.active_notification ?? lastActiveNotifRef.current;
    const queueCount = Math.max(
      state.notification_queue?.length ?? 0,
      notificationGroupCount > 1 ? notificationGroupCount - 1 : 0
    );
    const timeLabel = notif?.timestamp ? formatTime(notif.timestamp) : '';
    const severityTone =
      notif?.severity === 'warning' || notif?.severity === 'error' ? '#F59E0B' : activeTone.hex;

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
          <div
            className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl border"
            style={{ borderColor: activeTone.softBorder, backgroundColor: activeTone.softBg }}
          >
            <AppIcon
              name={notif?.app_name ?? t('dynamic-island:notifications.reminderMeta')}
              iconUri={notif?.icon_uri}
              size={22}
              className="rounded-lg"
              fallback={<Bell className="h-4.5 w-4.5" style={{ color: severityTone }} />}
            />
            {queueCount > 0 && (
              <span
                data-island-control-badge
                className="island-adaptive-badge absolute -right-1 -top-1 rounded-full px-1.5 py-[1px] font-tabular text-[9px] font-bold leading-tight whitespace-nowrap shadow-sm"
              >
                {formatNotificationCount(queueCount, { prefixPlus: true })}
              </span>
            )}
          </div>
          <div className="min-w-0">
            <p className="truncate text-[13px] font-semibold leading-snug text-fg-primary">
              {notif?.title ?? t('dynamic-island:notifications.defaultTitle')}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-fg-secondary">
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
            className="whitespace-nowrap rounded-full bg-glass-subtle px-3 py-1.5 text-[11px] font-medium text-fg-interactive transition hover:bg-glass-hover hover:text-fg-interactive-hover"
          >
            {t('dynamic-island:notifications.snooze10')}
          </button>
          <button
            type="button"
            onClick={handleDismiss}
            onPointerDown={(e) => e.stopPropagation()}
            className="whitespace-nowrap rounded-full px-3.5 py-1.5 text-[11px] font-semibold shadow transition hover:opacity-90"
            style={{ backgroundColor: activeTone.hex, color: activeTone.textColor }}
          >
            {t('dynamic-island:notifications.done')}
          </button>
        </div>
      </div>
    );
  }

  if (hubTab === 'utilities') {
    return wrapPageMotion(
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
    return wrapPageMotion(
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
    return wrapPageMotion(
      <NotchAppsView
        accentHex={accentHex}
        activeColor={state.config.quick_active_color}
        activePage="apps"
        onSelectPage={handleSelectNotchPage}
        onOpenQuickSettings={onToggleQuickSettings}
        onCollapse={() => onModeChange('compact')}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'notifications') {
    const queued: import('../../types/liquidGlass').IslandNotification[] = [];
    if (state.active_notification) queued.push(state.active_notification);
    for (const q of state.notification_queue ?? []) {
      if (!queued.some((x) => x.id === q.id)) queued.push(q);
    }
    return wrapPageMotion(
      <NotificationCenterView
        variant="island"
        activeColor={state.config.quick_active_color}
        onActivity={onActivity}
        queuedNotifications={queued}
        onDismissQueued={(id) => onDismissNotification?.(id)}
      />
    );
  }

  if (hubTab === 'calendar') {
    return wrapPageMotion(
      <CalendarPanel
        accentHex={accentHex}
        activeColor={state.config.quick_active_color}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'system') {
    return wrapPageMotion(
      <SystemMonitorPanel
        initialTelemetry={state.telemetry}
        activeColor={state.config.quick_active_color}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'screen_time') {
    return wrapPageMotion(
      <ScreenTimePanel
        activeColor={state.config.quick_active_color}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'quick') {
    return wrapPageMotion(
      <QuickControlsPanel
        localVol={localVol}
        localMuted={localMuted}
        localMic={localMic}
        localBrightness={localBrightness}
        darkMode={darkMode}
        themeId={state.config.theme_id}
        activeColor={state.config.quick_active_color}
        onChangeActiveColor={onChangeQuickActiveColor}
        onVolumeChange={onVolumeChange}
        onBrightnessChange={onBrightnessChange}
        onToggleMute={onToggleMute}
        onToggleMic={onToggleMic}
        onToggleThemeMode={onToggleThemeMode}
        onOpenMedia={() => onModeChange('media')}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'queue') {
    return wrapPageMotion(
      <PlaybackQueuePanel
        density="island"
        accentHex={accentHex}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'clipboard') {
    return wrapPageMotion(
      <NotchClipboardView
        state={state}
        accentHex={accentHex}
        activeColor={state.config.quick_active_color}
        activePage="clipboard"
        onSelectPage={handleSelectNotchPage}
        onOpenQuickSettings={onToggleQuickSettings}
        onCollapse={() => onModeChange('compact')}
        onActivity={onActivity}
      />
    );
  }

  if (hubTab === 'audio_studio') {
    return wrapPageMotion(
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
    return wrapPageMotion(
      <NotchTodoView
        state={state}
        clockText={clockText}
        accentHex={accentHex}
        activeColor={state.config.quick_active_color}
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

  return wrapPageMotion(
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
                  ? 'bg-glass-active text-fg-primary ring-1 ring-glass-border-strong'
                  : 'text-fg-icon-muted hover:bg-glass-hover hover:text-fg-interactive-hover'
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
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-glass-border bg-glass-subtle p-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <div className="relative h-11 w-11 shrink-0 overflow-hidden rounded-xl ring-1 ring-glass-border">
                {state.media.has_session ? (
                  <MediaArtworkThumb
                    media={state.media}
                    alt=""
                    tintHex={accentHex}
                    badgeSize="sm"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center bg-glass-subtle">
                    <Disc3 className="h-5 w-5 text-fg-icon-muted" />
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <MarqueeText className="text-xs font-semibold text-fg-primary">
                  {state.media.has_session ? state.media.title : t('media:noActiveMedia')}
                </MarqueeText>
                <p className="truncate text-[10px] text-fg-secondary">
                  {state.media.has_session
                    ? [
                        state.media.artist,
                        resolveEffectiveMediaArtwork(state.media).siteDisplayName,
                        state.media.source_app_name,
                      ]
                        .filter((v, i, arr) => Boolean(v) && arr.indexOf(v) === i)
                        .join(' · ')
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
            <p className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-fg-secondary">
              <Layers className="h-3 w-3 text-fg-icon-muted" />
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
                      ? 'bg-glass-active font-medium text-fg-primary'
                      : 'bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                  }`}
                >
                  <span className="truncate">
                    {s.title} · <span className="text-fg-muted">{s.source_app_name}</span>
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
              <p className="text-[11px] text-fg-muted">{t('media:noActiveMedia')}</p>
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
                    ? 'border-glass-border-strong bg-glass-active text-fg-primary'
                    : 'border-glass-border bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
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

      {hubTab === 'shelf' && <ShelfPanel onActivity={onActivity} />}

    </div>
  );
}
