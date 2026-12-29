import { useState } from 'react';
import { spinTiming } from '../../animations/framePacing';
import {
  ChevronDown,
  ChevronUp,
  CloudSun,
  Disc3,
  Gauge,
  LayoutGrid,
  LayoutTemplate,
  MessageSquareText,
  MoreVertical,
  Music2,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '../../localization';
import { useGlassSurface } from '../../design-system/liquid-glass';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import { useSyncedLyrics } from '../../media/lyrics/useSyncedLyrics';
import { MusicControlRow } from './MusicControlRow';
import type {
  AudioSpectrumFrame,
  DynamicIslandState,
  IslandPinnedMediaSettings,
  LightingStudioConfig,
} from '../../types/liquidGlass';
import { LyricsPanel } from './LyricsPanel';
import { MediaTimelineBar } from './MediaTimelineBar';
import type { NotchHubPage } from './notch/NotchChrome';
import { MarqueeText } from './MarqueeText';

interface RadialMediaStudioViewProps {
  state: DynamicIslandState;
  lighting: LightingStudioConfig;
  spectrum?: AudioSpectrumFrame;
  activeColor: string;
  canSeek: boolean;
  quickSettingsOpen: boolean;
  onStepPlayback: (action: 'previous' | 'toggle' | 'next') => void;
  onSeekMedia?: (positionSeconds: number) => Promise<boolean> | void;
  onSelectSession?: (sessionId: string | null) => void;
  onToggleMusicViewMode?: () => void;
  onToggleQuickSettings: () => void;
  onSelectNotchPage?: (page: NotchHubPage) => void;
  onCollapse: () => void;
  onActivity: () => void;
  liked: boolean;
  onToggleLike: () => void;
  pinnedMedia?: IslandPinnedMediaSettings;
  onChangePinnedMedia?: (next: IslandPinnedMediaSettings) => void;
  tone?: 'dark' | 'light' | 'adaptive';
}

const RADIAL_RAY_COUNT = 52;

/**
 * Radial Visualizer & Synced Lyrics Media Studio (Image 3 mode):
 * - Top labeled navigation tabs (`Panel`, `Multimedia`, `Performance`, `Weather`)
 * - Left: circular artwork framed by 52 audio-reactive radial spectrum rays
 * - Center: title, artist, album, wavy seek timeline, and 5-button pill transport
 * - Right: live synced lyrics panel and selectable GSMTC source app pill
 */
export function RadialMediaStudioView({
  state,
  lighting,
  spectrum,
  activeColor,
  canSeek,
  quickSettingsOpen,
  onStepPlayback,
  onSeekMedia,
  onSelectSession,
  onToggleMusicViewMode,
  onToggleQuickSettings,
  onSelectNotchPage,
  onCollapse,
  onActivity,
  liked,
  onToggleLike,
  pinnedMedia,
  onChangePinnedMedia,
  tone,
}: RadialMediaStudioViewProps) {
  const { t } = useI18n();
  const [sessionMenuOpen, setSessionMenuOpen] = useState(false);
  const popupGlass = useGlassSurface({
    role: 'popover',
    appearance: tone && tone !== 'adaptive' ? tone : undefined,
    borderRadius: 12,
  });

  const lyrics = useSyncedLyrics(state.media, true);
  const vizActive = state.media.is_playing && lighting.audio_reactivity_enabled;
  const warmAccent =
    activeColor && activeColor.toLowerCase() !== '#ffffff' ? activeColor : '#FDBA9A';

  const displayTitle = state.media.has_session
    ? state.media.title
    : t('media:noActiveMedia');
  const displayArtist = state.media.has_session
    ? state.media.artist || state.media.source_app_name || t('media:windowsMediaSession')
    : t('media:windowsMediaSession');
  const displayAlbum =
    state.media.album?.trim() || t('media:studioTabs.unknownAlbum');
  const sourceAppLabel =
    state.media.source_app_name ||
    state.media.browser_context?.host ||
    t('media:windowsMediaSession');
  const sessions = state.media.sessions ?? [];

  const spectrumBins = spectrum?.spectrum ?? [];
  const amp = vizActive ? Math.max(0.18, spectrum?.amplitude ?? 0.35) : 0.08;

  const topTabs: Array<{
    id: string;
    label: string;
    icon: typeof LayoutGrid;
    active?: boolean;
    targetPage?: NotchHubPage;
  }> = [
    {
      id: 'panel',
      label: t('media:studioTabs.panel'),
      icon: LayoutGrid,
      targetPage: 'widgets',
    },
    {
      id: 'media',
      label: t('media:studioTabs.media'),
      icon: Music2,
      active: true,
    },
    {
      id: 'performance',
      label: t('media:studioTabs.performance'),
      icon: Gauge,
      targetPage: 'utilities',
    },
    {
      id: 'weather',
      label: t('media:studioTabs.weather'),
      icon: CloudSun,
      targetPage: 'widgets',
    },
  ];

  return (
    <div
      className="relative flex h-full w-full min-w-0 flex-col justify-between overflow-hidden px-4 pb-3 pt-2"
      onClick={(e) => {
        e.stopPropagation();
        setSessionMenuOpen(false);
        onActivity();
      }}
    >
      {/* Top Navigation Bar + Utility Actions */}
      <div className="relative z-20 flex items-center justify-between gap-2 border-b border-glass-border pb-1.5">
        <div className="w-16 shrink-0" aria-hidden />

        <div className="flex flex-1 items-center justify-around max-w-[440px]">
          {topTabs.map(({ id, label, icon: Icon, active, targetPage }) => (
            <button
              key={id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                if (!active && targetPage && onSelectNotchPage) {
                  onSelectNotchPage(targetPage);
                }
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className={`relative flex flex-col items-center gap-0.5 px-2 py-0.5 transition ${
                active ? 'text-fg-primary' : 'text-fg-muted hover:text-fg-primary'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              <span className="text-[10.5px] font-medium leading-none">{label}</span>
              {active && (
                <span
                  aria-hidden
                  className="mt-0.5 h-[2px] w-10 rounded-full"
                  style={{ backgroundColor: warmAccent }}
                />
              )}
            </button>
          ))}
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onToggleMusicViewMode && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onToggleMusicViewMode();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('media:controls.nextView', { name: t('media:views.vinyl_deck') })}
              aria-label={t('media:controls.nextView', { name: t('media:views.vinyl_deck') })}
              className="rounded-full bg-glass-subtle p-1.5 text-fg-icon transition hover:bg-glass-hover hover:text-fg-primary"
            >
              <LayoutTemplate className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              onToggleQuickSettings();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('lighting:quickSettings.tooltip')}
            aria-label={t('media:controls.lightingQuickSettings')}
            className={`rounded-full p-1.5 transition ${
              quickSettingsOpen
                ? 'bg-glass-active text-fg-primary'
                : 'bg-glass-subtle text-fg-icon hover:bg-glass-hover hover:text-fg-primary'
            }`}
          >
            <Sparkles className="h-3 w-3" style={{ color: warmAccent }} />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onCollapse();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('media:controls.collapse')}
            className="rounded-full bg-glass-subtle p-1.5 text-fg-icon transition hover:bg-glass-hover hover:text-fg-primary"
          >
            <ChevronUp className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Main Body: track info 40% | synced lyrics 60% */}
      <div className="relative z-10 grid min-h-0 min-w-0 flex-1 grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-stretch gap-4 pt-1.5">
        {/* Left (40%): radial artwork + metadata, timeline, transport */}
        <div className="flex min-w-0 flex-col justify-between gap-1.5 overflow-hidden py-0.5">
          <div className="flex min-w-0 items-center gap-2.5">
            {/* Radial audio-reactive rays + circular artwork */}
            <div className="relative flex h-[92px] w-[92px] shrink-0 items-center justify-center">
              <svg
                viewBox="0 0 134 134"
                className="pointer-events-none absolute inset-0 h-full w-full"
                aria-hidden
              >
                {Array.from({ length: RADIAL_RAY_COUNT }, (_, i) => {
                  const angle = (i / RADIAL_RAY_COUNT) * Math.PI * 2 - Math.PI / 2;
                  const bin =
                    spectrumBins.length > 0
                      ? spectrumBins[i % spectrumBins.length] ?? 0
                      : 0;
                  const energy = vizActive
                    ? Math.max(0.14, Math.min(1, bin * 0.85 + amp * 0.45))
                    : 0.12;
                  const innerR = 47;
                  const outerR = innerR + 3 + energy * 16;
                  const x1 = 67 + Math.cos(angle) * innerR;
                  const y1 = 67 + Math.sin(angle) * innerR;
                  const x2 = 67 + Math.cos(angle) * outerR;
                  const y2 = 67 + Math.sin(angle) * outerR;
                  return (
                    <line
                      key={i}
                      x1={x1.toFixed(1)}
                      y1={y1.toFixed(1)}
                      x2={x2.toFixed(1)}
                      y2={y2.toFixed(1)}
                      stroke={warmAccent}
                      strokeOpacity={vizActive ? 0.88 : 0.42}
                      strokeWidth={2.3}
                      strokeLinecap="round"
                    />
                  );
                })}
              </svg>

              <div className="relative h-[60px] w-[60px] overflow-hidden rounded-full shadow-xl ring-2 ring-white/20">
                {(() => {
                  const effectiveArt = resolveEffectiveMediaArtwork(state.media).primaryUrl;
                  return effectiveArt ? (
                    <img
                      src={effectiveArt}
                      alt={displayTitle}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div
                      className="flex h-full w-full items-center justify-center"
                      style={{
                        background: `radial-gradient(circle at 35% 30%, ${warmAccent}88, rgba(15,23,42,0.85))`,
                      }}
                    >
                      <Disc3
                        className={`h-6 w-6 text-white/90 ${
                          state.media.is_playing ? 'animate-spin' : ''
                        }`}
                        style={{ animationDuration: '7s', animationTimingFunction: spinTiming(24, 7) }}
                      />
                    </div>
                  );
                })()}
              </div>
            </div>
            <div className="min-w-0 flex-1">
              <MarqueeText className="text-[14.5px] font-bold leading-snug text-fg-primary">
                {displayTitle}
              </MarqueeText>
              <p className="mt-0.5 truncate text-[12px] font-medium text-fg-secondary">
                {displayArtist}
              </p>
              <p className="truncate text-[11px] text-fg-muted">{displayAlbum}</p>
            </div>
          </div>

          <MediaTimelineBar
            media={state.media}
            accentColor={warmAccent}
            glowActive={vizActive}
            timelineStyle="wavy"
            layout="inline"
            showThumb
            rightFormat="duration"
            onSeek={canSeek ? onSeekMedia : undefined}
            onActivity={onActivity}
          />

          <MusicControlRow
            media={state.media}
            liked={liked}
            onToggleLike={onToggleLike}
            onStep={onStepPlayback}
            onActivity={onActivity}
            pinnedMedia={pinnedMedia}
            onChangePinnedMedia={onChangePinnedMedia}
            tone={tone}
            accent={warmAccent}
            size="sm"
            justify="center"
            className="pt-0.5"
          />
        </div>

        {/* Right (60%): Synced Lyrics + Source App Session Pill */}
        <div className="flex h-full min-h-0 min-w-0 flex-col justify-between overflow-hidden border-l border-glass-border pl-3">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-semibold text-fg-primary">
              <MessageSquareText className="h-3.5 w-3.5 text-fg-icon" />
              {t('media:lyrics.button')}
            </span>
            {onToggleMusicViewMode && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  onToggleMusicViewMode();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                title={t('media:controls.nextView', { name: t('media:views.vinyl_deck') })}
                aria-label={t('media:controls.nextView', { name: t('media:views.vinyl_deck') })}
                className="flex h-6 w-6 items-center justify-center rounded-full bg-glass-subtle text-fg-icon hover:bg-glass-hover hover:text-fg-primary"
              >
                <MoreVertical className="h-3 w-3" />
              </button>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-hidden py-1">
            <LyricsPanel state={lyrics} accentHex={warmAccent} align="left" size="lg" />
          </div>

          <div className="relative pt-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                if (sessions.length > 0 && onSelectSession) {
                  setSessionMenuOpen((v) => !v);
                }
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex w-full items-center justify-between gap-2 rounded-xl bg-glass-track px-2.5 py-1.5 text-[11px] font-medium text-fg-primary ring-1 ring-glass-border transition hover:bg-glass-hover"
            >
              <span className="inline-flex min-w-0 items-center gap-1.5 truncate">
                <Music2 className="h-3 w-3 shrink-0" style={{ color: warmAccent }} />
                <span className="truncate">{sourceAppLabel}</span>
              </span>
              <ChevronDown className="h-3 w-3 shrink-0 opacity-65" />
            </button>

            {sessionMenuOpen && sessions.length > 0 && onSelectSession && (
              <div
                onClick={(e) => e.stopPropagation()}
                onPointerDown={(e) => e.stopPropagation()}
                data-media-dropdown="radial-session"
                data-foreground-scheme={popupGlass.appearanceInfo.foregroundScheme}
                data-glass-material={popupGlass.family}
                data-glass-backend={popupGlass.backend}
                style={popupGlass.containerStyle}
                className="lg-surface absolute bottom-9 right-0 z-40 w-48 text-[11px] text-fg-primary"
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
                      onSelectSession(null);
                      setSessionMenuOpen(false);
                    }}
                    className="block w-full rounded-lg px-2 py-1 text-left text-fg-secondary hover:bg-glass-hover hover:text-fg-primary"
                  >
                    {t('media:allSessionsAuto')}
                  </button>
                  {sessions.map((sess) => (
                    <button
                      key={sess.session_id}
                      type="button"
                      onClick={() => {
                        onSelectSession(sess.session_id);
                        setSessionMenuOpen(false);
                      }}
                      className={`block w-full truncate rounded-lg px-2 py-1 text-left ${
                        sess.session_id === state.media.active_session_id
                          ? 'bg-glass-active font-semibold text-fg-primary'
                          : 'text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                      }`}
                    >
                      {sess.source_app_name || sess.title}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
