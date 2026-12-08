import { Droplets } from 'lucide-react';
import { GlassButton, GlassPanel, GlassToggle } from '../glass';
import { useI18n } from '../../localization';
import {
  DEFAULT_ISLAND_GLASS_MATERIAL,
  normalizeIslandGlassSettings,
  type IslandGlassMaterialSettings,
} from '../../design-system/liquid-glass';
import type { DynamicIslandConfig } from '../../types/liquidGlass';

type NumericKey = Exclude<keyof IslandGlassMaterialSettings, 'adaptive_backdrop' | 'backdrop_lensing'>;

const SLIDERS: Array<{ key: NumericKey; label: string; min: number; max: number; step: number; unit?: string; pct?: boolean }> = [
  { key: 'thickness', label: 'thickness', min: 0, max: 1, step: 0.05, pct: true },
  { key: 'opacity', label: 'opacity', min: 0.05, max: 1, step: 0.02, pct: true },
  { key: 'blur', label: 'blur', min: 0, max: 40, step: 1, unit: 'px' },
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
    <GlassPanel variant="thin" className="space-y-4 p-5 lg:col-span-2">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Droplets className="h-4 w-4 text-sky-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">{t('dynamic-island:glassMaterial.title')}</h2>
            <p className="text-[11px] text-slate-400">{t('dynamic-island:glassMaterial.subtitle')}</p>
          </div>
        </div>
        <GlassButton size="sm" onClick={() => set({ ...DEFAULT_ISLAND_GLASS_MATERIAL })}>
          {t('dynamic-island:glassMaterial.reset')}
        </GlassButton>
      </div>
      <div className="grid gap-3 text-xs sm:grid-cols-2">
        {SLIDERS.map((s) => {
          const v = m[s.key];
          const shown = s.pct ? `${Math.round(v * 100)}%` : `${Math.round(v)}${s.unit ?? ''}`;
          return (
            <div key={s.key}>
              <label className="mb-1 block text-slate-400">
                {t(`dynamic-island:glassMaterial.${s.label}`)}: {shown}
              </label>
              <input
                type="range"
                min={s.min}
                max={s.max}
                step={s.step}
                value={v}
                onChange={(e) => set({ [s.key]: Number(e.target.value) } as Partial<IslandGlassMaterialSettings>)}
                className="w-full accent-sky-400"
              />
            </div>
          );
        })}
      </div>
      <GlassToggle
        checked={m.adaptive_backdrop}
        onChange={(checked) => set({ adaptive_backdrop: checked })}
        label={t('dynamic-island:glassMaterial.adaptive')}
        description={t('dynamic-island:glassMaterial.adaptiveDesc')}
      />
      <GlassToggle
        checked={m.backdrop_lensing}
        onChange={(checked) => set({ backdrop_lensing: checked })}
        label={t('dynamic-island:glassMaterial.lensing')}
        description={t('dynamic-island:glassMaterial.lensingDesc')}
      />
    </GlassPanel>
  );
}
