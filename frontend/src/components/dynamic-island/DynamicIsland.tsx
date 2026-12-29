import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { isTauriRuntime, tauriClient } from '../../services/tauriClient';
import { AnimatePresence, motion } from 'framer-motion';
import { Sun, Volume2, VolumeX } from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { motionTokens } from '../../animations/motion-tokens';
import { useAmbientColor } from '../../design-system/ambient-color';
import { useI18n } from '../../localization';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import { useMediaClassification } from '../../media/useMediaClassification';
import { useThrottledSpectrum } from '../../media/spectrumBus';
import type { MediaContentType } from '../../media/MediaTypeClassifier';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  DynamicIslandState,
  LightingStudioConfig,
  MediaSessionInfo,
  SmartIslandPosition,
} from '../../types/liquidGlass';
import { DynamicIslandCompact } from './DynamicIslandCompact';
import type { HubTab } from './DynamicIslandExpanded';
import {
  type ResolvedVisualSilhouette,
  type SecondaryActivityItem,
} from './IslandStateMachine';

import { interactionTracer } from './interactionTrace';
import { loadExpandedShell, prefetchFirstHoverTarget } from './expandedPrefetch';

// Lazy-load expanded hub, media player, in-island lighting studio, and quick lighting popover so
// an idle compact Dynamic Island never parses or allocates expanded/media/control-center subtrees.
const DynamicIslandExpanded = lazy(() => {
  interactionTracer.markExpandedShellImportStart();
  return loadExpandedShell().then((m) => ({ default: m.DynamicIslandExpanded }));
});
const IslandLightingStudioView = lazy(() =>
  import('./IslandLightingStudioView').then((m) => ({ default: m.IslandLightingStudioView }))
);
const DynamicIslandPlayer = lazy(() =>
  import('./DynamicIslandPlayer').then((m) => ({ default: m.DynamicIslandPlayer }))
);
const QuickLightingPopover = lazy(() =>
  import('./QuickLightingPopover').then((m) => ({ default: m.QuickLightingPopover }))
);
import {
  resolveVisualSilhouetteForController,
} from './state/IslandController';
import { useIslandController } from './state/useIslandController';
import type {
  DownloadActivityPayload,
  NotificationActivityPayload,
} from './state/islandTypes';
import { MinimalActivityPill } from './MinimalActivityPill';
import { SMART_COMPACT_SIZE, SmartCompactContent } from './smart/SmartCompactContent';
import { SmartRecenterPill } from './smart/SmartRecenterPill';
import { MUSIC_SIDE_HUD_EXTRA, computeSmartFootprint } from './smart/smartSettings';
import { NotchCompactContent } from './NotchCompactContent';
import type { NotchHubPage } from './notch/NotchChrome';
import { IslandSystemHud } from './notch/IslandSystemHud';
import type { ActiveIslandHud } from './notch/useIslandHud';
import {
  attachIslandDragDropListener,
  resolveIslandDropAction,
  useFileShelf,
} from './notch/useFileShelf';
import { usePinnedApps } from './notch/usePinnedApps';
import { useIslandHud } from './notch/useIslandHud';
import { DynamicIslandGlass } from './DynamicIslandGlass';
import { IslandAppearanceContext } from './islandAppearanceContext';
import { formatNotificationCount, getIslandTheme, resolveIslandControlTokens } from './islandThemes';
import type { EntrancePresetId } from '../../animations/entrance/entrance-presets';
import {
  MUSIC_VIEW_ORDER,
  MUSIC_VIEW_STORAGE_KEY,
  nextMusicViewMode,
  VINYL_DECK_SIZE,
  type MusicViewMode,
} from '../../media/musicViewStorage';
import { SideHudPill } from './SideHudPill';
import { useLikedTrack } from '../../media/useLikedTrack';
import type { EntranceStage } from '../../animations/entrance/entrance-presets';
import type { IslandPinnedMediaSettings } from '../../types/liquidGlass';
import {
  detectMediaProvider,
  isPinnedSession,
  normalizePinnedMedia,
  normalizeTimerActivity,
  resolveIslandActivity,
} from './activity/islandActivityCoordinator';
import { useTimerActivityStatus } from './activity/useTimerActivity';
import { IslandTimerCompact } from './activity/IslandTimerCompact';
import { PinnedBadge, PinnedMediaUnavailable } from './activity/PinnedMediaControls';
import { IslandDismissButton } from './activity/IslandDismissButton';
import { isQueueSupportedPath } from '../../media/queueHelpers';
import { useNextUpTrack, useQueueStore } from '../../stores/useQueueStore';
import { UpNextHoverChip } from '../queue/UpNextHoverChip';

import {
  ACCESSORY_GAP,
  ISLAND_PORTAL_SELECTOR,
  computeIslandWindowStateHint,
  computeStableLayoutBounds,
  isElementWithinIslandBoundary,
  measureInteractiveHitShapes,
  resolveActiveIslandView,
  shouldShowPageDock,
} from './windowGeometry';
import { onTimerCompleted, useNotchTimers } from './notch/notchStores';
import { edgeCueFor } from './notch/islandHudQueue';
import { IslandPageDock, normalizePageDock, TOP_DOCK_HEIGHT } from './notch/IslandPageDock';
import { IslandPinOpenContext, type IslandPinOpen } from './activity/islandPinOpenContext';
import type { IslandVisibilityState } from './visibility/IslandVisibilityController';


export const DEFAULT_LIGHTING_CONFIG: LightingStudioConfig = {
  preset: 'liquid-energy',
  mode: 'orb',
  palette_id: 'cyan-teal',
  primary_color: '#38BDF8',
  secondary_color: '#14B8A6',
  accent_color: '#60A5FA',
  audio_sensitivity: 1.0,
  bass_sensitivity: 1.15,
  mid_sensitivity: 1.0,
  treble_sensitivity: 1.05,
  noise_threshold: 0.015,
  depth_3d: 0.75,
  distortion: 0.55,
  glow_intensity: 0.72,
  particle_density: 0.7,
  quality: 'high',
  fps_limit: 60,
  audio_reactivity_enabled: true,
  beat_detection_enabled: true,
  beat_threshold: 1.35,
  attack_speed: 0.55,
  release_speed: 0.22,
  smoothing: 0.35,
  color_mode: 'auto_adaptive',
  ambient_sync_enabled: true,
  adaptive_contrast_enabled: true,
  custom_contrast_protection: true,
  adaptive_palette_intensity: 0.85,
  color_transition_ms: 900,
  contrast_strength: 0.78,
  highlight_intensity: 0.75,
};

export const ISLAND_DIMENSIONS: Record<
  DynamicIslandMode,
  { width: number; height: number; radius: number }
> = {
  compact: { width: 264, height: 42, radius: 21 },
  system_status: { width: 368, height: 56, radius: 28 },
  notification: { width: 404, height: 92, radius: 30 },
  media: { width: 436, height: 186, radius: 32 },
  interactive: { width: 424, height: 188, radius: 32 },
  expanded: { width: 476, height: 316, radius: 32 },
};

export function resolveIslandCardDimensions(
  mode: DynamicIslandMode,
  contentType: MediaContentType,
  hasSession: boolean,
  musicViewMode: MusicViewMode = 'compact_bar',
  _lyricsOpen = false
): { width: number; height: number; radius: number } {
  if (mode === 'compact' && hasSession && contentType === 'music') {
    // Vinyl pill compact: spinning disc + "Title • Artist" + timeline + transport controls.
    return { width: 384, height: 56, radius: 28 };
  }
  if (mode !== 'media') {
    return ISLAND_DIMENSIONS[mode];
  }
  if (!hasSession) {
    return { width: 424, height: 168, radius: 30 };
  }
  switch (contentType) {
    case 'music':
      switch (musicViewMode) {
        case 'compact_pill':
          return { width: 416, height: 68, radius: 34 };
        case 'radial_studio':
          return { width: 720, height: 236, radius: 28 };
        case 'vinyl_deck':
          return { ...VINYL_DECK_SIZE, radius: 30 };
        case 'artwork_hero':
          return { width: 308, height: 458, radius: 28 };
        case 'lyrics_card':
          return { width: 486, height: 296, radius: 28 };
        default:
          return { width: 452, height: 186, radius: 30 };
      }
    case 'video':
      return { width: 484, height: 220, radius: 30 };
    case 'livestream':
      return { width: 484, height: 176, radius: 30 };
    default:
      return { width: 484, height: 186, radius: 30 };
  }
}

interface DynamicIslandProps {
  state: DynamicIslandState;
  lighting?: LightingStudioConfig;
  spectrum?: AudioSpectrumFrame;
  accentHex?: string;
  darkMode?: boolean;
  tone?: 'dark' | 'light' | 'adaptive';
  isDesktopOverlay?: boolean;
  /** Representative backdrop estimate for in-app preview stages (ignored on desktop overlay). */
  stageBackdrop?: { luminance: number; color: string; contrast: number } | null;
  dismissOnOutsideClick?: boolean;
  onModeChange: (mode: DynamicIslandMode) => void;
  onUpdateMedia?: (media: MediaSessionInfo) => void;
  onMediaAction?: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onSeekMedia?: (positionSeconds: number) => Promise<boolean> | void;
  onSelectSession?: (sessionId: string | null) => void;
  onSetVolume?: (percent: number) => void;
  onToggleMute?: (muted: boolean) => void;
  onSetBrightness?: (percent: number) => void;
  onToggleThemeMode?: () => void;
  onToggleAudioReactivity?: (enabled: boolean) => void;
  onChangeLighting?: (patch: Partial<LightingStudioConfig>) => void;
  onQuickPopoverOpenChange?: (open: boolean) => void;
  onLayoutBoundsChange?: (width: number, height: number) => void;
  onSilhouetteChange?: (silhouette: ResolvedVisualSilhouette) => void;
  onDismissNotification?: (notificationId?: string | null, collapseAfter?: boolean) => void;
  onOpenFullLightingStudio?: () => void;
  openQuickSettingsNonce?: number;
  /** Optional preview HUD override (used by Studio Media preview). */
  systemHudOverride?: ActiveIslandHud | null;
  /** Replay request for the entrance animation on the real glass surface. */
  entranceReplay?: {
    nonce: number;
    preset?: EntrancePresetId | null;
    surface?: 'notch' | 'dynamic_island' | null;
    /** The overlay window is being shown again (unparked): wait for the compositor; honour `enabled`. */
    reveal?: boolean;
    force?: boolean;
  };
  /** Exit request (overlay closing): plays the entrance backwards, then `onExitComplete`. */
  exitRequest?: { nonce: number; preset?: EntrancePresetId | null; force?: boolean } | null;
  onExitComplete?: (nonce: number) => void;
  onEntranceStage?: (stage: EntranceStage) => void;
  /** Visibility dimension (owned by IslandVisibilityController in the overlay). */
  visibilityState?: IslandVisibilityState;
  /** Hover "hide temporarily" button; omitted = no button (static previews). */
  onTemporaryDismiss?: () => void;
  onHoverChange?: (hovered: boolean) => void;
  /** Persist pinned-media changes; omitted = pinning unavailable on this surface. */
  onUpdatePinnedMedia?: (next: IslandPinnedMediaSettings) => void;
  /** Persist Quick Controls active highlight color changes. */
  onChangeQuickActiveColor?: (color: string) => void;
  /** Smart Island compacted the island to stay clear of the foreground app's UI. */
  smartCompact?: boolean;
  /** Current Smart Island placement (`default` center, `compact`, `left`, or `right`). */
  smartPosition?: SmartIslandPosition;
  /** Smart Island moved the island off its default spot (side, or compact for a collision):
   *  renders a magnetic homing pill beside the island & in Control Center. */
  onSmartRecenter?: () => void;
  /** Resting footprint (DIPs, no hover/expanded growth), notch silhouette, user interaction. */
  /** Smart Island hid the window natively (fullscreen app, our own player): no pointer-leave. */
  smartAutoHidden?: boolean;
  /** Studio preview helper: shows Hide 15s immediately without hover dwell (never used in overlay). */
  previewControlsVisible?: boolean;
  /** Studio preview helper: showcases the Notification Count capsule without promoting a notification to primary. */
  previewNotificationCount?: number;
  onSmartFootprintChange?: (
    width: number,
    height: number,
    compactWidth: number,
    notch: boolean,
    interacting: boolean
  ) => void;
}

/**
 * Public Dynamic Island. When no `spectrum` prop is given it subscribes to the shared,
 * throttled audio spectrum bus so only this subtree re-renders (≈20 Hz) — not the providers
 * or pages above it.
 */
export function DynamicIsland(props: DynamicIslandProps) {
  return <DynamicIslandView {...props} />;
}

function DynamicIslandView({
  state,
  lighting = DEFAULT_LIGHTING_CONFIG,
  spectrum,
  accentHex = '#38BDF8',
  darkMode = true,
  tone = 'adaptive',
  isDesktopOverlay = false,
  stageBackdrop = null,
  dismissOnOutsideClick = false,
  onModeChange,
  onUpdateMedia,
  onMediaAction,
  onSeekMedia,
  onSelectSession,
  onSetVolume,
  onToggleMute,
  onSetBrightness,
  onToggleThemeMode,
  onToggleAudioReactivity,
  onChangeLighting,
  onQuickPopoverOpenChange,
  onLayoutBoundsChange,
  onSilhouetteChange,
  onDismissNotification,
  onOpenFullLightingStudio,
  openQuickSettingsNonce,
  systemHudOverride,
  entranceReplay,
  exitRequest,
  onExitComplete,
  onEntranceStage,
  visibilityState = 'VISIBLE',
  onTemporaryDismiss,
  onHoverChange,
  onUpdatePinnedMedia,
  onChangeQuickActiveColor,
  smartCompact = false,
  smartPosition = 'default',
  onSmartRecenter,
  smartAutoHidden = false,
  previewControlsVisible = false,
  previewNotificationCount = 0,
  onSmartFootprintChange,
}: DynamicIslandProps) {
  const { reducedMotion } = useMotionEngine();
  const [entranceStage, setEntranceStage] = useState<EntranceStage>('COMPLETE');
  const handleGlassEntranceStage = (stage: EntranceStage) => {
    setEntranceStage(stage);
    onEntranceStage?.(stage);
  };
  const { formatTime, locale, t } = useI18n();
  const { classification, setClassificationOverride } = useMediaClassification(state.media);
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const shelf = useFileShelf();
  const pinnedApps = usePinnedApps();

  const { controller, snapshot: ctrl, dispatch: dispatchController } = useIslandController(
    state.config
  );
  const primaryActivity = ctrl.primaryActivityId
    ? ctrl.activities[ctrl.primaryActivityId] ?? null
    : null;
  const inLightingStudio = primaryActivity?.type === 'LIGHTING';
  const hovered = ctrl.interaction.hovered;
  const pressed = ctrl.interaction.pressed;
  const focusWithin = ctrl.interaction.focusWithin;
  const fileDragActive = ctrl.interaction.dragging;
  const islandPinned = ctrl.interaction.pinned;
  const pinOpen = useMemo<IslandPinOpen>(
    () => ({
      pinned: islandPinned,
      setPinned: (pinned) => dispatchController({ type: 'SET_PINNED', pinned }),
    }),
    [islandPinned, dispatchController]
  );

  const [quickSettingsOpen, setQuickSettingsOpen] = useState(false);
  // Keep QuickLightingPopover unmounted while idle; once opened, retain for 220ms on close so
  // its exit animation finishes cleanly before releasing hooks and portal listeners.
  const [quickPopoverMounted, setQuickPopoverMounted] = useState(false);
  useEffect(() => {
    if (quickSettingsOpen) {
      setQuickPopoverMounted(true);
      return;
    }
    if (!quickPopoverMounted) return;
    const t = window.setTimeout(() => setQuickPopoverMounted(false), 240);
    return () => window.clearTimeout(t);
  }, [quickSettingsOpen, quickPopoverMounted]);

  const effectiveMode: DynamicIslandMode = useMemo<DynamicIslandMode>(() => {
    if (primaryActivity?.type === 'NOTIFICATION' && ctrl.presentation === 'EXPANDED') {
      return 'notification';
    }
    if (ctrl.presentation === 'EXPANDED') {
      if (primaryActivity?.type === 'MEDIA' && ctrl.activeExpandedView === 'media') {
        return 'media';
      }
      return ctrl.backendMode === 'interactive' ? 'interactive' : 'expanded';
    }
    if (ctrl.backendMode === 'system_status') return 'system_status';
    return 'compact';
  }, [primaryActivity?.type, ctrl.presentation, ctrl.activeExpandedView, ctrl.backendMode]);

  const vizReactivity =
    state.config.audio_visualization_enabled && lighting.audio_reactivity_enabled;
  const needsSpectrum =
    spectrum === undefined &&
    vizReactivity &&
    (state.media.is_playing || inLightingStudio);
  const liveSpectrum = useThrottledSpectrum(effectiveMode === 'compact' ? 8 : 20, needsSpectrum);
  const effectiveSpectrum = spectrum ?? liveSpectrum;

  // ---- Activity coordination (timer / pinned media / media / notification) ----------------
  const timerSettings = normalizeTimerActivity(state.config.timer_activity);
  const pinSettings = normalizePinnedMedia(state.config.pinned_media);
  const dismissSettings = state.config.temporary_dismiss;
  const timerActivity = useTimerActivityStatus(timerSettings.completion_hold_ms);
  const acknowledgeTimer = useNotchTimers((s) => s.acknowledgeTimer);
  const activity = useMemo(
    () =>
      resolveIslandActivity({
        notificationActive: effectiveMode === 'notification',
        timer: timerActivity ? { ...timerActivity, valueMs: 0, progress: 0 } : null,
        timerOnIsland: timerSettings.show_on_island,
        media: state.media,
        pinned: pinSettings,
      }),
    [
      effectiveMode,
      timerActivity,
      timerSettings.show_on_island,
      state.media.has_session,
      state.media.is_playing,
      state.media.active_session_id,
      state.media.source_app_id,
      state.media.pinned_session_available,
      pinSettings.pin_activity_enabled,
      pinSettings.always_visible,
      pinSettings.pin?.session_id,
      pinSettings.pin?.source_app_id,
    ]
  );
  const mediaProvider = detectMediaProvider(state.media);
  const { nextTrack } = useNextUpTrack();
  const showsPinnedMedia =
    activity.primary === 'pinned_media' && isPinnedSession(state.media, pinSettings.pin);

  const onHoverChangeRef = useRef(onHoverChange);
  onHoverChangeRef.current = onHoverChange;
  useEffect(() => {
    onHoverChangeRef.current?.(hovered);
  }, [hovered]);
  useEffect(() => {
    // Hidden natively: pointer-leave never arrives, so drop hover/press and transient popovers.
    if (visibilityState === 'TEMPORARILY_HIDDEN' || visibilityState === 'DISMISSING' || smartAutoHidden) {
      dispatchController({ type: 'DOCUMENT_HIDDEN' });
      setQuickSettingsOpen(false);
    }
  }, [visibilityState, smartAutoHidden, dispatchController]);
  useEffect(() => {
    if (quickSettingsOpen && ctrl.presentation !== 'EXPANDED') {
      setQuickSettingsOpen(false);
    }
  }, [quickSettingsOpen, ctrl.presentation]);
  // Page dock inside the island: derived strictly from interaction + open mode (stable ref for memo).
  const pageDock = useMemo(
    () => normalizePageDock(state.config.page_dock),
    [state.config.page_dock]
  );
  const islandOpenMode =
    effectiveMode === 'media' || effectiveMode === 'expanded' || effectiveMode === 'interactive';

  const dismissButtonVisible =
    Boolean(onTemporaryDismiss) &&
    dismissSettings?.enabled !== false &&
    hovered &&
    (visibilityState === 'VISIBLE' || visibilityState === 'HOVERED');
  const { liked, toggleLiked } = useLikedTrack(state.media);
  useEffect(() => {
    if (openQuickSettingsNonce && openQuickSettingsNonce > 0) {
      setQuickSettingsOpen(true);
      dispatchController({ type: 'OPEN_QUICK_CONTROLS', section: 'quick' });
    }
  }, [openQuickSettingsNonce, dispatchController]);
  const [musicViewMode, setMusicViewMode] = useState<MusicViewMode>(() => {
    const pref = state.config.default_media_presentation;
    const prefView: MusicViewMode | null =
      pref === 'compact_pill' ||
      pref === 'compact_bar' ||
      pref === 'artwork_hero' ||
      pref === 'lyrics_card' ||
      pref === 'radial_studio' ||
      pref === 'vinyl_deck'
        ? pref
        : null;
    if (!isDesktopOverlay && prefView) return prefView;
    const saved = window.localStorage.getItem(MUSIC_VIEW_STORAGE_KEY) as MusicViewMode | null;
    if (saved && MUSIC_VIEW_ORDER.includes(saved)) return saved;
    return prefView ?? 'compact_bar';
  });
  const [lyricsOpen, setLyricsOpen] = useState(false);
  useEffect(() => {
    if (isDesktopOverlay) {
      window.localStorage.setItem(MUSIC_VIEW_STORAGE_KEY, musicViewMode);
    }
  }, [isDesktopOverlay, musicViewMode]);

  const prevDefaultPresRef = useRef(state.config.default_media_presentation);
  useEffect(() => {
    const nextPref = state.config.default_media_presentation;
    if (nextPref && nextPref !== prevDefaultPresRef.current) {
      prevDefaultPresRef.current = nextPref;
      if (
        nextPref === 'compact_pill' ||
        nextPref === 'artwork_hero' ||
        nextPref === 'lyrics_card' ||
        nextPref === 'radial_studio' ||
        nextPref === 'vinyl_deck' ||
        nextPref === 'compact_bar'
      ) {
        setMusicViewMode(nextPref);
      }
    }
  }, [state.config.default_media_presentation]);

  const [localVol, setLocalVol] = useState(state.telemetry.volume_percent);
  const [localMuted, setLocalMuted] = useState(state.telemetry.muted);
  const [localMic, setLocalMic] = useState(state.telemetry.mic_active);
  const [localBrightness, setLocalBrightness] = useState(state.telemetry.brightness_percent ?? 80);
  const [clockText, setClockText] = useState(() =>
    formatTime(new Date(), { hour: '2-digit', minute: '2-digit' })
  );

  const rootWrapperRef = useRef<HTMLDivElement | null>(null);
  const islandAnchorRef = useRef<HTMLDivElement | null>(null);
  const onQuickPopoverOpenChangeRef = useRef(onQuickPopoverOpenChange);
  const onLayoutBoundsChangeRef = useRef(onLayoutBoundsChange);
  const onSilhouetteChangeRef = useRef(onSilhouetteChange);
  onQuickPopoverOpenChangeRef.current = onQuickPopoverOpenChange;
  onLayoutBoundsChangeRef.current = onLayoutBoundsChange;
  onSilhouetteChangeRef.current = onSilhouetteChange;

  const volumeCommitTimer = useRef<number | null>(null);
  const brightnessCommitTimer = useRef<number | null>(null);
  const hadPhysicalPointerRef = useRef(false);
  const lastPushedModeRef = useRef<DynamicIslandMode>(state.mode);

  const configuredAppearance = state.config.appearance_mode ?? 'adaptive';
  useEffect(() => {
    dispatchController({ type: 'SET_APPEARANCE_MODE', mode: configuredAppearance });
  }, [configuredAppearance, dispatchController]);

  useEffect(() => {
    dispatchController({
      type: 'SYNC_BACKEND_STATE',
      backendMode: state.mode,
      config: state.config,
      media: state.media,
      contentType: classification.type,
      pinnedSession: isPinnedSession(state.media, pinSettings.pin),
      pinnedUnavailable: activity.primary === 'pinned_unavailable',
      hasUpcomingQueue: Boolean(nextTrack),
      timer: timerActivity ? { ...timerActivity, valueMs: 0, progress: 0 } : null,
      timerOnIsland: timerSettings.show_on_island,
      activeNotification: state.active_notification ?? null,
      notificationQueue: state.notification_queue ?? [],
      shelfCount: shelf.items.length,
    });
  }, [
    state.mode,
    state.config,
    state.media,
    classification.type,
    activity.primary,
    nextTrack,
    timerActivity,
    timerSettings.show_on_island,
    state.active_notification,
    state.notification_queue,
    previewNotificationCount,
    shelf.items.length,
    pinSettings.pin,
    dispatchController,
  ]);

  const silhouette = resolveVisualSilhouetteForController(ctrl);
  const [activeHubTab, setActiveHubTab] = useState<HubTab>(
    state.media.has_session ? 'media' : 'widgets'
  );
  useEffect(() => {
    onSilhouetteChangeRef.current?.(silhouette);
  }, [silhouette]);

  useEffect(() => {
    if (
      ctrl.presentation === 'EXPANDED' &&
      ctrl.activeExpandedView &&
      ctrl.activeExpandedView !== 'lighting'
    ) {
      setActiveHubTab(ctrl.activeExpandedView as HubTab);
    }
  }, [ctrl.presentation, ctrl.activeExpandedView]);

  useEffect(() => {
    setLocalVol(state.telemetry.volume_percent);
    setLocalMuted(state.telemetry.muted);
    setLocalMic(state.telemetry.mic_active);
    if (typeof state.telemetry.brightness_percent === 'number') {
      setLocalBrightness(state.telemetry.brightness_percent);
    }
  }, [
    state.telemetry.volume_percent,
    state.telemetry.muted,
    state.telemetry.mic_active,
    state.telemetry.brightness_percent,
  ]);

  useEffect(() => {
    setClockText(formatTime(new Date(), { hour: '2-digit', minute: '2-digit' }));
    const id = window.setInterval(() => {
      setClockText(formatTime(new Date(), { hour: '2-digit', minute: '2-digit' }));
    }, 15_000);
    return () => window.clearInterval(id);
  }, [formatTime, locale]);

  useEffect(() => {
    onQuickPopoverOpenChangeRef.current?.(quickSettingsOpen);
    dispatchController({ type: 'ACTIVE_CONTROL_CHANGE', active: quickSettingsOpen });
  }, [quickSettingsOpen, dispatchController]);

  useEffect(() => {
    if (
      effectiveMode === 'compact' &&
      quickSettingsOpen &&
      primaryActivity?.type !== 'QUICK_CONTROLS'
    ) {
      setQuickSettingsOpen(false);
    }
  }, [effectiveMode, quickSettingsOpen, primaryActivity?.type]);

  // Sync frontend-driven presentation changes to backend/host without feedback loops.
  // Passive hover expansion stays owned solely by IslandController (HWND geometry & hit-regions
  // are pushed directly without round-tripping Rust `set_mode` / `open_or_update` echoes).
  useEffect(() => {
    if (effectiveMode === state.mode) {
      lastPushedModeRef.current = state.mode;
      return;
    }
    if (ctrl.interaction.expansionReason === 'hover' && effectiveMode !== 'compact') {
      return;
    }
    const controllerOverride =
      effectiveMode === 'notification' ||
      (effectiveMode === 'compact' && (state.mode === 'media' || state.mode === 'notification'));
    if (ctrl.lastTransitionReason.startsWith('Synced backend state') && !controllerOverride) {
      lastPushedModeRef.current = state.mode;
      return;
    }
    if (effectiveMode !== lastPushedModeRef.current) {
      lastPushedModeRef.current = effectiveMode;
      onModeChangeRef.current(effectiveMode);
    }
  }, [effectiveMode, state.mode, ctrl.lastTransitionReason, ctrl.interaction.expansionReason]);

  // Notify backend when a controller-managed backend notification expires naturally.
  const prevPrimaryNotifRef = useRef<{ activityId: string; itemIds: string[] } | null>(null);
  useEffect(() => {
    const prev = prevPrimaryNotifRef.current;
    if (
      prev &&
      prev.activityId.startsWith('notif-backend:') &&
      ctrl.activities[prev.activityId]?.status === 'EXPIRED'
    ) {
      const collapseAfter = ctrl.presentation !== 'EXPANDED' && !ctrl.interaction.pinned;
      for (const itemId of prev.itemIds) {
        onDismissNotification?.(itemId, collapseAfter);
      }
    }
    if (primaryActivity?.type === 'NOTIFICATION') {
      const payload = primaryActivity.payload as NotificationActivityPayload;
      prevPrimaryNotifRef.current = {
        activityId: primaryActivity.id,
        itemIds: payload.items.map((i) => i.id),
      };
    } else {
      prevPrimaryNotifRef.current = null;
    }
  }, [
    primaryActivity,
    ctrl.activities,
    ctrl.presentation,
    ctrl.interaction.pinned,
    onDismissNotification,
  ]);

  // Smart Island compact form: only for the resting island (compact / media), never while the
  // user hovers it or has a panel open — then the full content is back.
  const smartCompactActive =
    smartCompact &&
    !hovered &&
    !fileDragActive &&
    !inLightingStudio &&
    !quickSettingsOpen &&
    !islandPinned &&
    (effectiveMode === 'compact' || effectiveMode === 'media');
  const showMusicSideHuds =
    !smartCompactActive &&
    !inLightingStudio &&
    effectiveMode === 'media' &&
    state.media.has_session &&
    classification.type === 'music' &&
    musicViewMode === 'artwork_hero';

  // Coordinator capsules first (timer / active media / always-visible pin), then controller secondary activities.
  const secondaryItems = useMemo<SecondaryActivityItem[]>(() => {
    const items: SecondaryActivityItem[] = [];
    const seenIds = new Set<string>();
    for (const kind of activity.secondary) {
      if (kind === 'timer') {
        items.push({ id: 'timer-activity', kind: 'timer', label: '', active: true });
        seenIds.add('system-task:timer');
      } else if (state.media.has_session) {
        const id = kind === 'pinned_media' ? 'pinned-media' : 'active-media';
        items.push({
          id,
          kind: 'media',
          label: state.media.title,
          sublabel: state.media.artist || state.media.source_app_name,
          sessionId: state.media.active_session_id || undefined,
          active: state.media.is_playing,
          pinned: kind === 'pinned_media',
        });
        seenIds.add('media:active');
      }
    }

    let secondaryNotifTotal = 0;
    let secondaryNotifSublabel: string | undefined;

    for (const secId of ctrl.secondaryActivityIds) {
      if (seenIds.has(secId)) continue;
      const act = ctrl.activities[secId];
      if (!act) continue;
      if (act.type === 'DOWNLOAD') {
        const p = act.payload as DownloadActivityPayload;
        items.push({
          id: act.id,
          kind: 'download',
          label: p.title,
          sublabel: p.speedText ?? `${Math.round(p.progressPercent)}%`,
          progressPercent: p.progressPercent,
          active: true,
        });
      } else if (act.type === 'NOTIFICATION') {
        const p = act.payload as NotificationActivityPayload;
        secondaryNotifTotal += Math.max(1, p.count);
        if (!secondaryNotifSublabel) secondaryNotifSublabel = p.latest.title;
      } else if (act.type === 'CLIPBOARD') {
        items.push({
          id: act.id,
          kind: 'clipboard',
          label: 'Clip',
          active: true,
        });
      } else if (act.type === 'SYSTEM_TASK') {
        items.push({
          id: act.id,
          kind: 'system_task',
          label: (act.payload as { label?: string }).label ?? 'Task',
          active: true,
        });
      } else if (act.type === 'LIGHTING') {
        items.push({
          id: act.id,
          kind: 'lighting',
          label: 'FFT',
          active: true,
        });
      }
    }

    const sessions = state.media.sessions ?? [];
    for (const s of sessions) {
      if (s.session_id !== state.media.active_session_id) {
        items.push({
          id: `session:${s.session_id}`,
          kind: 'media',
          label: s.title,
          sublabel: s.source_app_name,
          sessionId: s.session_id,
          active: s.is_playing,
        });
      }
    }
    const aggregatedNotifCount = Math.max(
      secondaryNotifTotal,
      state.notification_queue?.length ?? 0,
      previewNotificationCount > 0 ? Math.floor(previewNotificationCount) : 0
    );
    if (aggregatedNotifCount > 0) {
      items.push({
        id: 'notif-queue',
        kind: 'notification',
        label: formatNotificationCount(aggregatedNotifCount, { prefixPlus: true }),
        sublabel: secondaryNotifSublabel,
        count: aggregatedNotifCount,
        active: true,
      });
    }
    if (shelf.items.length > 0) {
      items.push({
        id: 'shelf-items',
        kind: 'shelf',
        label: `${shelf.items.length}`,
      });
    }
    return items;
  }, [
    activity.secondary,
    ctrl.secondaryActivityIds,
    ctrl.activities,
    state.media.has_session,
    state.media.title,
    state.media.artist,
    state.media.source_app_name,
    state.media.active_session_id,
    state.media.is_playing,
    state.media.sessions,
    state.notification_queue,
    previewNotificationCount,
    shelf.items.length,
  ]);

  // Right accessory rail: secondary capsules AND/OR magnetic Smart Island Recenter beacon AND/OR hover Up Next chip.
  const showRecenterPill = Boolean(onSmartRecenter) && !inLightingStudio && !showMusicSideHuds;
  const showUpNextHoverPill =
    hovered &&
    Boolean(nextTrack) &&
    state.media.has_session &&
    !inLightingStudio &&
    !showMusicSideHuds &&
    !smartCompactActive &&
    effectiveMode !== 'expanded' &&
    effectiveMode !== 'interactive';
  const secondaryAllowed =
    secondaryItems.length > 0 &&
    !inLightingStudio &&
    !showMusicSideHuds &&
    effectiveMode !== 'expanded' &&
    effectiveMode !== 'interactive';
  const pillsAllowed = secondaryAllowed || showRecenterPill || showUpNextHoverPill;
  const isOverlayShowing = visibilityState === 'VISIBLE' || visibilityState === 'HOVERED';
  const showSecondaryPills = secondaryAllowed && isOverlayShowing;
  const showRecenterBeacon = showRecenterPill && isOverlayShowing;
  const showUpNextRail = showUpNextHoverPill && isOverlayShowing;

  const idleW = state.config.idle_width ?? 264;
  const idleH = state.config.idle_height ?? 42;
  const expandedW = state.config.expanded_width ?? 476;
  const expandedH = state.config.expanded_height ?? 316;
  const configuredRadius = state.config.corner_radius ?? 30;
  const hoverExpandedVisual =
    hovered && state.config.enable_hover_expansion !== false;

  const isCompactMediaPill =
    effectiveMode === 'media' &&
    state.media.has_session &&
    classification.type === 'music' &&
    musicViewMode === 'compact_pill';
  const islandInteracting =
    hovered || pressed || quickSettingsOpen || focusWithin || fileDragActive;
  const topDockActive = shouldShowPageDock({
    pageDockEnabled: pageDock.enabled,
    islandOpenMode,
    inLightingStudio,
    isCompactMediaPill,
    smartCompactActive,
    isOverlayShowing,
    silhouette,
    islandInteracting,
    openByDefault: pageDock.open_by_default,
    pinnedOpen: ctrl.interaction.pinned,
  });
  const topDockExtra = topDockActive ? TOP_DOCK_HEIGHT : 0;

  const { natural: naturalDims, resting: restingDims, compactHoverWidth } = useMemo(() => {
    const padTopDock = (d: { width: number; height: number; radius: number }) => ({
      ...d,
      height: d.height + topDockExtra,
    });
    const build = (hoverExpandedVisual: boolean) => {
      if (inLightingStudio) {
        return {
          width: Math.max(400, expandedW - 20),
          height: 224,
          radius: configuredRadius,
        };
      }
      if (effectiveMode === 'compact') {
        if (silhouette === 'notch') {
          if (state.media.has_session) {
            // Compact active media pill in Notch: artwork/poster + scrolling title/artist + timeline + transport.
            return {
              width: hoverExpandedVisual ? 408 : Math.max(376, idleW),
              height: 52,
              radius: 22,
            };
          }
          return hoverExpandedVisual
            ? {
                width: Math.max(idleW + 160, 460),
                height: Math.max(idleH, 40),
                radius: 18,
              }
            : {
                // Idle info strip: clock + date | camera | CPU / RAM / battery / network.
                width: Math.max(440, idleW + 120),
                height: Math.max(34, Math.round(idleH * 0.82)),
                radius: 17,
              };
        }
        if (state.media.has_session) {
          return { width: 384, height: 56, radius: Math.min(configuredRadius, 28) };
        }
        return hoverExpandedVisual
          ? {
              width: Math.max(idleW + 84, 356),
              height: Math.max(idleH + 2, 44),
              radius: Math.round(Math.max(idleH + 2, 44) / 2),
            }
          : {
              width: idleW,
              height: idleH,
              radius: Math.round(idleH / 2),
            };
      }
      if (effectiveMode === 'expanded' || effectiveMode === 'interactive') {
        if (activeHubTab === 'calendar') {
          return padTopDock({ width: 504, height: 214, radius: Math.min(configuredRadius, 28) });
        }
        if (activeHubTab === 'system') {
          return padTopDock({ width: 520, height: 224, radius: Math.min(configuredRadius, 28) });
        }
        if (activeHubTab === 'screen_time') {
          return padTopDock({ width: 508, height: 216, radius: Math.min(configuredRadius, 28) });
        }
        if (activeHubTab === 'quick') {
          return padTopDock({ width: 508, height: 216, radius: Math.min(configuredRadius, 28) });
        }
        if (activeHubTab === 'utilities') {
          return padTopDock({ width: 404, height: 336, radius: Math.min(configuredRadius, 28) });
        }
        if (activeHubTab === 'todolist') {
          return padTopDock({ width: 456, height: 222, radius: Math.min(configuredRadius, 26) });
        }
        if (activeHubTab === 'widgets') {
          return padTopDock({ width: 520, height: 228, radius: Math.min(configuredRadius, 26) });
        }
        if (activeHubTab === 'clipboard') {
          return padTopDock({ width: 520, height: 224, radius: Math.min(configuredRadius, 26) });
        }
        if (activeHubTab === 'audio_studio') {
          return padTopDock({ width: 484, height: 218, radius: Math.min(configuredRadius, 26) });
        }
        if (activeHubTab === 'apps') {
          return padTopDock({ width: 484, height: 236, radius: Math.min(configuredRadius, 26) });
        }
        if (activeHubTab === 'notifications') {
          return padTopDock({ width: 492, height: 256, radius: Math.min(configuredRadius, 26) });
        }
        if (activeHubTab === 'queue') {
          return padTopDock({ width: 536, height: 320, radius: Math.min(configuredRadius, 28) });
        }
        return padTopDock({ width: expandedW, height: expandedH, radius: configuredRadius });
      }
      if (effectiveMode === 'notification') {
        return {
          width: Math.max(436, expandedW - 32),
          height: 92,
          radius: configuredRadius,
        };
      }
      if (
        silhouette === 'notch' &&
        effectiveMode === 'media' &&
        classification.type === 'music' &&
        state.media.has_session
      ) {
        if (musicViewMode === 'compact_pill') {
          return { width: 416, height: 58, radius: 24 };
        }
        if (musicViewMode === 'lyrics_card') {
          return padTopDock({ width: 640, height: 212, radius: 24 });
        }
        if (musicViewMode === 'compact_bar') {
          return padTopDock(
            lyricsOpen
              ? { width: 640, height: 212, radius: 24 }
              : { width: 448, height: 186, radius: 24 }
          );
        }
      }
      const base = resolveIslandCardDimensions(
        effectiveMode,
        classification.type,
        state.media.has_session,
        musicViewMode,
        lyricsOpen
      );
      return padTopDock({
        ...base,
        radius:
          musicViewMode === 'artwork_hero' ? base.radius : Math.min(36, configuredRadius),
      });
    };
    const natural = build(hoverExpandedVisual);
    const resting = build(false);
    const compactHoverWidth =
      effectiveMode === 'compact' && !inLightingStudio
        ? build(state.config.enable_hover_expansion !== false).width
        : natural.width;
    return { natural, resting, compactHoverWidth };
  }, [
    inLightingStudio,
    expandedW,
    expandedH,
    configuredRadius,
    effectiveMode,
    state.media.has_session,
    classification.type,
    silhouette,
    activeHubTab,
    hoverExpandedVisual,
    idleW,
    idleH,
    musicViewMode,
    lyricsOpen,
    topDockExtra,
  ]);

  const dims = smartCompactActive
    ? {
        ...SMART_COMPACT_SIZE,
        radius: silhouette === 'notch' ? 14 : SMART_COMPACT_SIZE.height / 2,
      }
    : naturalDims;

  // Compute full interactive footprint (including Brightness/Volume SideHUDs, Secondary Pills, and 36px Notch ears).
  // Page Dock now lives integrated at the top inside the open Dynamic Island shell.
  const showPageDock = topDockActive && isOverlayShowing;

  // ---- Accessory rails ---------------------------------------------------------------------
  // The island never moves: the hide button (left rail) and activity capsules (right rail) are
  // absolutely positioned at its edges, past the notch ears, centred on its FIRST row. The
  // window reserves the same room on both sides, so it stays centred and never resizes on hover.
  // The glass box already includes the notch ears; nudge a little further so the capsules clear
  // the flared top corners without floating away from the body.
  const accessoryOffset = ACCESSORY_GAP + (silhouette === 'notch' ? 4 : 0);
  const accessoryRowH = Math.min(dims.height, 52);
  const accessoryCenterY = accessoryRowH / 2;
  const capsuleH = Math.min(36, Math.max(30, accessoryRowH - 8));
  const pillRailRef = useRef<HTMLDivElement | null>(null);
  const [pillRailW, setPillRailW] = useState(0);
  const pillsVisibleRef = useRef(showSecondaryPills || showRecenterBeacon);
  pillsVisibleRef.current = showSecondaryPills || showRecenterBeacon;
  useEffect(() => {
    const el = pillRailRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      // Snap to 8px steps: ticking digits don't resize the window every second, and an even
      // step grows both sides equally (no half-pixel shift of the centred island).
      setPillRailW(Math.ceil(el.getBoundingClientRect().width / 8) * 8);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layoutBounds = useMemo(
    () =>
      computeStableLayoutBounds({
        dimsWidth: dims.width,
        dimsHeight: dims.height,
        compactHoverWidth,
        effectiveMode,
        hovered,
        hoverExpandedVisual,
        smartCompactActive,
        inLightingStudio,
        showMusicSideHuds,
        musicSideHudExtra: MUSIC_SIDE_HUD_EXTRA,
        silhouette,
        dismissVisible: dismissButtonVisible,
        accessoryOffset,
        capsuleHeight: capsuleH,
        pillsAllowed,
        pillRailWidth: pillRailW,
      }),
    [
      dims.width,
      dims.height,
      compactHoverWidth,
      effectiveMode,
      hovered,
      hoverExpandedVisual,
      smartCompactActive,
      inLightingStudio,
      showMusicSideHuds,
      pillsAllowed,
      pillRailW,
      capsuleH,
      accessoryOffset,
      dismissButtonVisible,
      silhouette,
    ]
  );

  useEffect(() => {
    onLayoutBoundsChangeRef.current?.(layoutBounds.width, layoutBounds.height);
  }, [layoutBounds.width, layoutBounds.height]);

  // ---- Smart Island input ---------------------------------------------------------------------
  // The RESTING footprint (what the island covers when nobody touches it, never the compact form,
  // so compacting cannot feed back into the decision) and whether the user is interacting:
  // placement changes wait until hover / panels / transient states are over.
  const onSmartFootprintChangeRef = useRef(onSmartFootprintChange);
  onSmartFootprintChangeRef.current = onSmartFootprintChange;
  // What Smart Island keeps clear, from the resting state only (independent of its own compact
  // decision): the body, the music side HUDs or the activity capsules beside it.
  const sideHudsAtRest =
    !inLightingStudio &&
    effectiveMode === 'media' &&
    state.media.has_session &&
    classification.type === 'music' &&
    musicViewMode === 'artwork_hero';
  const capsulesAtRest =
    secondaryItems.length > 0 &&
    !inLightingStudio &&
    effectiveMode !== 'expanded' &&
    effectiveMode !== 'interactive';
  const smartFootprint = useMemo(
    () =>
      computeSmartFootprint({
        restingWidth: restingDims.width,
        restingHeight: restingDims.height,
        notch: silhouette === 'notch',
        sideHudsAtRest,
        capsules: capsulesAtRest,
        capsuleRailWidth: pillRailW,
        capsuleGap: accessoryOffset,
      }),
    [restingDims.width, restingDims.height, silhouette, sideHudsAtRest, capsulesAtRest, pillRailW, accessoryOffset]
  );
  const smartInteracting =
    hovered ||
    pressed ||
    quickSettingsOpen ||
    inLightingStudio ||
    islandPinned ||
    (effectiveMode !== 'compact' && effectiveMode !== 'media') ||
    visibilityState === 'DISMISSING';
  useEffect(() => {
    onSmartFootprintChangeRef.current?.(
      smartFootprint.width,
      smartFootprint.height,
      smartFootprint.compactWidth,
      silhouette === 'notch',
      smartInteracting
    );
  }, [smartFootprint.width, smartFootprint.height, smartFootprint.compactWidth, silhouette, smartInteracting]);

  // Escape & Click-outside dismiss (closes Lighting Studio / Quick Settings first, otherwise collapses Expanded Island)
  useEffect(() => {
    if (effectiveMode === 'compact' && !quickSettingsOpen && !inLightingStudio && !islandPinned) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      if (quickSettingsOpen) {
        setQuickSettingsOpen(false);
        dispatchController({ type: 'CLOSE_QUICK_CONTROLS' });
        return;
      }
      if (effectiveMode === 'notification' && onDismissNotification) {
        const latestId =
          primaryActivity?.type === 'NOTIFICATION'
            ? (primaryActivity.payload as NotificationActivityPayload).latest.id
            : state.active_notification?.id ?? null;
        dispatchController({ type: 'ESCAPE' });
        const collapseAfter =
          controller.state.presentation !== 'EXPANDED' && !controller.state.interaction.pinned;
        onDismissNotification(latestId, collapseAfter);
        return;
      }
      dispatchController({ type: 'ESCAPE' });
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (!dismissOnOutsideClick) return;
      const target = ev.target as Node | null;
      if (!target) return;
      if (rootWrapperRef.current?.contains(target)) return;
      // Menus portalled out of the island (pin menu) still belong to it.
      if (target instanceof Element && target.closest('[data-island-portal]')) return;
      if (quickSettingsOpen) return; // QuickLightingPopover handles its own outside close cleanly
      if (islandPinned) return; // Pinned island remains open on outside click
      dispatchController({ type: 'OUTSIDE_CLICK' });
    };

    window.addEventListener('keydown', onKeyDown);
    if (dismissOnOutsideClick) {
      window.addEventListener('pointerdown', onPointerDown, true);
    }
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (dismissOnOutsideClick) {
        window.removeEventListener('pointerdown', onPointerDown, true);
      }
    };
  }, [
    effectiveMode,
    quickSettingsOpen,
    inLightingStudio,
    islandPinned,
    dismissOnOutsideClick,
    dispatchController,
    onDismissNotification,
    primaryActivity,
    state.active_notification?.id,
  ]);

  const hoveredRef = useRef(hovered);
  hoveredRef.current = hovered;

  useEffect(() => {
    if (hovered) {
      interactionTracer.markHoverStateCommitted();
    } else {
      interactionTracer.endHover();
    }
  }, [hovered, effectiveMode, activeHubTab]);

  // Selective idle-time prefetch for first hover: once the cold entrance finishes cleanly on the
  // desktop overlay, warm ONLY the core expanded shell and the single active landing tab (never
  // all 13 Page Dock panels, never the media player, never Quick Settings, never Three.js).
  useEffect(() => {
    if (!isDesktopOverlay || entranceStage !== 'COMPLETE') return;
    if (state.config.enable_hover_expansion === false) return;
    const landingTab: HubTab = activeHubTab;
    let cancelled = false;
    let idleId = 0;
    let timeoutId = 0;
    const run = () => {
      if (!cancelled) {
        prefetchFirstHoverTarget(landingTab);
      }
    };
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    timeoutId = window.setTimeout(() => {
      timeoutId = 0;
      if (typeof w.requestIdleCallback === 'function') {
        idleId = w.requestIdleCallback(run, { timeout: 1200 });
      } else {
        run();
      }
    }, 650);
    return () => {
      cancelled = true;
      if (timeoutId) window.clearTimeout(timeoutId);
      if (idleId && typeof w.cancelIdleCallback === 'function') {
        w.cancelIdleCallback(idleId);
      }
    };
  }, [isDesktopOverlay, entranceStage, state.config.enable_hover_expansion, activeHubTab]);

  const isTextEntryControl = (target: EventTarget | null): boolean => {
    if (!(target instanceof Element)) return false;
    if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) {
      return true;
    }
    if (target instanceof HTMLInputElement) {
      return !['range', 'checkbox', 'radio', 'button', 'submit', 'reset'].includes(
        target.type.toLowerCase()
      );
    }
    return Boolean((target as HTMLElement).isContentEditable);
  };

  const isActiveFocusControl = (target: EventTarget | null): boolean => {
    if (isTextEntryControl(target)) return true;
    if (!(target instanceof Element)) return false;
    try {
      return target.matches(':focus-visible');
    } catch {
      return false;
    }
  };

  const clearHoverAndTransientFocus = () => {
    hadPhysicalPointerRef.current = false;
    dispatchController({ type: 'POINTER_UP' });
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl instanceof HTMLElement && rootWrapperRef.current?.contains(activeEl)) {
      if (!isTextEntryControl(activeEl)) {
        activeEl.blur();
      }
    }
    if (!isTextEntryControl(typeof document !== 'undefined' ? document.activeElement : null)) {
      dispatchController({ type: 'FOCUS_WITHIN_CHANGE', active: false });
    }
    dispatchController({ type: 'POINTER_LEAVE' });
  };

  const getInteractiveHitElements = (): Element[] => {
    const els = Array.from(
      document.querySelectorAll(
        '[data-island-anchor], [data-island-hit], [data-island-portal], [data-island-popover]'
      )
    );
    if (islandAnchorRef.current && !els.includes(islandAnchorRef.current)) {
      els.unshift(islandAnchorRef.current);
    }
    return els;
  };

  const isDomHovered = () =>
    getInteractiveHitElements().some((el) => {
      try {
        return el.matches(':hover');
      } catch {
        return false;
      }
    });

  // Synchronize interactive shape hit-regions, window state, notch mode, and measured popover
  // height with `DynamicWindowManager` so Win32 hit-testing & `SetWindowRgn` stay exact without
  // trapping clicks in invisible padding, outer shadows, corners, or top margins.
  const lastHitSyncSigRef = useRef('');
  useEffect(() => {
    if (!isDesktopOverlay || !isTauriRuntime()) return;

    const closing =
      visibilityState === 'DISMISSING' ||
      visibilityState === 'TEMPORARILY_HIDDEN' ||
      Boolean(exitRequest);
    const expandedMode =
      inLightingStudio ||
      effectiveMode === 'media' ||
      effectiveMode === 'expanded' ||
      effectiveMode === 'interactive' ||
      effectiveMode === 'notification' ||
      effectiveMode === 'system_status';
    const stateHint = computeIslandWindowStateHint({
      closing,
      quickSettingsOpen,
      expandedMode,
      hovered,
      hoverExpandedVisual,
    });
    const notch = silhouette === 'notch';
    // Extend past DynamicIslandOverlay's 420ms delayed HWND shrink so post-shrink viewport
    // coordinates always land with a settled Win32 hit-region sync.
    const animUntilMs = performance.now() + 520;
    let pollTimer = 0;
    let rafId = 0;
    let resizeRafId = 0;
    let lastSyncAt = 0;
    const HIT_SYNC_ANIM_INTERVAL_MS = 68;

    const syncNow = (animating: boolean) => {
      lastSyncAt = performance.now();
      const elements = getInteractiveHitElements();
      const { regions, popoverHeight, signature } = measureInteractiveHitShapes(
        elements,
        islandAnchorRef.current,
        dims.radius
      );
      const viewportSig = `${window.innerWidth}x${window.innerHeight}`;
      const fullSig = `${stateHint}|${notch ? 1 : 0}|${animating ? 1 : 0}|${viewportSig}|${signature}`;
      if (fullSig === lastHitSyncSigRef.current) return;
      lastHitSyncSigRef.current = fullSig;
      interactionTracer.markHitRegionIpc();
      void tauriClient.setIslandHitRegions({
        stateHint,
        notch,
        animating,
        popoverHeight,
        regions,
      });
    };

    const entranceActive = entranceStage !== 'COMPLETE';
    // Force a fresh Win32 hit-region sync whenever entrance/reveal or animation stage restarts.
    if (entranceReplay?.reveal || entranceActive) {
      lastHitSyncSigRef.current = '';
    }
    syncNow(true);

    // Avoid forced synchronous layout thrashing at 120-200Hz: instead of reading
    // getBoundingClientRect() + getComputedStyle() on every rAF frame right after spring DOM
    // writes, sample hit-regions at ~15Hz during motion and always land with one final settle sync.
    const scheduleTick = () => {
      const now = performance.now();
      const remaining = animUntilMs - now;
      const stillAnimating = entranceStage !== 'COMPLETE' || remaining > 0;
      if (!stillAnimating) {
        syncNow(false);
        return;
      }
      const delay = entranceStage !== 'COMPLETE'
        ? HIT_SYNC_ANIM_INTERVAL_MS
        : Math.min(HIT_SYNC_ANIM_INTERVAL_MS, Math.max(16, remaining));
      pollTimer = window.setTimeout(() => {
        pollTimer = 0;
        rafId = window.requestAnimationFrame(() => {
          rafId = 0;
          const t = performance.now();
          const active = entranceStage !== 'COMPLETE' || t < animUntilMs;
          syncNow(active);
          if (active) scheduleTick();
        });
      }, delay);
    };
    scheduleTick();

    const handleWindowResize = () => {
      if (resizeRafId) return;
      resizeRafId = window.requestAnimationFrame(() => {
        resizeRafId = 0;
        const active = entranceStage !== 'COMPLETE' || performance.now() < animUntilMs;
        syncNow(active);
      });
    };
    window.addEventListener('resize', handleWindowResize);

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            const now = performance.now();
            if (now < animUntilMs || now - lastSyncAt < HIT_SYNC_ANIM_INTERVAL_MS) return;
            syncNow(false);
          })
        : null;
    if (ro) {
      for (const el of getInteractiveHitElements()) {
        ro.observe(el);
      }
    }

    return () => {
      if (pollTimer) window.clearTimeout(pollTimer);
      if (rafId) window.cancelAnimationFrame(rafId);
      if (resizeRafId) window.cancelAnimationFrame(resizeRafId);
      window.removeEventListener('resize', handleWindowResize);
      ro?.disconnect();
    };
  }, [
    isDesktopOverlay,
    visibilityState,
    exitRequest,
    inLightingStudio,
    effectiveMode,
    quickSettingsOpen,
    hovered,
    hoverExpandedVisual,
    silhouette,
    dims.width,
    dims.height,
    dims.radius,
    compactHoverWidth,
    pillRailW,
    showMusicSideHuds,
    dismissButtonVisible,
    entranceStage,
    entranceReplay?.nonce,
    entranceReplay?.reveal,
    smartPosition,
  ]);

  const isPointerOverIsland = async (): Promise<boolean> => {
    if (isDesktopOverlay && isTauriRuntime()) {
      try {
        const pos = await tauriClient.getIslandCursorPos();
        if (!pos) return !hadPhysicalPointerRef.current && isDomHovered();
        const rects = getInteractiveHitElements()
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0);
        const [cx, cy] = pos;
        const over = rects.some(
          (r) => cx >= r.left - 2 && cx <= r.right + 2 && cy >= r.top - 2 && cy <= r.bottom + 2
        );
        if (over) hadPhysicalPointerRef.current = true;
        return over;
      } catch {
        return isDomHovered();
      }
    }
    return isDomHovered();
  };

  const enableHoverExpansionRef = useRef(state.config.enable_hover_expansion !== false);
  enableHoverExpansionRef.current = state.config.enable_hover_expansion !== false;
  const collapsePendingRef = useRef(ctrl.interaction.collapsePending);
  collapsePendingRef.current = ctrl.interaction.collapsePending;
  const hasMediaSessionRef = useRef(state.media.has_session);
  hasMediaSessionRef.current = state.media.has_session;
  const ctrlExpandedRef = useRef({
    presentation: ctrl.presentation,
    activeExpandedView: ctrl.activeExpandedView,
  });
  ctrlExpandedRef.current = {
    presentation: ctrl.presentation,
    activeExpandedView: ctrl.activeExpandedView,
  };

  const bumpActivity = useCallback(() => {
    // Activity inside expanded content keeps hover/idle timers alive without unnecessary re-renders.
    if (collapsePendingRef.current) {
      dispatchController({
        type: 'POINTER_ENTER',
        enableHoverExpansion: enableHoverExpansionRef.current,
      });
    }
  }, [dispatchController]);
  const viewEnterTransition = {
    duration: reducedMotion ? 0.05 : 0.11,
    ease: motionTokens.easing.standard,
  };
  const viewExitTransition = {
    duration: reducedMotion ? 0.04 : 0.065,
    ease: [0.4, 0, 1, 1] as const,
  };

  const effectiveLighting: LightingStudioConfig = useMemo(
    () => ({
      ...lighting,
      audio_reactivity_enabled: vizReactivity,
    }),
    [lighting, vizReactivity]
  );

  const handleVolumeChange = (nextVol: number) => {
    bumpActivity();
    setLocalVol(nextVol);
    if (nextVol > 0 && localMuted) {
      setLocalMuted(false);
    }
    if (volumeCommitTimer.current !== null) {
      window.clearTimeout(volumeCommitTimer.current);
    }
    volumeCommitTimer.current = window.setTimeout(() => {
      onSetVolume?.(nextVol);
    }, 45);
  };

  const handleBrightnessChange = (nextPct: number) => {
    bumpActivity();
    setLocalBrightness(nextPct);
    if (brightnessCommitTimer.current !== null) {
      window.clearTimeout(brightnessCommitTimer.current);
    }
    brightnessCommitTimer.current = window.setTimeout(() => {
      onSetBrightness?.(nextPct);
    }, 45);
  };

  const leaveVerifyTimerRef = useRef<number | null>(null);
  const clearLeaveVerifyTimer = useCallback(() => {
    if (leaveVerifyTimerRef.current !== null) {
      window.clearTimeout(leaveVerifyTimerRef.current);
      leaveVerifyTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      clearLeaveVerifyTimer();
    };
  }, [clearLeaveVerifyTimer]);

  const handleGroupPointerEnter = () => {
    clearLeaveVerifyTimer();
    interactionTracer.beginPointerEnter();
    const hoverEnabled = enableHoverExpansionRef.current;
    // If the user hovers before the post-boot idle prefetch fired, warm the expanded shell + active
    // landing tab immediately during the hover-intent window so chunks are ready when expansion commits.
    if (isDesktopOverlay && hoverEnabled) {
      prefetchFirstHoverTarget(activeHubTab);
    }
    dispatchController({ type: 'POINTER_ENTER', enableHoverExpansion: hoverEnabled });
    if (isDesktopOverlay && isTauriRuntime()) {
      const postInteractionEpoch = controller.interactionEpoch;
      void tauriClient
        .getIslandCursorPos()
        .then((pos) => {
          if (!pos) return;
          const [cx, cy] = pos;
          const withinWindow =
            cx >= -16 &&
            cx <= window.innerWidth + 16 &&
            cy >= -16 &&
            cy <= window.innerHeight + 16;
          if (withinWindow && (controller.isInteractionEpochCurrent(postInteractionEpoch) || hoveredRef.current)) {
            hadPhysicalPointerRef.current = true;
          }
        })
        .catch(() => undefined);
    }
  };

  const handleGroupPointerMove = () => {
    const inter = controller.state.interaction;
    if (inter.collapsePending) {
      clearLeaveVerifyTimer();
      dispatchController({
        type: 'POINTER_ENTER',
        enableHoverExpansion: enableHoverExpansionRef.current,
      });
      return;
    }
    if (
      !inter.hovered &&
      !inter.hoverPending &&
      enableHoverExpansionRef.current &&
      Date.now() >= inter.suppressHoverUntilMs
    ) {
      clearLeaveVerifyTimer();
      dispatchController({
        type: 'POINTER_ENTER',
        enableHoverExpansion: true,
      });
    }
  };

  const handleGroupPointerLeave = (e?: ReactMouseEvent<HTMLDivElement>) => {
    // Moving between child elements or into portalled menus/popovers belonging to the Island
    // must never trigger an Island-level unhover.
    if (e && isElementWithinIslandBoundary(e.relatedTarget, rootWrapperRef.current)) {
      return;
    }
    clearLeaveVerifyTimer();
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl instanceof HTMLElement && rootWrapperRef.current?.contains(activeEl)) {
      if (!isTextEntryControl(activeEl)) {
        activeEl.blur();
        dispatchController({ type: 'FOCUS_WITHIN_CHANGE', active: false });
      }
    }
    dispatchController({ type: 'POINTER_LEAVE' });
    if (isDesktopOverlay && isTauriRuntime() && controller.state.interaction.collapsePending) {
      // On desktop overlay, verify against actual hit rects (including portalled popovers / dock)
      // with interactionEpoch guard so passive telemetry ticks don't cancel verification while
      // genuine newer interactions immediately invalidate stale checks.
      const postInteractionEpoch = controller.interactionEpoch;
      leaveVerifyTimerRef.current = window.setTimeout(() => {
        leaveVerifyTimerRef.current = null;
        if (!controller.isInteractionEpochCurrent(postInteractionEpoch)) return;
        void isPointerOverIsland().then((over) => {
          if (!controller.isInteractionEpochCurrent(postInteractionEpoch)) return;
          if (over) {
            dispatchController({
              type: 'POINTER_ENTER',
              enableHoverExpansion: enableHoverExpansionRef.current,
            });
          }
        });
      }, 60);
    }
  };

  const handleGroupPointerEnterRef = useRef(handleGroupPointerEnter);
  handleGroupPointerEnterRef.current = handleGroupPointerEnter;
  const handleGroupPointerLeaveRef = useRef(handleGroupPointerLeave);
  handleGroupPointerLeaveRef.current = handleGroupPointerLeave;

  // Clear hover/focus cleanly if the window blurs, the document loses cursor, pointer moves
  // through portalled Island menus, or WebView2 drops mouseleave across WS_EX_TRANSPARENT.
  const needsBoundaryListeners =
    hovered ||
    focusWithin ||
    ctrl.interaction.hoverPending ||
    ctrl.interaction.collapsePending ||
    ctrl.presentation === 'EXPANDED';

  useEffect(() => {
    if (!needsBoundaryListeners) return;

    const handleWindowBlur = () => {
      const capturedInteractionEpoch = controller.interactionEpoch;
      if (isDesktopOverlay && isTauriRuntime()) {
        void isPointerOverIsland().then((over) => {
          if (!controller.isInteractionEpochCurrent(capturedInteractionEpoch)) return;
          dispatchController({ type: 'WINDOW_BLUR', pointerStillInside: over });
        });
      } else {
        dispatchController({ type: 'WINDOW_BLUR', pointerStillInside: false });
      }
    };

    const handleDocumentLeave = () => {
      const s = controller.state;
      if (s.interaction.collapsePending) return;
      if (s.interaction.hovered || s.interaction.hoverPending || s.presentation === 'EXPANDED') {
        handleGroupPointerLeaveRef.current();
      }
    };

    const handleDocumentMouseOver = (ev: MouseEvent) => {
      if (!(ev.target instanceof Element)) return;
      if (!ev.target.closest(ISLAND_PORTAL_SELECTOR)) return;
      const s = controller.state;
      if (s.interaction.collapsePending || !s.interaction.hovered) {
        handleGroupPointerEnterRef.current();
      }
    };

    const handleDocumentMouseOut = (ev: MouseEvent) => {
      if (!(ev.target instanceof Element)) return;
      if (!ev.target.closest(ISLAND_PORTAL_SELECTOR)) return;
      if (isElementWithinIslandBoundary(ev.relatedTarget, rootWrapperRef.current)) return;
      handleGroupPointerLeaveRef.current();
    };

    const handleVisibilityChange = () => {
      if (document.hidden) {
        clearLeaveVerifyTimer();
        dispatchController({ type: 'DOCUMENT_HIDDEN' });
      }
    };

    window.addEventListener('blur', handleWindowBlur);
    document.addEventListener('mouseleave', handleDocumentLeave);
    document.addEventListener('mouseover', handleDocumentMouseOver, true);
    document.addEventListener('mouseout', handleDocumentMouseOut, true);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    let watchdog: number | null = null;
    if (isDesktopOverlay && isTauriRuntime() && (hovered || ctrl.interaction.hoverPending)) {
      watchdog = window.setInterval(() => {
        if (!hadPhysicalPointerRef.current) return;
        const capturedInteractionEpoch = controller.interactionEpoch;
        void isPointerOverIsland().then((over) => {
          if (!controller.isInteractionEpochCurrent(capturedInteractionEpoch)) return;
          const s = controller.state;
          if (!over && (s.interaction.hovered || s.interaction.hoverPending) && !s.interaction.collapsePending) {
            clearHoverAndTransientFocus();
          }
        });
      }, 140);
    }

    return () => {
      window.removeEventListener('blur', handleWindowBlur);
      document.removeEventListener('mouseleave', handleDocumentLeave);
      document.removeEventListener('mouseover', handleDocumentMouseOver, true);
      document.removeEventListener('mouseout', handleDocumentMouseOut, true);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      if (watchdog !== null) window.clearInterval(watchdog);
    };
  }, [
    needsBoundaryListeners,
    hovered,
    ctrl.interaction.hoverPending,
    isDesktopOverlay,
    controller,
    dispatchController,
    clearLeaveVerifyTimer,
  ]);

  // NotchNook / MediaMate: system volume & brightness HUD over the island.
  const systemHud = useIslandHud(state.config.system_hud_enabled !== false);
  const shownHud = systemHudOverride ?? systemHud;
  // Once the user has opened/interacted with an expanded state, suppress any still-lingering
  // passive startup greeting so it never pops back onto the pill mid-collapse.
  const hadExpandedInteractionRef = useRef(false);
  if (effectiveMode !== 'compact') {
    hadExpandedInteractionRef.current = true;
  }
  const activeViewKey = resolveActiveIslandView({
    inLightingStudio,
    smartCompactActive,
    effectiveMode,
  });
  // Passive status toasts (startup greeting, Wi-Fi/BT status) never cover higher-priority
  // notifications or user-expanded cards; active volume/brightness OSD still renders cleanly.
  const effectiveShownHud =
    shownHud &&
    shownHud.kind === 'status' &&
    !systemHudOverride &&
    (effectiveMode !== 'compact' ||
      (shownHud.event === 'startup' && hadExpandedInteractionRef.current))
      ? null
      : shownHud;
  // Charger plugged in / battery low: a light on the island edge (and a shake for low battery).
  const edgeCue = useMemo(() => {
    const kind = edgeCueFor(shownHud);
    return kind && shownHud ? { kind, seq: shownHud.seq } : null;
  }, [shownHud]);
  const [shakeSeq, setShakeSeq] = useState(0);
  useEffect(() => {
    if (edgeCue?.kind === 'low_battery') setShakeSeq((n) => n + 1);
  }, [edgeCue?.kind, edgeCue?.seq]);
  // Timer / Pomodoro phase finished: a gentle shake along with the chime.
  useEffect(() => onTimerCompleted(() => setShakeSeq((n) => n + 1)), []);

  // NotchNook file shelf hook lifted above for state machine synchronization.
  const [requestedHubTab, setRequestedHubTab] = useState<{ tab: HubTab; nonce: number } | null>(null);
  const onModeChangeRef = useRef(onModeChange);
  onModeChangeRef.current = onModeChange;
  const shelfAddRef = useRef(shelf.add);
  shelfAddRef.current = shelf.add;
  const pinAppRef = useRef(pinnedApps.pinApp);
  pinAppRef.current = pinnedApps.pinApp;
  const activeHubTabRef = useRef(activeHubTab);
  activeHubTabRef.current = activeHubTab;

  useEffect(() => {
    if (!isDesktopOverlay || !isTauriRuntime()) return;
    return attachIslandDragDropListener({
      subscribe: (handler) => getCurrentWebview().onDragDropEvent(handler),
      onDragActiveChange: (active) => {
        dispatchController({ type: 'DRAGGING_CHANGE', active });
      },
      onDropPaths: (paths) => {
        const resolution = resolveIslandDropAction(
          paths,
          activeHubTabRef.current,
          isQueueSupportedPath,
        );
        if (resolution.target === 'none') return;
        const nonce = Date.now();
        if (resolution.target === 'queue') {
          void useQueueStore.getState().addPaths(resolution.paths, 'queue');
          setActiveHubTab('queue');
          setRequestedHubTab({ tab: 'queue', nonce });
          dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'queue' });
        } else if (resolution.target === 'apps') {
          resolution.paths.forEach((p) => pinAppRef.current(p));
          setActiveHubTab('apps');
          setRequestedHubTab({ tab: 'apps', nonce });
          dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'apps' });
        } else {
          shelfAddRef.current(resolution.paths);
          setActiveHubTab('shelf');
          setRequestedHubTab({ tab: 'shelf', nonce });
          dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'shelf' });
        }
      },
    });
  }, [isDesktopOverlay, dispatchController]);

  // Three.js visualizer active ONLY during active music playback OR when In-Island Lighting Studio Mode is open
  // (never initialized in idle Minimal/Compact states, and deferred when an enclosed artwork profile such as
  // Cosmic Fluid renders its own subtle audio-reactive WebGL2 surface so total WebGL contexts stay <= 1).
  const activeThemeDef = getIslandTheme(state.config.theme_id);
  const show3DVisualizer =
    vizReactivity &&
    (inLightingStudio ||
      (!activeThemeDef.artworkTheme &&
        effectiveMode === 'media' &&
        classification.type === 'music'));

  // Choosing another session while a pin is active moves the pin there (explicit user choice);
  // otherwise the pin would keep overriding the selection.
  const handleSelectSession = (sessionId: string | null) => {
    const pin = pinSettings.pin_activity_enabled ? pinSettings.pin : null;
    if (pin && sessionId && sessionId !== pin.session_id && onUpdatePinnedMedia) {
      const summary = state.media.sessions?.find((x) => x.session_id === sessionId);
      if (summary) {
        onUpdatePinnedMedia({
          ...pinSettings,
          pin: {
            session_id: summary.session_id,
            source_app_id: summary.source_app_id,
            provider: detectMediaProvider({ source_app_id: summary.source_app_id, title: summary.title }),
            title: summary.title,
            artist: summary.artist,
            pinned_at_ms: Date.now(),
          },
        });
      }
    }
    onSelectSession?.(sessionId);
  };

  const toggleQuickSettingsFromDock = useCallback(() => {
    setQuickSettingsOpen((prev) => {
      const nextOpen = !prev;
      dispatchController({
        type: nextOpen ? 'OPEN_QUICK_CONTROLS' : 'CLOSE_QUICK_CONTROLS',
      });
      return nextOpen;
    });
  }, [dispatchController]);

  const handleDockSelectPage = useCallback(
    (page: NotchHubPage) => {
      setQuickSettingsOpen(false);
      if (page === 'media' && hasMediaSessionRef.current) {
        dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'media' });
        return;
      }
      setActiveHubTab(page as HubTab);
      setRequestedHubTab({ tab: page as HubTab, nonce: Date.now() });
      dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: page });
    },
    [dispatchController]
  );

  const collapseFromDock = useCallback(() => {
    setQuickSettingsOpen(false);
    const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
    if (activeEl instanceof HTMLElement && rootWrapperRef.current?.contains(activeEl)) {
      activeEl.blur();
    }
    dispatchController({ type: 'COLLAPSE' });
  }, [dispatchController]);

  const handleActiveTabChange = useCallback(
    (tab: HubTab) => {
      setActiveHubTab(tab);
      if (
        ctrlExpandedRef.current.presentation === 'EXPANDED' &&
        tab !== ctrlExpandedRef.current.activeExpandedView
      ) {
        dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: tab });
      }
    },
    [dispatchController]
  );

  const openTimerPanel = () => {
    setQuickSettingsOpen(false);
    setActiveHubTab('utilities');
    setRequestedHubTab({ tab: 'utilities', nonce: Date.now() });
    dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'utilities' });
  };

  const openQueuePanel = () => {
    setQuickSettingsOpen(false);
    setActiveHubTab('queue');
    setRequestedHubTab({ tab: 'queue', nonce: Date.now() });
    dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'queue' });
  };

  const handleSecondaryActivate = (item: SecondaryActivityItem) => {
    bumpActivity();
    if (item.kind === 'timer' || item.kind === 'system_task') {
      openTimerPanel();
      return;
    }
    if (item.kind === 'clipboard') {
      setQuickSettingsOpen(false);
      setActiveHubTab('clipboard');
      setRequestedHubTab({ tab: 'clipboard', nonce: Date.now() });
      dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'clipboard' });
      return;
    }
    if (item.kind === 'download') {
      openQueuePanel();
      return;
    }
    if (item.kind === 'lighting') {
      dispatchController({ type: 'OPEN_LIGHTING_STUDIO' });
      return;
    }
    if (item.kind === 'notification') {
      setQuickSettingsOpen(false);
      setActiveHubTab('notifications');
      setRequestedHubTab({ tab: 'notifications', nonce: Date.now() });
      dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'notifications' });
      return;
    }
    if (item.kind === 'shelf') {
      setRequestedHubTab({ tab: 'shelf', nonce: Date.now() });
      dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'shelf' });
      return;
    }
    if (item.sessionId && item.sessionId !== state.media.active_session_id) {
      handleSelectSession(item.sessionId);
    }
    dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'media' });
  };

  const handleToggleMic = () => {
    bumpActivity();
    const nextMic = !localMic;
    setLocalMic(nextMic);
    void tauriClient.setMicMute(!nextMic);
  };

  const telemetryWithLocalValues = {
    ...state.telemetry,
    volume_percent: localVol,
    muted: localMuted,
    mic_active: localMic,
    brightness_percent: localBrightness,
  };

  const sideHudTint = ambient.enabled ? ambient.palette.primary : lighting.primary_color;
  const activeIslandTheme = getIslandTheme(state.config.theme_id);
  const overlayPillTone: 'dark' | 'light' | 'adaptive' =
    activeIslandTheme.polarity !== 'auto'
      ? activeIslandTheme.polarity
      : isDesktopOverlay
      ? state.config.material === 'light'
        ? 'light'
        : 'dark'
      : tone;
  const sideHudIsLight =
    overlayPillTone === 'light' || (!darkMode && overlayPillTone === 'adaptive');

  const overlayControlTokens = useMemo(
    () =>
      resolveIslandControlTokens(state.config.theme_id, {
        tone: overlayPillTone,
        accentHex,
      }),
    [state.config.theme_id, overlayPillTone, accentHex]
  );

  const overlayAppearanceCtx = useMemo(
    () => ({
      themeId: overlayControlTokens.themeId,
      tone: overlayPillTone,
      accentHex,
      controlTokens: overlayControlTokens,
    }),
    [overlayControlTokens, overlayPillTone, accentHex]
  );

  // Hide button: hugs the island's left edge (out of the flex flow, so the island never moves).
  // In the music-hero layout the brightness HUD owns that side, so it sits outside the group.
  const dismissOnIsland = !showMusicSideHuds;
  const dismissButton = onTemporaryDismiss ? (
    <IslandDismissButton
      visible={dismissButtonVisible}
      forceVisible={previewControlsVisible}
      variant={state.config.material}
      themeId={state.config.theme_id}
      tone={overlayPillTone}
      accentHex={accentHex}
      isDesktopOverlay={isDesktopOverlay}
      gapPx={accessoryOffset}
      size={capsuleH}
      centerY={accessoryCenterY}
      label={t('dynamic-island:interaction.hideTemporarily', {
        seconds: Math.round((dismissSettings?.duration_ms ?? 15_000) / 1000),
      })}
      onDismiss={() => {
        dispatchController({ type: 'DOCUMENT_HIDDEN' });
        setQuickSettingsOpen(false);
        onTemporaryDismiss();
      }}
    />
  ) : null;
  return (
    <IslandAppearanceContext.Provider value={overlayAppearanceCtx}>
    <IslandPinOpenContext.Provider value={pinOpen}>
    <div
      ref={rootWrapperRef}
      onMouseEnter={handleGroupPointerEnter}
      onMouseLeave={handleGroupPointerLeave}
      onMouseMove={handleGroupPointerMove}
      onFocusCapture={(e) => {
        if (rootWrapperRef.current?.contains(e.target) && isActiveFocusControl(e.target)) {
          dispatchController({ type: 'FOCUS_WITHIN_CHANGE', active: true });
        }
      }}
      onBlurCapture={() => {
        window.requestAnimationFrame(() => {
          const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
          dispatchController({
            type: 'FOCUS_WITHIN_CHANGE',
            active: Boolean(activeEl && rootWrapperRef.current?.contains(activeEl) && isActiveFocusControl(activeEl)),
          });
        });
      }}
      className="pointer-events-none relative flex items-center justify-center gap-4 select-none"
    >
      {!dismissOnIsland && dismissButton}
      {/* Left Floating Brightness HUD Pill (Music Hero Layout, inspired by attached screenshot) */}
      <AnimatePresence>
        {showMusicSideHuds && (
          <SideHudPill
            key="brightness-hud"
            kind="brightness"
            icon={<Sun className="h-3.5 w-3.5" />}
            value={localBrightness}
            label={t('media:brightness')}
            variant={state.config.material}
            tintHex={sideHudTint}
            themeId={state.config.theme_id}
            isLightSurface={sideHudIsLight}
            isDesktopOverlay={isDesktopOverlay}
            onChange={handleBrightnessChange}
            onActivity={bumpActivity}
          />
        )}
      </AnimatePresence>

      {/* Center Dynamic Island / MacBook Notch Shell */}
      <div ref={islandAnchorRef} data-island-anchor className="pointer-events-auto relative">
        <DynamicIslandGlass
          variant={state.config.material}
          themeId={state.config.theme_id}
          cosmicAnimationMode={state.config.cosmic_animation_mode}
          tone={tone}
          silhouette={silhouette}
          animationSpeed={state.config.animation_speed ?? 1}
          isDesktopOverlay={isDesktopOverlay}
          stageBackdrop={stageBackdrop}
          hasMediaSession={state.media.has_session}
          artworkUrl={resolveEffectiveMediaArtwork(state.media).primaryUrl}
          width={dims.width}
          height={dims.height}
          radius={dims.radius}
          hovered={hovered}
          pressed={pressed}
          isPlaying={state.media.is_playing}
          visualizerActive={show3DVisualizer}
          lighting={effectiveLighting}
          material={state.config.glass_material}
          entrance={state.config.entrance_animation ?? null}
          entranceReplay={entranceReplay}
          exitRequest={exitRequest}
          onExitComplete={onExitComplete}
          onEntranceStage={handleGlassEntranceStage}
          playEntranceOnMount={isDesktopOverlay}
          topOffsetPx={
            silhouette === 'notch'
              ? 0
              : isDesktopOverlay
              ? Math.max(8, state.config.top_offset_px ?? 16)
              : 24
          }
          spectrum={effectiveSpectrum}
          musicGlow={state.config.music_edge_glow_enabled !== false}
          edgeCue={edgeCue}
          shakeSeq={shakeSeq}
          visualState={
            effectiveMode === 'notification'
              ? 'notification'
              : effectiveMode === 'expanded' || effectiveMode === 'interactive'
              ? 'expanded'
              : effectiveMode === 'media' || state.media.is_playing || state.media.has_session
              ? 'media'
              : hovered
              ? 'hover'
              : 'idle'
          }
          hidden={visibilityState === 'TEMPORARILY_HIDDEN' || smartAutoHidden}
          onClick={(e) => {
            e.stopPropagation();
            if (inLightingStudio) return;
            if (visibilityState !== 'VISIBLE' && visibilityState !== 'HOVERED') return;
            // The pinned session is gone: never open another app's player as if it were the pin.
            if (effectiveMode === 'compact' && activity.primary === 'pinned_unavailable') return;
            // Clicking Minimal or Compact opens Expanded with the active/highest-priority Activity;
            // clicking an already Expanded Island cancels any pending collapse and keeps it open.
            dispatchController({ type: 'CLICK' });
          }}
        >
          <div
            data-island-content-host
            onMouseDown={() => dispatchController({ type: 'POINTER_DOWN' })}
            onMouseUp={() => dispatchController({ type: 'POINTER_UP' })}
            aria-hidden={(Boolean(effectiveShownHud) && effectiveMode === 'compact') || undefined}
            style={{
              opacity: effectiveShownHud && effectiveMode === 'compact' ? 0 : 1,
              pointerEvents: effectiveShownHud && effectiveMode === 'compact' ? 'none' : undefined,
              transition: reducedMotion ? undefined : 'opacity 60ms ease',
            }}
            className="flex h-full w-full flex-col overflow-hidden"
          >
            <AnimatePresence initial={false}>
              {showPageDock && (
                <motion.div
                  key="island-page-dock-slot"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{
                    height: TOP_DOCK_HEIGHT,
                    opacity: 1,
                    transition: reducedMotion
                      ? { duration: 0.06, ease: 'linear' }
                      : {
                          height: { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
                          opacity: { duration: 0.12, ease: [0.22, 1, 0.36, 1] },
                        },
                  }}
                  exit={{
                    height: 0,
                    opacity: 0,
                    pointerEvents: 'none',
                    transition: reducedMotion
                      ? { duration: 0.04, ease: 'linear' }
                      : {
                          height: { duration: 0.065, ease: [0.4, 0, 1, 1] },
                          opacity: { duration: 0.055, ease: [0.4, 0, 1, 1] },
                        },
                  }}
                  className="w-full shrink-0 overflow-hidden"
                >
                  <IslandPageDock
                    placement="top"
                    settings={pageDock}
                    activePage={effectiveMode === 'media' ? 'media' : (activeHubTab as NotchHubPage)}
                    onSelectPage={handleDockSelectPage}
                    onToggleQuickSettings={toggleQuickSettingsFromDock}
                    onCollapse={collapseFromDock}
                    onActivity={bumpActivity}
                    variant={state.config.material}
                    themeId={state.config.theme_id}
                    tone={overlayPillTone}
                    accentHex={accentHex}
                    quickActiveColor={state.config.quick_active_color}
                    animationSpeed={state.config.animation_speed ?? 1}
                    isDesktopOverlay={isDesktopOverlay}
                  />
                </motion.div>
              )}
            </AnimatePresence>
            <div className="relative min-h-0 min-w-0 w-full flex-1 overflow-hidden">
            <AnimatePresence mode="wait" initial={false}>
              {activeViewKey === 'view-lighting' && (
                <motion.div
                  key="view-lighting"
                  data-island-view="view-lighting"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1, transition: viewEnterTransition }}
                  exit={{ opacity: 0, scale: 0.98, pointerEvents: 'none', transition: viewExitTransition }}
                  className="h-full w-full"
                >
                  <Suspense fallback={null}>
                    <IslandLightingStudioView
                      lighting={effectiveLighting}
                      spectrum={effectiveSpectrum}
                      isPlaying={state.media.is_playing}
                      onChangeLighting={onChangeLighting}
                      onToggleAudioReactivity={onToggleAudioReactivity}
                      onOpenFullStudio={onOpenFullLightingStudio}
                      onClose={() => dispatchController({ type: 'CLOSE_LIGHTING_STUDIO' })}
                      onActivity={bumpActivity}
                    />
                  </Suspense>
                </motion.div>
              )}

              {activeViewKey === 'view-smart-compact' && (
                <motion.div
                  key="view-smart-compact"
                  data-island-view="view-smart-compact"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: viewEnterTransition }}
                  exit={{ opacity: 0, pointerEvents: 'none', transition: viewExitTransition }}
                  className="relative h-full w-full"
                >
                  <SmartCompactContent
                    state={state}
                    primary={activity.primary}
                    clockText={clockText}
                    accentHex={accentHex}
                    timerHoldMs={timerSettings.completion_hold_ms}
                  />
                </motion.div>
              )}

              {activeViewKey === 'view-compact' && (
                <motion.div
                  key="view-compact"
                  data-island-view="view-compact"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: viewEnterTransition }}
                  exit={{ opacity: 0, pointerEvents: 'none', transition: viewExitTransition }}
                  className="relative h-full w-full"
                >
                  {activity.primary === 'timer' || activity.primary === 'timer_alert' ? (
                    <IslandTimerCompact
                      completionHoldMs={timerSettings.completion_hold_ms}
                      style={timerSettings.compact_style}
                      accentHex={accentHex}
                      onAcknowledge={acknowledgeTimer}
                      onOpen={() => {
                        bumpActivity();
                        openTimerPanel();
                      }}
                    />
                  ) : activity.primary === 'pinned_unavailable' && pinSettings.pin ? (
                    <PinnedMediaUnavailable
                      media={state.media}
                      settings={pinSettings}
                      onActivity={bumpActivity}
                      onChange={(next) => onUpdatePinnedMedia?.(next)}
                    />
                  ) : silhouette === 'notch' && !state.media.has_session && !state.media.is_playing ? (
                    <NotchCompactContent
                      state={state}
                      hovered={hoverExpandedVisual}
                      clockText={clockText}
                      accentHex={accentHex}
                      onOpenWidgets={() => {
                        setQuickSettingsOpen(false);
                        setActiveHubTab('widgets');
                        setRequestedHubTab({ tab: 'widgets', nonce: Date.now() });
                        dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'widgets' });
                      }}
                      onOpenQuickSettings={() => {
                        setQuickSettingsOpen(false);
                        setActiveHubTab('quick');
                        setRequestedHubTab({ tab: 'quick', nonce: Date.now() });
                        dispatchController({ type: 'OPEN_QUICK_CONTROLS', section: 'quick' });
                      }}
                    />
                  ) : (
                    <DynamicIslandCompact
                      state={state}
                      silhouette={silhouette}
                      contentType={classification.type}
                      spectrum={effectiveSpectrum}
                      accentHex={accentHex}
                      clockText={clockText}
                      vizEnabled={state.media.is_playing && vizReactivity}
                      hovered={hovered}
                      lightingPrimary={lighting.primary_color}
                      onMediaAction={onMediaAction}
                      onOpenQueue={openQueuePanel}
                    />
                  )}
                  {showsPinnedMedia && <PinnedBadge provider={mediaProvider} />}
                </motion.div>
              )}

              {activeViewKey === 'view-media' && (
                <motion.div
                  key="view-media"
                  data-island-view="view-media"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1, transition: viewEnterTransition }}
                  exit={{ opacity: 0, scale: 0.98, pointerEvents: 'none', transition: viewExitTransition }}
                  className="relative h-full w-full min-w-0 overflow-hidden"
                >
                  {activity.primary === 'pinned_unavailable' && pinSettings.pin ? (
                    // The pinned session is gone: never present another app's player in its place.
                    <div className="flex h-full w-full items-center justify-center px-6">
                      <div className="h-12 w-full max-w-[380px] rounded-2xl bg-white/10">
                        <PinnedMediaUnavailable
                          media={state.media}
                          settings={pinSettings}
                          onActivity={bumpActivity}
                          onChange={(next) => onUpdatePinnedMedia?.(next)}
                        />
                      </div>
                    </div>
                  ) : (
                  <Suspense fallback={null}>
                    <DynamicIslandPlayer
                      state={state}
                      classification={classification}
                      silhouette={silhouette}
                      clockText={clockText}
                      musicViewMode={musicViewMode}
                      lighting={effectiveLighting}
                      spectrum={effectiveSpectrum}
                      liked={liked}
                      quickSettingsOpen={quickSettingsOpen}
                      hovered={hovered}
                      onToggleQuickSettings={() => {
                        const nextOpen = !quickSettingsOpen;
                        setQuickSettingsOpen(nextOpen);
                      }}
                      onOpenQueue={openQueuePanel}
                      lyricsOpen={lyricsOpen}
                      onToggleLyrics={() => setLyricsOpen((v) => !v)}
                      onToggleMusicViewMode={() =>
                        setMusicViewMode((v) => nextMusicViewMode(v))
                      }
                      onToggleLike={toggleLiked}
                      onCollapse={() => {
                        setQuickSettingsOpen(false);
                        dispatchController({ type: 'COLLAPSE' });
                      }}
                      onOpenHub={() => {
                        setQuickSettingsOpen(false);
                        dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'widgets' });
                      }}
                      onSelectNotchPage={(page: NotchHubPage) => {
                        setQuickSettingsOpen(false);
                        if (page === 'media') {
                          dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'media' });
                          return;
                        }
                        setActiveHubTab(page);
                        setRequestedHubTab({ tab: page, nonce: Date.now() });
                        dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: page });
                      }}
                      volumePercent={localVol}
                      onSetVolume={handleVolumeChange}
                      onSelectSession={handleSelectSession}
                      pinnedMedia={onUpdatePinnedMedia ? pinSettings : undefined}
                      onChangePinnedMedia={onUpdatePinnedMedia}
                      onOverrideType={setClassificationOverride}
                      tone={overlayPillTone}
                      onMediaAction={onMediaAction}
                      onUpdateMedia={onUpdateMedia}
                      onSeekMedia={onSeekMedia}
                      onActivity={bumpActivity}
                    />
                  </Suspense>
                  )}
                </motion.div>
              )}

              {activeViewKey === 'view-expanded' && (
                <motion.div
                  key="view-expanded"
                  data-island-view="view-expanded"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1, transition: viewEnterTransition }}
                  exit={{ opacity: 0, pointerEvents: 'none', transition: viewExitTransition }}
                  className="h-full w-full min-w-0 overflow-hidden"
                >
                  <Suspense fallback={null}>
                    <DynamicIslandExpanded
                      state={{ ...state, mode: effectiveMode }}
                      silhouette={silhouette}
                      spectrum={effectiveSpectrum}
                      accentHex={accentHex}
                      darkMode={darkMode}
                      localVol={localVol}
                      localMuted={localMuted}
                      localMic={localMic}
                      localBrightness={localBrightness}
                      clockText={clockText}
                      pinned={islandPinned}
                      onTogglePinned={() => dispatchController({ type: 'TOGGLE_PINNED' })}
                      notificationGroupCount={
                        primaryActivity?.type === 'NOTIFICATION'
                          ? (primaryActivity.payload as NotificationActivityPayload).count
                          : 0
                      }
                      onModeChange={(nextMode) => {
                        if (nextMode === 'compact') {
                          dispatchController({ type: 'COLLAPSE' });
                        } else if (nextMode === 'media') {
                          dispatchController({ type: 'SELECT_EXPANDED_VIEW', view: 'media' });
                        } else {
                          dispatchController({ type: 'CLICK' });
                        }
                      }}
                      activeTab={activeHubTab}
                      onActiveTabChange={handleActiveTabChange}
                      onVolumeChange={handleVolumeChange}
                      onBrightnessChange={handleBrightnessChange}
                      onToggleMute={() => {
                        const nextMute = !localMuted;
                        setLocalMuted(nextMute);
                        onToggleMute?.(nextMute);
                      }}
                      onToggleMic={handleToggleMic}
                      onToggleThemeMode={onToggleThemeMode}
                      onChangeQuickActiveColor={onChangeQuickActiveColor}
                      onSelectSession={handleSelectSession}
                      onToggleQuickSettings={() => {
                        const nextOpen = !quickSettingsOpen;
                        setQuickSettingsOpen(nextOpen);
                      }}
                      onOpenLightingStudioInIsland={() => {
                        setQuickSettingsOpen(false);
                        dispatchController({ type: 'OPEN_LIGHTING_STUDIO' });
                      }}
                      onDismissNotification={(id) => {
                        dispatchController({ type: 'DISMISS_NOTIFICATION', id: id ?? null });
                        const collapseAfter =
                          controller.state.presentation !== 'EXPANDED' &&
                          !controller.state.interaction.pinned;
                        if (onDismissNotification) {
                          onDismissNotification(id, collapseAfter);
                        }
                      }}
                      onOpenFullLightingStudio={onOpenFullLightingStudio}
                      onActivity={bumpActivity}
                      requestedTab={requestedHubTab}
                    />
                  </Suspense>
                </motion.div>
              )}
            </AnimatePresence>
            </div>
          </div>
          <IslandSystemHud
            hud={effectiveShownHud}
            radius={dims.radius}
            accentHex={accentHex}
            themeId={state.config.theme_id}
            tone={overlayPillTone}
            silhouette={silhouette}
            isDesktopOverlay={isDesktopOverlay}
            expanded={effectiveMode !== 'compact'}
          />
        </DynamicIslandGlass>
        {dismissOnIsland && dismissButton}
        {/* Right rail: activity capsules & magnetic Recenter beacon beside the island (out of the flex flow: no shifting). */}
        <div
          ref={pillRailRef}
          data-island-hit
          className="absolute z-20 flex items-center gap-2"
          style={{ left: `calc(100% + ${accessoryOffset}px)`, top: accessoryCenterY, transform: 'translateY(-50%)' }}
        >
          <AnimatePresence>
            {showSecondaryPills &&
              secondaryItems.map((item) => (
                <MinimalActivityPill
                  key={item.id}
                  item={item}
                  timerHoldMs={timerSettings.completion_hold_ms}
                  variant={state.config.material}
                  themeId={state.config.theme_id}
                  tone={overlayPillTone}
                  accentHex={accentHex}
                  height={capsuleH}
                  isDesktopOverlay={isDesktopOverlay}
                  onActivate={handleSecondaryActivate}
                />
              ))}
            {showRecenterBeacon && onSmartRecenter && (
              <SmartRecenterPill
                key="smart-recenter-beacon"
                position={smartPosition}
                variant={state.config.material}
                themeId={state.config.theme_id}
                tone={overlayPillTone}
                accentHex={accentHex}
                height={capsuleH}
                isDesktopOverlay={isDesktopOverlay}
                onRecenter={() => {
                  dispatchController({ type: 'WINDOW_BLUR', pointerStillInside: false });
                  onSmartRecenter();
                }}
              />
            )}
            {showUpNextRail && (
              <motion.div
                key="up-next-rail-pill"
                initial={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -6, scale: 0.94 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={reducedMotion ? { opacity: 0 } : { opacity: 0, x: -6, scale: 0.94 }}
                transition={
                  reducedMotion
                    ? { duration: 0.08 }
                    : { duration: 0.16, ease: [0.22, 1, 0.36, 1] }
                }
                className="pointer-events-auto max-w-[230px]"
              >
                <UpNextHoverChip
                  visible
                  themeId={state.config.theme_id}
                  accentHex={accentHex}
                  tone={overlayPillTone}
                  isDesktopOverlay={isDesktopOverlay}
                  onOpenQueue={openQueuePanel}
                  onActivity={bumpActivity}
                />
              </motion.div>
            )}
          </AnimatePresence>
        </div>

        {fileDragActive && (
          <div
            data-island-theme={overlayControlTokens.themeId}
            className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed text-[11px] font-semibold"
            style={{
              borderRadius: dims.radius,
              borderColor: overlayControlTokens.controlIconAccent,
              background: overlayControlTokens.controlBackgroundHover,
              color: overlayControlTokens.controlText,
              backdropFilter: overlayControlTokens.controlBackdropFilter,
              WebkitBackdropFilter: overlayControlTokens.controlBackdropFilter,
            }}
          >
            {t('dynamic-island:notch.shelfDrop')}
          </div>
        )}

        {/* Render QuickLightingPopover outside DynamicIslandGlass motion transform layer so backdrop-filter & all 4 rounded corners stay crystal sharp; lazy-mounted only when opened */}
        {quickPopoverMounted && (
          <Suspense fallback={null}>
            <QuickLightingPopover
              open={quickSettingsOpen}
              audioReactivityEnabled={lighting.audio_reactivity_enabled}
              visualizerMode={lighting.mode}
              lighting={lighting}
              onChangeVisualizerMode={
                onChangeLighting ? (mode) => onChangeLighting({ mode }) : undefined
              }
              onChangeLighting={onChangeLighting}
              telemetry={telemetryWithLocalValues}
              media={state.media}
              darkMode={darkMode}
              themeId={state.config.theme_id}
              onSetVolume={handleVolumeChange}
              onToggleMute={() => {
                const nextMute = !localMuted;
                setLocalMuted(nextMute);
                onToggleMute?.(nextMute);
              }}
              onToggleMic={handleToggleMic}
              onSetBrightness={handleBrightnessChange}
              onMediaAction={onMediaAction}
              onToggleThemeMode={onToggleThemeMode}
              onOpenIslandLightingStudio={() => {
                setQuickSettingsOpen(false);
                dispatchController({ type: 'OPEN_LIGHTING_STUDIO' });
              }}
              isDesktopOverlay={isDesktopOverlay}
              anchorHeight={layoutBounds.height}
              anchorRef={islandAnchorRef}
              onToggleAudioReactivity={onToggleAudioReactivity}
              onClose={() => {
                setQuickSettingsOpen(false);
                dispatchController({ type: 'CLOSE_QUICK_CONTROLS' });
              }}
              onOpenFullStudio={onOpenFullLightingStudio}
              onSmartRecenter={onSmartRecenter}
              onActivity={bumpActivity}
            />
          </Suspense>
        )}
      </div>

      {/* Right Floating Volume HUD Pill (Music Hero Layout, inspired by attached screenshot) */}
      <AnimatePresence>
        {showMusicSideHuds && (
          <SideHudPill
            key="volume-hud"
            kind="volume"
            icon={
              localMuted || localVol === 0 ? (
                <VolumeX
                  className="h-3.5 w-3.5"
                  style={{ color: overlayControlTokens.controlDangerColor }}
                />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )
            }
            value={localMuted ? 0 : localVol}
            label={t('media:volume')}
            variant={state.config.material}
            tintHex={sideHudTint}
            themeId={state.config.theme_id}
            isLightSurface={sideHudIsLight}
            isDesktopOverlay={isDesktopOverlay}
            onChange={handleVolumeChange}
            onIconClick={() => {
              bumpActivity();
              const nextMute = !localMuted;
              setLocalMuted(nextMute);
              onToggleMute?.(nextMute);
            }}
            onActivity={bumpActivity}
          />
        )}
      </AnimatePresence>
    </div>
    </IslandPinOpenContext.Provider>
    </IslandAppearanceContext.Provider>
  );
}
