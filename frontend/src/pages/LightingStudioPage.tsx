import { Suspense, lazy, useMemo, useState } from 'react';
import { Pause, Play, RotateCcw } from 'lucide-react';
import {
  type AmbientModePreset,
  type AmbientQualityProfile,
  useAmbientColor,
} from '../design-system/ambient-color';
import { resolveAdaptiveVisualizerPalette } from '../components/dynamic-island/visualizer/AdaptiveVisualizerColorEngine';
import { getIslandTheme, getThemeSolidHex, isDarkMatteTheme } from '../components/dynamic-island/islandThemes';
import {
  LIGHTING_PALETTES,
  QUALITY_PROFILES,
  recommendQualityProfile,
} from '../components/dynamic-island/visualizer/visualizer-presets';
import {
  StudioAdvancedSection,
  StudioBadge,
  StudioButton,
  StudioPageHeader,
  StudioRow,
  StudioSection,
  StudioSelect,
  StudioSlider,
  StudioToggle,
} from '../components/studio/StudioPrimitives';
import { IslandFeaturePreview } from '../components/studio/IslandFeaturePreview';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import type {
  AnimationQuality,
  LightingStudioConfig,
  VisualizerColorMode,
  VisualizerMode,
} from '../types/liquidGlass';

const AudioVisualizerCanvas = lazy(() =>
  import('../components/dynamic-island/visualizer/AudioVisualizerCanvas').then((m) => ({
    default: m.AudioVisualizerCanvas,
  }))
);

const COLOR_MODES: VisualizerColorMode[] = [
  'auto_adaptive',
  'ambient_match',
  'complementary',
  'high_contrast',
  'custom',
];

const VISUALIZER_MODES: VisualizerMode[] = [
  'silk_wave',
  'aurora',
  'duo',
  'orb',
  'wave',
  'spectrum',
  'particles',
];

const AMBIENT_MODES: AmbientModePreset[] = [
  'youtube-ambient',
  'apple-music-ambient',
  'liquid-glass-ambient',
  'minimal-ambient',
  'custom',
];

export function LightingStudioPage() {
  const { t, formatNumber } = useI18n();
  const workspace = useAppStore((s) => s.workspace);
  const islandState = useAppStore((s) => s.islandState);
  const appearance = useAppStore((s) => s.appearance);
  const updateLighting = useAppStore((s) => s.updateLighting);
  const updateIslandConfig = useAppStore((s) => s.updateIslandConfig);
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const aCfg = ambient.config;
  const recommendedQuality = recommendQualityProfile();
  const [previewPlaying, setPreviewPlaying] = useState(true);

  const lighting = workspace?.lighting;
  const cfg = islandState?.config;
  const activeTheme = getIslandTheme(cfg?.theme_id);
  const themeSolid = getThemeSolidHex(activeTheme);
  const visualizerEnabled = Boolean(cfg ? cfg.audio_visualization_enabled : true) && Boolean(lighting?.audio_reactivity_enabled ?? true);

  const adaptivePalette = useMemo(() => {
    if (!lighting) return undefined;
    const useSolid = Boolean(themeSolid && (activeTheme.surfaceStyle === 'matte' || !ambient.enabled));
    return resolveAdaptiveVisualizerPalette({
      config: lighting,
      ambientPalette: ambient.palette,
      ambientEnabled: ambient.enabled && !activeTheme.suppressAmbientWash,
      background: {
        baseBgHex: useSolid && themeSolid ? themeSolid : '#050505',
        gradientStops: useSolid
          ? []
          : [ambient.palette.primary, ambient.palette.secondary],
        isLightSurface: activeTheme.polarity === 'light',
      },
      themeProfile: activeTheme.visualizerStyle,
    });
  }, [lighting, ambient.palette, ambient.enabled, activeTheme, themeSolid]);

  if (!workspace || !lighting) return null;

  const updateCustom = (patch: Partial<LightingStudioConfig>) => {
    void updateLighting({ ...patch, preset: patch.preset ?? 'custom' });
  };

  const toggleVisualizer3D = (enabled: boolean) => {
    if (cfg) {
      void updateIslandConfig({ ...cfg, audio_visualization_enabled: enabled });
    }
    if (enabled && !lighting.audio_reactivity_enabled) {
      void updateLighting({ audio_reactivity_enabled: true });
    }
  };

  return (
    <div className="space-y-6">
      <StudioPageHeader
        title={t('studio:lighting.title')}
        description={t('studio:lighting.subtitle')}
        actions={
          <StudioButton size="sm" variant="secondary" onClick={ambient.resetConfig}>
            <RotateCcw className="h-3 w-3" />
            {t('lighting:resetAmbient')}
          </StudioButton>
        }
      />

      {/* Live Three.js Visualizer Canvas Stage */}
      <StudioSection
        title={t('studio:lighting.liveCanvasTitle')}
        description={t('studio:lighting.liveCanvasDesc')}
        right={
          <div className="flex items-center gap-2">
            <StudioBadge
              active={visualizerEnabled}
              label={
                !visualizerEnabled
                  ? t('common:actions.disabled')
                  : islandState?.media.is_playing
                  ? t('common:actions.live')
                  : t(`lighting:visualizerModes.${lighting.mode}`)
              }
            />
            {visualizerEnabled && (
              <StudioButton
                size="sm"
                variant="secondary"
                onClick={() => setPreviewPlaying((v) => !v)}
              >
                {previewPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                {previewPlaying ? t('media:controls.pause') : t('media:controls.play')}
              </StudioButton>
            )}
          </div>
        }
      >
        <div className="space-y-3">
          {visualizerEnabled ? (
            <div
              className="relative h-40 overflow-hidden rounded-xl border border-[var(--border-subtle)]"
              style={{ backgroundColor: themeSolid ?? '#050505' }}
            >
              <Suspense fallback={null}>
                <AudioVisualizerCanvas
                  config={lighting}
                  adaptivePalette={adaptivePalette}
                  isPlaying={previewPlaying || Boolean(islandState?.media.is_playing)}
                />
              </Suspense>
            </div>
          ) : (
            <div className="flex h-28 flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--app-bg)] px-4 text-center">
              <p className="max-w-lg text-xs text-[var(--text-secondary)]">
                {t('studio:lighting.visualizerOffNotice')}
              </p>
              <StudioButton size="sm" variant="secondary" onClick={() => toggleVisualizer3D(true)}>
                {t('studio:lighting.enableVisualizer3d')}
              </StudioButton>
            </div>
          )}
          {islandState && (
            <IslandFeaturePreview
              state={islandState}
              lighting={lighting}
              accentHex={appearance?.accent_color ?? '#38BDF8'}
              darkMode={(appearance?.app_mode ?? 'dark') === 'dark'}
              mode="compact"
              forceSampleMedia={previewPlaying}
              minHeightClassName="min-h-[120px]"
              toolbarLeft={
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  {t('studio:lighting.islandClipPreview')}
                </span>
              }
            />
          )}
        </div>
      </StudioSection>

      {/* Unified 3D Visualizer + Essential Ambient Color */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StudioSection
          title={t('lighting:presets.visualizerTitle')}
          description={t('studio:lighting.modesDesc')}
          right={
            isDarkMatteTheme(activeTheme.id) ? (
              <StudioBadge active={visualizerEnabled} label={activeTheme.visualizerStyle} />
            ) : undefined
          }
        >
          <div className="space-y-4">
            <StudioToggle
              checked={cfg ? cfg.audio_visualization_enabled : true}
              onChange={toggleVisualizer3D}
              label={t('studio:lighting.enableVisualizer3d')}
              description={t('studio:lighting.enableVisualizer3dDesc')}
            />

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              {VISUALIZER_MODES.map((modeId) => {
                const active = lighting.mode === modeId;
                return (
                  <button
                    key={modeId}
                    type="button"
                    disabled={!visualizerEnabled}
                    onClick={() => updateCustom({ mode: modeId })}
                    className={`rounded-lg border p-2.5 text-left transition disabled:cursor-not-allowed disabled:opacity-45 ${
                      active
                        ? 'border-white bg-[var(--surface-2)] text-white'
                        : 'border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-white'
                    }`}
                  >
                    <p className="text-xs font-semibold text-white">
                      {t(`lighting:visualizerModes.${modeId}`)}
                    </p>
                    <p className="mt-0.5 line-clamp-2 text-[10.5px] leading-snug text-[var(--text-secondary)]">
                      {t(`lighting:visualizerModeDescriptions.${modeId}`)}
                    </p>
                  </button>
                );
              })}
            </div>

            <StudioRow
              label={t('lighting:adaptiveColor.colorModeLabel')}
              control={
                <div className="w-44">
                  <StudioSelect
                    disabled={!visualizerEnabled}
                    value={lighting.color_mode ?? 'auto_adaptive'}
                    onChange={(e) =>
                      updateCustom({ color_mode: e.target.value as VisualizerColorMode })
                    }
                  >
                    {COLOR_MODES.map((cm) => (
                      <option key={cm} value={cm}>
                        {t(`lighting:adaptiveColor.colorModes.${cm}`)}
                      </option>
                    ))}
                  </StudioSelect>
                </div>
              }
            />
          </div>
        </StudioSection>

        <StudioSection
          title={t('lighting:studioTitle')}
          description={t('lighting:studioSubtitle', {
            duration: formatNumber(aCfg.transitionDurationMs),
          })}
        >
          <div className="space-y-4">
            <StudioToggle
              checked={aCfg.enabled}
              onChange={ambient.setEnabled}
              label={t('lighting:enableAmbient')}
              description={t('lighting:enableAmbientDesc')}
            />

            <div>
              <p className="mb-2 text-[11px] font-medium text-[var(--text-secondary)]">
                {t('lighting:ambientModeLabel')}
              </p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {AMBIENT_MODES.map((modeId) => {
                  const active = aCfg.preset === modeId;
                  return (
                    <button
                      key={modeId}
                      type="button"
                      onClick={() => ambient.setPreset(modeId)}
                      className={`rounded-lg border px-2.5 py-2 text-left text-[11px] font-medium transition ${
                        active
                          ? 'border-white bg-[var(--surface-2)] text-white'
                          : 'border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-white'
                      }`}
                    >
                      {t(`lighting:modes.${modeId}.label`)}
                    </button>
                  );
                })}
              </div>
            </div>

            <StudioSlider
              label={t('lighting:sliders.ambientIntensity')}
              valueLabel={`${Math.round(aCfg.ambientIntensity * 100)}%`}
              min={0}
              max={1}
              step={0.01}
              value={aCfg.ambientIntensity}
              onChange={(v) => ambient.updateConfig({ ambientIntensity: v })}
            />
          </div>
        </StudioSection>
      </div>

      {/* Advanced Settings for Creators */}
      <StudioAdvancedSection
        title={t('studio:lighting.advancedTitle')}
        description={t('studio:lighting.advancedDesc')}
      >
      {/* Audio-Reactive Engine & 3D Geometry */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StudioSection
          title={t('lighting:presets.wasapiTitle')}
          description={t('lighting:presets.enableReactivityDesc')}
        >
          <div className="space-y-4">
            <div>
              <StudioToggle
                checked={lighting.audio_reactivity_enabled}
                onChange={(checked) => updateCustom({ audio_reactivity_enabled: checked })}
                label={t('lighting:presets.enableReactivity')}
              />
              <StudioToggle
                checked={lighting.beat_detection_enabled !== false}
                onChange={(checked) => updateCustom({ beat_detection_enabled: checked })}
                label={t('lighting:audioDynamics.beatDetection')}
                description={t('lighting:audioDynamics.beatDetectionDesc')}
              />
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              {(
                [
                  ['audio_sensitivity', 'Audio', 0.3, 2.2, 0.05],
                  ['bass_sensitivity', 'Bass', 0.3, 2.4, 0.05],
                  ['mid_sensitivity', 'Mid', 0.3, 2.4, 0.05],
                  ['treble_sensitivity', 'Treble', 0.3, 2.4, 0.05],
                ] as const
              ).map(([key, label, min, max, step]) => (
                <StudioSlider
                  key={key}
                  label={label}
                  valueLabel={`${lighting[key].toFixed(2)}×`}
                  min={min}
                  max={max}
                  step={step}
                  value={lighting[key]}
                  onChange={(v) => updateCustom({ [key]: v })}
                />
              ))}

              {(
                [
                  ['beat_threshold', t('lighting:audioDynamics.beatThreshold'), 1.05, 2.5, 0.05, 1.35],
                  ['attack_speed', t('lighting:audioDynamics.attackSpeed'), 0.15, 0.95, 0.05, 0.55],
                  ['release_speed', t('lighting:audioDynamics.releaseSpeed'), 0.05, 0.65, 0.05, 0.22],
                  ['smoothing', t('lighting:audioDynamics.smoothing'), 0.0, 0.85, 0.05, 0.35],
                ] as const
              ).map(([key, label, min, max, step, fallback]) => (
                <StudioSlider
                  key={key}
                  label={label}
                  valueLabel={(lighting[key] ?? fallback).toFixed(2)}
                  min={min}
                  max={max}
                  step={step}
                  value={lighting[key] ?? fallback}
                  onChange={(v) => updateCustom({ [key]: v })}
                />
              ))}
            </div>
          </div>
        </StudioSection>

        <StudioSection
          title={t('lighting:presets.geometryTitle')}
          right={
            <StudioButton
              size="sm"
              variant="secondary"
              onClick={() => updateCustom({ quality: recommendedQuality })}
            >
              Auto: {QUALITY_PROFILES[recommendedQuality].label}
            </StudioButton>
          }
        >
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3.5">
              <StudioSlider
                label="3D Depth"
                valueLabel={`${Math.round(lighting.depth_3d * 100)}%`}
                min={0.1}
                max={1.0}
                step={0.05}
                value={lighting.depth_3d}
                onChange={(v) => updateCustom({ depth_3d: v })}
              />
              <StudioSlider
                label="Distortion"
                valueLabel={`${Math.round(lighting.distortion * 100)}%`}
                min={0.0}
                max={1.0}
                step={0.05}
                value={lighting.distortion}
                onChange={(v) => updateCustom({ distortion: v })}
              />
              <StudioSlider
                label="Glow"
                valueLabel={`${Math.round(lighting.glow_intensity * 100)}%`}
                min={0.1}
                max={1.0}
                step={0.05}
                value={lighting.glow_intensity}
                onChange={(v) => updateCustom({ glow_intensity: v })}
              />
              <StudioSlider
                label="Particles"
                valueLabel={`${Math.round(lighting.particle_density * 100)}%`}
                min={0.2}
                max={1.0}
                step={0.05}
                value={lighting.particle_density}
                onChange={(v) => updateCustom({ particle_density: v })}
              />
            </div>

            <div className="grid grid-cols-2 gap-3 border-t border-[var(--border-subtle)] pt-3">
              <div>
                <label className="mb-1.5 block text-[11px] text-[var(--text-secondary)]">
                  {t('settings:liquidGlass.qualityLabel')}
                </label>
                <StudioSelect
                  value={lighting.quality}
                  onChange={(e) =>
                    updateCustom({ quality: e.target.value as AnimationQuality })
                  }
                >
                  <option value="low">{t('lighting:quality.low')}</option>
                  <option value="balanced">{t('lighting:quality.balanced')}</option>
                  <option value="high">{t('lighting:quality.high')}</option>
                  <option value="ultra">{t('lighting:quality.ultra')}</option>
                </StudioSelect>
              </div>
              <div>
                <label className="mb-1.5 block text-[11px] text-[var(--text-secondary)]">
                  FPS
                </label>
                <StudioSelect
                  value={lighting.fps_limit}
                  onChange={(e) => updateCustom({ fps_limit: Number(e.target.value) })}
                >
                  <option value={30}>30 FPS</option>
                  <option value={60}>60 FPS</option>
                  <option value={120}>120 FPS</option>
                </StudioSelect>
              </div>
            </div>
          </div>
        </StudioSection>
      </div>

      {/* Advanced Ambient & Adaptive Color Fine-Tuning */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StudioSection
          title={t('lighting:renderQuality')}
          description={t('lighting:autoExtractDesc')}
        >
          <div className="space-y-4">
            <StudioToggle
              checked={aCfg.autoExtract}
              onChange={(checked) => ambient.updateConfig({ autoExtract: checked })}
              label={t('lighting:autoExtract')}
              description={t('lighting:autoExtractDesc')}
            />

            <div className="grid grid-cols-2 gap-3.5">
              <StudioSlider
                label={t('lighting:sliders.blurRadius')}
                valueLabel={`${Math.round(aCfg.blurPercentage)}%`}
                min={0}
                max={100}
                step={1}
                value={aCfg.blurPercentage}
                onChange={(v) => ambient.updateConfig({ blurPercentage: v })}
              />
              <StudioSlider
                label={t('lighting:sliders.gradientIntensity')}
                valueLabel={`${Math.round(aCfg.gradientIntensity * 100)}%`}
                min={0}
                max={1}
                step={0.01}
                value={aCfg.gradientIntensity}
                onChange={(v) => ambient.updateConfig({ gradientIntensity: v })}
              />
              <StudioSlider
                label={t('lighting:sliders.saturation')}
                valueLabel={`${Math.round(aCfg.saturation * 100)}%`}
                min={0.3}
                max={1.8}
                step={0.05}
                value={aCfg.saturation}
                onChange={(v) => ambient.updateConfig({ saturation: v })}
              />
              <StudioSlider
                label={t('lighting:sliders.transitionDuration')}
                valueLabel={`${aCfg.transitionDurationMs} ms`}
                min={200}
                max={2000}
                step={50}
                value={aCfg.transitionDurationMs}
                onChange={(v) => ambient.updateConfig({ transitionDurationMs: v })}
              />
              <StudioSlider
                label={t('lighting:sliders.audioReactiveIntensity')}
                valueLabel={`${Math.round(aCfg.audioReactiveIntensity * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={aCfg.audioReactiveIntensity}
                onChange={(v) => ambient.updateConfig({ audioReactiveIntensity: v })}
              />
            </div>

            <StudioRow
              label={t('lighting:renderQuality')}
              control={
                <div className="w-36">
                  <StudioSelect
                    value={aCfg.quality}
                    onChange={(e) =>
                      ambient.updateConfig({ quality: e.target.value as AmbientQualityProfile })
                    }
                  >
                    <option value="low">{t('lighting:quality.low')}</option>
                    <option value="balanced">{t('lighting:quality.balanced')}</option>
                    <option value="high">{t('lighting:quality.high')}</option>
                    <option value="ultra">{t('lighting:quality.ultra')}</option>
                  </StudioSelect>
                </div>
              }
            />
          </div>
        </StudioSection>

        <StudioSection title={t('lighting:adaptiveColor.title')}>
          <div className="space-y-4">
            <div>
              <StudioToggle
                checked={lighting.ambient_sync_enabled !== false}
                onChange={(checked) =>
                  // Ambient colours are ignored in 'custom' mode (set by presets and palettes),
                  // so turning sync back on also returns to the adaptive mode.
                  updateCustom(
                    checked && lighting.color_mode === 'custom'
                      ? { ambient_sync_enabled: true, color_mode: 'auto_adaptive' }
                      : { ambient_sync_enabled: checked }
                  )
                }
                label={t('lighting:adaptiveColor.syncAmbient')}
                description={t('lighting:adaptiveColor.syncAmbientDesc')}
              />
              <StudioToggle
                checked={lighting.adaptive_contrast_enabled !== false}
                onChange={(checked) => updateCustom({ adaptive_contrast_enabled: checked })}
                label={t('lighting:adaptiveColor.adaptiveContrast')}
                description={t('lighting:adaptiveColor.adaptiveContrastDesc')}
              />
              <StudioToggle
                checked={lighting.custom_contrast_protection !== false}
                onChange={(checked) => updateCustom({ custom_contrast_protection: checked })}
                label={t('lighting:adaptiveColor.customContrast')}
                description={t('lighting:adaptiveColor.customContrastDesc')}
              />
            </div>

            <StudioRow
              label={t('lighting:presets.paletteTitle')}
              control={
                <div className="w-44">
                  <StudioSelect
                    value={lighting.palette_id}
                    onChange={(e) => {
                      const pal = LIGHTING_PALETTES.find((p) => p.id === e.target.value);
                      if (!pal) return;
                      updateCustom({
                        palette_id: pal.id,
                        primary_color: pal.primary,
                        secondary_color: pal.secondary,
                        accent_color: pal.accent,
                        // Explicit palette beats album-art colours.
                        color_mode: 'custom',
                      });
                    }}
                  >
                    {LIGHTING_PALETTES.map((pal) => (
                      <option key={pal.id} value={pal.id}>
                        {pal.label}
                      </option>
                    ))}
                  </StudioSelect>
                </div>
              }
            />

            <div className="grid grid-cols-2 gap-3.5">
              <StudioSlider
                label={t('lighting:adaptiveColor.paletteIntensity')}
                valueLabel={`${Math.round((lighting.adaptive_palette_intensity ?? 0.85) * 100)}%`}
                min={0.1}
                max={1}
                step={0.05}
                value={lighting.adaptive_palette_intensity ?? 0.85}
                onChange={(v) => updateCustom({ adaptive_palette_intensity: v })}
              />
              <StudioSlider
                label={t('lighting:adaptiveColor.transitionMs')}
                valueLabel={`${lighting.color_transition_ms ?? 900} ms`}
                min={200}
                max={2000}
                step={50}
                value={lighting.color_transition_ms ?? 900}
                onChange={(v) => updateCustom({ color_transition_ms: v })}
              />
              <StudioSlider
                label={t('lighting:adaptiveColor.contrastStrength')}
                valueLabel={`${Math.round((lighting.contrast_strength ?? 0.78) * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={lighting.contrast_strength ?? 0.78}
                onChange={(v) => updateCustom({ contrast_strength: v })}
              />
              <StudioSlider
                label={t('lighting:adaptiveColor.highlightIntensity')}
                valueLabel={`${Math.round((lighting.highlight_intensity ?? 0.75) * 100)}%`}
                min={0}
                max={1}
                step={0.05}
                value={lighting.highlight_intensity ?? 0.75}
                onChange={(v) => updateCustom({ highlight_intensity: v })}
              />
            </div>

            <div className="grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] pt-3">
              {(
                [
                  ['primary_color', t('lighting:manualPrimary')],
                  ['secondary_color', t('lighting:manualSecondary')],
                  ['accent_color', t('lighting:manualAccent')],
                ] as const
              ).map(([key, label]) => (
                <label key={key} className="space-y-1">
                  <span className="block text-[10.5px] text-[var(--text-secondary)]">
                    {label}
                  </span>
                  <div className="flex items-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-2)] px-2 py-1">
                    <input
                      type="color"
                      value={lighting[key]}
                      onChange={(e) => updateCustom({ [key]: e.target.value })}
                      className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                    />
                    <span className="font-mono text-[10.5px] text-[var(--text-secondary)]">
                      {lighting[key]}
                    </span>
                  </div>
                </label>
              ))}
            </div>
          </div>
        </StudioSection>
      </div>
      </StudioAdvancedSection>
    </div>
  );
}
