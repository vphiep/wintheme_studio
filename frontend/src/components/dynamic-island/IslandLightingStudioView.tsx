import { ExternalLink, Sliders, Sparkles, Waves, X } from 'lucide-react';
import {
  type AmbientModePreset,
  useAmbientColor,
} from '../../design-system/ambient-color';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { useI18n } from '../../localization';
import type {
  AudioSpectrumFrame,
  LightingStudioConfig,
  VisualizerMode,
} from '../../types/liquidGlass';
import { GlassButton, GlassSlider } from '../glass';

interface IslandLightingStudioViewProps {
  lighting: LightingStudioConfig;
  spectrum?: AudioSpectrumFrame;
  isPlaying: boolean;
  onChangeLighting?: (patch: Partial<LightingStudioConfig>) => void;
  onToggleAudioReactivity?: (enabled: boolean) => void;
  onOpenFullStudio?: () => void;
  onClose: () => void;
  onActivity: () => void;
}

const VIZ_MODES: VisualizerMode[] = [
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
];

/**
 * In-Island LIGHTING_STUDIO activity view.
 * Leaves the central canvas open so the live Three.js WASAPI visualizer & Ambient Color glow
 * shine directly through while exposing instant presets & reactivity controls.
 */
export function IslandLightingStudioView({
  lighting,
  spectrum,
  isPlaying,
  onChangeLighting,
  onToggleAudioReactivity,
  onOpenFullStudio,
  onClose,
  onActivity,
}: IslandLightingStudioViewProps) {
  const { t } = useI18n();
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const aCfg = ambient.config;

  const bass = Math.min(1, spectrum?.bass ?? (isPlaying ? 0.25 : 0.05));
  const mid = Math.min(1, spectrum?.mid ?? (isPlaying ? 0.2 : 0.04));
  const treble = Math.min(1, spectrum?.treble ?? (isPlaying ? 0.16 : 0.03));

  return (
    <div
      className="flex h-full flex-col justify-between p-4"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Header */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <div
            className="flex h-7 w-7 items-center justify-center rounded-full bg-glass-subtle"
            style={{ boxShadow: `0 0 12px ${ambient.palette.primary}66` }}
          >
            <Sparkles className="h-3.5 w-3.5" style={{ color: ambient.palette.primary }} />
          </div>
          <div>
            <p style={TYPOGRAPHY_TOKENS['body-medium']} className="font-semibold leading-tight text-fg-primary">
              {t('lighting:presets.title')}
            </p>
            <div className="flex items-center gap-2 text-[10px] font-tabular text-fg-muted">
              <span>L {Math.round(bass * 100)}%</span>
              <span>M {Math.round(mid * 100)}%</span>
              <span>H {Math.round(treble * 100)}%</span>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onActivity();
              const next = !lighting.audio_reactivity_enabled;
              onToggleAudioReactivity?.(next);
            }}
            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[10px] font-medium transition ${
              lighting.audio_reactivity_enabled
                ? 'bg-glass-active text-fg-primary ring-1 ring-glass-border-strong'
                : 'bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
            }`}
          >
            <Waves className="h-3 w-3" />
            {lighting.audio_reactivity_enabled ? t('common:actions.live') : t('common:actions.disabled')}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label={t('common:actions.close')}
            className="rounded-full bg-glass-subtle p-1.5 text-fg-icon hover:bg-glass-hover hover:text-fg-primary"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Live 3D Visualizer Stage Presets */}
      <div className="relative z-10 space-y-2.5 py-1">
        <div>
          <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
            {t('lighting:presets.visualizerTitle')}
          </p>
          <div className="grid grid-cols-6 gap-1">
            {VIZ_MODES.map((m) => {
              const active = lighting.mode === m;
              return (
                <button
                  key={m}
                  type="button"
                  onClick={() => {
                    onActivity();
                    onChangeLighting?.({ mode: m });
                  }}
                  className={`truncate rounded-xl border px-1.5 py-1 text-[10px] font-medium capitalize transition ${
                    active
                      ? 'border-glass-border-strong bg-glass-active text-fg-primary shadow'
                      : 'border-glass-border bg-glass-track text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                  }`}
                >
                  {m}
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-4 gap-1">
          {AMBIENT_MODES.map((preset) => {
            const active = aCfg.preset === preset;
            return (
              <button
                key={preset}
                type="button"
                onClick={() => {
                  onActivity();
                  ambient.setPreset(preset);
                }}
                className={`truncate rounded-xl border px-2 py-1 text-[10px] font-medium transition ${
                  active
                    ? 'border-glass-border-strong bg-glass-active text-fg-primary shadow'
                    : 'border-glass-border bg-glass-track text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                }`}
              >
                {t(`lighting:modes.${preset}.short`)}
              </button>
            );
          })}
        </div>

        <GlassSlider
          label={t('lighting:sliders.ambientIntensity')}
          valueLabel={`${Math.round(aCfg.ambientIntensity * 100)}%`}
          min={0}
          max={1}
          step={0.01}
          value={aCfg.ambientIntensity}
          onChange={(v) => {
            onActivity();
            ambient.updateConfig({ ambientIntensity: v });
          }}
          accentHex={ambient.palette.primary}
        />
      </div>

      {/* Footer */}
      <div className="relative z-10 flex items-center justify-between pt-0.5">
        <span className="inline-flex items-center gap-1.5 text-[10px] opacity-75">
          <Sliders className="h-3 w-3" />
          {lighting.quality.toUpperCase()} · {lighting.fps_limit} FPS
        </span>

        {onOpenFullStudio && (
          <GlassButton
            size="sm"
            variant="primary"
            accentHex={ambient.palette.primary}
            onClick={() => {
              onClose();
              onOpenFullStudio();
            }}
          >
            <ExternalLink className="h-3 w-3" />
            {t('lighting:quickSettings.openFullStudio')}
          </GlassButton>
        )}
      </div>
    </div>
  );
}
