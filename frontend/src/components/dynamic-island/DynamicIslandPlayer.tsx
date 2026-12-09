import { useState, type ReactNode } from 'react';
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
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { useI18n } from '../../localization';
import type { MediaClassification, MediaContentType } from '../../media/MediaTypeClassifier';
import type {
  AudioSpectrumFrame,
  DynamicIslandState,
  LightingStudioConfig,
  MediaSessionInfo,
} from '../../types/liquidGlass';
import { useSyncedLyrics } from '../../media/lyrics/useSyncedLyrics';
import { LyricsPanel } from './LyricsPanel';
import { VinylDeckView } from './VinylDeckView';
import { MediaTimelineBar } from './MediaTimelineBar';
import { type NotchHubPage } from './notch/NotchChrome';
import { NotchMediaView } from './notch/NotchMediaView';
import { RadialMediaStudioView } from './RadialMediaStudioView';
import { PinMediaButton } from './activity/PinnedMediaControls';
import type { IslandPinnedMediaSettings } from '../../types/liquidGlass';
import { MarqueeText } from './MarqueeText';

export type MusicViewMode =
  | 'compact_bar'
  | 'lyrics_card'
  | 'radial_studio'
  | 'vinyl_deck'
  | 'artwork_hero';

/** Order the view toggle cycles through. */
export const MUSIC_VIEW_ORDER: MusicViewMode[] = [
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
  onToggleQuickSettings: () => void;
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
  onToggleQuickSettings,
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
    lyricsOpen && musicViewMode === 'lyrics_card' && classification.type === 'music'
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
    const cur = state.media.position_seconds ?? state.media.progress_seconds ?? 0;
    const target = Math.max(0, Math.min(duration, cur + deltaSeconds));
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
            className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium backdrop-blur-md transition ${
              sessionMenuOpen ? 'bg-white/28 ring-1 ring-white/40' : 'bg-white/12 hover:bg-white/22'
            }`}
          >
            <Layers className="h-3 w-3" />
            <span>{sessions.length}</span>
          </button>

          {sessionMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute right-0 top-8 z-40 w-52 space-y-1 rounded-2xl border border-white/20 bg-slate-950/88 p-1.5 text-[11px] text-white shadow-2xl backdrop-blur-xl"
            >
              <p className="px-2 py-0.5 text-[9px] font-semibold uppercase tracking-wider opacity-60">
                {t('media:sessions')}
              </p>
              <button
                type="button"
                onClick={() => {
                  onSelectSession?.(null);
                  setSessionMenuOpen(false);
                }}
                className={`flex w-full items-center justify-between rounded-xl px-2 py-1.5 text-left transition ${
                  !state.media.selected_session_id ? 'bg-white/18 font-semibold' : 'hover:bg-white/10'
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
                      selected ? 'bg-white/20 font-semibold' : 'hover:bg-white/10 opacity-85'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate text-[11px]">{s.title}</p>
                      <p className="truncate text-[9px] opacity-65">{s.source_app_name}</p>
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
            className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium backdrop-blur-md transition ${
              typeMenuOpen ? 'bg-white/28 ring-1 ring-white/40' : 'bg-white/12 hover:bg-white/22'
            }`}
          >
            {contentType === 'music' ? (
              <Music2 className="h-3 w-3" />
            ) : contentType === 'video' ? (
              <Film className="h-3 w-3" />
            ) : contentType === 'livestream' ? (
              <Radio className="h-3 w-3 text-rose-300" />
            ) : (
              <Disc3 className="h-3 w-3" />
            )}
            {!compactCluster && <span>{t(`media:types.${contentType}`)}</span>}
          </button>

          {typeMenuOpen && (
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute right-0 top-8 z-40 w-40 space-y-1 rounded-2xl border border-white/20 bg-slate-950/88 p-1.5 text-[11px] text-white shadow-2xl backdrop-blur-xl"
            >
              <button
                type="button"
                onClick={() => {
                  onOverrideType(null);
                  setTypeMenuOpen(false);
                }}
                className={`w-full rounded-xl px-2.5 py-1 text-left transition ${
                  !classification.isManualOverride ? 'bg-white/20 font-semibold' : 'hover:bg-white/10'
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
                      ? 'bg-white/20 font-semibold'
                      : 'hover:bg-white/10'
                  }`}
                >
                  {t(`media:types.${kind}`)}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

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
          className="rounded-full bg-white/12 p-1.5 backdrop-blur-md transition-colors hover:bg-white/22"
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
            ? 'bg-white/28 ring-1 ring-white/40'
            : 'bg-white/12 hover:bg-white/22'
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
          className="rounded-full bg-white/12 p-1.5 backdrop-blur-md transition-colors hover:bg-white/22"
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
        className="rounded-full bg-white/12 p-1.5 backdrop-blur-md transition-colors hover:bg-white/22"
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
      />
    );
  }

  // =========================================================================
  // 1-NOTCH. MACBOOK / IMAC NOTCH MUSIC & SPLIT LYRICS LAYOUT
  // =========================================================================
  if (
    silhouette === 'notch' &&
    contentType === 'music' &&
    state.media.has_session &&
    musicViewMode !== 'artwork_hero'
  ) {
    return (
      <NotchMediaView
        state={state}
        classification={classification}
        lighting={lighting}
        spectrum={spectrum}
        clockText={clockText}
        volumePercent={volumePercent}
        lyricsOpen={lyricsOpen}
        onToggleLyrics={() => onToggleLyrics?.()}
        onToggleMusicViewMode={onToggleMusicViewMode}
        onToggleQuickSettings={onToggleQuickSettings}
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
      />
    );
  }

  // =========================================================================
  // 1A. MUSIC DEFAULT COMPACT BAR LAYOUT (Default when music opens)
  // =========================================================================
  if (contentType === 'music' && state.media.has_session && musicViewMode === 'compact_bar') {
    return (
      <div
        className="flex h-full flex-col justify-between px-4 py-3.5"
        onClick={(e) => {
          e.stopPropagation();
          setSessionMenuOpen(false);
          setTypeMenuOpen(false);
          onActivity();
        }}
      >
        {/* TOP: Artwork + Track Metadata + Action Strip (with Artwork Hero View toggle) */}
        <div className="relative z-10 flex items-center gap-3.5">
          <div className="relative h-[58px] w-[58px] shrink-0 overflow-hidden rounded-[16px] shadow-md">
            {state.media.artwork_data_url ? (
              <img
                src={state.media.artwork_data_url}
                alt={displayTitle}
                className="h-full w-full object-cover"
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center"
                style={{
                  background: `linear-gradient(145deg, ${activeColor}52, ${lighting.secondary_color}38 55%, rgba(255,255,255,0.10))`,
                }}
              >
                <Disc3
                  className={`h-6 w-6 opacity-90 ${state.media.is_playing ? 'animate-spin' : ''}`}
                  style={{ animationDuration: '7s' }}
                />
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 rounded-[16px] ring-1 ring-inset ring-white/20" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <MarqueeText
                  style={TYPOGRAPHY_TOKENS['heading-medium']}
                  className="font-semibold leading-snug"
                >
                  {displayTitle}
                </MarqueeText>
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

        {/* BOTTOM: Visualizer Indicator + Transport Controls + Favorite */}
        <div className="relative z-10 flex items-center justify-between gap-3">
          <div className="flex w-20 items-center gap-1.5">
            <span
              className="h-2 w-2 rounded-full"
              style={{
                backgroundColor: vizActive ? activeColor : 'rgba(148,163,184,0.55)',
                boxShadow: vizActive ? `0 0 ${6 + rms * 10}px ${activeColor}` : undefined,
              }}
            />
            <span style={TYPOGRAPHY_TOKENS.caption} className="truncate capitalize opacity-75">
              {lighting.mode}
            </span>
          </div>

          <div className="flex items-center gap-3">
            <motion.button
              type="button"
              whileHover={reducedMotion ? undefined : { scale: 1.1 }}
              whileTap={reducedMotion ? undefined : { scale: 0.9 }}
              transition={controlSpring}
              onClick={() => handleStepPlayback('previous')}
                disabled={!canSkipPrev}
                style={canSkipPrev ? undefined : UNSUPPORTED_CONTROL}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('media:controls.previous')}
              className="rounded-full p-1.5 opacity-85 hover:bg-white/15 hover:opacity-100"
            >
              <SkipBack className="h-4 w-4" />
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
              style={{
                background:
                  'linear-gradient(155deg, rgba(255,255,255,0.94) 0%, rgba(236,242,252,0.86) 100%)',
                boxShadow:
                  'inset 0 1px 0 rgba(255,255,255,0.95), 0 4px 12px rgba(15,23,42,0.18)',
              }}
              className="flex h-9 w-9 items-center justify-center rounded-full text-slate-900 backdrop-blur-md"
            >
              {state.media.is_playing ? (
                <Pause className="h-4 w-4 fill-current" />
              ) : (
                <Play className="h-4 w-4 translate-x-[1px] fill-current" />
              )}
            </motion.button>

            <motion.button
              type="button"
              whileHover={reducedMotion ? undefined : { scale: 1.1 }}
              whileTap={reducedMotion ? undefined : { scale: 0.9 }}
              transition={controlSpring}
              onClick={() => handleStepPlayback('next')}
                disabled={!canSkipNext}
                style={canSkipNext ? undefined : UNSUPPORTED_CONTROL}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('media:controls.next')}
              className="rounded-full p-1.5 opacity-85 hover:bg-white/15 hover:opacity-100"
            >
              <SkipForward className="h-4 w-4" />
            </motion.button>
          </div>

          <div className="flex w-20 items-center justify-end gap-1">
            {pinnedMedia && onChangePinnedMedia && (
              <PinMediaButton
                media={state.media}
                settings={pinnedMedia}
                onChange={onChangePinnedMedia}
                onActivity={onActivity}
              />
            )}
            <motion.button
              type="button"
              whileHover={reducedMotion ? undefined : { scale: 1.12 }}
              whileTap={reducedMotion ? undefined : { scale: 0.85 }}
              transition={controlSpring}
              onClick={() => {
                onActivity();
                onToggleLike();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('media:controls.favorite')}
              className={`rounded-full p-2 transition-colors ${
                liked
                  ? 'bg-rose-400/20 text-rose-300'
                  : 'bg-white/10 opacity-80 hover:bg-white/20 hover:opacity-100'
              }`}
            >
              <Heart className={`h-4 w-4 ${liked ? 'fill-rose-400 text-rose-400' : ''}`} />
            </motion.button>
          </div>
        </div>
      </div>
    );
  }

  const artworkNode = (className: string, iconClass: string) =>
    state.media.artwork_data_url ? (
      <img src={state.media.artwork_data_url} alt={displayTitle} className={`${className} object-cover`} />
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

  const bigTransport = (size: 'md' | 'lg') => {
    const icon = size === 'lg' ? 'h-7 w-7' : 'h-6 w-6';
    const btn = (
      action: 'previous' | 'toggle' | 'next',
      label: string,
      node: ReactNode
    ) => (
      <motion.button
        type="button"
        whileHover={reducedMotion ? undefined : { scale: 1.1 }}
        whileTap={reducedMotion ? undefined : { scale: 0.88 }}
        transition={controlSpring}
        onClick={(e) => {
          e.stopPropagation();
          handleStepPlayback(action);
        }}
        disabled={!supports(action)}
        style={supports(action) ? undefined : UNSUPPORTED_CONTROL}
        onPointerDown={(e) => e.stopPropagation()}
        aria-label={label}
        className="rounded-full p-1 text-white opacity-95 hover:opacity-100"
      >
        {node}
      </motion.button>
    );
    return (
      <div className={`flex items-center justify-center ${size === 'lg' ? 'gap-9' : 'gap-7'}`}>
        {btn('previous', t('media:controls.previous'), <SkipBack className={`${icon} fill-current`} />)}
        {btn(
          'toggle',
          state.media.is_playing ? t('media:controls.pause') : t('media:controls.play'),
          state.media.is_playing ? (
            <Pause className={`${icon} fill-current`} />
          ) : (
            <Play className={`${icon} translate-x-[1px] fill-current`} />
          )
        )}
        {btn('next', t('media:controls.next'), <SkipForward className={`${icon} fill-current`} />)}
      </div>
    );
  };

  // =========================================================================
  // 1C. MUSIC LYRICS CARD — dark glass card, big transport, synced lyrics (LRCLIB)
  // =========================================================================
  if (contentType === 'music' && state.media.has_session && musicViewMode === 'lyrics_card') {
    return (
      <div
        className="group relative flex h-full flex-col px-4 pb-2.5 pt-3.5"
        onClick={(e) => {
          e.stopPropagation();
          setSessionMenuOpen(false);
          setTypeMenuOpen(false);
          onActivity();
        }}
      >
        <div className="absolute right-3 top-3 z-20 flex items-center gap-1.5">
          <div className="hidden group-hover:flex">{renderQuickActionStrip(true)}</div>
          {onToggleLyrics && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onToggleLyrics();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-pressed={lyricsOpen}
              className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium transition ${
                lyricsOpen ? 'bg-white/30 text-white' : 'bg-white/14 hover:bg-white/24'
              }`}
            >
              <MessageSquareText className="h-3 w-3" />
              {t('media:lyrics.button')}
            </button>
          )}
        </div>

        <div className="relative z-10 flex items-center gap-4">
          <div className="relative h-[96px] w-[96px] shrink-0 overflow-hidden rounded-[18px] shadow-lg">
            {artworkNode('h-full w-full', 'h-8 w-8')}
            <div className="pointer-events-none absolute inset-0 rounded-[18px] ring-1 ring-inset ring-white/15" />
          </div>
          <div className="min-w-0 flex-1 pt-3 text-center">
            <MarqueeText className="text-[17px] font-semibold leading-tight text-white">{displayTitle}</MarqueeText>
            <p className="mt-0.5 truncate text-[12px] font-medium" style={{ color: activeColor }}>
              {displayArtist}
            </p>
            <div className="mt-2.5">{bigTransport('md')}</div>
          </div>
        </div>

        {lyricsOpen && (
          <div className="relative z-10 mt-2 min-h-0 flex-1">
            <LyricsPanel state={lyrics} accentHex={activeColor} />
          </div>
        )}

        <div className={`relative z-10 ${lyricsOpen ? 'mt-1' : 'mt-auto'}`}>
          <MediaTimelineBar
            media={state.media}
            accentColor="#FFFFFF"
            glowActive={false}
            showThumb={false}
            onSeek={canSeek ? onSeekMedia : undefined}
            onActivity={onActivity}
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
        className="relative flex h-full flex-col justify-between px-4 pb-3.5 pt-3"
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
              <div className="flex h-5 items-end gap-[2px] rounded-full bg-white/12 px-2 py-1">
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
            {state.media.artwork_data_url ? (
              <img
                src={state.media.artwork_data_url}
                alt={displayTitle}
                className="h-full w-full object-cover"
              />
            ) : (
              <div
                className="flex h-full w-full items-center justify-center"
                style={{
                  background: `linear-gradient(145deg, ${activeColor}66, ${lighting.secondary_color}45 55%, rgba(15,23,42,0.5))`,
                }}
              >
                <Disc3
                  className={`h-20 w-20 opacity-90 ${state.media.is_playing ? 'animate-spin' : ''}`}
                  style={{ animationDuration: '9s' }}
                />
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 rounded-[20px] ring-1 ring-inset ring-white/25" />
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

          <div className="flex items-center justify-between pt-0.5">
            {pinnedMedia && onChangePinnedMedia ? (
              <PinMediaButton
                media={state.media}
                settings={pinnedMedia}
                onChange={onChangePinnedMedia}
                onActivity={onActivity}
                className="flex h-7 w-7 items-center justify-center [&>button]:p-1.5"
              />
            ) : (
              <div className="w-7" />
            )}
            <div className="flex items-center justify-center gap-5">
              <motion.button
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.12 }}
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                transition={controlSpring}
                onClick={() => handleStepPlayback('previous')}
                disabled={!canSkipPrev}
                style={canSkipPrev ? undefined : UNSUPPORTED_CONTROL}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={t('media:controls.previous')}
                className="rounded-full p-1.5 opacity-90 transition hover:bg-white/15 hover:opacity-100"
              >
                <SkipBack className="h-4 w-4 fill-current" />
              </motion.button>

              <motion.button
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.08 }}
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                transition={controlSpring}
                onClick={() => handleStepPlayback('toggle')}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={
                  state.media.is_playing
                    ? t('media:controls.pause')
                    : t('media:controls.play')
                }
                className="flex h-9 w-9 items-center justify-center rounded-full bg-white/15 backdrop-blur-md transition hover:bg-white/25"
              >
                {state.media.is_playing ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="h-4 w-4 translate-x-[1px] fill-current" />
                )}
              </motion.button>

              <motion.button
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.12 }}
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                transition={controlSpring}
                onClick={() => handleStepPlayback('next')}
                disabled={!canSkipNext}
                style={canSkipNext ? undefined : UNSUPPORTED_CONTROL}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={t('media:controls.next')}
                className="rounded-full p-1.5 opacity-90 transition hover:bg-white/15 hover:opacity-100"
              >
                <SkipForward className="h-4 w-4 fill-current" />
              </motion.button>
            </div>

            <motion.button
              type="button"
              whileHover={reducedMotion ? undefined : { scale: 1.12 }}
              whileTap={reducedMotion ? undefined : { scale: 0.85 }}
              transition={controlSpring}
              onClick={() => {
                onActivity();
                onToggleLike();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={t('media:controls.favorite')}
              className="flex h-7 w-7 items-center justify-center rounded-full opacity-80 transition hover:bg-white/15 hover:opacity-100"
            >
              <Heart className={`h-3.5 w-3.5 ${liked ? 'fill-rose-400 text-rose-400' : ''}`} />
            </motion.button>
          </div>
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
        className="flex h-full flex-col justify-between px-4 py-3.5"
        onClick={(e) => {
          e.stopPropagation();
          onActivity();
        }}
      >
        <div className="relative z-10 flex items-center gap-3.5">
          <div className="relative h-[68px] w-[108px] shrink-0 overflow-hidden rounded-[14px] shadow-md">
            {state.media.artwork_data_url ? (
              <img
                src={state.media.artwork_data_url}
                alt={displayTitle}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-rose-500/20">
                <Radio className="h-7 w-7 text-rose-300" />
              </div>
            )}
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
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <MarqueeText style={TYPOGRAPHY_TOKENS['heading-medium']} className="font-semibold">
                  {displayTitle}
                </MarqueeText>
                <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-0.5 truncate opacity-75">
                  {state.media.artist && state.media.artist !== sourceAppLabel
                    ? `${state.media.artist} · ${sourceAppLabel}`
                    : sourceAppLabel}
                </p>
              </div>
              {renderQuickActionStrip()}
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center justify-between border-t border-white/10 pt-2.5">
          <div className="flex items-center gap-2 text-[11px] font-medium opacity-85">
            <span
              className={`h-2 w-2 rounded-full bg-rose-500 ${
                state.media.is_playing ? 'animate-pulse' : 'opacity-40'
              }`}
            />
            <span>
              {state.media.is_playing ? t('media:playingStatus') : t('media:pausedStatus')}
            </span>
            <span className="opacity-40">·</span>
            <span className="opacity-70">{t('media:liveEdge')}</span>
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
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow"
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
        className="flex h-full flex-col justify-between px-4 py-3.5"
        onClick={(e) => {
          e.stopPropagation();
          onActivity();
        }}
      >
        <div className="relative z-10 flex items-center gap-3.5">
          <div className="relative h-[68px] w-[116px] shrink-0 overflow-hidden rounded-[14px] shadow-md">
            {state.media.artwork_data_url ? (
              <img
                src={state.media.artwork_data_url}
                alt={displayTitle}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center bg-sky-500/20">
                <Film className="h-7 w-7 text-sky-300" />
              </div>
            )}
            <div className="pointer-events-none absolute inset-0 rounded-[14px] ring-1 ring-inset ring-white/20" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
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
              {renderQuickActionStrip()}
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
              className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-medium hover:bg-white/20"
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
            className="flex h-9 w-9 items-center justify-center rounded-full bg-white/95 text-slate-900 shadow"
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
              className="inline-flex items-center gap-1 rounded-full bg-white/10 px-2.5 py-1 text-[10px] font-medium hover:bg-white/20"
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
      className="flex h-full flex-col justify-between px-4 py-3.5"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      <div className="relative z-10 flex items-center gap-3.5">
        <div className="relative h-[56px] w-[56px] shrink-0 overflow-hidden rounded-[16px] shadow-md">
          {state.media.artwork_data_url && state.media.has_session ? (
            <img
              src={state.media.artwork_data_url}
              alt={displayTitle}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center bg-white/10">
              <Disc3 className="h-6 w-6 opacity-80" />
            </div>
          )}
          <div className="pointer-events-none absolute inset-0 rounded-[16px] ring-1 ring-inset ring-white/20" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0 flex-1">
              <MarqueeText style={TYPOGRAPHY_TOKENS['heading-medium']} className="font-semibold">
                {displayTitle}
              </MarqueeText>
              <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-0.5 truncate opacity-75">
                {state.media.has_session
                  ? state.media.artist && state.media.artist !== sourceAppLabel
                    ? `${state.media.artist} · ${sourceAppLabel}`
                    : sourceAppLabel
                  : displayArtist}
              </p>
            </div>
            {renderQuickActionStrip()}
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

      <div className="relative z-10 flex items-center justify-between pt-1">
        <span style={TYPOGRAPHY_TOKENS.caption} className="truncate opacity-65">
          {state.media.has_session ? sourceAppLabel : t('media:standby')}
        </span>

        <div className="flex items-center gap-3">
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
            className="rounded-full p-1.5 opacity-80 hover:bg-white/15 hover:opacity-100"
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
            className="flex h-8 w-8 items-center justify-center rounded-full bg-white/90 text-slate-900 shadow"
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
            className="rounded-full p-1.5 opacity-80 hover:bg-white/15 hover:opacity-100"
          >
            <SkipForward className="h-3.5 w-3.5" />
          </motion.button>
        </div>

        <div className="w-12" />
      </div>
    </div>
  );
}
