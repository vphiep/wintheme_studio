import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  ChevronUp,
  Disc3,
  Film,
  Heart,
  Layers,
  LayoutGrid,
  LayoutTemplate,
  MessageSquareText,
  Music2,
  Pause,
  Play,
  Radio,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  Sparkles,
} from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useAmbientColor } from '../../design-system/ambient-color';
import { useGlassSurface } from '../../design-system/liquid-glass';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { useI18n } from '../../localization';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import type { MediaClassification, MediaContentType } from '../../media/MediaTypeClassifier';
import type {
  AudioSpectrumFrame,
  DynamicIslandState,
  LightingStudioConfig,
  MediaSessionInfo,
} from '../../types/liquidGlass';
import { useSyncedLyrics } from '../../media/lyrics/useSyncedLyrics';
import { playbackTimelineStore } from '../../media/playbackTimelineStore';
import { LyricsPanel } from './LyricsPanel';
import { VinylArtwork, CompactTimeline } from './CompactVinylTimeline';
import { VinylDeckView } from './VinylDeckView';
import { MediaArtworkThumb } from './MediaArtworkThumb';
import { MediaTimelineBar } from './MediaTimelineBar';
import { type NotchHubPage } from './notch/NotchChrome';
import { NotchMediaView } from './notch/NotchMediaView';
import { RadialMediaStudioView } from './RadialMediaStudioView';
import { MusicControlRow } from './MusicControlRow';
import type { IslandPinnedMediaSettings } from '../../types/liquidGlass';
import { MarqueeText } from './MarqueeText';
import { QueueShortcutButton } from '../queue/UpNextHoverChip';

export type MusicViewMode =
  | 'compact_pill'
  | 'compact_bar'
  | 'lyrics_card'
  | 'radial_studio'
  | 'vinyl_deck'
  | 'artwork_hero';

/** Order the view toggle cycles through. */
export const MUSIC_VIEW_ORDER: MusicViewMode[] = [
  'compact_pill',
  'compact_bar',
  'lyrics_card',
  'radial_studio',
  'vinyl_deck',
  'artwork_hero',
];

export function nextMusicViewMode(mode: MusicViewMode): MusicViewMode {
  const i = MUSIC_VIEW_ORDER.indexOf(mode);
  return MUSIC_VIEW_ORDER[(i + 1) % MUSIC_VIEW_ORDER.length];
}

interface DynamicIslandPlayerProps {
  state: DynamicIslandState;
  classification: MediaClassification;
  silhouette?: 'notch' | 'dynamic_island';
  clockText?: string;
  musicViewMode?: MusicViewMode;
  lighting: LightingStudioConfig;
  spectrum?: AudioSpectrumFrame;
  liked: boolean;
  quickSettingsOpen: boolean;
  hovered?: boolean;
  onToggleQuickSettings: () => void;
  onOpenQueue?: () => void;
  onToggleMusicViewMode?: () => void;
  lyricsOpen?: boolean;
  onToggleLyrics?: () => void;
  onToggleLike: () => void;
  onCollapse: () => void;
  onOpenHub?: () => void;
  onSelectNotchPage?: (page: NotchHubPage) => void;
  volumePercent?: number;
  onSetVolume?: (percent: number) => void;
  onSelectSession?: (sessionId: string | null) => void;
  onOverrideType?: (type: MediaContentType | null) => void;
  tone?: 'dark' | 'light' | 'adaptive';
  onMediaAction?: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onUpdateMedia?: (media: MediaSessionInfo) => void;
  onSeekMedia?: (positionSeconds: number) => Promise<boolean> | void;
  onActivity: () => void;
  /** Pinned-media settings + persistence; omitted = no pin control on this surface. */
  pinnedMedia?: IslandPinnedMediaSettings;
  onChangePinnedMedia?: (next: IslandPinnedMediaSettings) => void;
}

/** Unsupported transport controls keep their slot (stable layout) but are not shown. */
const UNSUPPORTED_CONTROL = { visibility: 'hidden' } as const;

export function DynamicIslandPlayer({
  state,
  classification,
  silhouette = 'dynamic_island',
  clockText = '',
  musicViewMode = 'compact_bar',
  lighting,
  spectrum,
  liked,
  quickSettingsOpen,
  hovered = false,
  onToggleQuickSettings,
  onOpenQueue,
  onToggleMusicViewMode,
  lyricsOpen = false,
  onToggleLyrics,
  onToggleLike,
  onCollapse,
  onOpenHub,
  onSelectNotchPage,
  volumePercent,
  onSetVolume,
  onSelectSession,
  onOverrideType,
  tone,
  onMediaAction,
  onUpdateMedia,
  onSeekMedia,
  onActivity,
  pinnedMedia,
  onChangePinnedMedia,
}: DynamicIslandPlayerProps) {
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const controlSpring = accessibleSpring(getSpring('snappy'), reducedMotion);

  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const lyrics = useSyncedLyrics(
    state.media,
    (musicViewMode === 'lyrics_card' || lyricsOpen) && classification.type === 'music'
  );
  const [typeMenuOpen, setTypeMenuOpen] = useState(false);

  const contentType = classification.type;
  const vizActive =
    state.media.is_playing && lighting.audio_reactivity_enabled && contentType === 'music';
  const rms = vizActive ? spectrum?.amplitude ?? 0.14 : 0;
  const activeColor = ambient.enabled ? ambient.palette.primary : lighting.primary_color;

  const displayTitle = state.media.has_session
    ? state.media.title
    : t('media:noActiveMedia');
  const displayArtist = state.media.has_session
    ? state.media.artist || state.media.source_app_name || t('media:windowsMediaSession')
    : t('media:windowsMediaSession');
  const sourceAppLabel =
    state.media.source_app_name ||
    state.media.browser_context?.host ||
    t('media:windowsMediaSession');

  const duration = Math.max(
    0,
    state.media.duration_precise_seconds ?? state.media.duration_seconds ?? 0
  );
  const hasFiniteTimeline =
    state.media.has_session &&
    duration > 0 &&
    Number.isFinite(duration) &&
    !state.media.browser_context?.duration_is_infinite;
  const canSeek = Boolean(onSeekMedia) && (state.media.can_seek ?? true) && hasFiniteTimeline;

  const sessions = state.media.sessions ?? [];
  const hasMultipleSessions = sessions.length > 1;
  const popupGlass = useGlassSurface({
    role: 'popover',
    appearance: tone && tone !== 'adaptive' ? tone : undefined,
    borderRadius: 16,
  });

  // Expose only the controls the session actually supports (GSMTC capability flags).
  const realControl = Boolean(onMediaAction) && state.media.has_session;
  const canSkipPrev = !realControl || state.media.can_skip_previous !== false;
  const canSkipNext = !realControl || state.media.can_skip_next !== false;
  const supports = (action: 'previous' | 'next' | 'toggle') =>
    action === 'previous' ? canSkipPrev : action === 'next' ? canSkipNext : true;

  const handleStepPlayback = (action: 'previous' | 'next' | 'toggle') => {
    if (!supports(action)) return;
    onActivity();
    if (onMediaAction) {
      onMediaAction(action);
      return;
    }
    if (action === 'toggle') {
      onUpdateMedia?.({ ...state.media, is_playing: !state.media.is_playing });
    } else if (action === 'previous') {
      onUpdateMedia?.({
        ...state.media,
        progress_seconds: Math.max(0, state.media.progress_seconds - 15),
        position_seconds: Math.max(0, (state.media.position_seconds ?? state.media.progress_seconds) - 15),
      });
    } else {
      onUpdateMedia?.({
        ...state.media,
        progress_seconds: Math.min(state.media.duration_seconds, state.media.progress_seconds + 15),
        position_seconds: Math.min(duration || 9999, (state.media.position_seconds ?? state.media.progress_seconds) + 15),
      });
    }
  };

  const handleSeekOffset = (deltaSeconds: number) => {
    if (!canSeek || !onSeekMedia) return;
    onActivity();
    const cur = playbackTimelineStore.getEstimatedPosition();
    const target = Math.max(0, Math.min(duration, cur + deltaSeconds));
    playbackTimelineStore.confirmSeek(target);
    void onSeekMedia(target);
  };

  const renderQuickActionStrip = (compactCluster = false) => (
    <div className="relative flex shrink-0 items-center gap-1">
      {hasMultipleSessions && (
        <div className="relative">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              setTypeMenuOpen(false);
              setSessionMenuOpen((v) => !v);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('media:sessions')}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium text-fg-primary backdrop-blur-md transition ${
              sessionMenuOpen
                ? 'bg-glass-active ring-1 ring-glass-border-strong'
                : 'bg-glass-subtle hover:bg-glass-hover'
            }`}
          >
            <Layers className="h-3 w-3" />
            <span>{sessions.length}</span>
          </button>

          {sessionMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              data-media-dropdown="session"
              data-foreground-scheme={popupGlass.appearanceInfo.foregroundScheme}
              data-glass-material={popupGlass.family}
              data-glass-backend={popupGlass.backend}
              style={popupGlass.containerStyle}
              className="lg-surface absolute right-0 top-8 z-50 w-52 text-[11px] text-fg-primary"
            >
              {popupGlass.renderSpecularLayer && (
                <div aria-hidden className="lg-specular-layer" style={popupGlass.specularStyle} />
              )}
              {popupGlass.renderEdgeRing && (
                <div aria-hidden className="lg-edge-ring" style={popupGlass.edgeRingStyle} />
              )}
              <div className="relative z-10 max-h-[132px] space-y-1 overflow-y-auto p-1.5">
                <p className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider text-fg-muted">
                  {t('media:sessions')}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    onSelectSession?.(null);
                    setSessionMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left text-fg-primary transition ${
                    !state.media.selected_session_id ? 'bg-glass-active font-semibold' : 'hover:bg-glass-hover'
                  }`}
                >
                  <span className="truncate">{t('media:allSessionsAuto')}</span>
                </button>
                {sessions.map((s) => {
                  const selected = state.media.active_session_id === s.session_id;
                  return (
                    <button
                      key={s.session_id}
                      type="button"
                      onClick={() => {
                        onSelectSession?.(s.session_id);
                        setSessionMenuOpen(false);
                      }}
                      className={`flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left transition ${
                        selected
                          ? 'bg-glass-active font-semibold text-fg-primary'
                          : 'text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="truncate text-[11px]">{s.title}</p>
                        <p className="truncate text-[9px] text-fg-muted">{s.source_app_name}</p>
                      </div>
                      {s.is_playing && (
                        <span
                          className="h-1.5 w-1.5 shrink-0 rounded-full"
                          style={{ backgroundColor: activeColor }}
                        />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Manual Classification Override Picker */}
      {onOverrideType && state.media.has_session && (
        <div className="relative">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              setSessionMenuOpen(false);
              setTypeMenuOpen((v) => !v);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('media:overrideHint')}
            className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium text-fg-primary backdrop-blur-md transition ${
              typeMenuOpen
                ? 'bg-glass-active ring-1 ring-glass-border-strong'
                : 'bg-glass-subtle hover:bg-glass-hover'
            }`}
          >
            {contentType === 'music' ? (
              <Music2 className="h-3 w-3" />
            ) : contentType === 'video' ? (
              <Film className="h-3 w-3" />
            ) : contentType === 'livestream' ? (
              <Radio className="h-3 w-3 text-rose-400" />
            ) : (
              <Disc3 className="h-3 w-3" />
            )}
            {!compactCluster && <span>{t(`media:types.${contentType}`)}</span>}
          </button>

          {typeMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              data-media-dropdown="type"
              data-foreground-scheme={popupGlass.appearanceInfo.foregroundScheme}
              data-glass-material={popupGlass.family}
              data-glass-backend={popupGlass.backend}
              style={popupGlass.containerStyle}
              className="lg-surface absolute right-0 top-8 z-50 w-40 text-[11px] text-fg-primary"
            >
              {popupGlass.renderSpecularLayer && (
                <div aria-hidden className="lg-specular-layer" style={popupGlass.specularStyle} />
              )}
              {popupGlass.renderEdgeRing && (
                <div aria-hidden className="lg-edge-ring" style={popupGlass.edgeRingStyle} />
              )}
              <div className="relative z-10 max-h-[144px] space-y-1 overflow-y-auto p-1.5">
                <button
                  type="button"
                  onClick={() => {
                    onOverrideType(null);
                    setTypeMenuOpen(false);
                  }}
                  className={`w-full rounded-xl px-2.5 py-1 text-left transition ${
                    !classification.isManualOverride
                      ? 'bg-glass-active font-semibold text-fg-primary'
                      : 'text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                  }`}
                >
                  {t('media:typeAuto')}
                </button>
                {(['music', 'video', 'livestream', 'unknown'] as MediaContentType[]).map((kind) => (
                  <button
                    key={kind}
                    type="button"
                    onClick={() => {
                      onOverrideType(kind);
                      setTypeMenuOpen(false);
                    }}
                    className={`w-full rounded-xl px-2.5 py-1 text-left transition ${
                      classification.isManualOverride && classification.type === kind
                        ? 'bg-glass-active font-semibold text-fg-primary'
                        : 'text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                    }`}
                  >
                    {t(`media:types.${kind}`)}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      <QueueShortcutButton
        accentHex={activeColor}
        onOpenQueue={onOpenQueue}
        onActivity={onActivity}
      />

      {/* Music View Mode Toggle (Switch between Compact Bar & Large Artwork Hero) */}
      {contentType === 'music' && state.media.has_session && onToggleMusicViewMode && (
        <motion.button
          type="button"
          whileHover={reducedMotion ? undefined : { scale: 1.08 }}
          whileTap={reducedMotion ? undefined : { scale: 0.92 }}
          transition={controlSpring}
          onClick={(e) => {
            e.stopPropagation();
            onActivity();
            onToggleMusicViewMode();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={t('media:controls.nextView', {
            name: t(`media:views.${nextMusicViewMode(musicViewMode)}`),
          })}
          aria-label={t('media:controls.nextView', {
            name: t(`media:views.${nextMusicViewMode(musicViewMode)}`),
          })}
          className="rounded-full bg-glass-subtle p-1.5 text-fg-icon backdrop-blur-md transition-colors hover:bg-glass-hover hover:text-fg-primary"
        >
          <LayoutTemplate className="h-3.5 w-3.5" />
        </motion.button>
      )}

      {/* Lighting Studio Quick Settings Icon */}
      <motion.button
        type="button"
        whileHover={reducedMotion ? undefined : { scale: 1.08 }}
        whileTap={reducedMotion ? undefined : { scale: 0.92 }}
        transition={controlSpring}
        onClick={(e) => {
          e.stopPropagation();
          onActivity();
          onToggleQuickSettings();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        title={t('lighting:quickSettings.tooltip')}
        aria-label={t('media:controls.lightingQuickSettings')}
        aria-expanded={quickSettingsOpen}
        className={`relative rounded-full p-1.5 backdrop-blur-md transition-colors ${
          quickSettingsOpen
            ? 'bg-glass-active text-fg-primary ring-1 ring-glass-border-strong'
            : 'bg-glass-subtle text-fg-icon hover:bg-glass-hover hover:text-fg-primary'
        }`}
      >
        <Sparkles
          className="h-3.5 w-3.5"
          style={{ color: ambient.enabled ? activeColor : undefined }}
        />
        {ambient.enabled && (
          <span
            aria-hidden
            className="absolute right-0.5 top-0.5 h-1.5 w-1.5 rounded-full"
            style={{
              backgroundColor: activeColor,
              boxShadow: `0 0 6px ${activeColor}`,
            }}
          />
        )}
      </motion.button>

      {onOpenHub && (
        <motion.button
          type="button"
          whileHover={reducedMotion ? undefined : { scale: 1.08 }}
          whileTap={reducedMotion ? undefined : { scale: 0.92 }}
          transition={controlSpring}
          onClick={(e) => {
            e.stopPropagation();
            onActivity();
            onOpenHub();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          title={t('media:controls.openHub')}
          aria-label={t('media:controls.openHub')}
          className="rounded-full bg-glass-subtle p-1.5 text-fg-icon backdrop-blur-md transition-colors hover:bg-glass-hover hover:text-fg-primary"
        >
          <LayoutGrid className="h-3.5 w-3.5" />
        </motion.button>
      )}

      <motion.button
        type="button"
        whileHover={reducedMotion ? undefined : { scale: 1.08 }}
        whileTap={reducedMotion ? undefined : { scale: 0.92 }}
        transition={controlSpring}
        onClick={(e) => {
          e.stopPropagation();
          onCollapse();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        title={t('media:controls.collapse')}
        aria-label={t('media:controls.collapse')}
        className="rounded-full bg-glass-subtle p-1.5 text-fg-icon backdrop-blur-md transition-colors hover:bg-glass-hover hover:text-fg-primary"
      >
        <ChevronUp className="h-3.5 w-3.5" />
      </motion.button>
    </div>
  );

  // =========================================================================
  // 1-RADIAL. NEW RADIAL VISUALIZER + LYRICS STUDIO MODE (Image 3)
  // =========================================================================
  if (contentType === 'music' && state.media.has_session && musicViewMode === 'radial_studio') {
    return (
      <RadialMediaStudioView
        state={state}
        lighting={lighting}
        spectrum={spectrum}
        activeColor={activeColor}
        canSeek={canSeek}
        quickSettingsOpen={quickSettingsOpen}
        onStepPlayback={handleStepPlayback}
        onSeekMedia={onSeekMedia}
        onSelectSession={onSelectSession}
        onToggleMusicViewMode={onToggleMusicViewMode}
        onToggleQuickSettings={onToggleQuickSettings}
        onSelectNotchPage={onSelectNotchPage}
        onCollapse={onCollapse}
        onActivity={onActivity}
        liked={liked}
        onToggleLike={onToggleLike}
        pinnedMedia={pinnedMedia}
        onChangePinnedMedia={onChangePinnedMedia}
        tone={tone}
      />
    );
  }

  // =========================================================================
  // 1-VINYL. LANDSCAPE TURNTABLE DECK (island + notch)
  // =========================================================================
  if (contentType === 'music' && state.media.has_session && musicViewMode === 'vinyl_deck') {
    return (
      <VinylDeckView
        state={state}
        silhouette={silhouette}
        activeColor={activeColor}
        liked={liked}
        canSeek={canSeek}
        quickSettingsOpen={quickSettingsOpen}
        volumePercent={volumePercent}
        onStepPlayback={handleStepPlayback}
        onSeekMedia={onSeekMedia}
        onSetVolume={onSetVolume}
        onSelectSession={onSelectSession}
        onToggleLike={onToggleLike}
        onToggleMusicViewMode={onToggleMusicViewMode}
        onToggleQuickSettings={onToggleQuickSettings}
        onCollapse={onCollapse}
        onActivity={onActivity}
        pinnedMedia={pinnedMedia}
        onChangePinnedMedia={onChangePinnedMedia}
      />
    );
  }

  // =========================================================================
  // 1-PILL. COMPACT CAPSULE PILL (Single-row floating capsule — distinct from multi-row cards)
  // =========================================================================
  if (contentType === 'music' && state.media.has_session && musicViewMode === 'compact_pill') {
    const isNotch = silhouette === 'notch';
    return (
      <div
        data-music-presentation="compact_pill"
        className="group relative flex h-full w-full items-center gap-2.5 pl-2.5 pr-3"
        onClick={(e) => {
          e.stopPropagation();
          setSessionMenuOpen(false);
          setTypeMenuOpen(false);
          onActivity();
        }}
      >
        <div className="relative shrink-0">
          <VinylArtwork media={state.media} tint={activeColor} sizePx={isNotch ? 38 : 44} />
          {state.media.is_playing && (
            <span
              aria-hidden
              className="pointer-events-none absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-black/70"
              style={{ backgroundColor: activeColor, boxShadow: `0 0 8px ${activeColor}` }}
            />
          )}
        </div>

        <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-center gap-1.5">
          <MarqueeText
            title={`${displayTitle} • ${displayArtist}`}
            speed={24}
            className="min-w-0 text-[12.5px] font-semibold leading-tight"
          >
            {displayTitle}
            <span className="font-normal opacity-60">{` · ${displayArtist}`}</span>
          </MarqueeText>
          <CompactTimeline media={state.media} tint={activeColor} />
        </div>

        <div className="relative z-10 flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              onToggleLike();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('media:controls.favorite')}
            title={t('media:controls.favorite')}
            className="rounded-full p-1.5 text-fg-icon transition hover:bg-glass-hover hover:text-fg-primary"
          >
            <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-rose-400 text-rose-400' : ''}`} />
          </button>
          <button
            type="button"
            disabled={!canSkipPrev}
            onClick={(e) => {
              e.stopPropagation();
              handleStepPlayback('previous');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('media:controls.previous')}
            title={t('media:controls.previous')}
            className="rounded-full p-1.5 text-fg-icon transition hover:bg-glass-hover hover:text-fg-primary disabled:text-fg-disabled"
          >
            <SkipBack className="h-3.5 w-3.5 fill-current" />
          </button>
          <motion.button
            type="button"
            whileTap={reducedMotion ? undefined : { scale: 0.9 }}
            onClick={(e) => {
              e.stopPropagation();
              handleStepPlayback('toggle');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={state.media.is_playing ? t('media:controls.pause') : t('media:controls.play')}
            className="flex h-8 w-8 items-center justify-center rounded-full text-slate-950 shadow-md transition hover:brightness-110"
            style={{
              background: activeColor || '#FFFFFF',
              boxShadow: `0 2px 12px ${activeColor}66`,
            }}
          >
            {state.media.is_playing ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[1px] fill-current" />
            )}
          </motion.button>
          <button
            type="button"
            disabled={!canSkipNext}
            onClick={(e) => {
              e.stopPropagation();
              handleStepPlayback('next');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('media:controls.next')}
            title={t('media:controls.next')}
            className="rounded-full p-1.5 text-fg-icon transition hover:bg-glass-hover hover:text-fg-primary disabled:text-fg-disabled"
          >
            <SkipForward className="h-3.5 w-3.5 fill-current" />
          </button>
          <QueueShortcutButton
            accentHex={activeColor}
            onOpenQueue={onOpenQueue}
            onActivity={onActivity}
          />
          {onToggleMusicViewMode && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onToggleMusicViewMode();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('media:controls.nextView', {
                name: t(`media:views.${nextMusicViewMode(musicViewMode)}`),
              })}
              aria-label={t('media:controls.nextView', {
                name: t(`media:views.${nextMusicViewMode(musicViewMode)}`),
              })}
              className="rounded-full p-1.5 text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-primary"
            >
              <LayoutTemplate className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCollapse();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('media:controls.collapse')}
            aria-label={t('media:controls.collapse')}
            className="rounded-full p-1.5 text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-primary"
          >
            <ChevronUp className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 1-NOTCH. MACBOOK / IMAC NOTCH MUSIC & SPLIT LYRICS LAYOUT
  // =========================================================================
  if (
    silhouette === 'notch' &&
    contentType === 'music' &&
    state.media.has_session &&
    (musicViewMode === 'compact_bar' || musicViewMode === 'lyrics_card')
  ) {
    return (
      <NotchMediaView
        state={state}
        liked={liked}
        hovered={hovered}
        onToggleLike={onToggleLike}
        classification={classification}
        lighting={lighting}
        spectrum={spectrum}
        clockText={clockText}
        volumePercent={volumePercent}
        lyricsOpen={musicViewMode === 'lyrics_card' ? true : lyricsOpen}
        nextViewName={t(`media:views.${nextMusicViewMode(musicViewMode)}`)}
        onToggleLyrics={() => {
          if (musicViewMode === 'lyrics_card') {
            onToggleMusicViewMode?.();
          } else {
            onToggleLyrics?.();
          }
        }}
        onToggleMusicViewMode={onToggleMusicViewMode}
        onToggleQuickSettings={onToggleQuickSettings}
        onOpenQueue={onOpenQueue}
        onCollapse={onCollapse}
        onSelectNotchPage={(page) => {
          if (page === 'media') return;
          onSelectNotchPage?.(page);
        }}
        onSetVolume={onSetVolume}
        onMediaAction={onMediaAction}
        onUpdateMedia={onUpdateMedia}
        onSeekMedia={onSeekMedia}
        onActivity={onActivity}
        pinnedMedia={pinnedMedia}
        onChangePinnedMedia={onChangePinnedMedia}
        tone={tone}
      />
    );
  }

  // =========================================================================
  // 1A. MUSIC DEFAULT COMPACT BAR LAYOUT (2-row Studio Player Card)
  // =========================================================================
  if (contentType === 'music' && state.media.has_session && musicViewMode === 'compact_bar') {
    return (
      <div
        data-music-presentation="compact_bar"
        className="flex h-full w-full min-w-0 flex-col justify-between overflow-hidden px-4 py-3.5"
        onClick={(e) => {
          e.stopPropagation();
          setSessionMenuOpen(false);
          setTypeMenuOpen(false);
          onActivity();
        }}
      >
        {/* TOP: Square Album Artwork + Track Metadata + Live Mini EQ + Action Strip */}
        <div className="relative z-30 flex items-center gap-3.5">
          <div className="relative h-[58px] w-[58px] shrink-0 overflow-hidden rounded-[16px] shadow-md">
            <MediaArtworkThumb
              media={state.media}
              alt={displayTitle}
              tintHex={activeColor}
              badgeSize="md"
            />
            <div className="pointer-events-none absolute inset-0 rounded-[16px] ring-1 ring-inset ring-glass-border-strong" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <MarqueeText
                    style={TYPOGRAPHY_TOKENS['heading-medium']}
                    className="min-w-0 flex-1 font-semibold leading-snug"
                  >
                    {displayTitle}
                  </MarqueeText>
                  {vizActive && (
                    <div className="flex h-4 shrink-0 items-end gap-[2px] px-1">
                      {[1, 4, 8, 12].map((bandIdx, idx) => (
                        <span
                          key={idx}
                          className="w-[2px] rounded-full"
                          style={{
                            height: `${Math.max(3, Math.min(12, (spectrum?.spectrum[bandIdx] ?? rms) * 14))}px`,
                            backgroundColor: activeColor,
                            transition: 'height 80ms linear',
                          }}
                        />
                      ))}
                    </div>
                  )}
                </div>
                <p
                  style={TYPOGRAPHY_TOKENS['body-small']}
                  className="mt-0.5 truncate opacity-75"
                >
                  {displayArtist}
                  {state.media.source_app_name && displayArtist !== state.media.source_app_name
                    ? ` · ${state.media.source_app_name}`
                    : ''}
                </p>
              </div>
              {renderQuickActionStrip(true)}
            </div>
          </div>
        </div>

        {/* MIDDLE: Continuous 60/120Hz Interpolated Media Timeline */}
        <MediaTimelineBar
          media={state.media}
          accentColor={activeColor}
          glowActive={vizActive}
          showThumb
          onSeek={canSeek ? onSeekMedia : undefined}
          onActivity={onActivity}
        />

        {/* BOTTOM: shared music control row (Up Next pill lives on the Island's external right rail) */}
        <div className="relative z-10 flex items-center justify-center">
          <div className="min-w-0 flex-1">
            <MusicControlRow
              media={state.media}
              liked={liked}
              onToggleLike={onToggleLike}
              onStep={handleStepPlayback}
              onActivity={onActivity}
              canSkipPrev={canSkipPrev}
              canSkipNext={canSkipNext}
              pinnedMedia={pinnedMedia}
              onChangePinnedMedia={onChangePinnedMedia}
              tone={tone}
              size="md"
              justify="center"
            />
          </div>
        </div>
      </div>
    );
  }

  const effectiveArtUrl = resolveEffectiveMediaArtwork(state.media).primaryUrl;
  const artworkNode = (className: string, iconClass: string) =>
    effectiveArtUrl ? (
      <img src={effectiveArtUrl} alt={displayTitle} className={`${className} object-cover`} />
    ) : (
      <div
        className={`${className} flex items-center justify-center`}
        style={{
          background: `linear-gradient(145deg, ${activeColor}66, ${lighting.secondary_color}44 55%, rgba(255,255,255,0.10))`,
        }}
      >
        <Disc3 className={`${iconClass} opacity-90`} />
      </div>
    );

  // =========================================================================
  // 1C. MUSIC LYRICS CARD — Lyrics-First Editorial Stage (Lyrics always central)
  // =========================================================================
  if (contentType === 'music' && state.media.has_session && musicViewMode === 'lyrics_card') {
    return (
      <div
        data-music-presentation="lyrics_card"
        className="group relative flex h-full w-full min-w-0 flex-col justify-between overflow-hidden px-4 pb-3 pt-3"
        onClick={(e) => {
          e.stopPropagation();
          setSessionMenuOpen(false);
          setTypeMenuOpen(false);
          onActivity();
        }}
      >
        {/* Subtle ambient spotlight behind lyrics */}
        <div
          aria-hidden
          className="pointer-events-none absolute inset-x-10 top-12 bottom-14 rounded-full opacity-20 blur-2xl"
          style={{
            background: `radial-gradient(circle, ${activeColor}, transparent 70%)`,
          }}
        />

        {/* Slim top header strip: mini cover + single-line Track · Artist + Lyrics badge + controls */}
        <div className="relative z-20 flex items-center justify-between gap-2.5 border-b border-glass-border pb-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div className="relative h-8 w-8 shrink-0 overflow-hidden rounded-lg shadow ring-1 ring-glass-border-strong">
              {artworkNode('h-full w-full', 'h-4 w-4')}
            </div>
            <div className="min-w-0 flex-1">
              <MarqueeText className="text-[12.5px] font-semibold leading-tight text-fg-primary">
                {displayTitle}
                <span className="font-normal text-fg-secondary">{` · ${displayArtist}`}</span>
              </MarqueeText>
            </div>
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-full border border-glass-border-strong px-2 py-0.5 text-[9.5px] font-semibold text-fg-primary"
              style={{ backgroundColor: `${activeColor}28` }}
            >
              <MessageSquareText className="h-2.5 w-2.5" style={{ color: activeColor }} />
              {t('media:lyrics.button')}
            </span>
          </div>
          {renderQuickActionStrip(true)}
        </div>

        {/* Dominant center synced lyrics stage */}
        <div className="relative z-10 my-1.5 min-h-0 flex-1 overflow-hidden">
          <LyricsPanel state={lyrics} accentHex={activeColor} align="center" size="lg" />
        </div>

        {/* Compact footer: slim timeline + centered transport */}
        <div className="relative z-10 space-y-1.5 border-t border-glass-border pt-2">
          <MediaTimelineBar
            media={state.media}
            accentColor={activeColor}
            glowActive={false}
            showThumb={false}
            layout="inline"
            onSeek={canSeek ? onSeekMedia : undefined}
            onActivity={onActivity}
          />
          <MusicControlRow
            media={state.media}
            liked={liked}
            onToggleLike={onToggleLike}
            onStep={handleStepPlayback}
            onActivity={onActivity}
            canSkipPrev={canSkipPrev}
            canSkipNext={canSkipNext}
            pinnedMedia={pinnedMedia}
            onChangePinnedMedia={onChangePinnedMedia}
            tone={tone}
            size="sm"
            justify="center"
          />
        </div>
      </div>
    );
  }

  // =========================================================================
  // 1B. MUSIC ARTWORK HERO CARD LAYOUT (Only shown when user switches view mode)
  // =========================================================================
  if (contentType === 'music' && state.media.has_session && musicViewMode === 'artwork_hero') {
    return (
      <div
        className="relative flex h-full w-full min-w-0 flex-col justify-between overflow-hidden px-4 pb-3.5 pt-3"
        onClick={(e) => {
          e.stopPropagation();
          setSessionMenuOpen(false);
          setTypeMenuOpen(false);
          onActivity();
        }}
      >
        {/* Top Utility Strip (non-overlapping, crisp breathing room) */}
        <div className="relative z-20 flex items-center justify-between gap-2 pb-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {vizActive && (
              <div className="flex h-5 items-end gap-[2px] rounded-full bg-glass-subtle px-2 py-1">
                {[1, 4, 8, 12].map((bandIdx, idx) => (
                  <span
                    key={idx}
                    className="w-[2px] rounded-full"
                    style={{
                      height: `${Math.max(3, Math.min(10, (spectrum?.spectrum[bandIdx] ?? rms) * 12))}px`,
                      backgroundColor: activeColor,
                      transition: 'height 80ms linear',
                    }}
                  />
                ))}
              </div>
            )}
            <span className="truncate text-[10px] font-medium opacity-70">
              {sourceAppLabel}
            </span>
          </div>
          {renderQuickActionStrip(true)}
        </div>

        {/* Large Square Album Artwork */}
        <div className="relative z-10 flex w-full justify-center">
          <div className="relative h-[248px] w-[248px] overflow-hidden rounded-[20px] shadow-2xl">
            <MediaArtworkThumb
              media={state.media}
              alt={displayTitle}
              tintHex={activeColor}
              badgeSize="md"
            />
            <div className="pointer-events-none absolute inset-0 rounded-[20px] ring-1 ring-inset ring-glass-border-strong" />
          </div>
        </div>

        {/* Bottom Metadata (Artist -> Bold Title), Timeline Slider & Centered Transport */}
        <div className="relative z-10 space-y-2 pt-2">
          <div className="min-w-0 px-0.5">
            <p
              style={TYPOGRAPHY_TOKENS['body-small']}
              className="truncate text-[11px] font-medium opacity-75"
            >
              {displayArtist}
            </p>
            <MarqueeText
              style={TYPOGRAPHY_TOKENS['heading-medium']}
              className="text-[15px] font-bold leading-snug tracking-tight"
            >
              {displayTitle}
            </MarqueeText>
          </div>

          <MediaTimelineBar
            media={state.media}
            accentColor={activeColor}
            glowActive={vizActive}
            showThumb
            onSeek={canSeek ? onSeekMedia : undefined}
            onActivity={onActivity}
          />

          <MusicControlRow
            media={state.media}
            liked={liked}
            onToggleLike={onToggleLike}
            onStep={handleStepPlayback}
            onActivity={onActivity}
            canSkipPrev={canSkipPrev}
            canSkipNext={canSkipNext}
            pinnedMedia={pinnedMedia}
            onChangePinnedMedia={onChangePinnedMedia}
            tone={tone}
            size="sm"
            justify="center"
            className="pt-0.5"
          />
        </div>
      </div>
    );
  }

  // =========================================================================
  // 2. LIVESTREAM LAYOUT (No fake duration or misleading progress bar)
  // =========================================================================
  if (contentType === 'livestream' && state.media.has_session) {
    return (
      <div
        className="flex h-full w-full min-w-0 flex-col justify-between overflow-hidden px-4 py-3.5"
        onClick={(e) => {
          e.stopPropagation();
          onActivity();
        }}
      >
        <div className="relative z-30 flex min-w-0 items-center gap-3.5">
          <div className="relative h-[68px] w-[108px] shrink-0 overflow-hidden rounded-[14px] shadow-md">
            <MediaArtworkThumb
              media={state.media}
              alt={displayTitle}
              fallbackKind="film"
              tintHex="#F43F5E"
              badgeSize="sm"
            />
            <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-rose-600/90 px-1.5 py-0.5 text-[9px] font-bold tracking-wider text-white shadow">
              <span
                className={`h-1.5 w-1.5 rounded-full bg-white ${
                  state.media.is_playing ? 'animate-pulse' : ''
                }`}
              />
              {t('media:liveStream')}
            </span>
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <MarqueeText style={TYPOGRAPHY_TOKENS['heading-medium']} className="font-semibold">
                  {displayTitle}
                </MarqueeText>
                <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-0.5 truncate opacity-75">
                  {state.media.artist && state.media.artist !== sourceAppLabel
                    ? `${state.media.artist} · ${sourceAppLabel}`
                    : sourceAppLabel}
                </p>
              </div>
              {renderQuickActionStrip(true)}
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between border-t border-glass-border pt-2.5">
          <div className="flex items-center gap-2 text-[11px] font-medium text-fg-secondary">
            <span
              className={`h-2 w-2 rounded-full bg-rose-500 ${
                state.media.is_playing ? 'animate-pulse' : 'opacity-40'
              }`}
            />
            <span className="text-fg-primary">
              {state.media.is_playing ? t('media:playingStatus') : t('media:pausedStatus')}
            </span>
            <span className="text-fg-muted">·</span>
            <span className="text-fg-muted">{t('media:liveEdge')}</span>
          </div>

          <motion.button
            type="button"
            whileHover={reducedMotion ? undefined : { scale: 1.06 }}
            whileTap={reducedMotion ? undefined : { scale: 0.92 }}
            transition={controlSpring}
            onClick={() => handleStepPlayback('toggle')}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={
              state.media.is_playing ? t('media:controls.pause') : t('media:controls.play')
            }
            className="flex h-8 w-8 items-center justify-center rounded-full bg-fg-primary text-[var(--glass-surface-contrast-fg,#0f172a)] shadow"
          >
            {state.media.is_playing ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[1px] fill-current" />
            )}
          </motion.button>
        </div>
      </div>
    );
  }

  // =========================================================================
  // 3. MOVIE / VIDEO LAYOUT (16:9 poster, seek -10/+10, no music waveform)
  // =========================================================================
  if (contentType === 'video' && state.media.has_session) {
    return (
      <div
        className="flex h-full w-full min-w-0 flex-col justify-between overflow-hidden px-4 py-3.5"
        onClick={(e) => {
          e.stopPropagation();
          onActivity();
        }}
      >
        <div className="relative z-30 flex min-w-0 items-center gap-3.5">
          <div className="relative h-[68px] w-[116px] shrink-0 overflow-hidden rounded-[14px] shadow-md">
            <MediaArtworkThumb
              media={state.media}
              alt={displayTitle}
              fallbackKind="film"
              tintHex="#38BDF8"
              badgeSize="md"
            />
            <div className="pointer-events-none absolute inset-0 rounded-[14px] ring-1 ring-inset ring-white/20" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex min-w-0 items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <MarqueeText style={TYPOGRAPHY_TOKENS['heading-medium']} className="font-semibold">
                  {displayTitle}
                </MarqueeText>
                <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-0.5 truncate opacity-75">
                  {state.media.artist && state.media.artist !== sourceAppLabel
                    ? `${state.media.artist} · ${sourceAppLabel}`
                    : sourceAppLabel}
                </p>
              </div>
              {renderQuickActionStrip(true)}
            </div>
          </div>
        </div>

        {hasFiniteTimeline && (
          <MediaTimelineBar
            media={state.media}
            accentColor={activeColor}
            glowActive={false}
            showThumb
            onSeek={canSeek ? onSeekMedia : undefined}
            onActivity={onActivity}
          />
        )}

        <div className="relative z-10 flex items-center justify-center gap-4 pt-1">
          {canSeek && (
            <motion.button
              type="button"
              whileHover={reducedMotion ? undefined : { scale: 1.08 }}
              whileTap={reducedMotion ? undefined : { scale: 0.92 }}
              transition={controlSpring}
              onClick={() => handleSeekOffset(-10)}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('media:controls.seekBack10')}
              className="inline-flex items-center gap-1 rounded-full bg-glass-subtle px-2.5 py-1 text-[10px] font-medium text-fg-primary hover:bg-glass-hover"
            >
              <RotateCcw className="h-3 w-3" />
              <span>10s</span>
            </motion.button>
          )}

          <motion.button
            type="button"
            whileHover={reducedMotion ? undefined : { scale: 1.07 }}
            whileTap={reducedMotion ? undefined : { scale: 0.92 }}
            transition={controlSpring}
            onClick={() => handleStepPlayback('toggle')}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={
              state.media.is_playing ? t('media:controls.pause') : t('media:controls.play')
            }
            className="flex h-9 w-9 items-center justify-center rounded-full bg-glass-active text-fg-primary shadow ring-1 ring-glass-border-strong transition hover:bg-glass-hover"
          >
            {state.media.is_playing ? (
              <Pause className="h-4 w-4 fill-current" />
            ) : (
              <Play className="h-4 w-4 translate-x-[1px] fill-current" />
            )}
          </motion.button>

          {canSeek && (
            <motion.button
              type="button"
              whileHover={reducedMotion ? undefined : { scale: 1.08 }}
              whileTap={reducedMotion ? undefined : { scale: 0.92 }}
              transition={controlSpring}
              onClick={() => handleSeekOffset(10)}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('media:controls.seekForward10')}
              className="inline-flex items-center gap-1 rounded-full bg-glass-subtle px-2.5 py-1 text-[10px] font-medium text-fg-primary hover:bg-glass-hover"
            >
              <span>10s</span>
              <RotateCw className="h-3 w-3" />
            </motion.button>
          )}
        </div>
      </div>
    );
  }

  // =========================================================================
  // 4. UNKNOWN / STANDBY SAFE GENERIC LAYOUT
  // =========================================================================
  return (
    <div
      className="flex h-full w-full min-w-0 flex-col justify-between overflow-hidden px-4 py-3.5"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      <div className="relative z-30 flex min-w-0 items-center gap-3.5">
        <div className="relative h-[56px] w-[56px] shrink-0 overflow-hidden rounded-[16px] shadow-md">
          {state.media.has_session ? (
            <MediaArtworkThumb
              media={state.media}
              alt={displayTitle}
              tintHex={activeColor}
              badgeSize="md"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-glass-subtle">
              <Disc3 className="h-6 w-6 text-fg-icon" />
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 rounded-[16px] ring-1 ring-inset ring-glass-border" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <MarqueeText style={TYPOGRAPHY_TOKENS['heading-medium']} className="font-semibold text-fg-primary">
                {displayTitle}
              </MarqueeText>
              <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-0.5 truncate text-fg-secondary">
                {state.media.has_session
                  ? state.media.artist && state.media.artist !== sourceAppLabel
                    ? `${state.media.artist} · ${sourceAppLabel}`
                    : sourceAppLabel
                  : displayArtist}
              </p>
            </div>
            {renderQuickActionStrip(true)}
          </div>
        </div>
      </div>

      {hasFiniteTimeline && (
        <MediaTimelineBar
          media={state.media}
          accentColor={activeColor}
          glowActive={false}
          showThumb
          onSeek={canSeek ? onSeekMedia : undefined}
          onActivity={onActivity}
        />
      )}

      <div className="relative z-10 flex min-w-0 items-center justify-between gap-2 pt-1">
        <span style={TYPOGRAPHY_TOKENS.caption} className="min-w-0 flex-1 truncate text-fg-muted">
          {state.media.has_session ? sourceAppLabel : t('media:standby')}
        </span>

        <div className="flex shrink-0 items-center gap-3">
          <motion.button
            type="button"
            whileHover={reducedMotion ? undefined : { scale: 1.08 }}
            whileTap={reducedMotion ? undefined : { scale: 0.9 }}
            transition={controlSpring}
            onClick={() => handleStepPlayback('previous')}
                disabled={!canSkipPrev}
                style={canSkipPrev ? undefined : UNSUPPORTED_CONTROL}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('media:controls.previous')}
            className="rounded-full p-1.5 text-fg-icon hover:bg-glass-hover hover:text-fg-primary disabled:text-fg-disabled"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </motion.button>

          <motion.button
            type="button"
            whileHover={reducedMotion ? undefined : { scale: 1.07 }}
            whileTap={reducedMotion ? undefined : { scale: 0.92 }}
            transition={controlSpring}
            onClick={() => handleStepPlayback('toggle')}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={
              state.media.is_playing ? t('media:controls.pause') : t('media:controls.play')
            }
            className="flex h-8 w-8 items-center justify-center rounded-full bg-glass-active text-fg-primary shadow ring-1 ring-glass-border-strong hover:bg-glass-hover"
          >
            {state.media.is_playing ? (
              <Pause className="h-3.5 w-3.5 fill-current" />
            ) : (
              <Play className="h-3.5 w-3.5 translate-x-[1px] fill-current" />
            )}
          </motion.button>

          <motion.button
            type="button"
            whileHover={reducedMotion ? undefined : { scale: 1.08 }}
            whileTap={reducedMotion ? undefined : { scale: 0.9 }}
            transition={controlSpring}
            onClick={() => handleStepPlayback('next')}
                disabled={!canSkipNext}
                style={canSkipNext ? undefined : UNSUPPORTED_CONTROL}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('media:controls.next')}
            className="rounded-full p-1.5 text-fg-icon hover:bg-glass-hover hover:text-fg-primary disabled:text-fg-disabled"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </motion.button>
        </div>

        <div className="min-w-0 flex-1" />
      </div>
    </div>
  );
}
