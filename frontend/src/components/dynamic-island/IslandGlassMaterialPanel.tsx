import { RotateCcw } from 'lucide-react';
import { useI18n } from '../../localization';
import {
  DEFAULT_ISLAND_GLASS_MATERIAL,
  normalizeIslandGlassSettings,
  type IslandGlassMaterialSettings,
} from '../../design-system/liquid-glass';
import type { DynamicIslandConfig } from '../../types/liquidGlass';
import {
  StudioButton,
  StudioSection,
  StudioSlider,
  StudioToggle,
} from '../studio/StudioPrimitives';

type NumericKey = Exclude<keyof IslandGlassMaterialSettings, 'adaptive_backdrop' | 'backdrop_lensing'>;

const SLIDERS: Array<{ key: NumericKey; label: string; min: number; max: number; step: number; unit?: string; pct?: boolean }> = [
  { key: 'thickness', label: 'thickness', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'opacity', label: 'opacity', min: 0.05, max: 1, step: 0.02, pct: true },
  { key: 'blur', label: 'blur', min: 0, max: 40, step: 1, unit: ' px' },
  { key: 'refraction', label: 'refraction', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'specular_intensity', label: 'specular', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'edge_lighting_intensity', label: 'edge', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'inner_shadow_intensity', label: 'innerShadow', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'dispersion', label: 'dispersion', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'depth', label: 'depth', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'ambient_tint', label: 'ambientTint', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'light_angle', label: 'lightAngle', min: -180, max: 180, step: 5, unit: '°' },
  { key: 'fluid_motion', label: 'fluidMotion', min: 0, max: 1, step: 0.05, pct: true },
];

/**
 * Shared LiquidGlassMaterial controls. Writes ONE `glass_material` object on the island config,
 * which both the Notch and Dynamic Island silhouettes consume — no per-mode duplicates.
 */
export function IslandGlassMaterialPanel({
  config,
  onChange,
}: {
  config: DynamicIslandConfig;
  onChange: (next: DynamicIslandConfig) => void;
}) {
  const { t } = useI18n();
  const m = normalizeIslandGlassSettings(config.glass_material);
  const set = (patch: Partial<IslandGlassMaterialSettings>) =>
    onChange({ ...config, glass_material: { ...m, ...patch } });

  return (
    <StudioSection
      title={t('dynamic-island:glassMaterial.title')}
      description={t('dynamic-island:glassMaterial.subtitle')}
      right={
        <StudioButton
          size="sm"
          variant="ghost"
          onClick={() => set({ ...DEFAULT_ISLAND_GLASS_MATERIAL })}
        >
          <RotateCcw className="h-3 w-3" />
          {t('dynamic-island:glassMaterial.reset')}
        </StudioButton>
      }
    >
      <div className="space-y-5">
        <div>
          <StudioToggle
            checked={m.backdrop_lensing}
            onChange={(checked) => set({ backdrop_lensing: checked })}
            label={t('dynamic-island:glassMaterial.lensing')}
            description={t('dynamic-island:glassMaterial.lensingDesc')}
          />
          <StudioToggle
            checked={m.adaptive_backdrop}
            onChange={(checked) => set({ adaptive_backdrop: checked })}
            label={t('dynamic-island:glassMaterial.adaptive')}
            description={t('dynamic-island:glassMaterial.adaptiveDesc')}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
          {SLIDERS.map((s) => {
            const v = m[s.key];
            return (
              <StudioSlider
                key={s.key}
                label={t(`dynamic-island:glassMaterial.${s.label}`)}
                valueLabel={s.pct ? `${Math.round(v * 100)}%` : `${Math.round(v)}${s.unit ?? ''}`}
                min={s.min}
                max={s.max}
                step={s.step}
                value={v}
                onChange={(next) =>
                  set({ [s.key]: next } as Partial<IslandGlassMaterialSettings>)
                }
              />
            );
          })}
        </div>
      </div>
    </StudioSection>
  );
}
