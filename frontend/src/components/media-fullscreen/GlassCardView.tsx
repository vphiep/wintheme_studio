import { motion } from 'framer-motion';
import { MOTION_GRID_MS } from '../../animations/framePacing';
import {
  Heart,
  LayoutTemplate,
  MicVocal,
  Minimize2,
  Music2,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useI18n } from '../../localization';
import type { SyncedLyricsState } from '../../media/lyrics/useSyncedLyrics';
import { useLikedTrack } from '../../media/useLikedTrack';
import { MediaTimelineBar } from '../dynamic-island/MediaTimelineBar';
import { FullscreenLyrics } from './FullscreenLyrics';
import { useGlassSkin } from './fullscreenTheme';
import { vividAccent } from './glassAccent';
import { rgba, toHex, type FullscreenChrome, type PlayerControls } from './fullscreenViews';

const hidden: CSSProperties = { visibility: 'hidden' };


/** Four bars bouncing while the track plays (frozen, low, when paused). */
function EqualizerMark({ color, playing, reducedMotion }: { color: string; playing: boolean; reducedMotion: boolean }) {
  return (
    <span aria-hidden className="flex h-5 items-end gap-[3px]">
      <style>{'@keyframes fs-eq { 0%,100% { transform: scaleY(0.35) } 50% { transform: scaleY(1) } }'}</style>
      {/* Half a bounce, in ticks of the 30 Hz motion grid (framePacing.ts), one step per tick. */}
      {[14, 8, 16, 10].map((ticks, i) => (
        <span
          key={i}
          className="h-full w-[3px] origin-bottom rounded-full"
          style={{
            background: color,
            transform: playing ? undefined : 'scaleY(0.35)',
            animation: playing && !reducedMotion ? `fs-eq ${ticks * 2 * MOTION_GRID_MS}ms steps(${ticks}) ${i * 4 * MOTION_GRID_MS}ms infinite` : undefined,
          }}
        />
      ))}
    </span>
  );
}

function RoundGlassButton({
  label,
  active = false,
  onPress,
  children,
}: {
  label: string;
  active?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const skin = useGlassSkin('button', true);
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={active}
      title={label}
      onClick={onPress}
      className="relative flex h-14 w-14 shrink-0 items-center justify-center text-white/90 transition hover:brightness-125 active:scale-95"
      style={skin?.style}
    >
      {skin?.layers}
      {children}
    </button>
  );
}

/** Toggle with a dot under it while on (shuffle / repeat). */
function ModeToggle({
  label,
  on,
  enabled,
  accent,
  onPress,
  children,
}: {
  label: string;
  on: boolean;
  enabled: boolean;
  accent: string;
  onPress: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={on}
      title={label}
      onClick={onPress}
      disabled={!enabled}
      className="relative flex h-14 w-14 flex-col items-center justify-center rounded-full transition hover:bg-white/8 active:scale-95 disabled:opacity-30"
      style={{ color: on ? accent : 'rgba(255,255,255,0.7)' }}
    >
      {children}
      <span
        aria-hidden
        className="absolute bottom-1 h-1.5 w-1.5 rounded-full transition-opacity"
        style={{ background: accent, opacity: on ? 1 : 0 }}
      />
    </button>
  );
}

/**
 * "Glass Card": one wide Liquid Glass panel over the track's own artwork. Artwork on the left
 * (lyrics take its place when open), track info, seek bar and transport on the right, and a glass
 * utility bar for volume, lighting, view and back-to-island.
 */
export function GlassCardView({
  c,
  lyrics,
  lyricsOpen,
  chrome,
  reducedMotion,
}: {
  c: PlayerControls;
  lyrics: SyncedLyricsState;
  lyricsOpen: boolean;
  chrome: FullscreenChrome;
  reducedMotion: boolean;
}) {
  const { t } = useI18n();
  const m = c.media;
  const tone = vividAccent(c.accent);
  const accent = rgba(tone, 1);
  const { liked, toggleLiked } = useLikedTrack(m);
  const card = useGlassSkin('card', true);
  const bar = useGlassSkin('pill', true);
  const repeatOn = m.repeat_mode === 'list' || m.repeat_mode === 'track';
  const VolumeIcon = c.volume === 0 ? VolumeX : c.volume < 50 ? Volume1 : Volume2;

  return (
    <motion.section
      data-fs-glass-card
      initial={reducedMotion ? false : { opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reducedMotion ? 0 : 0.45, ease: [0.22, 1, 0.36, 1] }}
      className="relative flex w-full max-w-[1280px] text-white"
      style={{ ...card?.style, height: 'clamp(420px, 60vh, 640px)' }}
    >
      {card?.layers}

      {/* Left: artwork, or the lyrics over a dimmed copy of it */}
      <div className="relative aspect-square h-full shrink-0 overflow-hidden rounded-[44px]">
        {m.artwork_data_url ? (
          <img
            src={m.artwork_data_url}
            alt=""
            draggable={false}
            className="h-full w-full object-cover transition duration-500"
            style={lyricsOpen ? { filter: 'blur(18px) brightness(0.45)', transform: 'scale(1.08)' } : undefined}
          />
        ) : (
          <div className="flex h-full w-full items-center justify-center bg-white/5">
            <Music2 className="h-1/4 w-1/4 text-white/25" />
          </div>
        )}
        <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[44px] ring-1 ring-inset ring-white/12" />
        {lyricsOpen && (
          <div data-fs-lyrics-panel className="absolute inset-0 px-10 py-12">
            <FullscreenLyrics state={lyrics} accentHex={toHex(tone)} align="left" reducedMotion={reducedMotion} />
          </div>
        )}
      </div>

      {/* Right: info, seek, transport, utility bar */}
      <div className="flex min-w-0 flex-1 flex-col justify-between py-[clamp(24px,4.4vh,48px)] pl-[clamp(28px,3.4vw,56px)] pr-[clamp(24px,3vw,48px)]">
        <div className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <p className="flex items-center gap-3 text-[13px] font-semibold uppercase tracking-[0.16em] text-white/65">
              <EqualizerMark color={accent} playing={m.is_playing} reducedMotion={reducedMotion} />
              <span className="truncate">{t('dynamic-island:fullscreenPlayer.playingFrom', { source: chrome.sourceName })}</span>
            </p>
            <h1
              className="mt-3 line-clamp-2 break-words text-[clamp(30px,3.4vw,60px)] font-bold leading-[1.08] tracking-[-0.02em]"
              title={m.title}
            >
              {m.title || '—'}
            </h1>
            <p className="mt-1.5 truncate text-[clamp(17px,1.6vw,26px)] text-white/75" title={m.artist}>
              {[m.artist, m.album && m.album.trim().toLowerCase() !== m.title.trim().toLowerCase() ? m.album : '']
                .filter(Boolean)
                .join(' — ')}
            </p>
          </div>
          <div className="flex items-center gap-3 pt-6">
            <RoundGlassButton label={t('media:controls.favorite')} active={liked} onPress={toggleLiked}>
              <Heart className="h-6 w-6" style={liked ? { color: accent, fill: accent } : undefined} />
            </RoundGlassButton>
            <RoundGlassButton
              label={t('dynamic-island:fullscreenPlayer.lyrics')}
              active={lyricsOpen}
              onPress={chrome.onToggleLyrics}
            >
              <MicVocal className="h-6 w-6" style={lyricsOpen ? { color: accent } : undefined} />
            </RoundGlassButton>
          </div>
        </div>

        <MediaTimelineBar
          media={m}
          accentColor={accent}
          fillGradient={`linear-gradient(90deg, ${rgba(tone, 0.55)} 0%, ${accent} 100%)`}
          trackHeightClass="h-1.5"
          rightFormat="duration"
          showThumb
          onSeek={m.can_seek === false ? undefined : c.onSeek}
          onActivity={c.onActivity}
        />

        <div className="flex items-center justify-between px-1">
          <ModeToggle
            label={t('media:controls.shuffle')}
            on={Boolean(m.shuffle_active)}
            enabled={Boolean(m.can_shuffle)}
            accent={accent}
            onPress={c.onShuffle}
          >
            <Shuffle className="h-7 w-7" />
          </ModeToggle>
          <button
            type="button"
            data-fs-prev
            aria-label={t('media:controls.previous')}
            onClick={() => c.onAction('previous')}
            className="flex h-16 w-16 items-center justify-center rounded-full text-white transition hover:bg-white/10 active:scale-90"
            style={m.can_skip_previous === false ? hidden : undefined}
          >
            <SkipBack className="h-9 w-9 fill-current" />
          </button>
          <motion.button
            type="button"
            data-fs-toggle
            whileTap={{ scale: 0.93 }}
            aria-label={m.is_playing ? t('media:controls.pause') : t('media:controls.play')}
            onClick={() => c.onAction('toggle')}
            className="flex h-[clamp(84px,7vw,116px)] w-[clamp(84px,7vw,116px)] items-center justify-center rounded-full bg-white text-black transition hover:scale-[1.03]"
            style={{ boxShadow: `0 0 0 8px rgba(255,255,255,0.08), 0 0 60px ${rgba(tone, 0.45)}, 0 18px 40px rgba(0,0,0,0.45)` }}
          >
            {m.is_playing ? <Pause className="h-10 w-10 fill-current" /> : <Play className="ml-1.5 h-10 w-10 fill-current" />}
          </motion.button>
          <button
            type="button"
            data-fs-next
            aria-label={t('media:controls.next')}
            onClick={() => c.onAction('next')}
            className="flex h-16 w-16 items-center justify-center rounded-full text-white transition hover:bg-white/10 active:scale-90"
            style={m.can_skip_next === false ? hidden : undefined}
          >
            <SkipForward className="h-9 w-9 fill-current" />
          </button>
          <ModeToggle
            label={t(`media:controls.repeat_${m.repeat_mode ?? 'none'}`)}
            on={repeatOn}
            enabled={Boolean(m.can_repeat)}
            accent={accent}
            onPress={c.onRepeat}
          >
            {m.repeat_mode === 'track' ? <Repeat1 className="h-7 w-7" /> : <Repeat className="h-7 w-7" />}
          </ModeToggle>
        </div>

        <div className="relative flex h-[72px] items-center gap-5 px-6" style={bar?.style}>
          {bar?.layers}
          <button
            type="button"
            aria-label={t('media:volume')}
            onClick={() => c.onVolume(c.volume === 0 ? 40 : 0)}
            className="flex h-10 w-10 items-center justify-center rounded-full text-white/85 transition hover:bg-white/10"
          >
            <VolumeIcon className="h-6 w-6" />
          </button>
          <input
            type="range"
            data-fs-volume
            min={0}
            max={100}
            value={c.volume}
            aria-label={t('media:volume')}
            onChange={(e) => c.onVolume(Number(e.target.value))}
            className="h-1.5 min-w-0 flex-1 cursor-pointer appearance-none rounded-full"
            style={{
              accentColor: '#fff',
              background: `linear-gradient(90deg, ${rgba(tone, 0.6)} 0%, ${accent} ${c.volume}%, rgba(255,255,255,0.16) ${c.volume}%)`,
            }}
          />
          <span className="w-8 text-right text-[12px] tabular-nums text-white/55">{Math.round(c.volume)}</span>
          <span className="h-6 w-px bg-white/15" />
          <button
            type="button"
            data-fs-card-settings
            aria-label={t('dynamic-island:fullscreenPlayer.settingsTitle')}
            title={t('dynamic-island:fullscreenPlayer.settingsHint')}
            onClick={chrome.onOpenSettings}
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10 hover:text-white"
          >
            <SlidersHorizontal className="h-6 w-6" />
          </button>
          <button
            type="button"
            aria-label={t('dynamic-island:fullscreenPlayer.nextView')}
            title={t('dynamic-island:fullscreenPlayer.nextView')}
            onClick={chrome.onNextView}
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10 hover:text-white"
          >
            <LayoutTemplate className="h-6 w-6" />
          </button>
          <button
            type="button"
            aria-label={t('dynamic-island:fullscreenPlayer.backToIsland')}
            title={t('dynamic-island:fullscreenPlayer.escHint')}
            onClick={chrome.onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full text-white/80 transition hover:bg-white/10 hover:text-white"
          >
            <Minimize2 className="h-6 w-6" />
          </button>
        </div>
      </div>
    </motion.section>
  );
}
