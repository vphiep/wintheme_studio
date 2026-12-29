import { motion } from 'framer-motion';
import { MOTION_GRID_MS } from '../../animations/framePacing';
import { Heart, LayoutTemplate, ListMusic, MicVocal, Minimize2, SlidersHorizontal } from 'lucide-react';
import type { CSSProperties, ReactNode } from 'react';
import { useI18n } from '../../localization';
import type { SyncedLyricsState } from '../../media/lyrics/useSyncedLyrics';
import { useLikedTrack } from '../../media/useLikedTrack';
import {
  Cover,
  CoverFinish,
  FIT,
  LyricsColumn,
  Timeline,
  Transport,
  albumIfDistinct,
  gapX,
  metaSize,
  soft,
  useAlign,
  useTitleWeight,
  volumeIcon,
} from './fullscreenParts';
import { useGlassSkin } from './fullscreenTheme';
import { vividAccent } from './glassAccent';
import { rgba, type FullscreenChrome, type PlayerControls } from './fullscreenViews';
import { useLook } from './personalization/LookContext';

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
      className="relative flex h-14 w-14 shrink-0 items-center justify-center text-ink/90 fs-hover transition active:scale-95"
      style={skin?.style}
    >
      {skin?.layers}
      {children}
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
}: {
  c: PlayerControls;
  lyrics: SyncedLyricsState;
  lyricsOpen: boolean;
  chrome: FullscreenChrome;
}) {
  const { t } = useI18n();
  const { cfg, motion: k, markFixed } = useLook();
  const m = c.media;
  // A colour the user picked is shown as it is; the cover's own is made vivid enough for glass.
  const tone = markFixed ? c.mark : vividAccent(c.mark);
  const accent = rgba(tone, 1);
  const own: PlayerControls = { ...c, mark: tone };
  const weight = useTitleWeight();
  const align = useAlign('left');
  const words = { left: 'text-left', center: 'text-center', right: 'text-right' }[align];
  const { liked, toggleLiked } = useLikedTrack(m);
  const card = useGlassSkin('card', true);
  const bar = useGlassSkin('pill', true);
  const VolumeIcon = volumeIcon(c.volume);
  const line = [cfg['show.artist'] && m.artist, cfg['show.album'] && albumIfDistinct(m)].filter(Boolean).join(' — ');
  // The lyrics take the place of the cover: with both off the card is only its right half.
  const left = cfg['show.artwork'] || lyricsOpen;

  return (
    <motion.section
      data-fs-glass-card
      initial={k.entrance ? { opacity: 0, y: 24 * k.intensity } : false}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: k.time(0.45), ease: [0.22, 1, 0.36, 1] }}
      className={`relative flex w-full text-ink ${left ? 'max-w-[1280px]' : 'max-w-[760px]'}`}
      style={{ ...card?.style, height: 'clamp(420px, 60cqh, 640px)', zoom: FIT }}
    >
      {card?.layers}

      {/* Left: artwork, or the lyrics over a dimmed copy of it */}
      {left && (
        <div data-fs-card-cover className="relative aspect-square h-full shrink-0 overflow-hidden" style={{ borderRadius: 'var(--fs-radius, 44px)' }}>
          <Cover
            media={m}
            className="transition duration-500"
            style={lyricsOpen ? { filter: 'blur(18px) brightness(0.45)', transform: 'scale(1.08)' } : undefined}
          />
          <span aria-hidden className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-white/[0.12]" />
          {!lyricsOpen && <CoverFinish />}
          {lyricsOpen && (
            <div data-fs-lyrics-panel className="absolute inset-0 px-10 py-12">
              <LyricsColumn lyrics={lyrics} media={m} mark={tone} />
            </div>
          )}
        </div>
      )}

      {/* Right: info, seek, transport, utility bar */}
      <div
        data-fs-card-side
        className="flex min-w-0 flex-1 flex-col justify-between py-[clamp(24px,4.4cqh,48px)] pr-[clamp(24px,3cqw,48px)]"
        style={{ paddingLeft: gapX('clamp(28px, 3.4cqw, 56px)') }}
      >
        <div className="flex items-start gap-4">
          <div className={`min-w-0 flex-1 ${words}`}>
            {cfg['show.source'] && (
              <p
                className={`flex items-center gap-3 text-[13px] font-semibold uppercase tracking-[0.16em] ${
                  align === 'center' ? 'justify-center' : align === 'right' ? 'justify-end' : ''
                }`}
                style={soft(0.65)}
              >
                <EqualizerMark color={accent} playing={m.is_playing} reducedMotion={k.reduced} />
                <span className="truncate">{t('dynamic-island:fullscreenPlayer.playingFrom', { source: chrome.sourceName })}</span>
              </p>
            )}
            {cfg['show.title'] && (
              <h1
                className="mt-3 line-clamp-2 break-words font-bold leading-[1.08] tracking-[-0.02em]"
                style={{ fontSize: metaSize('clamp(30px, 3.4cqw, 60px)'), ...weight }}
                title={m.title}
              >
                {m.title || '—'}
              </h1>
            )}
            {line && (
              <p className="mt-1.5 truncate" style={{ fontSize: metaSize('clamp(17px, 1.6cqw, 26px)'), ...soft(0.75) }} title={m.artist}>
                {line}
              </p>
            )}
          </div>
          <div className="flex items-center gap-3 pt-6">
            {cfg['show.favorite'] && (
              <RoundGlassButton label={t('media:controls.favorite')} active={liked} onPress={toggleLiked}>
                <Heart className="h-6 w-6" style={liked ? { color: accent, fill: accent } : undefined} />
              </RoundGlassButton>
            )}
            {cfg['show.lyricsButton'] && (
              <RoundGlassButton label={t('dynamic-island:fullscreenPlayer.lyrics')} active={lyricsOpen} onPress={chrome.onToggleLyrics}>
                <MicVocal className="h-6 w-6" style={lyricsOpen ? { color: accent } : undefined} />
              </RoundGlassButton>
            )}
            {cfg['show.queueButton'] && c.onToggleQueue && (
              <RoundGlassButton label={t('player-studio:queue')} active={Boolean(c.queueOpen)} onPress={c.onToggleQueue}>
                <ListMusic className="h-6 w-6" style={c.queueOpen ? { color: accent } : undefined} />
              </RoundGlassButton>
            )}
          </div>
        </div>

        <Timeline c={own} design="gradient" times="duration" />
        <Transport c={own} spread size="xl" className="px-1" />

        <div className={`relative flex h-[72px] items-center gap-5 px-6 ${cfg['show.volume'] ? '' : 'self-end'}`} style={bar?.style as CSSProperties}>
          {bar?.layers}
          {cfg['show.volume'] && (
            <>
              <button
                type="button"
                aria-label={t('media:volume')}
                onClick={() => c.onVolume(c.volume === 0 ? 40 : 0)}
                className="flex h-10 w-10 items-center justify-center rounded-full text-ink/85 fs-hover transition"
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
                  background: `linear-gradient(90deg, ${rgba(tone, 0.6)} 0%, ${accent} ${c.volume}%, rgb(var(--fs-ink) / 0.16) ${c.volume}%)`,
                }}
              />
              <span className="w-8 text-right text-[12px] tabular-nums text-ink/55">{Math.round(c.volume)}</span>
              <span className="h-6 w-px bg-ink/15" />
            </>
          )}
          <button
            type="button"
            data-fs-card-settings
            aria-label={t('dynamic-island:fullscreenPlayer.settingsTitle')}
            title={t('dynamic-island:fullscreenPlayer.settingsHint')}
            onClick={chrome.onOpenSettings}
            className="flex h-11 w-11 items-center justify-center rounded-full text-ink/80 fs-hover transition"
          >
            <SlidersHorizontal className="h-6 w-6" />
          </button>
          <button
            type="button"
            aria-label={t('dynamic-island:fullscreenPlayer.nextView')}
            title={t('dynamic-island:fullscreenPlayer.nextView')}
            onClick={chrome.onNextView}
            className="flex h-11 w-11 items-center justify-center rounded-full text-ink/80 fs-hover transition"
          >
            <LayoutTemplate className="h-6 w-6" />
          </button>
          <button
            type="button"
            aria-label={t('dynamic-island:fullscreenPlayer.backToIsland')}
            title={t('dynamic-island:fullscreenPlayer.escHint')}
            onClick={chrome.onClose}
            className="flex h-11 w-11 items-center justify-center rounded-full text-ink/80 fs-hover transition"
          >
            <Minimize2 className="h-6 w-6" />
          </button>
        </div>
      </div>
    </motion.section>
  );
}
