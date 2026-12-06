import { Cpu, Disc3, Palette, RotateCcw, Sliders, Sparkles, Waves } from 'lucide-react';
import {
  type AmbientModePreset,
  type AmbientQualityProfile,
  useAmbientColor,
} from '../../design-system/ambient-color';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { useI18n } from '../../localization';
import type {
  AnimationQuality,
  LightingPresetId,
  LightingStudioConfig,
  MediaSessionInfo,
  VisualizerColorMode,
  VisualizerMode,
} from '../../types/liquidGlass';

const COLOR_MODES: VisualizerColorMode[] = [
  'auto_adaptive',
  'ambient_match',
  'complementary',
  'high_contrast',
  'custom',
];
import { GlassButton, GlassSlider, GlassToggle } from '../glass';
import { SpringPanel } from '../motion/SpringPanel';
import { SpringToggle } from '../motion/SpringToggle';
import {
  LIGHTING_PALETTES,
  LIGHTING_PRESETS,
  QUALITY_PROFILES,
  recommendQualityProfile,
} from './visualizer/visualizer-presets';

interface LightingStudioPanelProps {
  lighting: LightingStudioConfig;
  accentHex: string;
  onChange: (next: LightingStudioConfig) => void;
  onSelectSampleMedia?: (media: MediaSessionInfo) => void;
}

const MODES: Array<{ id: VisualizerMode; label: string; desc: string }> = [
  { id: 'orb', label: 'Liquid Energy Orb', desc: '3D Fresnel energy sphere.' },
  { id: 'wave', label: 'Fluid Wave', desc: 'Layered translucent ribbons.' },
  { id: 'spectrum', label: '3D Audio Spectrum', desc: '24-band perspective bars.' },
  { id: 'particles', label: 'Particle Flow', desc: 'GPU particle currents.' },
  { id: 'aurora', label: 'Ambient Glow', desc: 'Artwork-tinted smoke rising from the bottom edge.' },
  { id: 'silk_wave', label: 'Silk Wave', desc: 'Iridescent frosted-glass silk ribbons gliding along the bottom rim.' },
  { id: 'duo', label: 'Duo Shapes', desc: 'Two beat-driven blobs; turns into a play glyph when paused.' },
];

const AMBIENT_MODE_IDS: AmbientModePreset[] = [
  'youtube-ambient',
  'apple-music-ambient',
  'liquid-glass-ambient',
  'minimal-ambient',
  'custom',
];

function makeSvgArtworkDataUrl(c1: string, c2: string, c3: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 96 96">
    <defs>
      <linearGradient id="g1" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="${c1}"/>
        <stop offset="55%" stop-color="${c2}"/>
        <stop offset="100%" stop-color="${c3}"/>
      </linearGradient>
    </defs>
    <rect width="96" height="96" rx="18" fill="url(#g1)"/>
    <circle cx="30" cy="30" r="24" fill="${c3}" fill-opacity="0.55"/>
    <circle cx="68" cy="68" r="26" fill="${c1}" fill-opacity="0.52"/>
  </svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export function LightingStudioPanel({
  lighting,
  accentHex,
  onChange,
  onSelectSampleMedia,
}: LightingStudioPanelProps) {
  const { t, formatNumber } = useI18n();
  const recommendedQuality = recommendQualityProfile();
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const aCfg = ambient.config;

  const sampleTracks = [
    {
      id: 'sunset',
      title: t('media:sampleTracks.sunsetTitle'),
      artist: t('media:sampleTracks.sunsetArtist'),
      album: 'Amber Sessions',
      artwork: makeSvgArtworkDataUrl('#F97316', '#EC4899', '#7C3AED'),
    },
    {
      id: 'emerald',
      title: t('media:sampleTracks.emeraldTitle'),
      artist: t('media:sampleTracks.emeraldArtist'),
      album: 'Oceanic State',
      artwork: makeSvgArtworkDataUrl('#10B981', '#0EA5E9', '#0F766E'),
    },
    {
      id: 'nebula',
      title: t('media:sampleTracks.nebulaTitle'),
      artist: t('media:sampleTracks.nebulaArtist'),
      album: 'Ultraviolet EP',
      artwork: makeSvgArtworkDataUrl('#6366F1', '#D946EF', '#38BDF8'),
    },
  ];

  const applyPreset = (id: Exclude<LightingPresetId, 'custom'>) => {
    const p = LIGHTING_PRESETS[id];
    onChange({
      ...lighting,
      ...p,
      preset: id,
    });
  };

  const updateCustom = (patch: Partial<LightingStudioConfig>) => {
    onChange({
      ...lighting,
      ...patch,
      preset: patch.preset ?? 'custom',
    });
  };

  return (
    <div className="space-y-5">
      {/* Dynamic Ambient Color Engine Controls */}
      <SpringPanel variant="regular" className="space-y-4 p-5" adaptiveTintHex={ambient.palette.primary}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Palette className="h-4 w-4 text-cyan-400" />
            <div>
              <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
                {t('lighting:studioTitle')}
              </h2>
              <p className="text-[11px] text-slate-400">
                {t('lighting:studioSubtitle', {
                  duration: formatNumber(aCfg.transitionDurationMs),
                })}
              </p>
            </div>
          </div>

          <GlassButton size="sm" variant="glass" onClick={ambient.resetConfig}>
            <RotateCcw className="h-3.5 w-3.5" />
            {t('lighting:resetAmbient')}
          </GlassButton>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <GlassToggle
            checked={aCfg.enabled}
            onChange={ambient.setEnabled}
            label={t('lighting:enableAmbient')}
            description={t('lighting:enableAmbientDesc')}
            accentHex={ambient.palette.primary}
          />
          <GlassToggle
            checked={aCfg.autoExtract}
            onChange={(checked) => ambient.updateConfig({ autoExtract: checked })}
            label={t('lighting:autoExtract')}
            description={t('lighting:autoExtractDesc')}
            accentHex={ambient.palette.accent}
          />
        </div>

        {/* Ambient Mode Presets */}
        <div>
          <p className="mb-2 text-[11px] font-medium text-slate-300">
            {t('lighting:ambientModeLabel')}
          </p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5">
            {AMBIENT_MODE_IDS.map((modeId) => {
              const active = aCfg.preset === modeId;
              return (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => ambient.setPreset(modeId)}
                  className={`rounded-2xl border p-3 text-left transition ${
                    active
                      ? 'border-cyan-400/65 bg-cyan-400/15 text-white'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  <p className="text-xs font-semibold">
                    {t(`lighting:modes.${modeId}.label`)}
                  </p>
                  <p className="mt-1 text-[10px] leading-snug opacity-75">
                    {t(`lighting:modes.${modeId}.desc`)}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Active Extracted Palette + Track Tester */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-6 space-y-3 rounded-2xl border border-white/10 bg-black/25 p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-white">
                {t('lighting:extractedSwatches')}
              </span>
              <div className="flex items-center gap-1">
                {[3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => ambient.updateConfig({ paletteSize: n })}
                    className={`rounded-lg px-2 py-0.5 text-[10px] font-medium transition ${
                      aCfg.paletteSize === n
                        ? 'bg-cyan-400/25 text-white border border-cyan-400/50'
                        : 'bg-white/5 text-slate-400 hover:text-white'
                    }`}
                  >
                    {t('lighting:colorCount', { count: n })}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {ambient.palette.swatches.map((hex, i) => (
                <div
                  key={`${hex}-${i}`}
                  className="flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-2.5 py-1"
                >
                  <span
                    className="h-3.5 w-3.5 rounded-full border border-white/40"
                    style={{ backgroundColor: hex }}
                  />
                  <span className="font-mono text-[10px] text-slate-200">{hex}</span>
                </div>
              ))}
            </div>

            <div className="grid grid-cols-3 gap-2 pt-1 text-xs">
              {(
                [
                  ['primary', t('lighting:manualPrimary')],
                  ['secondary', t('lighting:manualSecondary')],
                  ['accent', t('lighting:manualAccent')],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="space-y-1">
                  <span className="block text-[10px] text-slate-400">{label}</span>
                  <div className="flex items-center gap-1.5 rounded-xl border border-white/10 bg-black/30 px-2 py-1">
                    <input
                      type="color"
                      value={aCfg.manualColors[key]}
                      onChange={(e) =>
                        ambient.updateConfig({
                          autoExtract: false,
                          manualColors: {
                            ...aCfg.manualColors,
                            [key]: e.target.value,
                          },
                        })
                      }
                      className="h-4 w-5 cursor-pointer rounded bg-transparent"
                    />
                    <span className="font-mono text-[10px] text-slate-300">
                      {aCfg.manualColors[key]}
                    </span>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <div className="lg:col-span-6 space-y-3 rounded-2xl border border-white/10 bg-black/25 p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Disc3 className="h-3.5 w-3.5 text-cyan-400" />
                {t('media:sampleTracks.header')}
              </span>
              {onSelectSampleMedia && (
                <button
                  type="button"
                  onClick={() =>
                    onSelectSampleMedia({
                      has_session: false,
                      is_playing: false,
                      title: t('media:noActiveMedia'),
                      artist: t('media:windowsMediaSession'),
                      album: '',
                      progress_seconds: 0,
                      duration_seconds: 210,
                    })
                  }
                  className="rounded-lg border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-300 hover:bg-white/10"
                >
                  {t('media:sampleTracks.clearSession')}
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {sampleTracks.map((track) => (
                <button
                  key={track.id}
                  type="button"
                  onClick={() =>
                    onSelectSampleMedia?.({
                      has_session: true,
                      is_playing: true,
                      source_app_id: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify',
                      source_app_name: 'Spotify',
                      playback_type_hint: 'music',
                      can_seek: true,
                      title: track.title,
                      artist: track.artist,
                      album: track.album,
                      artwork_data_url: track.artwork,
                      progress_seconds: 48,
                      position_seconds: 48,
                      duration_seconds: 192,
                      duration_precise_seconds: 192,
                      playback_rate: 1.0,
                      timestamp_ms: performance.now(),
                    })
                  }
                  className="flex items-center gap-2.5 rounded-xl border border-white/10 bg-white/5 p-2 text-left transition hover:border-white/25 hover:bg-white/10"
                >
                  <img
                    src={track.artwork}
                    alt={track.title}
                    className="h-9 w-9 shrink-0 rounded-lg object-cover"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-[11px] font-semibold text-white">
                      {track.title}
                    </p>
                    <p className="truncate text-[10px] text-slate-400">{track.artist}</p>
                  </div>
                </button>
              ))}
            </div>

            {onSelectSampleMedia && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                <button
                  type="button"
                  onClick={() =>
                    onSelectSampleMedia({
                      has_session: true,
                      is_playing: true,
                      source_app_id: 'Chrome',
                      source_app_name: 'Google Chrome',
                      playback_type_hint: 'video',
                      can_seek: true,
                      title: 'Building Liquid Glass UI in 4K',
                      artist: 'Design Systems Channel',
                      album: '',
                      progress_seconds: 145,
                      position_seconds: 145,
                      duration_seconds: 840,
                      duration_precise_seconds: 840,
                      playback_rate: 1.0,
                      browser_context: {
                        source: 'browser',
                        host: 'www.youtube.com',
                        page_url: 'https://www.youtube.com/watch?v=demo',
                        title: 'Building Liquid Glass UI in 4K',
                        artist: 'Design Systems Channel',
                        has_video_element: true,
                        video_width: 1920,
                        video_height: 1080,
                        duration_seconds: 840,
                        duration_is_infinite: false,
                        seekable_start: 0,
                        seekable_end: 840,
                        current_time: 145,
                        paused: false,
                        is_live_explicit: false,
                        adapter_hint: 'youtube-watch',
                        updated_at_ms: performance.now(),
                      },
                    })
                  }
                  className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-slate-200 hover:bg-white/10"
                >
                  {t('media:sampleTracks.sampleVideo')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSelectSampleMedia({
                      has_session: true,
                      is_playing: true,
                      source_app_id: 'Chrome',
                      source_app_name: 'Google Chrome',
                      playback_type_hint: 'video',
                      can_seek: false,
                      title: 'Lofi Coding Radio — 24/7 Live',
                      artist: 'Twitch',
                      album: '',
                      progress_seconds: 0,
                      position_seconds: 0,
                      duration_seconds: 0,
                      duration_precise_seconds: 0,
                      playback_rate: 1.0,
                      browser_context: {
                        source: 'browser',
                        host: 'www.twitch.tv',
                        page_url: 'https://www.twitch.tv/demo',
                        title: 'Lofi Coding Radio — 24/7 Live',
                        artist: 'Twitch',
                        has_video_element: true,
                        video_width: 1920,
                        video_height: 1080,
                        duration_seconds: null,
                        duration_is_infinite: true,
                        paused: false,
                        is_live_explicit: true,
                        adapter_hint: 'twitch',
                        updated_at_ms: performance.now(),
                      },
                    })
                  }
                  className="rounded-lg border border-rose-400/25 bg-rose-500/10 px-2 py-1 text-[10px] text-rose-200 hover:bg-rose-500/20"
                >
                  {t('media:sampleTracks.sampleLive')}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onSelectSampleMedia({
                      has_session: true,
                      is_playing: true,
                      source_app_id: 'Chrome',
                      source_app_name: 'Google Chrome',
                      playback_type_hint: 'unknown',
                      can_seek: false,
                      title: 'Web Media Stream',
                      artist: '',
                      album: '',
                      progress_seconds: 0,
                      position_seconds: 0,
                      duration_seconds: 0,
                      duration_precise_seconds: 0,
                      playback_rate: 1.0,
                    })
                  }
                  className="rounded-lg border border-white/10 bg-white/5 px-2 py-1 text-[10px] text-slate-300 hover:bg-white/10"
                >
                  {t('media:sampleTracks.sampleUnknown')}
                </button>
              </div>
            )}

            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-slate-400">
                {t('lighting:renderQuality')}
              </span>
              <div className="flex gap-1">
                {(['low', 'balanced', 'high'] as AmbientQualityProfile[]).map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => ambient.updateConfig({ quality: q })}
                    className={`rounded-lg px-2.5 py-1 text-[10px] font-medium transition ${
                      aCfg.quality === q
                        ? 'bg-cyan-400/25 text-white border border-cyan-400/50'
                        : 'bg-white/5 text-slate-400 hover:text-white'
                    }`}
                  >
                    {t(`lighting:quality.${q}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Fine-Tuning Sliders */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <GlassSlider
            label={t('lighting:sliders.ambientIntensity')}
            valueLabel={`${Math.round(aCfg.ambientIntensity * 100)}%`}
            min={0}
            max={1}
            step={0.01}
            value={aCfg.ambientIntensity}
            onChange={(v) => ambient.updateConfig({ ambientIntensity: v })}
            accentHex={ambient.palette.primary}
          />
          <GlassSlider
            label={t('lighting:sliders.blurRadius')}
            valueLabel={`${Math.round(aCfg.blurPercentage)}%`}
            min={0}
            max={100}
            step={1}
            value={aCfg.blurPercentage}
            onChange={(v) => ambient.updateConfig({ blurPercentage: v })}
            accentHex={ambient.palette.primary}
          />
          <GlassSlider
            label={t('lighting:sliders.gradientIntensity')}
            valueLabel={`${Math.round(aCfg.gradientIntensity * 100)}%`}
            min={0}
            max={1}
            step={0.01}
            value={aCfg.gradientIntensity}
            onChange={(v) => ambient.updateConfig({ gradientIntensity: v })}
            accentHex={ambient.palette.primary}
          />
          <GlassSlider
            label={t('lighting:sliders.saturation')}
            valueLabel={`${Math.round(aCfg.saturation * 100)}%`}
            min={0.5}
            max={1.6}
            step={0.02}
            value={aCfg.saturation}
            onChange={(v) => ambient.updateConfig({ saturation: v })}
            accentHex={ambient.palette.primary}
          />
          <GlassSlider
            label={t('lighting:sliders.transitionDuration')}
            valueLabel={`${formatNumber(Math.round(aCfg.transitionDurationMs))} ms`}
            min={300}
            max={2500}
            step={50}
            value={aCfg.transitionDurationMs}
            onChange={(v) => ambient.updateConfig({ transitionDurationMs: v })}
            accentHex={ambient.palette.primary}
          />
          <GlassSlider
            label={t('lighting:sliders.audioReactiveIntensity')}
            valueLabel={`${Math.round(aCfg.audioReactiveIntensity * 100)}%`}
            min={0}
            max={1}
            step={0.01}
            value={aCfg.audioReactiveIntensity}
            onChange={(v) => ambient.updateConfig({ audioReactiveIntensity: v })}
            accentHex={ambient.palette.primary}
          />
        </div>
      </SpringPanel>

      {/* Presets */}
      <SpringPanel variant="regular" className="space-y-3 p-5" adaptiveTintHex={accentHex}>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-cyan-400" />
            <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
              {t('lighting:presets.title')}
            </h2>
          </div>
          <span style={TYPOGRAPHY_TOKENS.caption} className="uppercase text-cyan-300">
            {lighting.preset}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
          {(['liquid-energy', 'ocean-flow', 'aurora', 'minimal-glass'] as const).map((id) => {
            const meta = LIGHTING_PRESETS[id];
            const active = lighting.preset === id;
            return (
              <button
                key={id}
                onClick={() => applyPreset(id)}
                className={`rounded-2xl border p-3.5 text-left transition ${
                  active
                    ? 'border-cyan-400/60 bg-cyan-400/15 text-white'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                <p style={TYPOGRAPHY_TOKENS['body-medium']} className="font-semibold">
                  {meta.label}
                </p>
                <p style={TYPOGRAPHY_TOKENS.caption} className="mt-1 opacity-75">
                  {meta.description}
                </p>
              </button>
            );
          })}
        </div>
      </SpringPanel>

      {/* Visualizer Modes + Color Palette */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SpringPanel variant="thin" className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Waves className="h-4 w-4 text-cyan-400" />
            <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
              {t('lighting:presets.visualizerTitle')}
            </h2>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => updateCustom({ mode: m.id })}
                className={`rounded-xl border p-3 text-left transition ${
                  lighting.mode === m.id
                    ? 'border-cyan-400/60 bg-cyan-400/15 text-white'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                <p style={TYPOGRAPHY_TOKENS['body-medium']} className="font-semibold">
                  {m.label}
                </p>
                <p style={TYPOGRAPHY_TOKENS.caption} className="mt-0.5 opacity-75">
                  {m.desc}
                </p>
              </button>
            ))}
          </div>
        </SpringPanel>

        <SpringPanel variant="thin" className="space-y-4 p-5">
          <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
            {t('lighting:presets.paletteTitle')}
          </h2>

          <div className="flex flex-wrap gap-2">
            {LIGHTING_PALETTES.map((pal) => (
              <button
                key={pal.id}
                onClick={() =>
                  updateCustom({
                    palette_id: pal.id,
                    primary_color: pal.primary,
                    secondary_color: pal.secondary,
                    accent_color: pal.accent,
                  })
                }
                className={`flex items-center gap-2 rounded-xl border px-3 py-1.5 text-xs transition ${
                  lighting.palette_id === pal.id
                    ? 'border-cyan-400/60 bg-cyan-400/15 text-white'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                <span className="flex -space-x-1">
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: pal.primary }} />
                  <span className="h-3 w-3 rounded-full" style={{ backgroundColor: pal.secondary }} />
                </span>
                <span>{pal.label}</span>
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-3 text-xs">
            {(
              [
                ['primary_color', t('lighting:manualPrimary')],
                ['secondary_color', t('lighting:manualSecondary')],
                ['accent_color', t('lighting:manualAccent')],
              ] as const
            ).map(([key, label]) => (
              <label key={key} className="space-y-1">
                <span className="block text-[11px] text-slate-400">{label}</span>
                <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-black/30 px-2.5 py-1.5">
                  <input
                    type="color"
                    value={lighting[key]}
                    onChange={(e) => updateCustom({ [key]: e.target.value, palette_id: 'custom' })}
                    className="h-5 w-6 cursor-pointer rounded bg-transparent"
                  />
                  <span className="font-mono text-[11px] text-slate-200">{lighting[key]}</span>
                </div>
              </label>
            ))}
          </div>

          {/* Adaptive Color Synchronization & Contrast Controls */}
          <div className="space-y-3 border-t border-white/10 pt-3">
            <p className="text-[11px] font-medium text-slate-300">
              {t('lighting:adaptiveColor.colorModeLabel')}
            </p>
            <div className="flex flex-wrap gap-1.5">
              {COLOR_MODES.map((cm) => {
                const active = (lighting.color_mode ?? 'auto_adaptive') === cm;
                return (
                  <button
                    key={cm}
                    type="button"
                    onClick={() => updateCustom({ color_mode: cm })}
                    className={`rounded-xl border px-2.5 py-1 text-[11px] font-medium transition ${
                      active
                        ? 'border-cyan-400/60 bg-cyan-400/18 text-white'
                        : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                    }`}
                  >
                    {t(`lighting:adaptiveColor.colorModes.${cm}`)}
                  </button>
                );
              })}
            </div>

            <SpringToggle
              checked={lighting.ambient_sync_enabled !== false}
              onChange={(checked) => updateCustom({ ambient_sync_enabled: checked })}
              label={t('lighting:adaptiveColor.syncAmbient')}
              description={t('lighting:adaptiveColor.syncAmbientDesc')}
              accentHex={accentHex}
            />
            <SpringToggle
              checked={lighting.adaptive_contrast_enabled !== false}
              onChange={(checked) => updateCustom({ adaptive_contrast_enabled: checked })}
              label={t('lighting:adaptiveColor.adaptiveContrast')}
              description={t('lighting:adaptiveColor.adaptiveContrastDesc')}
              accentHex={accentHex}
            />
            <SpringToggle
              checked={lighting.custom_contrast_protection !== false}
              onChange={(checked) => updateCustom({ custom_contrast_protection: checked })}
              label={t('lighting:adaptiveColor.customContrast')}
              description={t('lighting:adaptiveColor.customContrastDesc')}
              accentHex={accentHex}
            />

            <div className="grid grid-cols-2 gap-2.5 font-tabular text-xs">
              <label className="space-y-1 rounded-xl border border-white/10 bg-black/25 p-2.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">{t('lighting:adaptiveColor.paletteIntensity')}</span>
                  <span className="text-cyan-300">
                    {Math.round((lighting.adaptive_palette_intensity ?? 0.85) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={lighting.adaptive_palette_intensity ?? 0.85}
                  onChange={(e) =>
                    updateCustom({ adaptive_palette_intensity: Number(e.target.value) })
                  }
                  className="w-full accent-cyan-400"
                />
              </label>

              <label className="space-y-1 rounded-xl border border-white/10 bg-black/25 p-2.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">{t('lighting:adaptiveColor.transitionMs')}</span>
                  <span className="text-cyan-300">{lighting.color_transition_ms ?? 900} ms</span>
                </div>
                <input
                  type="range"
                  min={200}
                  max={2000}
                  step={50}
                  value={lighting.color_transition_ms ?? 900}
                  onChange={(e) =>
                    updateCustom({ color_transition_ms: Number(e.target.value) })
                  }
                  className="w-full accent-cyan-400"
                />
              </label>

              <label className="space-y-1 rounded-xl border border-white/10 bg-black/25 p-2.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">{t('lighting:adaptiveColor.contrastStrength')}</span>
                  <span className="text-cyan-300">
                    {Math.round((lighting.contrast_strength ?? 0.78) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={lighting.contrast_strength ?? 0.78}
                  onChange={(e) => updateCustom({ contrast_strength: Number(e.target.value) })}
                  className="w-full accent-cyan-400"
                />
              </label>

              <label className="space-y-1 rounded-xl border border-white/10 bg-black/25 p-2.5">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">{t('lighting:adaptiveColor.highlightIntensity')}</span>
                  <span className="text-cyan-300">
                    {Math.round((lighting.highlight_intensity ?? 0.75) * 100)}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={1}
                  step={0.05}
                  value={lighting.highlight_intensity ?? 0.75}
                  onChange={(e) => updateCustom({ highlight_intensity: Number(e.target.value) })}
                  className="w-full accent-cyan-400"
                />
              </label>
            </div>
          </div>
        </SpringPanel>
      </div>

      {/* Audio Sensitivity & Shader Parameters */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <SpringPanel variant="thin" className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Sliders className="h-4 w-4 text-cyan-400" />
            <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
              {t('lighting:presets.wasapiTitle')}
            </h2>
          </div>

          <SpringToggle
            checked={lighting.audio_reactivity_enabled}
            onChange={(checked) => updateCustom({ audio_reactivity_enabled: checked })}
            label={t('lighting:presets.enableReactivity')}
            description={t('lighting:presets.enableReactivityDesc')}
            accentHex={accentHex}
          />

          <SpringToggle
            checked={lighting.beat_detection_enabled !== false}
            onChange={(checked) => updateCustom({ beat_detection_enabled: checked })}
            label={t('lighting:audioDynamics.beatDetection')}
            description={t('lighting:audioDynamics.beatDetectionDesc')}
            accentHex={accentHex}
          />

          <div className="grid grid-cols-2 gap-3 font-tabular text-xs">
            {(
              [
                ['audio_sensitivity', 'Audio', 0.3, 2.2, 0.05],
                ['bass_sensitivity', 'Bass', 0.3, 2.4, 0.05],
                ['mid_sensitivity', 'Mid', 0.3, 2.4, 0.05],
                ['treble_sensitivity', 'Treble', 0.3, 2.4, 0.05],
              ] as const
            ).map(([key, label, min, max, step]) => (
              <label key={key} className="space-y-1 rounded-xl border border-white/10 bg-black/25 p-3">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">{label}</span>
                  <span className="text-cyan-300">{lighting[key].toFixed(2)}×</span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={lighting[key]}
                  onChange={(e) => updateCustom({ [key]: Number(e.target.value) })}
                  className="w-full accent-cyan-400"
                />
              </label>
            ))}

            {(
              [
                ['beat_threshold', t('lighting:audioDynamics.beatThreshold'), 1.05, 2.5, 0.05, 1.35],
                ['attack_speed', t('lighting:audioDynamics.attackSpeed'), 0.15, 0.95, 0.05, 0.55],
                ['release_speed', t('lighting:audioDynamics.releaseSpeed'), 0.05, 0.65, 0.05, 0.22],
                ['smoothing', t('lighting:audioDynamics.smoothing'), 0.0, 0.85, 0.05, 0.35],
              ] as const
            ).map(([key, label, min, max, step, fallback]) => (
              <label key={key} className="space-y-1 rounded-xl border border-white/10 bg-black/25 p-3">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">{label}</span>
                  <span className="text-cyan-300">{(lighting[key] ?? fallback).toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={lighting[key] ?? fallback}
                  onChange={(e) => updateCustom({ [key]: Number(e.target.value) })}
                  className="w-full accent-cyan-400"
                />
              </label>
            ))}
          </div>
        </SpringPanel>

        <SpringPanel variant="thin" className="space-y-3 p-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Cpu className="h-4 w-4 text-cyan-400" />
              <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
                {t('lighting:presets.geometryTitle')}
              </h2>
            </div>
            <button
              onClick={() => updateCustom({ quality: recommendedQuality })}
              className="rounded-lg border border-cyan-400/35 bg-cyan-400/10 px-2.5 py-1 text-[11px] font-medium text-cyan-300 hover:bg-cyan-400/20"
            >
              Auto: {QUALITY_PROFILES[recommendedQuality].label}
            </button>
          </div>

          <div className="grid grid-cols-2 gap-3 font-tabular text-xs">
            {(
              [
                ['depth_3d', '3D Depth', 0.1, 1.0, 0.05],
                ['distortion', 'Distortion', 0.0, 1.0, 0.05],
                ['glow_intensity', 'Glow', 0.1, 1.0, 0.05],
                ['particle_density', 'Particles', 0.2, 1.0, 0.05],
              ] as const
            ).map(([key, label, min, max, step]) => (
              <label key={key} className="space-y-1 rounded-xl border border-white/10 bg-black/25 p-3">
                <div className="flex justify-between text-[11px]">
                  <span className="text-slate-300">{label}</span>
                  <span className="text-cyan-300">{Math.round(lighting[key] * 100)}%</span>
                </div>
                <input
                  type="range"
                  min={min}
                  max={max}
                  step={step}
                  value={lighting[key]}
                  onChange={(e) => updateCustom({ [key]: Number(e.target.value) })}
                  className="w-full accent-cyan-400"
                />
              </label>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <span className="mb-1 block text-[11px] text-slate-400">
                {t('settings:liquidGlass.qualityLabel')}
              </span>
              <select
                value={lighting.quality}
                onChange={(e) => updateCustom({ quality: e.target.value as AnimationQuality })}
                className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
              >
                <option value="low">{t('lighting:quality.low')}</option>
                <option value="balanced">{t('lighting:quality.balanced')}</option>
                <option value="high">{t('lighting:quality.high')}</option>
                <option value="ultra">{t('lighting:quality.ultra')}</option>
              </select>
            </div>

            <div>
              <span className="mb-1 block text-[11px] text-slate-400">FPS</span>
              <select
                value={lighting.fps_limit}
                onChange={(e) => updateCustom({ fps_limit: Number(e.target.value) })}
                className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
              >
                <option value={30}>30 FPS</option>
                <option value={60}>60 FPS</option>
                <option value={120}>120 FPS</option>
              </select>
            </div>
          </div>
        </SpringPanel>
      </div>
    </div>
  );
}
