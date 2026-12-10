import { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { isTauriRuntime, tauriClient } from '../../services/tauriClient';
import { AnimatePresence, motion } from 'framer-motion';
import { Sun, Volume2, VolumeX } from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { motionTokens } from '../../animations/motion-tokens';
import { useAmbientColor } from '../../design-system/ambient-color';
import { useI18n } from '../../localization';
import { useMediaClassification } from '../../media/useMediaClassification';
import { useThrottledSpectrum } from '../../media/spectrumBus';
import type { MediaContentType } from '../../media/MediaTypeClassifier';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  DynamicIslandState,
  LightingStudioConfig,
  MediaSessionInfo,
} from '../../types/liquidGlass';
import { DynamicIslandCompact, isCompactMusicPill } from './DynamicIslandCompact';
import { DynamicIslandExpanded, type HubTab } from './DynamicIslandExpanded';
import { IslandLightingStudioView } from './IslandLightingStudioView';
import {
  createInitialIslandMachine,
  islandStateReducer,
  resolveVisualSilhouette,
  type ResolvedVisualSilhouette,
  type SecondaryActivityItem,
} from './IslandStateMachine';
import { MinimalActivityPill } from './MinimalActivityPill';
import { SMART_COMPACT_SIZE, SmartCompactContent } from './smart/SmartCompactContent';
import { MUSIC_SIDE_HUD_EXTRA, computeSmartFootprint } from './smart/smartSettings';
import { NotchCompactContent } from './NotchCompactContent';
import type { NotchHubPage } from './notch/NotchChrome';
import { IslandSystemHud } from './notch/IslandSystemHud';
import { useFileShelf } from './notch/useFileShelf';
import { usePinnedApps } from './notch/usePinnedApps';
import { useIslandHud } from './notch/useIslandHud';
import { DynamicIslandGlass } from './DynamicIslandGlass';
import type { EntrancePresetId } from '../../animations/entrance/entrance-presets';
import {
  DynamicIslandPlayer,
  MUSIC_VIEW_ORDER,
  nextMusicViewMode,
  type MusicViewMode,
} from './DynamicIslandPlayer';
import { VINYL_DECK_SIZE } from './VinylDeckView';
import { QuickLightingPopover } from './QuickLightingPopover';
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
import { MUSIC_VIEW_STORAGE_KEY } from '../../media/musicViewStorage';

/** Gap between the island (or its notch ears) and the accessories on either side. */
const ACCESSORY_GAP = 10;
/** Room for an accessory's glass shadow. */
const ACCESSORY_SHADOW = 8;
/** Side padding the overlay window already has around the island (`px-[40px]`, island_window.rs). */
const OVERLAY_SIDE_PAD = 40;
import { useNotchTimers } from './notch/notchStores';
import { IslandPageDock, normalizePageDock, pageDockExtraHeight } from './notch/IslandPageDock';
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
  lyricsOpen = false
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
        case 'radial_studio':
          return { width: 720, height: 236, radius: 28 };
        case 'vinyl_deck':
          return { ...VINYL_DECK_SIZE, radius: 30 };
        case 'artwork_hero':
          return { width: 308, height: 458, radius: 28 };
        case 'lyrics_card':
          return lyricsOpen
            ? { width: 448, height: 336, radius: 30 }
            : { width: 448, height: 200, radius: 30 };
        default:
          return { width: 448, height: 192, radius: 30 };
      }
    case 'video':
      return { width: 452, height: 220, radius: 30 };
    case 'livestream':
      return { width: 432, height: 176, radius: 30 };
    default:
      return { width: 432, height: 186, radius: 30 };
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
  onDismissNotification?: (notificationId?: string | null) => void;
  onOpenFullLightingStudio?: () => void;
  openQuickSettingsNonce?: number;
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
  /** Smart Island compacted the island to stay clear of the foreground app's UI. */
  smartCompact?: boolean;
  /** Resting footprint (DIPs, no hover/expanded growth), notch silhouette, user interaction. */
  /** Smart Island hid the window natively (fullscreen app, our own player): no pointer-leave. */
  smartAutoHidden?: boolean;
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
  // Compact pill only drives soft glow layers (framer smooths them over 200-300 ms), so ~8 Hz is
  // visually identical there and cuts the island's React re-render rate by 60 % during playback.
  const liveSpectrum = useThrottledSpectrum(props.state.mode === 'compact' ? 8 : 20);
  return <DynamicIslandView {...props} spectrum={props.spectrum ?? liveSpectrum} />;
}

function DynamicIslandView({
  state,
  lighting = DEFAULT_LIGHTING_CONFIG,
  spectrum,
  accentHex = '#38BDF8',
  darkMode = true,
  tone = 'adaptive',
  isDesktopOverlay = false,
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
  entranceReplay,
  exitRequest,
  onExitComplete,
  onEntranceStage,
  visibilityState = 'VISIBLE',
  onTemporaryDismiss,
  onHoverChange,
  onUpdatePinnedMedia,
  smartCompact = false,
  smartAutoHidden = false,
  onSmartFootprintChange,
}: DynamicIslandProps) {
  const { reducedMotion } = useMotionEngine();
  const { formatTime, locale, t } = useI18n();
  const { classification, setClassificationOverride } = useMediaClassification(state.media);
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const shelf = useFileShelf();
  const pinnedApps = usePinnedApps();

  const [machine, dispatchMachine] = useReducer(
    islandStateReducer,
    state.config,
    createInitialIslandMachine
  );

  const [hovered, setHovered] = useState(false);
  const [pressed, setPressed] = useState(false);

  // ---- Activity coordination (timer / pinned media / media / notification) ----------------
  const timerSettings = normalizeTimerActivity(state.config.timer_activity);
  const pinSettings = normalizePinnedMedia(state.config.pinned_media);
  const dismissSettings = state.config.temporary_dismiss;
  const timerActivity = useTimerActivityStatus(timerSettings.completion_hold_ms);
  const acknowledgeTimer = useNotchTimers((s) => s.acknowledgeTimer);
  const activity = useMemo(
    () =>
      resolveIslandActivity({
        notificationActive: state.mode === 'notification',
        timer: timerActivity ? { ...timerActivity, valueMs: 0, progress: 0 } : null,
        timerOnIsland: timerSettings.show_on_island,
        media: state.media,
        pinned: pinSettings,
      }),
    [
      state.mode,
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
      setHovered(false);
      setPressed(false);
    }
  }, [visibilityState, smartAutoHidden]);
  // Page dock below the island (chevron + dock), replacing the dock that lived inside each view.
  const pageDock = normalizePageDock(state.config.page_dock);
  const [dockOpen, setDockOpen] = useState(false);
  const islandOpenMode = state.mode === 'media' || state.mode === 'expanded' || state.mode === 'interactive';
  useEffect(() => {
    // Opening the island applies the "open by default" preference; collapsing closes the dock.
    setDockOpen(islandOpenMode && pageDock.open_by_default);
  }, [islandOpenMode, pageDock.open_by_default]);

  const dismissButtonVisible =
    Boolean(onTemporaryDismiss) &&
    dismissSettings?.enabled !== false &&
    hovered &&
    (visibilityState === 'VISIBLE' || visibilityState === 'HOVERED');
  const { liked, toggleLiked } = useLikedTrack(state.media);
  const [quickSettingsOpen, setQuickSettingsOpen] = useState(false);
  useEffect(() => {
    if (openQuickSettingsNonce && openQuickSettingsNonce > 0) {
      setQuickSettingsOpen(true);
      dispatchMachine({ type: 'OPEN_QUICK_SETTINGS' });
    }
  }, [openQuickSettingsNonce]);
  const [musicViewMode, setMusicViewMode] = useState<MusicViewMode>(() => {
    const saved = window.localStorage.getItem(MUSIC_VIEW_STORAGE_KEY) as MusicViewMode | null;
    if (saved && MUSIC_VIEW_ORDER.includes(saved)) return saved;
    const pref = state.config.default_media_presentation;
    return pref === 'artwork_hero' ||
      pref === 'lyrics_card' ||
      pref === 'radial_studio' ||
      pref === 'vinyl_deck'
      ? pref
      : 'compact_bar';
  });
  const [lyricsOpen, setLyricsOpen] = useState(false);
  useEffect(() => {
    window.localStorage.setItem(MUSIC_VIEW_STORAGE_KEY, musicViewMode);
  }, [musicViewMode]);

  const prevDefaultPresRef = useRef(state.config.default_media_presentation);
  useEffect(() => {
    const nextPref = state.config.default_media_presentation;
    if (nextPref && nextPref !== prevDefaultPresRef.current) {
      prevDefaultPresRef.current = nextPref;
      if (
        nextPref === 'artwork_hero' ||
        nextPref === 'lyrics_card' ||
        nextPref === 'radial_studio' ||
        nextPref === 'vinyl_deck' ||
        nextPref === 'compact_bar'
      ) {
        setMusicViewMode(nextPref);
      } else if (nextPref === 'compact_pill') {
        setMusicViewMode('compact_bar');
      }
    }
  }, [state.config.default_media_presentation]);

  const [interactionTick, setInteractionTick] = useState(0);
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
  const leaveGraceTimer = useRef<number | null>(null);
  const hoverExpandTimer = useRef<number | null>(null);
  const suppressHoverUntilRef = useRef<number>(0);

  const configuredAppearance = state.config.appearance_mode ?? 'adaptive';
  useEffect(() => {
    dispatchMachine({ type: 'SET_APPEARANCE_MODE', mode: configuredAppearance });
  }, [configuredAppearance]);

  const hasNotification = Boolean(state.active_notification) || state.mode === 'notification';
  const notifQueueCount = state.notification_queue?.length ?? 0;
  useEffect(() => {
    dispatchMachine({
      type: 'SYNC_BACKEND_STATE',
      backendMode: state.mode,
      media: state.media,
      contentType: classification.type,
      hasNotification,
      notificationQueueCount: notifQueueCount,
      shelfCount: shelf.items.length,
      autoActivitySwitching: state.config.auto_activity_switching !== false,
    });
  }, [
    state.mode,
    state.media,
    classification.type,
    hasNotification,
    notifQueueCount,
    shelf.items.length,
    state.config.auto_activity_switching,
  ]);

  const silhouette = resolveVisualSilhouette(configuredAppearance, machine.activityState);
  const [activeHubTab, setActiveHubTab] = useState<HubTab>(
    silhouette === 'notch' ? 'widgets' : 'quick'
  );
  useEffect(() => {
    onSilhouetteChangeRef.current?.(silhouette);
  }, [silhouette]);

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
  }, [quickSettingsOpen]);

  useEffect(() => {
    if (
      state.mode === 'compact' &&
      quickSettingsOpen &&
      machine.activityState !== 'QUICK_SETTINGS'
    ) {
      setQuickSettingsOpen(false);
    }
  }, [state.mode, quickSettingsOpen, machine.activityState]);

  const inLightingStudio = machine.activityState === 'LIGHTING_STUDIO';
  // Smart Island compact form: only for the resting island (compact / media), never while the
  // user hovers it or has a panel open — then the full content is back.
  const smartCompactActive =
    smartCompact &&
    !hovered &&
    !inLightingStudio &&
    !quickSettingsOpen &&
    (state.mode === 'compact' || state.mode === 'media');
  const showMusicSideHuds =
    !smartCompactActive &&
    !inLightingStudio &&
    state.mode === 'media' &&
    state.media.has_session &&
    classification.type === 'music' &&
    musicViewMode === 'artwork_hero';

  // Coordinator capsules first (timer / active media / always-visible pin), then the machine's.
  const secondaryItems = useMemo<SecondaryActivityItem[]>(() => {
    const items: SecondaryActivityItem[] = [];
    for (const kind of activity.secondary) {
      if (kind === 'timer') {
        items.push({ id: 'timer-activity', kind: 'timer', label: '', active: true });
      } else if (state.media.has_session) {
        items.push({
          id: kind === 'pinned_media' ? 'pinned-media' : 'active-media',
          kind: 'media',
          label: state.media.title,
          sublabel: state.media.artist || state.media.source_app_name,
          sessionId: state.media.active_session_id || undefined,
          active: state.media.is_playing,
          pinned: kind === 'pinned_media',
        });
      }
    }
    return [...items, ...machine.secondaryActivities];
  }, [
    activity.secondary,
    machine.secondaryActivities,
    state.media.has_session,
    state.media.title,
    state.media.artist,
    state.media.source_app_name,
    state.media.active_session_id,
    state.media.is_playing,
  ]);

  // Pills are allowed in this state (window space stays reserved while the island is away)…
  const pillsAllowed =
    secondaryItems.length > 0 &&
    !inLightingStudio &&
    !showMusicSideHuds &&
    state.mode !== 'expanded' &&
    state.mode !== 'interactive';
  // …and shown only while the island itself is visible.
  const showSecondaryPills =
    pillsAllowed && (visibilityState === 'VISIBLE' || visibilityState === 'HOVERED');

  const idleW = state.config.idle_width ?? 264;
  const idleH = state.config.idle_height ?? 42;
  const expandedW = state.config.expanded_width ?? 476;
  const expandedH = state.config.expanded_height ?? 316;
  const configuredRadius = state.config.corner_radius ?? 30;
  const hoverExpandedVisual =
    hovered && state.config.enable_hover_expansion !== false;

  const { natural: naturalDims, resting: restingDims, compactHoverWidth } = useMemo(() => {
    const build = (hoverExpandedVisual: boolean) => {
      if (inLightingStudio) {
        return {
          width: Math.max(400, expandedW - 20),
          height: 224,
          radius: configuredRadius,
        };
      }
      if (state.mode === 'compact') {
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
              width: idleW + 32,
              height: idleH + 4,
              radius: Math.round((idleH + 4) / 2),
            }
          : {
              width: idleW,
              height: idleH,
              radius: Math.round(idleH / 2),
            };
      }
      if (state.mode === 'expanded' || state.mode === 'interactive') {
        if (activeHubTab === 'utilities') {
          return { width: 404, height: 336, radius: Math.min(configuredRadius, 28) };
        }
        if (activeHubTab === 'todolist') {
          return { width: 456, height: 222, radius: Math.min(configuredRadius, 26) };
        }
        if (activeHubTab === 'widgets') {
          return { width: 520, height: 228, radius: Math.min(configuredRadius, 26) };
        }
        if (activeHubTab === 'clipboard') {
          return { width: 520, height: 224, radius: Math.min(configuredRadius, 26) };
        }
        if (activeHubTab === 'audio_studio') {
          return { width: 484, height: 218, radius: Math.min(configuredRadius, 26) };
        }
        if (activeHubTab === 'apps') {
          return { width: 484, height: 236, radius: Math.min(configuredRadius, 26) };
        }
        return { width: expandedW, height: expandedH, radius: configuredRadius };
      }
      if (state.mode === 'notification') {
        return {
          width: Math.max(436, expandedW - 32),
          height: 92,
          radius: configuredRadius,
        };
      }
      if (
        silhouette === 'notch' &&
        state.mode === 'media' &&
        classification.type === 'music' &&
        state.media.has_session &&
        musicViewMode !== 'artwork_hero' &&
        musicViewMode !== 'radial_studio' &&
        musicViewMode !== 'vinyl_deck'
      ) {
        return lyricsOpen
          ? { width: 640, height: 212, radius: 24 }
          : { width: 448, height: 186, radius: 24 };
      }
      const base = resolveIslandCardDimensions(
        state.mode,
        classification.type,
        state.media.has_session,
        musicViewMode,
        lyricsOpen
      );
      return {
        ...base,
        radius:
          musicViewMode === 'artwork_hero' ? base.radius : Math.min(36, configuredRadius),
      };
    };
    const natural = build(hoverExpandedVisual);
    const resting = build(false);
    const compactHoverWidth =
      state.mode === 'compact' && !inLightingStudio
        ? build(state.config.enable_hover_expansion !== false).width
        : natural.width;
    return { natural, resting, compactHoverWidth };
  }, [
    inLightingStudio,
    expandedW,
    expandedH,
    configuredRadius,
    state.mode,
    state.media.has_session,
    classification.type,
    silhouette,
    activeHubTab,
    hoverExpandedVisual,
    idleW,
    idleH,
    musicViewMode,
    lyricsOpen,
  ]);

  const dims = smartCompactActive
    ? {
        ...SMART_COMPACT_SIZE,
        radius: silhouette === 'notch' ? 14 : SMART_COMPACT_SIZE.height / 2,
      }
    : naturalDims;

  // Compute full interactive footprint (including Brightness/Volume SideHUDs, Secondary Pills, and 36px Notch ears)
  const showPageDock =
    pageDock.enabled &&
    islandOpenMode &&
    !inLightingStudio &&
    (visibilityState === 'VISIBLE' || visibilityState === 'HOVERED');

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
  const dismissEnabled = Boolean(onTemporaryDismiss) && dismissSettings?.enabled !== false;
  const pillRailRef = useRef<HTMLDivElement | null>(null);
  const [pillRailW, setPillRailW] = useState(0);
  const pillsVisibleRef = useRef(showSecondaryPills);
  pillsVisibleRef.current = showSecondaryPills;
  useEffect(() => {
    const el = pillRailRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      // Keep the last width while the pills are hidden (dismiss): no resize mid-animation.
      if (!pillsVisibleRef.current) return;
      // Snap to 8px steps: ticking digits don't resize the window every second, and an even
      // step grows both sides equally (no half-pixel shift of the centred island).
      setPillRailW(Math.ceil(el.getBoundingClientRect().width / 8) * 8);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const layoutBounds = useMemo(() => {
    const sideHudExtra = showMusicSideHuds ? MUSIC_SIDE_HUD_EXTRA : 0;
    const notchEarExtra = silhouette === 'notch' ? 36 : 0;
    // Room each rail needs beyond the ears; the overlay's own side padding already covers part.
    const leftRail = dismissEnabled ? accessoryOffset + capsuleH + ACCESSORY_SHADOW : 0;
    const rightRail = pillsAllowed && pillRailW > 0 ? accessoryOffset + pillRailW + ACCESSORY_SHADOW : 0;
    const sideReserve = Math.max(0, Math.max(leftRail, rightRail) - OVERLAY_SIDE_PAD);
    // Keep compact hover headroom reserved in the window width so hovering/unhovering never
    // triggers an OS SetWindowPos resize/move (eliminates horizontal hover jitter).
    const stableBodyW =
      state.mode === 'compact' && !smartCompactActive && !inLightingStudio
        ? Math.max(dims.width, compactHoverWidth)
        : dims.width;
    return {
      width: stableBodyW + sideHudExtra + notchEarExtra + 2 * sideReserve,
      height: dims.height + (showPageDock ? pageDockExtraHeight(dockOpen) : 0),
    };
  }, [
    dims.width,
    dims.height,
    compactHoverWidth,
    state.mode,
    smartCompactActive,
    inLightingStudio,
    showMusicSideHuds,
    pillsAllowed,
    pillRailW,
    capsuleH,
    accessoryOffset,
    dismissEnabled,
    silhouette,
    showPageDock,
    dockOpen,
  ]);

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
    state.mode === 'media' &&
    state.media.has_session &&
    classification.type === 'music' &&
    musicViewMode === 'artwork_hero';
  const capsulesAtRest =
    secondaryItems.length > 0 &&
    !inLightingStudio &&
    state.mode !== 'expanded' &&
    state.mode !== 'interactive';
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
    (state.mode !== 'compact' && state.mode !== 'media') ||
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
    if (state.mode === 'compact' && !quickSettingsOpen && !inLightingStudio) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return;
      dispatchMachine({ type: 'ESCAPE' });
      if (inLightingStudio) {
        return;
      }
      if (quickSettingsOpen) {
        setQuickSettingsOpen(false);
        return;
      }
      if (state.mode !== 'compact') {
        suppressHoverUntilRef.current = Date.now() + 800;
        onModeChange('compact');
      }
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (!dismissOnOutsideClick) return;
      const target = ev.target as Node | null;
      if (!target) return;
      if (rootWrapperRef.current?.contains(target)) return;
      // Menus portalled out of the island (pin menu) still belong to it.
      if (target instanceof Element && target.closest('[data-island-portal]')) return;
      if (quickSettingsOpen) return; // QuickLightingPopover handles its own outside close cleanly
      if (inLightingStudio) {
        dispatchMachine({ type: 'CLOSE_LIGHTING_STUDIO' });
        return;
      }
      if (state.mode !== 'compact') {
        suppressHoverUntilRef.current = Date.now() + 800;
        onModeChange('compact');
      }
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
  }, [state.mode, quickSettingsOpen, inLightingStudio, dismissOnOutsideClick, onModeChange]);

  // Configurable notification duration auto-expiry
  const activeNotifId = state.active_notification?.id;
  useEffect(() => {
    if (!activeNotifId && state.mode !== 'notification') return;
    if (hovered) return;
    let cancelled = false;
    const durationMs = Math.max(1200, state.config.notification_duration_ms ?? 4500);
    const timer = window.setTimeout(() => {
      void isPointerOverIsland().then((over) => {
        if (cancelled) return;
        if (over) {
          setHovered(true);
          bumpActivity();
          return;
        }
        dispatchMachine({ type: 'DISMISS_NOTIFICATION' });
        if (onDismissNotification) {
          onDismissNotification(activeNotifId ?? null);
        } else if (state.mode === 'notification') {
          onModeChange('compact');
        }
      });
    }, durationMs);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    activeNotifId,
    state.mode,
    hovered,
    state.config.notification_duration_ms,
    onDismissNotification,
    onModeChange,
  ]);

  // Idle auto-collapse for transient / paused non-compact states
  useEffect(() => {
    if (state.mode === 'compact' || state.mode === 'notification') return;
    if (hovered || quickSettingsOpen || inLightingStudio) return;
    if (state.mode === 'media' && state.media.is_playing) return;

    let cancelled = false;
    const timer = window.setTimeout(() => {
      // Don't collapse while the user is typing into the island (todo, clipboard search…).
      const activeEl = typeof document !== 'undefined' ? document.activeElement : null;
      if (
        activeEl &&
        (activeEl.tagName === 'TEXTAREA' ||
          (activeEl.tagName === 'INPUT' &&
            !['range', 'checkbox', 'radio', 'button', 'submit'].includes(
              (activeEl as HTMLInputElement).type.toLowerCase()
            )))
      ) {
        bumpActivity();
        return;
      }
      // Nor while the pointer still rests on it (hover events can be missed on the overlay).
      void isPointerOverIsland().then((over) => {
        if (cancelled) return;
        if (over) {
          setHovered(true);
          bumpActivity();
          return;
        }
        onModeChange('compact');
      });
    }, Math.max(1500, (state.config.auto_collapse_seconds || 3.5) * 1000));
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [
    state.mode,
    state.config.auto_collapse_seconds,
    hovered,
    quickSettingsOpen,
    inLightingStudio,
    state.media.is_playing,
    interactionTick,
    onModeChange,
  ]);

  // Re-sync stationary cursor hover after mode/layout transitions on the desktop overlay.
  useEffect(() => {
    if (state.mode === 'compact' || hovered || !isDesktopOverlay || !isTauriRuntime()) return;
    let cancelled = false;
    const t = window.setTimeout(() => {
      void isPointerOverIsland().then((over) => {
        if (!cancelled && over) setHovered(true);
      });
    }, 260);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [state.mode, hovered, isDesktopOverlay]);

  const hoveredRef = useRef(hovered);
  hoveredRef.current = hovered;

  const isDomHovered = () =>
    Boolean(
      rootWrapperRef.current?.matches(':hover') ||
        islandAnchorRef.current?.matches(':hover')
    );

  const isPointerOverIsland = async (): Promise<boolean> => {
    if (isDomHovered()) return true;
    if (!isDesktopOverlay || !isTauriRuntime()) return false;
    try {
      const pos = await tauriClient.getIslandCursorPos();
      if (!pos) return false;
      const root = rootWrapperRef.current ?? islandAnchorRef.current;
      if (!root) return false;
      // The island plus everything attached to it (dock, hide button, capsules) counts as "on".
      const rects = [root, ...Array.from(document.querySelectorAll('[data-island-hit]'))]
        .map((el) => el.getBoundingClientRect())
        .filter((r) => r.width > 0 && r.height > 0);
      const [cx, cy] = pos;
      return rects.some(
        (r) => cx >= r.left - 4 && cx <= r.right + 4 && cy >= r.top - 4 && cy <= r.bottom + 4
      );
    } catch {
      return false;
    }
  };

  const bumpActivity = () => setInteractionTick((n) => n + 1);
  const fade = {
    duration: reducedMotion ? 0.08 : motionTokens.opacityDuration.fast,
    ease: motionTokens.easing.standard,
  };

  const vizReactivity =
    state.config.audio_visualization_enabled && lighting.audio_reactivity_enabled;
  const effectiveLighting: LightingStudioConfig = {
    ...lighting,
    audio_reactivity_enabled: vizReactivity,
  };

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

  const handleGroupPointerEnter = () => {
    if (leaveGraceTimer.current !== null) {
      window.clearTimeout(leaveGraceTimer.current);
      leaveGraceTimer.current = null;
    }
    const hoverEnabled = state.config.enable_hover_expansion !== false;
    setHovered(true);
    bumpActivity();
    dispatchMachine({ type: 'POINTER_ENTER', enableHoverExpansion: hoverEnabled });

    if (
      hoverEnabled &&
      state.mode === 'compact' &&
      state.media.has_session &&
      state.media.is_playing &&
      // Pinned session gone: hovering must not open another app's player as if it were the pin.
      activity.primary !== 'pinned_unavailable' &&
      !isCompactMusicPill(state, classification.type) &&
      Date.now() > suppressHoverUntilRef.current
    ) {
      const hoverDelay = Math.max(60, Math.min(2000, state.config.hover_delay_ms ?? 320));
      if (hoverExpandTimer.current !== null) window.clearTimeout(hoverExpandTimer.current);
      hoverExpandTimer.current = window.setTimeout(() => {
        onModeChange('media');
      }, hoverDelay);
    }
  };

  const handleGroupPointerMove = () => {
    if (leaveGraceTimer.current !== null) {
      window.clearTimeout(leaveGraceTimer.current);
      leaveGraceTimer.current = null;
    }
    if (!hoveredRef.current) {
      setHovered(true);
      dispatchMachine({
        type: 'POINTER_ENTER',
        enableHoverExpansion: state.config.enable_hover_expansion !== false,
      });
    }
    bumpActivity();
  };

  const handleGroupPointerLeave = () => {
    if (hoverExpandTimer.current !== null) {
      window.clearTimeout(hoverExpandTimer.current);
      hoverExpandTimer.current = null;
    }
    // 180ms grace period so pointer moving between Center Music Card & Left/Right Pills
    // or across an atomic window resize never triggers premature blur/collapse.
    if (leaveGraceTimer.current !== null) {
      window.clearTimeout(leaveGraceTimer.current);
    }
    leaveGraceTimer.current = window.setTimeout(() => {
      leaveGraceTimer.current = null;
      void isPointerOverIsland().then((over) => {
        if (over) {
          setHovered(true);
          bumpActivity();
          return;
        }
        setHovered(false);
        setPressed(false);
        dispatchMachine({ type: 'POINTER_LEAVE' });
      });
    }, 180);
  };

  // NotchNook / MediaMate: system volume & brightness HUD over the island.
  const systemHud = useIslandHud(state.config.system_hud_enabled !== false);

  // NotchNook file shelf hook lifted above for state machine synchronization.
  const [fileDragActive, setFileDragActive] = useState(false);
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
    const pending = getCurrentWebview().onDragDropEvent((ev) => {
      const payload = ev.payload;
      if (payload.type === 'enter' || payload.type === 'over') {
        setFileDragActive(true);
      } else if (payload.type === 'leave') {
        setFileDragActive(false);
      } else if (payload.type === 'drop') {
        setFileDragActive(false);
        if (payload.paths.length > 0) {
          const appTargets = payload.paths.filter((p) => /\.(exe|lnk)$/i.test(p));
          if (activeHubTabRef.current === 'apps' && appTargets.length > 0) {
            appTargets.forEach((p) => pinAppRef.current(p));
            setRequestedHubTab({ tab: 'apps', nonce: Date.now() });
            onModeChangeRef.current('expanded');
          } else {
            shelfAddRef.current(payload.paths);
            setRequestedHubTab({ tab: 'shelf', nonce: Date.now() });
            onModeChangeRef.current('expanded');
          }
        }
      }
    });
    return () => {
      void pending.then((fn) => fn()).catch(() => undefined);
    };
  }, [isDesktopOverlay]);

  // Three.js visualizer active during active music playback OR when In-Island Lighting Studio Mode is open
  const show3DVisualizer =
    vizReactivity &&
    (inLightingStudio || (state.mode === 'media' && classification.type === 'music'));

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

  const toggleQuickSettingsFromDock = () => {
    const nextOpen = !quickSettingsOpen;
    setQuickSettingsOpen(nextOpen);
    dispatchMachine({ type: nextOpen ? 'OPEN_QUICK_SETTINGS' : 'CLOSE_QUICK_SETTINGS' });
  };

  const handleDockSelectPage = (page: NotchHubPage) => {
    setQuickSettingsOpen(false);
    if (page === 'media' && state.media.has_session) {
      dispatchMachine({ type: 'EXPAND_MEDIA' });
      onModeChange('media');
      return;
    }
    setActiveHubTab(page as HubTab);
    setRequestedHubTab({ tab: page as HubTab, nonce: Date.now() });
    if (state.mode !== 'expanded') onModeChange('expanded');
  };

  const collapseFromDock = () => {
    suppressHoverUntilRef.current = Date.now() + 800;
    setQuickSettingsOpen(false);
    setDockOpen(false);
    if (state.mode === 'media') dispatchMachine({ type: 'COLLAPSE_MEDIA' });
    onModeChange('compact');
  };

  const openTimerPanel = () => {
    setQuickSettingsOpen(false);
    setActiveHubTab('utilities');
    setRequestedHubTab({ tab: 'utilities', nonce: Date.now() });
    onModeChange('expanded');
  };

  const handleSecondaryActivate = (item: SecondaryActivityItem) => {
    bumpActivity();
    if (item.kind === 'timer') {
      openTimerPanel();
      return;
    }
    if (item.kind === 'lighting') {
      dispatchMachine({ type: 'OPEN_LIGHTING_STUDIO' });
      return;
    }
    if (item.kind === 'notification') {
      dispatchMachine({ type: 'ACTIVATE_SECONDARY', item });
      onModeChange('notification');
      return;
    }
    if (item.kind === 'shelf') {
      setRequestedHubTab({ tab: 'shelf', nonce: Date.now() });
      onModeChange('expanded');
      return;
    }
    if (item.sessionId && item.sessionId !== state.media.active_session_id) {
      handleSelectSession(item.sessionId);
    }
    dispatchMachine({ type: 'EXPAND_MEDIA' });
    onModeChange('media');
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
  const overlayPillTone: 'dark' | 'light' | 'adaptive' = isDesktopOverlay
    ? state.config.material === 'light'
      ? 'light'
      : 'dark'
    : tone;
  const sideHudIsLight =
    overlayPillTone === 'light' || (!darkMode && overlayPillTone === 'adaptive');

  // Hide button: hugs the island's left edge (out of the flex flow, so the island never moves).
  // In the music-hero layout the brightness HUD owns that side, so it sits outside the group.
  const dismissOnIsland = !showMusicSideHuds;
  const dismissButton = onTemporaryDismiss ? (
    <IslandDismissButton
      visible={dismissButtonVisible}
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
        setHovered(false);
        setQuickSettingsOpen(false);
        onTemporaryDismiss();
      }}
    />
  ) : null;

  return (
    <div
      ref={rootWrapperRef}
      onMouseEnter={handleGroupPointerEnter}
      onMouseLeave={handleGroupPointerLeave}
      onMouseMove={handleGroupPointerMove}
      className="relative flex items-center justify-center gap-4 select-none"
    >
      {!dismissOnIsland && dismissButton}
      {/* Left Floating Brightness HUD Pill (Music Hero Layout, inspired by attached screenshot) */}
      <AnimatePresence>
        {showMusicSideHuds && (
          <SideHudPill
            key="brightness-hud"
            icon={<Sun className="h-3.5 w-3.5" />}
            value={localBrightness}
            label={t('media:brightness')}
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
          tone={tone}
          silhouette={silhouette}
          animationSpeed={state.config.animation_speed ?? 1}
          isDesktopOverlay={isDesktopOverlay}
          hasMediaSession={state.media.has_session}
          artworkUrl={state.media.has_session ? state.media.artwork_data_url : undefined}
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
          onEntranceStage={onEntranceStage}
          playEntranceOnMount={isDesktopOverlay}
          topOffsetPx={
            silhouette === 'notch'
              ? 0
              : isDesktopOverlay
              ? Math.max(8, state.config.top_offset_px ?? 16)
              : 24
          }
          spectrum={spectrum}
          onMouseEnter={handleGroupPointerEnter}
          onMouseLeave={() => {}}
          onMouseMove={handleGroupPointerMove}
          onClick={(e) => {
            e.stopPropagation();
            bumpActivity();
            if (inLightingStudio) return;
            if (visibilityState !== 'VISIBLE' && visibilityState !== 'HOVERED') return;
            if (state.mode === 'compact') {
              if (activity.primary === 'timer' || activity.primary === 'timer_alert') {
                openTimerPanel();
                return;
              }
              // The pinned session is gone: never open another app's player as if it were the pin.
              if (activity.primary === 'pinned_unavailable') return;
              if (state.media.has_session || state.media.is_playing) {
                dispatchMachine({ type: 'EXPAND_MEDIA' });
                onModeChange('media');
              } else {
                const nextOpen = !quickSettingsOpen;
                setQuickSettingsOpen(nextOpen);
                dispatchMachine({
                  type: nextOpen ? 'CLICK_IDLE' : 'CLOSE_QUICK_SETTINGS',
                });
              }
            }
          }}
        >
          <div
            onMouseDown={() => state.mode === 'compact' && setPressed(true)}
            onMouseUp={() => setPressed(false)}
            className="h-full w-full"
          >
            <AnimatePresence mode="popLayout" initial={false}>
              {inLightingStudio && (
                <motion.div
                  key="lighting-studio-in-island"
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={fade}
                  className="h-full w-full"
                >
                  <IslandLightingStudioView
                    lighting={effectiveLighting}
                    spectrum={spectrum}
                    isPlaying={state.media.is_playing}
                    onChangeLighting={onChangeLighting}
                    onToggleAudioReactivity={onToggleAudioReactivity}
                    onOpenFullStudio={onOpenFullLightingStudio}
                    onClose={() => dispatchMachine({ type: 'CLOSE_LIGHTING_STUDIO' })}
                    onActivity={bumpActivity}
                  />
                </motion.div>
              )}

              {smartCompactActive && (
                <motion.div
                  key="smart-compact"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={fade}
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

              {!smartCompactActive && !inLightingStudio && state.mode === 'compact' && (
                <motion.div
                  key={`compact-${silhouette}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={fade}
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
                        onModeChange('expanded');
                      }}
                      onOpenQuickSettings={() => {
                        const nextOpen = !quickSettingsOpen;
                        setQuickSettingsOpen(nextOpen);
                        dispatchMachine({
                          type: nextOpen ? 'CLICK_IDLE' : 'CLOSE_QUICK_SETTINGS',
                        });
                      }}
                    />
                  ) : (
                    <DynamicIslandCompact
                      state={state}
                      silhouette={silhouette}
                      contentType={classification.type}
                      spectrum={spectrum}
                      accentHex={accentHex}
                      clockText={clockText}
                      vizEnabled={state.media.is_playing && vizReactivity}
                      lightingPrimary={lighting.primary_color}
                      onMediaAction={onMediaAction}
                    />
                  )}
                  {showsPinnedMedia && <PinnedBadge provider={mediaProvider} />}
                </motion.div>
              )}

              {!smartCompactActive && !inLightingStudio && state.mode === 'media' && (
                <motion.div
                  key={`media-${classification.type}-${musicViewMode}`}
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={fade}
                  className="relative h-full w-full"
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
                  <DynamicIslandPlayer
                    state={state}
                    classification={classification}
                    silhouette={silhouette}
                    clockText={clockText}
                    musicViewMode={musicViewMode}
                    lighting={effectiveLighting}
                    spectrum={spectrum}
                    liked={liked}
                    quickSettingsOpen={quickSettingsOpen}
                    onToggleQuickSettings={() => {
                      const nextOpen = !quickSettingsOpen;
                      setQuickSettingsOpen(nextOpen);
                      dispatchMachine({
                        type: nextOpen ? 'OPEN_QUICK_SETTINGS' : 'CLOSE_QUICK_SETTINGS',
                      });
                    }}
                    lyricsOpen={lyricsOpen}
                    onToggleLyrics={() => setLyricsOpen((v) => !v)}
                    onToggleMusicViewMode={() =>
                      setMusicViewMode((v) => nextMusicViewMode(v))
                    }
                    onToggleLike={toggleLiked}
                    onCollapse={() => {
                      suppressHoverUntilRef.current = Date.now() + 800;
                      setQuickSettingsOpen(false);
                      dispatchMachine({ type: 'COLLAPSE_MEDIA' });
                      onModeChange('compact');
                    }}
                    onOpenHub={() => {
                      setQuickSettingsOpen(false);
                      onModeChange('expanded');
                    }}
                    onSelectNotchPage={(page: NotchHubPage) => {
                      setQuickSettingsOpen(false);
                      if (page === 'media') {
                        onModeChange('media');
                        return;
                      }
                      setActiveHubTab(page);
                      setRequestedHubTab({ tab: page, nonce: Date.now() });
                      onModeChange('expanded');
                    }}
                    volumePercent={localVol}
                    onSetVolume={handleVolumeChange}
                    onSelectSession={handleSelectSession}
                    pinnedMedia={onUpdatePinnedMedia ? pinSettings : undefined}
                    onChangePinnedMedia={onUpdatePinnedMedia}
                    onOverrideType={setClassificationOverride}
                    onMediaAction={onMediaAction}
                    onUpdateMedia={onUpdateMedia}
                    onSeekMedia={onSeekMedia}
                    onActivity={bumpActivity}
                  />
                  )}
                </motion.div>
              )}

              {!inLightingStudio && state.mode !== 'compact' && state.mode !== 'media' && (
                <motion.div
                  key={state.mode}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={fade}
                  className="h-full w-full"
                >
                  <DynamicIslandExpanded
                    state={state}
                    silhouette={silhouette}
                    spectrum={spectrum}
                    accentHex={accentHex}
                    darkMode={darkMode}
                    localVol={localVol}
                    localMuted={localMuted}
                    localMic={localMic}
                    localBrightness={localBrightness}
                    clockText={clockText}
                    onModeChange={onModeChange}
                    onActiveTabChange={setActiveHubTab}
                    onVolumeChange={handleVolumeChange}
                    onBrightnessChange={handleBrightnessChange}
                    onToggleMute={() => {
                      const nextMute = !localMuted;
                      setLocalMuted(nextMute);
                      onToggleMute?.(nextMute);
                    }}
                    onToggleMic={handleToggleMic}
                    onToggleThemeMode={onToggleThemeMode}
                    onSelectSession={handleSelectSession}
                    onToggleQuickSettings={() => {
                      const nextOpen = !quickSettingsOpen;
                      setQuickSettingsOpen(nextOpen);
                      dispatchMachine({
                        type: nextOpen ? 'OPEN_QUICK_SETTINGS' : 'CLOSE_QUICK_SETTINGS',
                      });
                    }}
                    onOpenLightingStudioInIsland={() => {
                      setQuickSettingsOpen(false);
                      dispatchMachine({ type: 'OPEN_LIGHTING_STUDIO' });
                    }}
                    onDismissNotification={(id) => {
                      dispatchMachine({ type: 'DISMISS_NOTIFICATION' });
                      if (onDismissNotification) {
                        onDismissNotification(id);
                      } else {
                        onModeChange('compact');
                      }
                    }}
                    onOpenFullLightingStudio={onOpenFullLightingStudio}
                    onActivity={bumpActivity}
                    requestedTab={requestedHubTab}
                  />
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </DynamicIslandGlass>
        {dismissOnIsland && dismissButton}
        {/* Right rail: activity capsules beside the island (out of the flex flow: no shifting). */}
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
          </AnimatePresence>
        </div>
        <AnimatePresence>
          {showPageDock && (
            <IslandPageDock
              key="page-dock"
              settings={pageDock}
              open={dockOpen}
              onToggle={() => setDockOpen((v) => !v)}
              activePage={state.mode === 'media' ? 'media' : (activeHubTab as NotchHubPage)}
              onSelectPage={handleDockSelectPage}
              onToggleQuickSettings={toggleQuickSettingsFromDock}
              onCollapse={collapseFromDock}
              onActivity={bumpActivity}
              variant={state.config.material}
              themeId={state.config.theme_id}
              tone={overlayPillTone}
              accentHex={accentHex}
              isDesktopOverlay={isDesktopOverlay}
            />
          )}
        </AnimatePresence>

        <IslandSystemHud hud={systemHud} radius={dims.radius} accentHex={accentHex} />

        {fileDragActive && (
          <div
            className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center border-2 border-dashed text-[11px] font-semibold text-white"
            style={{
              borderRadius: dims.radius,
              borderColor: accentHex,
              background: 'rgba(8, 10, 14, 0.82)',
            }}
          >
            {t('dynamic-island:notch.shelfDrop')}
          </div>
        )}

        {/* Render QuickLightingPopover outside DynamicIslandGlass motion transform layer so backdrop-filter & all 4 rounded corners stay crystal sharp */}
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
            dispatchMachine({ type: 'OPEN_LIGHTING_STUDIO' });
          }}
          isDesktopOverlay={isDesktopOverlay}
          anchorHeight={dims.height}
          anchorRef={islandAnchorRef}
          onToggleAudioReactivity={onToggleAudioReactivity}
          onClose={() => {
            setQuickSettingsOpen(false);
            dispatchMachine({ type: 'CLOSE_QUICK_SETTINGS' });
          }}
          onOpenFullStudio={onOpenFullLightingStudio}
          onActivity={bumpActivity}
        />
      </div>

      {/* Right Floating Volume HUD Pill (Music Hero Layout, inspired by attached screenshot) */}
      <AnimatePresence>
        {showMusicSideHuds && (
          <SideHudPill
            key="volume-hud"
            icon={
              localMuted || localVol === 0 ? (
                <VolumeX className="h-3.5 w-3.5 text-rose-300" />
              ) : (
                <Volume2 className="h-3.5 w-3.5" />
              )
            }
            value={localMuted ? 0 : localVol}
            label={t('media:volume')}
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
  );
}
