import { useEffect, useRef, useState } from 'react';
import { BellRing, Sun, Trash2, Volume2 } from 'lucide-react';
import { useI18n } from '../localization';
import { useMediaOverrideStore } from '../media/MediaOverrideStore';
import type { MediaContentType } from '../media/MediaTypeClassifier';
import { useMediaClassification } from '../media/useMediaClassification';
import { useAppStore } from '../stores/useAppStore';
import type { DefaultMediaPresentation } from '../types/liquidGlass';
import { SideHudPill } from '../components/dynamic-island/SideHudPill';
import { getIslandTheme } from '../components/dynamic-island/islandThemes';
import type { ActiveIslandHud } from '../components/dynamic-island/notch/useIslandHud';
import { hudVisibleMs } from '../components/dynamic-island/notch/islandHudQueue';
import { PlaybackQueuePanel } from '../components/queue/PlaybackQueuePanel';
import { IslandFeaturePreview } from '../components/studio/IslandFeaturePreview';
import {
  StudioAdvancedSection,
  StudioBadge,
  StudioButton,
  StudioPageHeader,
  StudioRow,
  StudioSection,
  StudioSelect,
  StudioToggle,
} from '../components/studio/StudioPrimitives';

const MEDIA_PRESENTATIONS: DefaultMediaPresentation[] = [
  'compact_pill',
  'compact_bar',
  'lyrics_card',
  'radial_studio',
  'vinyl_deck',
  'artwork_hero',
];

const SUPPORTED_APPS = [
  { name: 'Spotify', protocol: 'Windows GSMTC', classification: 'Music' },
  { name: 'Apple Music / iTunes', protocol: 'Windows GSMTC', classification: 'Music' },
  { name: 'Tidal / foobar2000 / MusicBee', protocol: 'Windows GSMTC', classification: 'Music' },
  { name: 'VLC / PotPlayer / mpv', protocol: 'Windows GSMTC', classification: 'Video' },
  { name: 'Chrome / Edge / Firefox / Brave / Arc', protocol: 'GSMTC + Browser Context', classification: 'Hybrid' },
];

/** Samples cycled by the "Preview" button (generic names; real toasts show the actual network / device). */
const STATUS_TOAST_SAMPLES: Array<Omit<ActiveIslandHud, 'seq'>> = [
  { kind: 'status', event: 'startup', value: 0, muted: false },
  { kind: 'status', event: 'wifi_connected', label: 'Home Wi-Fi', value: 0, muted: false },
  { kind: 'status', event: 'bluetooth_connected', label: 'Buds Pro', detail: 'audio', battery: 80, value: 0, muted: false },
  { kind: 'status', event: 'charging', value: 76, muted: false },
  { kind: 'status', event: 'battery_low', value: 14, muted: false },
  { kind: 'status', event: 'camera_in_use', label: 'Zoom', value: 0, muted: false },
  { kind: 'status', event: 'network_lost', label: 'Home Wi-Fi', value: 0, muted: false },
];

export function MediaPage() {
  const { t } = useI18n();
  const islandState = useAppStore((s) => s.islandState);
  const workspace = useAppStore((s) => s.workspace);
  const appearance = useAppStore((s) => s.appearance);
  const updateIslandConfig = useAppStore((s) => s.updateIslandConfig);
  const selectMediaSession = useAppStore((s) => s.selectMediaSession);
  const [hoveredPresentation, setHoveredPresentation] = useState<DefaultMediaPresentation | null>(
    null
  );
  const [hudVolume, setHudVolume] = useState(64);
  const [hudBrightness, setHudBrightness] = useState(80);
  const [previewHud, setPreviewHud] = useState<ActiveIslandHud | null>(null);
  const previewHudSeqRef = useRef(0);
  const previewHudTimerRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (previewHudTimerRef.current !== null) window.clearTimeout(previewHudTimerRef.current);
    },
    []
  );
  const triggerPreviewHud = (next: Omit<ActiveIslandHud, 'seq'>) => {
    previewHudSeqRef.current += 1;
    setPreviewHud({ ...next, seq: previewHudSeqRef.current });
    if (previewHudTimerRef.current !== null) window.clearTimeout(previewHudTimerRef.current);
    previewHudTimerRef.current = window.setTimeout(() => {
      previewHudTimerRef.current = null;
      setPreviewHud(null);
    }, hudVisibleMs(next) + 200);
  };
  const statusSampleRef = useRef(0);
  const previewNextStatusToast = () => {
    const sample = STATUS_TOAST_SAMPLES[statusSampleRef.current % STATUS_TOAST_SAMPLES.length];
    statusSampleRef.current += 1;
    triggerPreviewHud(sample);
  };
  const overrides = useMediaOverrideStore((s) => s.overrides);
  const setOverride = useMediaOverrideStore((s) => s.setOverride);
  const clearOverrides = useMediaOverrideStore((s) => s.clearOverrides);

  const fallbackMedia = islandState?.media ?? {
    has_session: false,
    is_playing: false,
    title: '',
    artist: '',
    album: '',
    progress_seconds: 0,
    duration_seconds: 0,
  };
  const { classification, overrideKey, currentOverride, setClassificationOverride } =
    useMediaClassification(fallbackMedia);

  if (!islandState) return null;

  const cfg = islandState.config;
  const media = islandState.media;
  const sessions = media.sessions ?? [];
  const overrideEntries = Object.entries(overrides);

  return (
    <div className="space-y-6">
      <StudioPageHeader
        title={t('studio:media.title')}
        description={t('studio:media.subtitle')}
      />

      {/* Live Media Presentation & System HUD Preview */}
      <StudioSection
        title={t('studio:media.previewTitle')}
        description={t('studio:media.previewDesc')}
      >
        <div className="space-y-4">
          <div
            className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6"
            onMouseLeave={() => setHoveredPresentation(null)}
          >
            {MEDIA_PRESENTATIONS.map((pres) => {
              const selected = (cfg.default_media_presentation ?? 'compact_pill') === pres;
              return (
                <button
                  key={pres}
                  type="button"
                  onMouseEnter={() => setHoveredPresentation(pres)}
                  onClick={() =>
                    void updateIslandConfig({
                      ...cfg,
                      default_media_presentation: pres,
                    })
                  }
                  className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-medium transition ${
                    selected
                      ? 'border-white bg-white text-[#090909]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-white'
                  }`}
                >
                  {t(`dynamic-island:behavior.presentations.${pres}`)}
                </button>
              );
            })}
          </div>

          <IslandFeaturePreview
            state={islandState}
            lighting={workspace?.lighting}
            accentHex={appearance?.accent_color ?? '#38BDF8'}
            darkMode={(appearance?.app_mode ?? 'dark') === 'dark'}
            mode="media"
            forceSampleMedia={classification.type !== 'music'}
            systemHudOverride={previewHud}
            configPatch={{
              default_media_presentation:
                hoveredPresentation ?? cfg.default_media_presentation ?? 'compact_pill',
            }}
            minHeightClassName="min-h-[340px]"
          />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] px-3 py-2.5">
            <div>
              <p className="text-[11px] font-medium text-[var(--text-primary)]">
                {t('studio:media.hudPreviewTitle')}
              </p>
              <p className="text-[10.5px] text-[var(--text-secondary)]">
                {t('studio:media.hudPreviewDesc')}
              </p>
            </div>
            <div
              className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 px-3 py-2"
              style={{ background: getIslandTheme(cfg.theme_id).previewBackdrop }}
            >
              <SideHudPill
                kind="volume"
                icon={<Volume2 className="h-3.5 w-3.5" />}
                value={hudVolume}
                label={t('dynamic-island:systemStatus.volume')}
                tintHex={appearance?.accent_color ?? '#38BDF8'}
                themeId={cfg.theme_id}
                isLightSurface={
                  getIslandTheme(cfg.theme_id).polarity === 'light' ||
                  ((appearance?.app_mode ?? 'dark') !== 'dark' &&
                    getIslandTheme(cfg.theme_id).polarity === 'auto')
                }
                onIconClick={() => triggerPreviewHud({ kind: 'volume', value: hudVolume, muted: hudVolume === 0 })}
                onChange={(v) => {
                  setHudVolume(v);
                  triggerPreviewHud({ kind: 'volume', value: v, muted: v === 0 });
                }}
              />
              <SideHudPill
                kind="brightness"
                icon={<Sun className="h-3.5 w-3.5" />}
                value={hudBrightness}
                label={t('dynamic-island:systemStatus.brightness')}
                tintHex={appearance?.accent_color ?? '#38BDF8'}
                themeId={cfg.theme_id}
                isLightSurface={
                  getIslandTheme(cfg.theme_id).polarity === 'light' ||
                  ((appearance?.app_mode ?? 'dark') !== 'dark' &&
                    getIslandTheme(cfg.theme_id).polarity === 'auto')
                }
                onIconClick={() => triggerPreviewHud({ kind: 'brightness', value: hudBrightness, muted: false })}
                onChange={(v) => {
                  setHudBrightness(v);
                  triggerPreviewHud({ kind: 'brightness', value: v, muted: false });
                }}
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] px-3 py-2.5">
            <div>
              <p className="text-[11px] font-medium text-[var(--text-primary)]">
                {t('dynamic-island:notch.alertsTitle')}
              </p>
              <p className="text-[10.5px] text-[var(--text-secondary)]">
                {t('dynamic-island:notch.alertsPreviewDesc')}
              </p>
            </div>
            <StudioButton size="sm" onClick={previewNextStatusToast}>
              <BellRing className="h-3.5 w-3.5" />
              {t('dynamic-island:notch.alertsPreview')}
            </StudioButton>
          </div>
        </div>
      </StudioSection>

      <div id="queue">
        <StudioSection
          title={t('media:queue.title')}
          description={t('media:queue.subtitle')}
        >
          <PlaybackQueuePanel
            density="studio"
            accentHex={appearance?.accent_color ?? '#38BDF8'}
          />
        </StudioSection>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Media Preferences */}
        <StudioSection
          title={t('studio:media.preferencesTitle')}
          description={t('studio:media.preferencesDesc')}
        >
          <div className="space-y-3">
            <StudioRow
              label={t('dynamic-island:behavior.defaultMediaPresentation')}
              control={
                <div className="w-44">
                  <StudioSelect
                    value={cfg.default_media_presentation ?? 'compact_pill'}
                    onChange={(e) =>
                      void updateIslandConfig({
                        ...cfg,
                        default_media_presentation: e.target
                          .value as DefaultMediaPresentation,
                      })
                    }
                  >
                    {MEDIA_PRESENTATIONS.map((pres) => (
                      <option key={pres} value={pres}>
                        {t(`dynamic-island:behavior.presentations.${pres}`)}
                      </option>
                    ))}
                  </StudioSelect>
                </div>
              }
            />
            <StudioToggle
              checked={cfg.auto_activity_switching !== false}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, auto_activity_switching: checked })
              }
              label={t('dynamic-island:behavior.autoActivitySwitching')}
              description={t('dynamic-island:behavior.autoActivitySwitchingDesc')}
            />
            <StudioToggle
              checked={cfg.system_hud_enabled}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, system_hud_enabled: checked })
              }
              label={t('dynamic-island:notch.hudTitle')}
              description={t('dynamic-island:notch.hudDesc')}
            />
            <StudioToggle
              checked={cfg.system_alerts_enabled !== false}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, system_alerts_enabled: checked })
              }
              label={t('dynamic-island:notch.alertsTitle')}
              description={t('dynamic-island:notch.alertsDesc')}
            />
            <StudioToggle
              checked={cfg.music_edge_glow_enabled !== false}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, music_edge_glow_enabled: checked })
              }
              label={t('dynamic-island:notch.musicGlow')}
              description={t('dynamic-island:notch.musicGlowDesc')}
            />
            <StudioToggle
              checked={cfg.hires_artwork_enabled !== false}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, hires_artwork_enabled: checked })
              }
              label={t('dynamic-island:notch.hiresArtwork')}
              description={t('dynamic-island:notch.hiresArtworkDesc')}
            />
          </div>
        </StudioSection>

        {/* Active Windows Media Sessions */}
        <StudioSection
          title={`${t('media:sessions')} (${sessions.length})`}
          description={t('studio:media.sessionsDesc')}
        >
          {sessions.length === 0 ? (
            <p className="text-xs text-[var(--text-muted)]">{t('media:noActiveMedia')}</p>
          ) : (
            <div className="space-y-2">
              {sessions.map((s) => {
                const selected = media.active_session_id === s.session_id;
                return (
                  <button
                    key={s.session_id}
                    type="button"
                    onClick={() => void selectMediaSession(s.session_id)}
                    className={`flex w-full items-center justify-between gap-3 rounded-lg border px-3 py-2 text-left text-xs transition ${
                      selected
                        ? 'border-white bg-[var(--surface-2)] text-white'
                        : 'border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-white'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-white">{s.title}</p>
                      <p className="truncate text-[11px] text-[var(--text-secondary)]">
                        {s.artist ? `${s.artist} · ` : ''}
                        {s.source_app_name}
                      </p>
                    </div>
                    <StudioBadge
                      active={s.is_playing}
                      label={s.playback_type_hint ?? 'unknown'}
                    />
                  </button>
                );
              })}
            </div>
          )}
        </StudioSection>
      </div>

      {/* Advanced Media Inspector, Manual Overrides & Player Matrix */}
      <StudioAdvancedSection
        title={t('studio:media.advancedTitle')}
        description={t('studio:media.advancedDesc')}
      >
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          {/* Live Source Detection & Classification */}
          <StudioSection
            title={t('studio:media.detectionTitle')}
            description={t('studio:media.detectionDesc')}
            right={
              <StudioBadge
                active={media.has_session}
                label={
                  media.has_session
                    ? t(`studio:media.types.${classification.type}`)
                    : t('media:noActiveMedia')
                }
              />
            }
          >
            <div className="space-y-3">
              <StudioRow
                label={t('studio:media.activeSource')}
                control={
                  <span className="max-w-[210px] truncate text-xs font-medium text-white">
                    {media.has_session
                      ? media.source_app_name || media.source_app_id || 'Windows Media'
                      : '—'}
                  </span>
                }
              />
              <StudioRow
                label={t('studio:media.trackTitle')}
                control={
                  <span className="max-w-[210px] truncate text-xs text-[var(--text-secondary)]">
                    {media.has_session ? media.title : t('media:noActiveMedia')}
                  </span>
                }
              />
              <StudioRow
                label={t('studio:media.browserIntegration')}
                description={
                  media.browser_context?.host
                    ? media.browser_context.host
                    : t('studio:media.browserHint')
                }
                control={
                  <StudioBadge
                    active={Boolean(media.browser_context)}
                    label={
                      media.browser_context
                        ? media.browser_context.adapter_hint || media.browser_context.host
                        : t('studio:media.smtcOnly')
                    }
                  />
                }
              />
              <StudioRow
                label={t('studio:media.overrideCurrent')}
                description={overrideKey}
                control={
                  <div className="w-36">
                    <StudioSelect
                      disabled={!media.has_session}
                      value={currentOverride ?? 'auto'}
                      onChange={(e) => {
                        const val = e.target.value;
                        setClassificationOverride(
                          val === 'auto' ? null : (val as MediaContentType)
                        );
                      }}
                    >
                      <option value="auto">{t('studio:media.autoClassify')}</option>
                      <option value="music">{t('studio:media.types.music')}</option>
                      <option value="video">{t('studio:media.types.video')}</option>
                      <option value="livestream">{t('studio:media.types.livestream')}</option>
                    </StudioSelect>
                  </div>
                }
              />
            </div>
          </StudioSection>

          <StudioSection
            title={t('studio:media.overridesTitle')}
            description={t('studio:media.overridesDesc')}
            right={
              overrideEntries.length > 0 ? (
                <StudioButton size="sm" variant="ghost" onClick={clearOverrides}>
                  {t('dynamic-island:notch.shelfClear')}
                </StudioButton>
              ) : null
            }
          >
            {overrideEntries.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                {t('studio:media.noOverrides')}
              </p>
            ) : (
              <div className="space-y-2">
                {overrideEntries.map(([key, value]) => (
                  <div
                    key={key}
                    className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] px-3 py-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-mono text-[11px] text-white">{key}</p>
                      <p className="text-[11px] text-[var(--text-secondary)]">
                        {t(`studio:media.types.${value}`)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOverride(key, null)}
                      aria-label={t('dynamic-island:notch.shelfRemove')}
                      className="rounded p-1 text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-white"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </StudioSection>
        </div>

        {/* Supported Applications & Browser Integration Table */}
        <StudioSection
          title={t('studio:media.supportedAppsTitle')}
          description={t('studio:media.supportedAppsDesc')}
        >
          <div className="divide-y divide-[var(--border-subtle)] text-xs">
            {SUPPORTED_APPS.map((app) => (
              <div
                key={app.name}
                className="flex flex-wrap items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
              >
                <span className="font-medium text-white">{app.name}</span>
                <div className="flex items-center gap-3 text-[11px] text-[var(--text-secondary)]">
                  <span>{app.protocol}</span>
                  <StudioBadge label={app.classification} />
                </div>
              </div>
            ))}
          </div>
        </StudioSection>
      </StudioAdvancedSection>
    </div>
  );
}
