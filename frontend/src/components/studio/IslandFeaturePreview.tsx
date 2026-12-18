import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { EntrancePresetId } from '../../animations/entrance/entrance-presets';
import { useI18n } from '../../localization';
import { TimelineIsolationContext } from '../../media/playbackTimelineStore';
import type {
  DynamicIslandConfig,
  DynamicIslandMode,
  DynamicIslandState,
  IslandPinnedMediaSettings,
  LightingStudioConfig,
  MediaSessionInfo,
  MediaSessionSummary,
} from '../../types/liquidGlass';
import type { TimerSnapshotLike } from '../dynamic-island/activity/islandActivityCoordinator';
import { TimerSnapshotOverrideContext } from '../dynamic-island/activity/useTimerActivity';
import { DEFAULT_LIGHTING_CONFIG, DynamicIsland } from '../dynamic-island/DynamicIsland';
import type { ActiveIslandHud } from '../dynamic-island/notch/useIslandHud';

export type PreviewBackdropId = 'purple-glow' | 'sunset' | 'cyan-flow' | 'obsidian' | 'daylight';

export interface PreviewBackdropOption {
  id: PreviewBackdropId;
  background: string;
  swatch: string;
  isLightSurface: boolean;
  backdropProbe: { luminance: number; color: string; contrast: number };
}

export const PREVIEW_BACKDROPS: PreviewBackdropOption[] = [
  {
    id: 'purple-glow',
    background:
      'radial-gradient(circle at 20% 20%, rgba(168,85,247,0.42), transparent 52%), linear-gradient(135deg, #1E1B4B 0%, #4338CA 52%, #6D28D9 100%)',
    swatch: 'linear-gradient(135deg, #312E81 0%, #6D28D9 100%)',
    isLightSurface: false,
    backdropProbe: { luminance: 0.18, color: '#4338CA', contrast: 0.45 },
  },
  {
    id: 'sunset',
    background:
      'radial-gradient(circle at 75% 20%, rgba(251,146,60,0.45), transparent 50%), linear-gradient(135deg, #312E81 0%, #8B5CF6 40%, #F472B6 76%, #FDBA74 100%)',
    swatch: 'linear-gradient(135deg, #7C3AED 0%, #F472B6 55%, #FDBA74 100%)',
    isLightSurface: false,
    backdropProbe: { luminance: 0.34, color: '#A855F7', contrast: 0.55 },
  },
  {
    id: 'cyan-flow',
    background:
      'radial-gradient(circle at 30% 20%, rgba(56,189,248,0.36), transparent 52%), linear-gradient(135deg, #0F172A 0%, #0369A1 50%, #0D9488 100%)',
    swatch: 'linear-gradient(135deg, #0369A1 0%, #14B8A6 100%)',
    isLightSurface: false,
    backdropProbe: { luminance: 0.22, color: '#0369A1', contrast: 0.42 },
  },
  {
    id: 'obsidian',
    background:
      'radial-gradient(circle at 50% 0%, rgba(255,255,255,0.06), transparent 60%), linear-gradient(180deg, #09090B 0%, #141418 100%)',
    swatch: 'linear-gradient(180deg, #09090B 0%, #27272A 100%)',
    isLightSurface: false,
    backdropProbe: { luminance: 0.05, color: '#111115', contrast: 0.18 },
  },
  {
    id: 'daylight',
    background:
      'radial-gradient(circle at 70% 18%, rgba(251,191,36,0.22), transparent 50%), linear-gradient(135deg, #E0F2FE 0%, #EEF2FF 54%, #FCE7F3 100%)',
    swatch: 'linear-gradient(135deg, #BAE6FD 0%, #FCE7F3 100%)',
    isLightSurface: true,
    backdropProbe: { luminance: 0.9, color: '#EEF2FF', contrast: 0.24 },
  },
];

/** A second player (browser) for the multi-activity preview: shows as its own capsule. */
const SAMPLE_SECOND_SESSION: MediaSessionSummary = {
  session_id: 'preview-youtube',
  source_app_id: 'MSEdge',
  source_app_name: 'YouTube',
  title: 'Lo-fi beats to relax',
  artist: 'Lofi Girl',
  album: '',
  is_playing: false,
  playback_type_hint: 'video',
  has_artwork: false,
};

/** Countdown for the multi-activity preview (preset 5 min, ~4:23 left when it starts). */
function sampleTimer(now: number): TimerSnapshotLike {
  return {
    presetMin: 5,
    endsAt: now + (4 * 60 + 23) * 1000,
    pausedRemainingMs: 5 * 60_000,
    stopwatchStartedAt: null,
    stopwatchAccumulatedMs: 0,
    outcome: null,
    outcomeAt: null,
  };
}

const SAMPLE_MEDIA_TRACKS: MediaSessionInfo[] = [
  {
    has_session: true,
    is_playing: true,
    is_paused: false,
    active_session_id: 'preview-spotify',
    source_app_id: 'SpotifyAB.SpotifyMusic',
    source_app_name: 'Spotify',
    playback_type_hint: 'music',
    can_play_pause: true,
    can_seek: true,
    can_skip_next: true,
    can_skip_previous: true,
    can_shuffle: true,
    can_repeat: true,
    shuffle_active: false,
    repeat_mode: 'none',
    title: 'Lose Control',
    artist: 'Teddy Swims',
    album: "I've Tried Everything But Therapy",
    progress_seconds: 126,
    duration_seconds: 210,
    position_seconds: 126,
    duration_precise_seconds: 210,
    playback_rate: 1,
    sessions: [
      {
        session_id: 'preview-spotify',
        source_app_id: 'SpotifyAB.SpotifyMusic',
        source_app_name: 'Spotify',
        title: 'Lose Control',
        artist: 'Teddy Swims',
        album: "I've Tried Everything But Therapy",
        is_playing: true,
        playback_type_hint: 'music',
        has_artwork: false,
      },
    ],
  },
  {
    has_session: true,
    is_playing: true,
    is_paused: false,
    active_session_id: 'preview-apple-music',
    source_app_id: 'AppleInc.AppleMusicWin',
    source_app_name: 'Apple Music',
    playback_type_hint: 'music',
    can_play_pause: true,
    can_seek: true,
    can_skip_next: true,
    can_skip_previous: true,
    can_shuffle: true,
    can_repeat: true,
    shuffle_active: false,
    repeat_mode: 'none',
    title: 'Levitating (feat. DaBaby)',
    artist: 'Dua Lipa',
    album: 'Future Nostalgia',
    progress_seconds: 171,
    duration_seconds: 203,
    position_seconds: 171,
    duration_precise_seconds: 203,
    playback_rate: 1,
    sessions: [
      {
        session_id: 'preview-apple-music',
        source_app_id: 'AppleInc.AppleMusicWin',
        source_app_name: 'Apple Music',
        title: 'Levitating (feat. DaBaby)',
        artist: 'Dua Lipa',
        album: 'Future Nostalgia',
        is_playing: true,
        playback_type_hint: 'music',
        has_artwork: false,
      },
    ],
  },
];

export interface IslandFeaturePreviewProps {
  state: DynamicIslandState;
  lighting?: LightingStudioConfig;
  accentHex?: string;
  darkMode?: boolean;
  /** Initial / controlled island mode inside this preview stage. */
  mode?: DynamicIslandMode;
  /** Optional config fields overlaid solely onto this preview without persisting. */
  configPatch?: Partial<DynamicIslandConfig>;
  /** Inject sample playback track when no live OS media session is active (or always). */
  useSampleMedia?: boolean;
  forceSampleMedia?: boolean;
  notificationOverride?: { id: string; title: string; body: string } | null;
  entranceReplay?: {
    nonce: number;
    preset?: EntrancePresetId | null;
    surface?: 'notch' | 'dynamic_island' | null;
    reveal?: boolean;
    force?: boolean;
  };
  openQuickSettingsNonce?: number;
  smartCompact?: boolean;
  /** Sample timer + a second media player beside the island (the multi-activity capsules). */
  multiActivity?: boolean;
  /** Showcase adaptive surrounding controls (Hide 15s, Notification Count, Recenter) beside the preview island. */
  showControlsPreview?: boolean;
  /** Optional sample notification queue count when `showControlsPreview` is enabled (defaults to 3). */
  previewNotificationCount?: number;
  systemHudOverride?: ActiveIslandHud | null;
  backdrop?: PreviewBackdropId;
  onBackdropChange?: (id: PreviewBackdropId) => void;
  showBackdropPicker?: boolean;
  minHeightClassName?: string;
  stageClassName?: string;
  toolbarLeft?: ReactNode;
  toolbarRight?: ReactNode;
}

/**
 * Isolated interactive preview stage that renders the real `<DynamicIsland>` component over
 * selectable wallpaper backdrops, with non-destructive sample media and telemetry fallbacks.
 */
export function IslandFeaturePreview({
  state,
  lighting,
  accentHex = '#38BDF8',
  darkMode = true,
  mode,
  configPatch,
  useSampleMedia = true,
  forceSampleMedia = false,
  notificationOverride,
  entranceReplay,
  openQuickSettingsNonce,
  smartCompact = false,
  multiActivity = false,
  showControlsPreview = false,
  previewNotificationCount = 3,
  systemHudOverride = null,
  backdrop,
  onBackdropChange,
  showBackdropPicker = true,
  minHeightClassName = 'min-h-[260px]',
  stageClassName = '',
  toolbarLeft,
  toolbarRight,
}: IslandFeaturePreviewProps) {
  const { t } = useI18n();
  const [internalBackdrop, setInternalBackdrop] = useState<PreviewBackdropId>('purple-glow');
  const activeBackdropId = backdrop ?? internalBackdrop;
  const activeBackdrop =
    PREVIEW_BACKDROPS.find((item) => item.id === activeBackdropId) ?? PREVIEW_BACKDROPS[0];

  const [localMode, setLocalMode] = useState<DynamicIslandMode>(mode ?? state.mode);
  const [sampleIndex, setSampleIndex] = useState(0);
  const [samplePlaying, setSamplePlaying] = useState(true);
  const [samplePosition, setSamplePosition] = useState(SAMPLE_MEDIA_TRACKS[0].progress_seconds);
  const [localVolume, setLocalVolume] = useState(state.telemetry.volume_percent);
  const [localMuted, setLocalMuted] = useState(state.telemetry.muted);
  const [localBrightness, setLocalBrightness] = useState(state.telemetry.brightness_percent);
  const [localLightingPatch, setLocalLightingPatch] = useState<Partial<LightingStudioConfig>>({});
  // Pinning inside the preview stays local (never written to the real island config).
  const [localPin, setLocalPin] = useState<IslandPinnedMediaSettings | null>(null);
  const [localQuickColor, setLocalQuickColor] = useState<string | null>(null);
  const previewTimer = useMemo(() => (multiActivity ? sampleTimer(Date.now()) : null), [multiActivity]);

  useEffect(() => {
    setLocalQuickColor(null);
  }, [state.config.quick_active_color]);

  useEffect(() => {
    if (mode !== undefined) {
      setLocalMode(mode);
    }
  }, [mode]);

  const setBackdropId = (next: PreviewBackdropId) => {
    setInternalBackdrop(next);
    onBackdropChange?.(next);
  };

  const mergedConfig: DynamicIslandConfig = useMemo(
    () => ({
      ...state.config,
      ...(configPatch ?? {}),
      timer_activity: configPatch?.timer_activity
        ? { ...(state.config.timer_activity ?? {}), ...configPatch.timer_activity }
        : state.config.timer_activity,
      page_dock: configPatch?.page_dock
        ? { ...(state.config.page_dock ?? {}), ...configPatch.page_dock }
        : state.config.page_dock,
      temporary_dismiss: configPatch?.temporary_dismiss
        ? { ...(state.config.temporary_dismiss ?? {}), ...configPatch.temporary_dismiss }
        : state.config.temporary_dismiss,
      pinned_media:
        localPin ??
        (configPatch?.pinned_media
          ? { ...(state.config.pinned_media ?? {}), ...configPatch.pinned_media }
          : state.config.pinned_media),
      quick_active_color:
        localQuickColor ?? configPatch?.quick_active_color ?? state.config.quick_active_color,
    }),
    [state.config, configPatch, localPin, localQuickColor]
  );

  const shouldUseSampleMedia =
    forceSampleMedia || multiActivity || (useSampleMedia && !state.media.has_session);

  const previewMedia: MediaSessionInfo = useMemo(() => {
    if (!shouldUseSampleMedia) {
      return state.media;
    }
    const base = SAMPLE_MEDIA_TRACKS[sampleIndex % SAMPLE_MEDIA_TRACKS.length];
    return {
      ...base,
      is_playing: samplePlaying,
      is_paused: !samplePlaying,
      progress_seconds: samplePosition,
      position_seconds: samplePosition,
      sessions: multiActivity ? [...(base.sessions ?? []), SAMPLE_SECOND_SESSION] : base.sessions,
    };
  }, [shouldUseSampleMedia, multiActivity, state.media, sampleIndex, samplePlaying, samplePosition]);

  const previewState: DynamicIslandState = useMemo(
    () => ({
      ...state,
      mode: localMode,
      config: mergedConfig,
      media: previewMedia,
      notification_queue:
        notificationOverride === null
          ? []
          : showControlsPreview && previewNotificationCount > 0
          ? Array.from({ length: Math.max(0, Math.floor(previewNotificationCount)) }, (_, idx) => ({
              id: `preview-notif-${idx + 1}`,
              app_name: 'WinTheme Studio',
              title: `Notification ${idx + 1}`,
              body: 'Adaptive notification count preview',
              severity: 'info' as const,
              timestamp: new Date().toISOString(),
            }))
          : state.notification_queue,
      active_notification:
        notificationOverride !== undefined
          ? notificationOverride
            ? {
                ...notificationOverride,
                app_name: 'WinTheme Studio',
                severity: 'info',
                timestamp: new Date().toISOString(),
              }
            : undefined
          : state.active_notification,
      telemetry: {
        ...state.telemetry,
        volume_percent: localVolume,
        muted: localMuted,
        brightness_percent: localBrightness,
      },
    }),
    [
      state,
      localMode,
      mergedConfig,
      previewMedia,
      showControlsPreview,
      previewNotificationCount,
      notificationOverride,
      localVolume,
      localMuted,
      localBrightness,
    ]
  );

  const mergedLighting = useMemo(
    () => ({
      ...(lighting ?? DEFAULT_LIGHTING_CONFIG),
      ...localLightingPatch,
    }),
    [lighting, localLightingPatch]
  );

  const isNotchTopFlush = mergedConfig.appearance_mode === 'notch';

  return (
    <div className="space-y-2.5">
      {(showBackdropPicker || toolbarLeft || toolbarRight) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">{toolbarLeft}</div>
          <div className="flex flex-wrap items-center gap-2">
            {toolbarRight}
            {showBackdropPicker && (
              <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] px-2 py-1">
                <span className="text-[10.5px] text-[var(--text-muted)]">
                  {t('studio:preview.backdropLabel')}
                </span>
                {PREVIEW_BACKDROPS.map((item) => {
                  const active = item.id === activeBackdropId;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setBackdropId(item.id)}
                      title={t(`studio:preview.backdrops.${item.id}`)}
                      aria-label={t(`studio:preview.backdrops.${item.id}`)}
                      className={`h-4 w-4 rounded-full border transition ${
                        active
                          ? 'scale-110 border-white ring-1 ring-white/60'
                          : 'border-white/25 opacity-75 hover:opacity-100'
                      }`}
                      style={{ background: item.swatch }}
                    />
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      <div
        className={`relative flex w-full items-start justify-center overflow-hidden rounded-xl border border-[var(--border-subtle)] transition-[background] duration-300 ${
          isNotchTopFlush ? 'px-4 pb-6 pt-0' : 'px-4 pb-6 pt-4'
        } ${minHeightClassName} ${stageClassName}`}
        style={{ background: activeBackdrop.background }}
      >
        <TimelineIsolationContext.Provider value={shouldUseSampleMedia}>
        <TimerSnapshotOverrideContext.Provider value={previewTimer}>
        <DynamicIsland
          state={previewState}
          lighting={mergedLighting}
          accentHex={accentHex}
          darkMode={activeBackdrop.isLightSurface ? false : darkMode}
          tone={
            mergedConfig.material === 'light'
              ? 'light'
              : mergedConfig.material === 'dark'
              ? 'dark'
              : activeBackdrop.isLightSurface
              ? 'light'
              : 'dark'
          }
          isDesktopOverlay={false}
          stageBackdrop={activeBackdrop.backdropProbe}
          dismissOnOutsideClick={false}
          smartCompact={smartCompact}
          smartPosition={showControlsPreview ? 'left' : 'default'}
          onSmartRecenter={showControlsPreview ? () => undefined : undefined}
          onTemporaryDismiss={showControlsPreview ? () => undefined : undefined}
          previewControlsVisible={showControlsPreview}
          previewNotificationCount={showControlsPreview ? previewNotificationCount : 0}
          entranceReplay={entranceReplay}
          openQuickSettingsNonce={openQuickSettingsNonce}
          systemHudOverride={systemHudOverride}
          onChangeQuickActiveColor={setLocalQuickColor}
          onModeChange={(nextMode) => setLocalMode(nextMode)}
          onMediaAction={(action) => {
            if (action === 'play') setSamplePlaying(true);
            else if (action === 'pause') setSamplePlaying(false);
            else if (action === 'toggle') setSamplePlaying((p) => !p);
            else if (action === 'next' || action === 'previous') {
              setSampleIndex((idx) => {
                const nextIdx =
                  action === 'next'
                    ? (idx + 1) % SAMPLE_MEDIA_TRACKS.length
                    : (idx - 1 + SAMPLE_MEDIA_TRACKS.length) % SAMPLE_MEDIA_TRACKS.length;
                setSamplePosition(SAMPLE_MEDIA_TRACKS[nextIdx].progress_seconds);
                return nextIdx;
              });
            }
          }}
          onSeekMedia={async (pos) => {
            setSamplePosition(Math.max(0, pos));
            return true;
          }}
          onSetVolume={(v) => setLocalVolume(v)}
          onToggleMute={(m) => setLocalMuted(m)}
          onSetBrightness={(b) => setLocalBrightness(b)}
          onChangeLighting={(patch) => setLocalLightingPatch((prev) => ({ ...prev, ...patch }))}
          onToggleAudioReactivity={(enabled) =>
            setLocalLightingPatch((prev) => ({ ...prev, audio_reactivity_enabled: enabled }))
          }
          onUpdatePinnedMedia={(next) => setLocalPin(next)}
        />
        </TimerSnapshotOverrideContext.Provider>
        </TimelineIsolationContext.Provider>
      </div>
    </div>
  );
}
