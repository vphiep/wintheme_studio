import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Heart, Pause, Play, Repeat, Repeat1, Shuffle, SkipBack, SkipForward } from 'lucide-react';
import { useI18n } from '../../localization';
import { useShuffleRepeat } from '../../media/useShuffleRepeat';
import type { IslandPinnedMediaSettings, MediaSessionInfo } from '../../types/liquidGlass';
import { PinMediaButton } from './activity/PinnedMediaControls';
import { MUSIC_CONTROL_SLOTS, type MusicControlSlot } from './musicControlSlots';

export type MusicControlSize = 'sm' | 'md';

// Literal class strings (Tailwind only generates classes it can read whole in the source).
const SIZES: Record<
  MusicControlSize,
  { btn: string; play: string; icon: string; playIcon: string; gap: string; pin: string }
> = {
  sm: {
    btn: 'h-7 w-7',
    play: 'h-9 w-9',
    icon: 'h-3.5 w-3.5',
    playIcon: 'h-4 w-4',
    gap: 'gap-1',
    pin: 'h-7 w-7 [&>button]:h-7 [&>button]:w-7 [&_svg]:h-3.5 [&_svg]:w-3.5',
  },
  md: {
    btn: 'h-8 w-8',
    play: 'h-10 w-10',
    icon: 'h-4 w-4',
    playIcon: 'h-[18px] w-[18px]',
    gap: 'gap-2.5',
    pin: 'h-8 w-8 [&>button]:h-8 [&>button]:w-8 [&_svg]:h-4 [&_svg]:w-4',
  },
};

export interface MusicControlRowProps {
  media: MediaSessionInfo;
  liked: boolean;
  onToggleLike: () => void;
  onStep: (action: 'previous' | 'toggle' | 'next') => void;
  onActivity: () => void;
  /** Previous / next the session accepts; unsupported ones stay in their slot, greyed out. */
  canSkipPrev?: boolean;
  canSkipNext?: boolean;
  pinnedMedia?: IslandPinnedMediaSettings;
  onChangePinnedMedia?: (next: IslandPinnedMediaSettings) => void;
  pinPlacement?: 'up' | 'down';
  tone?: 'dark' | 'light' | 'adaptive';
  /** Fill of the play button; white when omitted. */
  accent?: string;
  size?: MusicControlSize;
  /** `between`: spread over the full width; `center`: packed in the middle. */
  justify?: 'between' | 'center';
  className?: string;
}

/**
 * The one music control row every island music view uses, so each button keeps the same place
 * whatever the presentation: Like · Shuffle · Previous · Play/Pause · Next · Repeat · Pin.
 * A control the source app does not support stays in its slot, dimmed and disabled, instead of
 * disappearing and shifting its neighbours.
 */
export function MusicControlRow({
  media,
  liked,
  onToggleLike,
  onStep,
  onActivity,
  canSkipPrev = media.can_skip_previous !== false,
  canSkipNext = media.can_skip_next !== false,
  pinnedMedia,
  onChangePinnedMedia,
  pinPlacement = 'up',
  tone,
  accent,
  size = 'sm',
  justify = 'between',
  className = '',
}: MusicControlRowProps) {
  const { t } = useI18n();
  const sr = useShuffleRepeat(media);
  const s = SIZES[size];
  const repeatLabel = t(`media:controls.repeat_${sr.repeat}`);
  const notSupported = t('media:controls.notSupported');

  const plain = (
    key: string,
    label: string,
    onPress: () => void,
    node: ReactNode,
    { enabled = true, active = false }: { enabled?: boolean; active?: boolean } = {}
  ) => (
    <button
      key={key}
      type="button"
      data-music-control={key}
      onClick={(e) => {
        e.stopPropagation();
        if (!enabled) return;
        onActivity();
        onPress();
      }}
      onPointerDown={(e) => e.stopPropagation()}
      disabled={!enabled}
      aria-label={label}
      aria-pressed={active || undefined}
      title={enabled ? label : notSupported}
      className={`flex shrink-0 items-center justify-center rounded-full transition active:scale-90 disabled:cursor-not-allowed disabled:opacity-30 ${s.btn} ${
        active
          ? 'bg-glass-active text-fg-primary'
          : 'text-fg-icon hover:bg-glass-hover hover:text-fg-interactive-hover'
      }`}
    >
      {node}
    </button>
  );

  const slot = (id: MusicControlSlot) => {
    switch (id) {
      case 'like':
        return plain(
          id,
          t('media:controls.favorite'),
          onToggleLike,
          <Heart className={`${s.icon} ${liked ? 'fill-rose-400 text-rose-400' : ''}`} />,
          { enabled: media.has_session }
        );
      case 'shuffle':
        return plain(id, t('media:controls.shuffle'), sr.toggleShuffle, <Shuffle className={s.icon} />, {
          enabled: sr.canShuffle,
          active: sr.shuffle,
        });
      case 'previous':
        return plain(
          id,
          t('media:controls.previous'),
          () => onStep('previous'),
          <SkipBack className={`${s.icon} fill-current`} />,
          { enabled: canSkipPrev }
        );
      case 'play':
        return (
          <motion.button
            key={id}
            type="button"
            data-music-control={id}
            whileTap={{ scale: 0.9 }}
            onClick={(e) => {
              e.stopPropagation();
              onStep('toggle');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={media.is_playing ? t('media:controls.pause') : t('media:controls.play')}
            className={`flex shrink-0 items-center justify-center rounded-full text-slate-950 shadow-md transition hover:brightness-110 ${s.play}`}
            style={{
              background: accent ?? 'linear-gradient(155deg, rgba(255,255,255,0.96) 0%, rgba(236,242,252,0.88) 100%)',
              boxShadow: accent ? `0 4px 16px ${accent}55` : '0 4px 12px rgba(15,23,42,0.22)',
            }}
          >
            {media.is_playing ? (
              <Pause className={`${s.playIcon} fill-current`} />
            ) : (
              <Play className={`${s.playIcon} translate-x-[1px] fill-current`} />
            )}
          </motion.button>
        );
      case 'next':
        return plain(
          id,
          t('media:controls.next'),
          () => onStep('next'),
          <SkipForward className={`${s.icon} fill-current`} />,
          { enabled: canSkipNext }
        );
      case 'repeat':
        return plain(
          id,
          repeatLabel,
          sr.cycleRepeat,
          sr.repeat === 'track' ? <Repeat1 className={s.icon} /> : <Repeat className={s.icon} />,
          { enabled: sr.canRepeat, active: sr.repeat !== 'none' }
        );
      case 'pin':
        // Keeps its width when pinning is unavailable, so the row never shifts.
        return pinnedMedia && onChangePinnedMedia && media.has_session ? (
          <PinMediaButton
            key={id}
            media={media}
            settings={pinnedMedia}
            onChange={onChangePinnedMedia}
            onActivity={onActivity}
            placement={pinPlacement}
            tone={tone}
            className={`flex shrink-0 items-center justify-center [&>button]:flex [&>button]:items-center [&>button]:justify-center [&>button]:p-0 ${s.pin}`}
          />
        ) : (
          <span key={id} aria-hidden className={`shrink-0 ${s.btn}`} />
        );
    }
  };

  return (
    <div
      data-music-controls
      className={`flex items-center ${justify === 'between' ? 'justify-between' : `justify-center ${s.gap}`} ${className}`}
    >
      {MUSIC_CONTROL_SLOTS.map(slot)}
    </div>
  );
}
