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

const MUSIC_VIEW_STORAGE_KEY = 'wintheme.island.musicView.v1';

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
  };
  /** Exit request (overlay closing): plays the entrance backwards, then `onExitComplete`. */
  exitRequest?: { nonce: number } | null;
  onExitComplete?: (nonce: number) => void;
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
  const showMusicSideHuds =
    !inLightingStudio &&
    state.mode === 'media' &&
    state.media.has_session &&
    classification.type === 'music' &&
    musicViewMode === 'artwork_hero';

  const showSecondaryPills =
    machine.secondaryActivities.length > 0 &&
    !inLightingStudio &&
    !showMusicSideHuds &&
    state.mode !== 'expanded' &&
    state.mode !== 'interactive';

  const idleW = state.config.idle_width ?? 264;
  const idleH = state.config.idle_height ?? 42;
  const expandedW = state.config.expanded_width ?? 476;
  const expandedH = state.config.expanded_height ?? 316;
  const configuredRadius = state.config.corner_radius ?? 30;
  const hoverExpandedVisual =
    hovered && state.config.enable_hover_expansion !== false;

  const dims = useMemo(() => {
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

  // Compute full interactive footprint (including Brightness/Volume SideHUDs, Secondary Pills, and 36px Notch ears)
  const layoutBounds = useMemo(() => {
    const sideHudExtra = showMusicSideHuds ? 166 * 2 + 48 : 0;
    const secondaryExtra = showSecondaryPills
      ? machine.secondaryActivities.length * 64 + 16
      : 0;
    const notchEarExtra = silhouette === 'notch' ? 36 : 0;
    return {
      width: dims.width + sideHudExtra + secondaryExtra + notchEarExtra,
      height: dims.height,
    };
  }, [
    dims.width,
    dims.height,
    showMusicSideHuds,
    showSecondaryPills,
    machine.secondaryActivities.length,
    silhouette,
  ]);

  useEffect(() => {
    onLayoutBoundsChangeRef.current?.(layoutBounds.width, layoutBounds.height);
  }, [layoutBounds.width, layoutBounds.height]);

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
      const rect = (rootWrapperRef.current ?? islandAnchorRef.current)?.getBoundingClientRect();
      if (!rect || rect.width <= 0 || rect.height <= 0) return false;
      const [cx, cy] = pos;
      return (
        cx >= rect.left - 4 &&
        cx <= rect.right + 4 &&
        cy >= rect.top - 4 &&
        cy <= rect.bottom + 4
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

  const handleSecondaryActivate = (item: SecondaryActivityItem) => {
    bumpActivity();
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
    if (item.sessionId) {
      onSelectSession?.(item.sessionId);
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

  return (
    <div
      ref={rootWrapperRef}
      onMouseEnter={handleGroupPointerEnter}
      onMouseLeave={handleGroupPointerLeave}
      onMouseMove={handleGroupPointerMove}
      className="relative flex items-center justify-center gap-4 select-none"
    >
      {/* Left Floating Brightness HUD Pill (Music Hero Layout, inspired by attached screenshot) */}
      <AnimatePresence>
        {showMusicSideHuds && (
          <SideHudPill
            key="brightness-hud"
            icon={<Sun className="h-3.5 w-3.5" />}
            value={localBrightness}
            label={t('media:brightness')}
            tintHex={sideHudTint}
            isLightSurface={sideHudIsLight}
            isDesktopOverlay={isDesktopOverlay}
            onChange={handleBrightnessChange}
            onActivity={bumpActivity}
          />
        )}
      </AnimatePresence>

      {/* Center Dynamic Island / MacBook Notch Shell */}
      <div ref={islandAnchorRef} className="pointer-events-auto relative">
        <DynamicIslandGlass
          variant={state.config.material}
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
            if (state.mode === 'compact') {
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

              {!inLightingStudio && state.mode === 'compact' && (
                <motion.div
                  key={`compact-${silhouette}`}
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={fade}
                  className="h-full w-full"
                >
                  {silhouette === 'notch' && !state.media.has_session && !state.media.is_playing ? (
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
                </motion.div>
              )}

              {!inLightingStudio && state.mode === 'media' && (
                <motion.div
                  key={`media-${classification.type}-${musicViewMode}`}
                  initial={{ opacity: 0, scale: 0.98 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.98 }}
                  transition={fade}
                  className="h-full w-full"
                >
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
                    onSelectSession={onSelectSession}
                    onOverrideType={setClassificationOverride}
                    onMediaAction={onMediaAction}
                    onUpdateMedia={onUpdateMedia}
                    onSeekMedia={onSeekMedia}
                    onActivity={bumpActivity}
                  />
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
                    onSelectSession={onSelectSession}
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

      {/* Multi-activity minimal secondary capsules beside the primary Island */}
      <AnimatePresence>
        {showSecondaryPills &&
          machine.secondaryActivities.map((item) => (
            <MinimalActivityPill
              key={item.id}
              item={item}
              variant={state.config.material}
              tone={overlayPillTone}
              accentHex={accentHex}
              height={Math.min(40, Math.max(32, dims.height - 4))}
              isDesktopOverlay={isDesktopOverlay}
              onActivate={handleSecondaryActivate}
            />
          ))}
      </AnimatePresence>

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
