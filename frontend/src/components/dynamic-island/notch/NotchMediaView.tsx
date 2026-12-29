import { MusicControlRow } from '../MusicControlRow';
import { spinTiming } from '../../../animations/framePacing';
import type { IslandPinnedMediaSettings } from '../../../types/liquidGlass';
import {
  ChevronUp,
  Disc3,
  LayoutTemplate,
  MessageSquareText,
  Music2,
  Volume2,
} from 'lucide-react';
import { useAmbientColor } from '../../../design-system/ambient-color';
import { useI18n } from '../../../localization';
import { resolveEffectiveMediaArtwork } from '../../../media/mediaSiteBranding';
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
import { QueueShortcutButton, UpNextHoverChip } from '../../queue/UpNextHoverChip';

interface NotchMediaViewProps {
  state: DynamicIslandState;
  liked: boolean;
  hovered?: boolean;
  onToggleLike: () => void;
  classification: MediaClassification;
  lighting: LightingStudioConfig;
  spectrum?: AudioSpectrumFrame;
  clockText: string;
  volumePercent?: number;
  lyricsOpen: boolean;
  nextViewName?: string;
  onToggleLyrics: () => void;
  onToggleMusicViewMode?: () => void;
  onToggleQuickSettings: () => void;
  onOpenQueue?: () => void;
  onCollapse: () => void;
  onSelectNotchPage: (page: NotchHubPage) => void;
  onSetVolume?: (percent: number) => void;
  onMediaAction?: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onUpdateMedia?: (media: MediaSessionInfo) => void;
  onSeekMedia?: (positionSeconds: number) => Promise<boolean> | void;
  onActivity: () => void;
  pinnedMedia?: IslandPinnedMediaSettings;
  onChangePinnedMedia?: (next: IslandPinnedMediaSettings) => void;
  tone?: 'dark' | 'light' | 'adaptive';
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
  hovered = false,
  volumePercent,
  lyricsOpen,
  nextViewName,
  onToggleLyrics,
  onToggleMusicViewMode,
  onOpenQueue,
  onCollapse,
  onSetVolume,
  onMediaAction,
  onUpdateMedia,
  onSeekMedia,
  onActivity,
  pinnedMedia,
  onChangePinnedMedia,
  tone,
  liked,
  onToggleLike,
}: NotchMediaViewProps) {
  const { t } = useI18n();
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

  const notchArt = resolveEffectiveMediaArtwork(state.media);
  const artworkNode = (
    <div className="relative h-[54px] w-[54px] shrink-0">
      <div className="h-full w-full overflow-hidden rounded-[12px] shadow-md ring-1 ring-white/15">
        {notchArt.primaryUrl ? (
          <img
            src={notchArt.primaryUrl}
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
              style={{ animationDuration: '7s', animationTimingFunction: spinTiming(24, 7) }}
            />
          </div>
        )}
      </div>
      {notchArt.siteBrand && !notchArt.isSiteLogo ? (
        <span
          aria-hidden
          title={notchArt.siteBrand.siteName}
          className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center overflow-hidden rounded-[7px] shadow-md ring-2 ring-slate-950/85"
          style={{ backgroundColor: notchArt.siteBrand.badgeBgHex }}
        >
          <img
            src={notchArt.siteBrand.logoDataUrl}
            alt={notchArt.siteBrand.siteName}
            className="h-full w-full object-cover"
          />
        </span>
      ) : (
        <span
          aria-hidden
          className="absolute -bottom-1 -right-1 flex h-5 w-5 items-center justify-center rounded-[7px] bg-rose-400 text-slate-950 shadow-md ring-2 ring-slate-950/85"
        >
          <Music2 className="h-3 w-3" />
        </span>
      )}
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
      <Volume2 className="h-3 w-3 shrink-0 text-fg-icon-muted" />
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
        className="h-1 w-full cursor-pointer appearance-none rounded-full bg-glass-track accent-[var(--foreground-primary)]"
      />
    </div>
  );

  // Lyrics · next view · collapse: top-right in both layouts. Playback controls live in the
  // shared MusicControlRow, never here.
  const utilityStrip = (
    <div className="flex shrink-0 items-center gap-1 self-start text-fg-primary">
      <QueueShortcutButton
        accentHex={activeColor}
        onOpenQueue={onOpenQueue}
        onActivity={onActivity}
      />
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
        aria-pressed={lyricsOpen}
        className={`ml-0.5 rounded-full p-1 transition hover:bg-glass-hover hover:text-fg-interactive-hover ${
          lyricsOpen ? 'bg-glass-active text-fg-primary' : 'text-fg-icon-muted'
        }`}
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
          title={
            nextViewName
              ? t('media:controls.nextView', { name: nextViewName })
              : t('media:controls.switchView')
          }
          aria-label={
            nextViewName
              ? t('media:controls.nextView', { name: nextViewName })
              : t('media:controls.switchView')
          }
          className="rounded-full p-1 text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-interactive-hover"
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
        className="rounded-full p-1 text-fg-icon-muted opacity-0 transition group-hover:opacity-100 hover:bg-glass-hover hover:text-fg-interactive-hover"
      >
        <ChevronUp className="h-3.5 w-3.5" />
      </button>
    </div>
  );

  return (
    <div
      data-music-presentation={lyricsOpen ? 'lyrics_card' : 'compact_bar'}
      className="group relative flex h-full w-full min-w-0 flex-col justify-between overflow-hidden px-4 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {lyricsOpen ? (
        /* Split view: track info 40% | synced lyrics 60% */
        <div className="relative z-10 grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-4 pb-1">
          <div className="flex h-full min-w-0 flex-col justify-between overflow-hidden pr-1">
            <div className="flex min-w-0 items-center gap-3">
              {artworkNode}
              <div className="min-w-0 flex-1">
                <MarqueeText className="text-[13.5px] font-bold leading-tight text-fg-primary">
                  {displayTitle}
                </MarqueeText>
                <p className="mt-0.5 truncate text-[11px] text-fg-secondary">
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

            <MusicControlRow
              media={state.media}
              liked={liked}
              onToggleLike={onToggleLike}
              onStep={stepPlayback}
              onActivity={onActivity}
              canSkipPrev={canSkipPrev}
              canSkipNext={canSkipNext}
              pinnedMedia={pinnedMedia}
              onChangePinnedMedia={onChangePinnedMedia}
              pinPlacement="down"
              size="sm"
              justify="center"
            />
          </div>

          <div className="relative flex h-full min-h-0 min-w-0 flex-col overflow-hidden pl-2">
            <div className="flex justify-end">{utilityStrip}</div>
            <div className="min-h-0 flex-1">
              <LyricsPanel state={lyrics} accentHex="#FFFFFF" align="left" size="lg" />
            </div>
          </div>
        </div>
      ) : (
        /* Compact Notch Media Player with Wavy Progress + Inline Volume */
        <div className="relative z-10 flex min-w-0 flex-1 flex-col justify-between pb-1 pt-0.5">
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-1 items-center gap-3">
              {artworkNode}
              <div className="min-w-0 flex-1">
                <MarqueeText className="text-[14px] font-bold leading-tight text-fg-primary">
                  {displayTitle}
                </MarqueeText>
                <p className="mt-0.5 truncate text-[11px] text-fg-secondary">
                  {displaySubtitle}
                </p>
              </div>
            </div>

            {utilityStrip}
          </div>

          <MusicControlRow
            media={state.media}
            liked={liked}
            onToggleLike={onToggleLike}
            onStep={stepPlayback}
            onActivity={onActivity}
            canSkipPrev={canSkipPrev}
            canSkipNext={canSkipNext}
            pinnedMedia={pinnedMedia}
            onChangePinnedMedia={onChangePinnedMedia}
            tone={tone}
            pinPlacement="down"
            size="md"
            justify="center"
          />

          <MediaTimelineBar
            media={state.media}
            accentColor={activeColor === '#FFFFFF' ? '#FB7185' : activeColor}
            glowActive={state.media.is_playing}
            showThumb
            timelineStyle="wavy"
            rightFormat="remaining"
            footerCenterSlot={
              hovered ? (
                <UpNextHoverChip
                  visible={hovered}
                  compact
                  themeId={state.config.theme_id}
                  accentHex={activeColor}
                  tone={tone}
                  onOpenQueue={onOpenQueue}
                  onActivity={onActivity}
                />
              ) : (
                inlineVolumeSlot
              )
            }
            onSeek={canSeek ? onSeekMedia : undefined}
            onActivity={onActivity}
          />
        </div>
      )}

    </div>
  );
}
