import { PinMediaButton } from '../activity/PinnedMediaControls';
import type { IslandPinnedMediaSettings } from '../../../types/liquidGlass';
import {
  ChevronUp,
  Disc3,
  LayoutTemplate,
  MessageSquareText,
  Music2,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { motion } from 'framer-motion';
import { useMotionEngine } from '../../../animations/motion-provider';
import { accessibleSpring } from '../../../animations/reduced-motion';
import { useAmbientColor } from '../../../design-system/ambient-color';
import { useI18n } from '../../../localization';
import { useSyncedLyrics } from '../../../media/lyrics/useSyncedLyrics';
import type { MediaClassification } from '../../../media/MediaTypeClassifier';
import type {
  AudioSpectrumFrame,
  DynamicIslandState,
  LightingStudioConfig,
  MediaSessionInfo,
} from '../../../types/liquidGlass';
import { LyricsPanel } from '../LyricsPanel';
import { MediaTimelineBar } from '../MediaTimelineBar';
import { type NotchHubPage } from './NotchChrome';
import { MarqueeText } from '../MarqueeText';

interface NotchMediaViewProps {
  state: DynamicIslandState;
  classification: MediaClassification;
  lighting: LightingStudioConfig;
  spectrum?: AudioSpectrumFrame;
  clockText: string;
  volumePercent?: number;
  lyricsOpen: boolean;
  onToggleLyrics: () => void;
  onToggleMusicViewMode?: () => void;
  onToggleQuickSettings: () => void;
  onCollapse: () => void;
  onSelectNotchPage: (page: NotchHubPage) => void;
  onSetVolume?: (percent: number) => void;
  onMediaAction?: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onUpdateMedia?: (media: MediaSessionInfo) => void;
  onSeekMedia?: (positionSeconds: number) => Promise<boolean> | void;
  onActivity: () => void;
  pinnedMedia?: IslandPinnedMediaSettings;
  onChangePinnedMedia?: (next: IslandPinnedMediaSettings) => void;
}

/**
 * macOS / iMac Notch Music & Split-Lyrics View (Images 1, 3, 4):
 * - Header: Green circular progress ring + localized Date & Time + live 5-bar waveform.
 * - Default (!lyricsOpen): Album artwork, title, Artist - Album, chevron >, remaining-time progress bar,
 *   💬 lyrics button on left, centered << || >> transport, and bottom NotchPageDots.
 * - Split Lyrics (lyricsOpen): Two-column card with synced lyrics on the right & deep ambient blue/track glow.
 */
export function NotchMediaView({
  state,
  classification,
  lighting,
  volumePercent,
  lyricsOpen,
  onToggleLyrics,
  onToggleMusicViewMode,
  onCollapse,
  onSetVolume,
  onMediaAction,
  onUpdateMedia,
  onSeekMedia,
  onActivity,
  pinnedMedia,
  onChangePinnedMedia,
}: NotchMediaViewProps) {
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });

  const lyrics = useSyncedLyrics(
    state.media,
    lyricsOpen && classification.type === 'music'
  );

  const activeColor = ambient.enabled ? ambient.palette.primary : lighting.primary_color;
  const displayTitle = state.media.has_session
    ? state.media.title
    : t('media:noActiveMedia');
  const displaySubtitle = state.media.has_session
    ? [state.media.artist, state.media.album].filter(Boolean).join(' - ') ||
      state.media.source_app_name ||
      t('media:windowsMediaSession')
    : t('media:windowsMediaSession');

  const duration = Math.max(
    0,
    state.media.duration_precise_seconds ?? state.media.duration_seconds ?? 0
  );
  const canSeek =
    Boolean(onSeekMedia) &&
    (state.media.can_seek ?? true) &&
    state.media.has_session &&
    duration > 0 &&
    Number.isFinite(duration);

  // Only the controls the session supports (GSMTC capability flags).
  const realControl = Boolean(onMediaAction) && state.media.has_session;
  const canSkipPrev = !realControl || state.media.can_skip_previous !== false;
  const canSkipNext = !realControl || state.media.can_skip_next !== false;

  const stepPlayback = (action: 'previous' | 'toggle' | 'next') => {
    if ((action === 'previous' && !canSkipPrev) || (action === 'next' && !canSkipNext)) return;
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
        position_seconds: Math.max(
          0,
          (state.media.position_seconds ?? state.media.progress_seconds) - 15
        ),
      });
    } else {
      onUpdateMedia?.({
        ...state.media,
        progress_seconds: Math.min(duration || 9999, state.media.progress_seconds + 15),
        position_seconds: Math.min(
          duration || 9999,
          (state.media.position_seconds ?? state.media.progress_seconds) + 15
        ),
      });
    }
  };

  const artworkNode = (
    <div className="relative h-[54px] w-[54px] shrink-0">
      <div className="h-full w-full overflow-hidden rounded-[12px] shadow-md ring-1 ring-white/15">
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
              background: `linear-gradient(145deg, ${activeColor}66, ${lighting.secondary_color}45 55%, rgba(255,255,255,0.12))`,
            }}
          >
            <Disc3
              className={`h-6 w-6 opacity-90 ${state.media.is_playing ? 'animate-spin' : ''}`}
              style={{ animationDuration: '7s' }}
            />
          </div>
        )}
      </div>
      <span
        aria-hidden
        className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-[7px] bg-rose-400 text-slate-950 shadow-md ring-2 ring-slate-950/85"
      >
        <Music2 className="h-3 w-3" />
      </span>
    </div>
  );

  const currentVol = Math.max(
    0,
    Math.min(100, Math.round(volumePercent ?? state.telemetry.volume_percent ?? 45))
  );

  const inlineVolumeSlot = (
    <div
      className="mx-auto flex max-w-[140px] items-center justify-center gap-1.5"
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
    >
      <Volume2 className="h-3 w-3 shrink-0 text-white/60" />
      <input
        type="range"
        min={0}
        max={100}
        value={currentVol}
        onChange={(e) => {
          onActivity();
          onSetVolume?.(Number(e.target.value));
        }}
        aria-label={t('dynamic-island:notch.volume')}
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-white/25 accent-white"
      />
    </div>
  );

  return (
    <div
      className="group relative flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {lyricsOpen ? (
        /* Split view: track info 40% | synced lyrics 60% */
        <div className="relative z-10 grid min-h-0 flex-1 grid-cols-[2fr_3fr] items-center gap-4 pb-1">
          <div className="flex h-full flex-col justify-between pr-1">
            <div className="flex items-center gap-3">
              {artworkNode}
              <div className="min-w-0 flex-1">
                <MarqueeText className="text-[13.5px] font-bold leading-tight text-white">
                  {displayTitle}
                </MarqueeText>
                <p className="mt-0.5 truncate text-[11px] text-white/65">
                  {displaySubtitle}
                </p>
              </div>
            </div>

            <MediaTimelineBar
              media={state.media}
              accentColor="#F472B6"
              fillGradient="linear-gradient(90deg, #FB7185 0%, #F472B6 48%, #FBBF24 100%)"
              layout="inline"
              showRemaining={false}
              glowActive={state.media.is_playing}
              showThumb
              trackHeightClass="h-1.5"
              onSeek={canSeek ? onSeekMedia : undefined}
              onActivity={onActivity}
            />

            <div className="flex items-center gap-3 pt-0.5">
              <motion.button
                type="button"
                whileHover={reducedMotion ? undefined : { scale: 1.08 }}
                whileTap={reducedMotion ? undefined : { scale: 0.9 }}
                transition={spring}
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  onToggleLyrics();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                aria-pressed={lyricsOpen}
                title={t('media:lyrics.button')}
                aria-label={t('media:lyrics.button')}
                className="flex h-8 w-8 items-center justify-center rounded-full bg-indigo-400/30 text-indigo-200 ring-1 ring-indigo-300/35 transition hover:bg-indigo-400/45"
              >
                <MessageSquareText className="h-3.5 w-3.5" />
              </motion.button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stepPlayback('toggle');
                }}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={
                  state.media.is_playing ? t('media:controls.pause') : t('media:controls.play')
                }
                className="rounded-full p-1 text-white transition hover:bg-white/12"
              >
                {state.media.is_playing ? (
                  <Pause className="h-4 w-4 fill-current" />
                ) : (
                  <Play className="h-4 w-4 translate-x-[0.5px] fill-current" />
                )}
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stepPlayback('next');
                }}
                disabled={!canSkipNext}
                style={canSkipNext ? undefined : { visibility: 'hidden' }}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={t('media:controls.next')}
                className="rounded-full p-1 text-white/85 transition hover:bg-white/12 hover:text-white"
              >
                <SkipForward className="h-4 w-4 fill-current" />
              </button>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  onSetVolume?.(currentVol === 0 ? 50 : 0);
                }}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={t('dynamic-island:notch.volume')}
                className="rounded-full p-1 text-white/80 transition hover:bg-white/12 hover:text-white"
              >
                {currentVol === 0 ? (
                  <VolumeX className="h-4 w-4 text-rose-300" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>

              {onToggleMusicViewMode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onActivity();
                    onToggleMusicViewMode();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  title={t('media:views.radial_studio')}
                  aria-label={t('media:views.radial_studio')}
                  className="ml-auto rounded-full bg-white/10 p-1.5 text-white/70 transition hover:bg-white/20 hover:text-white"
                >
                  <LayoutTemplate className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="h-[136px] min-w-0 pl-2">
            <LyricsPanel state={lyrics} accentHex="#FFFFFF" align="left" size="lg" />
          </div>
        </div>
      ) : (
        /* Compact Notch Media Player with Wavy Progress + Inline Volume */
        <div className="relative z-10 flex flex-1 flex-col justify-between pb-1 pt-0.5">
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {artworkNode}
              <div className="min-w-0 flex-1">
                <MarqueeText className="text-[14px] font-bold leading-tight text-white">
                  {displayTitle}
                </MarqueeText>
                <p className="mt-0.5 truncate text-[11px] text-white/65">
                  {displaySubtitle}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1 text-white">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stepPlayback('previous');
                }}
                disabled={!canSkipPrev}
                style={canSkipPrev ? undefined : { visibility: 'hidden' }}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={t('media:controls.previous')}
                className="rounded-full p-1 text-white/75 transition hover:bg-white/12 hover:text-white"
              >
                <SkipBack className="h-4 w-4 fill-current" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stepPlayback('toggle');
                }}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={
                  state.media.is_playing ? t('media:controls.pause') : t('media:controls.play')
                }
                className="rounded-full p-1 text-white transition hover:bg-white/12"
              >
                {state.media.is_playing ? (
                  <Pause className="h-4.5 w-4.5 fill-current" />
                ) : (
                  <Play className="h-4.5 w-4.5 translate-x-[0.5px] fill-current" />
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  stepPlayback('next');
                }}
                disabled={!canSkipNext}
                style={canSkipNext ? undefined : { visibility: 'hidden' }}
                onPointerDown={(e) => e.stopPropagation()}
                aria-label={t('media:controls.next')}
                className="rounded-full p-1 text-white/75 transition hover:bg-white/12 hover:text-white"
              >
                <SkipForward className="h-4 w-4 fill-current" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  onToggleLyrics();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                title={t('media:lyrics.button')}
                aria-label={t('media:lyrics.button')}
                className="ml-0.5 rounded-full p-1 text-white/65 transition hover:bg-white/12 hover:text-white"
              >
                <MessageSquareText className="h-3.5 w-3.5" />
              </button>
              {onToggleMusicViewMode && (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onActivity();
                    onToggleMusicViewMode();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  title={t('media:views.radial_studio')}
                  aria-label={t('media:views.radial_studio')}
                  className="rounded-full p-1 text-white/60 transition hover:bg-white/12 hover:text-white"
                >
                  <LayoutTemplate className="h-3.5 w-3.5" />
                </button>
              )}
              {pinnedMedia && onChangePinnedMedia && (
                <PinMediaButton
                  media={state.media}
                  settings={pinnedMedia}
                  onChange={onChangePinnedMedia}
                  onActivity={onActivity}
                  className="[&>button]:p-1 [&>button]:bg-transparent"
                  placement="down"
                />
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
                className="rounded-full p-1 text-white/50 opacity-0 transition group-hover:opacity-100 hover:bg-white/12 hover:text-white"
              >
                <ChevronUp className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <MediaTimelineBar
            media={state.media}
            accentColor={activeColor === '#FFFFFF' ? '#FB7185' : activeColor}
            glowActive={state.media.is_playing}
            showThumb
            timelineStyle="wavy"
            rightFormat="remaining"
            footerCenterSlot={inlineVolumeSlot}
            onSeek={canSeek ? onSeekMedia : undefined}
            onActivity={onActivity}
          />
        </div>
      )}

    </div>
  );
}
