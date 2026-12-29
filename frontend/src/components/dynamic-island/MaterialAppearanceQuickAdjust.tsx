import { useState } from 'react';
import { ChevronDown, RotateCcw, SlidersHorizontal, Sparkles } from 'lucide-react';
import {
  blurAxisToOverlayBlurPx,
  blurIntensityToBlurAxis,
  DEFAULT_ISLAND_GLASS_MATERIAL,
  extractMaterialQuickAdjustFromTheme,
  MATERIAL_QUICK_ADJUST_PRESETS,
  matchMaterialPreset,
  normalizeIslandGlassSettings,
  useLiquidGlass,
  type IslandGlassMaterialSettings,
  type LiquidGlassThemeConfig,
} from '../../design-system/liquid-glass';
import { useI18n } from '../../localization';
import type { DynamicIslandConfig } from '../../types/liquidGlass';
import {
  StudioBadge,
  StudioButton,
  StudioSlider,
  StudioToggle,
} from '../studio/StudioPrimitives';
import {
  getProfileMaterialCapabilities,
  type MaterialQuickSliderKey,
} from './islandThemes';

/**
 * Resolves the effective opacity & blur values displayed in Material Quick Adjust so edits made in
 * either Appearance inline sliders or the shared 2D Material Pad / Glass Test Lab stay in sync.
 */
export function resolveMaterialQuickAdjustDisplay(
  material: IslandGlassMaterialSettings,
  glassTheme: Pick<LiquidGlassThemeConfig, 'clarity' | 'blurIntensity' | 'globalOverrides'>,
  supportsBlur: boolean
): IslandGlassMaterialSettings {
  if (!supportsBlur || glassTheme.clarity === null) {
    return material;
  }
  const effectiveOpacity =
    typeof glassTheme.globalOverrides.opacity === 'number'
      ? Math.min(1, Math.max(0.05, glassTheme.globalOverrides.opacity))
      : material.opacity;
  const blurAxis =
    typeof glassTheme.globalOverrides.blur === 'number'
      ? Math.min(1, Math.max(0, glassTheme.globalOverrides.blur / 48))
      : blurIntensityToBlurAxis(glassTheme.blurIntensity);
  return {
    ...material,
    opacity: effectiveOpacity,
    blur: blurAxisToOverlayBlurPx(blurAxis),
  };
}

interface SliderMeta {
  min: number;
  max: number;
  step: number;
  pct?: boolean;
  unit?: string;
  labelKey: string;
}

const SLIDER_META: Record<MaterialQuickSliderKey, SliderMeta> = {
  opacity: { min: 0.05, max: 1, step: 0.02, pct: true, labelKey: 'opacity' },
  blur: { min: 0, max: 40, step: 1, unit: ' px', labelKey: 'blur' },
  refraction: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'refraction' },
  specular_intensity: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'specular' },
  edge_lighting_intensity: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'edge' },
  inner_shadow_intensity: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'innerShadow' },
  dispersion: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'dispersion' },
  depth: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'depth' },
  ambient_tint: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'ambientTint' },
  thickness: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'thickness' },
  light_angle: { min: -180, max: 180, step: 5, unit: '°', labelKey: 'lightAngle' },
  fluid_motion: { min: 0, max: 1, step: 0.02, pct: true, labelKey: 'fluidMotion' },
};

interface MaterialAppearanceQuickAdjustProps {
  config: DynamicIslandConfig;
  onChange: (next: DynamicIslandConfig) => void;
  /** Opens the shared interactive 2D clarity/opacity/blur pad modal. */
  onOpenInteractivePad?: () => void;
}

/**
 * User-facing Material Appearance quick-adjust section embedded directly in the
 * Appearance → Dynamic Island → Surface Profile workflow. Filters parameters by the active
 * Surface Profile and uses progressive disclosure (Simple controls first, Advanced expandable),
 * writing directly to the authoritative `config.glass_material` state.
 */
export function MaterialAppearanceQuickAdjust({
  config,
  onChange,
  onOpenInteractivePad,
}: MaterialAppearanceQuickAdjustProps) {
  const { t } = useI18n();
  const {
    theme: glassTheme,
    setTheme: setGlassTheme,
    resetTheme: resetGlassTheme,
  } = useLiquidGlass();
  const [expanded, setExpanded] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const m = normalizeIslandGlassSettings(config.glass_material);
  const caps = getProfileMaterialCapabilities(config.theme_id);
  const displayMaterial = resolveMaterialQuickAdjustDisplay(m, glassTheme, caps.supportsBlur);

  const quickSummary = extractMaterialQuickAdjustFromTheme(glassTheme);
  const quickPresetId = matchMaterialPreset(quickSummary);
  const hasInlineCustomization = caps.simpleKeys.some(
    (k) => Math.abs(displayMaterial[k] - DEFAULT_ISLAND_GLASS_MATERIAL[k]) > 0.005
  );
  const quickPresetLabel =
    glassTheme.clarity !== null
      ? MATERIAL_QUICK_ADJUST_PRESETS.find((p) => p.id === quickPresetId)?.label ?? 'Custom'
      : hasInlineCustomization
      ? 'Custom'
      : 'Balanced';

  const setPatch = (patch: Partial<IslandGlassMaterialSettings>) => {
    // If the user drags inline opacity/blur sliders while a 2D Material Pad clarity override is
    // active, release the pad override so inline sliders remain the single live authority.
    if (
      glassTheme.clarity !== null &&
      (patch.opacity !== undefined || patch.blur !== undefined)
    ) {
      setGlassTheme({
        clarity: null,
        globalOverrides: {
          ...glassTheme.globalOverrides,
          opacity: undefined,
          blur: undefined,
        },
      });
    }
    onChange({ ...config, glass_material: { ...displayMaterial, ...patch } });
  };

  const handleResetAll = () => {
    resetGlassTheme();
    onChange({ ...config, glass_material: { ...DEFAULT_ISLAND_GLASS_MATERIAL } });
  };

  const renderSlider = (key: MaterialQuickSliderKey) => {
    const meta = SLIDER_META[key];
    const value = displayMaterial[key];
    return (
      <StudioSlider
        key={key}
        label={t(`dynamic-island:glassMaterial.${meta.labelKey}`)}
        valueLabel={meta.pct ? `${Math.round(value * 100)}%` : `${Math.round(value)}${meta.unit ?? ''}`}
        min={meta.min}
        max={meta.max}
        step={meta.step}
        value={value}
        onChange={(next) => setPatch({ [key]: next } as Partial<IslandGlassMaterialSettings>)}
      />
    );
  };

  return (
    <div
      data-testid="material-appearance-section"
      className="rounded-xl border border-[var(--border-subtle)] bg-[var(--app-bg)]/85 p-3.5 transition"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <Sparkles className="h-3.5 w-3.5 text-sky-400" />
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              Material Appearance
            </span>
            <StudioBadge active label={quickPresetLabel} />
          </div>
          <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
            Fine-tune how your Island material looks.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {onOpenInteractivePad && (
            <StudioButton
              size="sm"
              variant="ghost"
              data-testid="open-material-quick-adjust"
              onClick={onOpenInteractivePad}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              2D Material Pad
            </StudioButton>
          )}
          <StudioButton
            size="sm"
            variant={expanded ? 'secondary' : 'primary'}
            data-testid="adjust-material-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            {expanded ? 'Done Adjusting' : 'Adjust Material'}
          </StudioButton>
        </div>
      </div>

      {expanded && (
        <div
          data-testid="material-appearance-controls"
          className="mt-3.5 space-y-3.5 border-t border-[var(--border-subtle)] pt-3.5"
        >
          {!caps.supportsRefraction && (
            <p className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)]/60 px-2.5 py-1.5 text-[11px] text-[var(--text-secondary)]">
              Solid Matte profiles highlight surface edges and depth without glass refraction or blur.
            </p>
          )}

          {/* Simple user-facing sliders curated for the active Surface Profile */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {caps.simpleKeys.map(renderSlider)}
          </div>

          {/* Progressive disclosure for technical optical parameters */}
          <div className="border-t border-[var(--border-subtle)] pt-2.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                data-testid="material-advanced-toggle"
                aria-expanded={advancedOpen}
                onClick={() => setAdvancedOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-secondary)] transition hover:text-[var(--text-primary)]"
              >
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
                />
                <span>{advancedOpen ? 'Hide Advanced Tuning' : 'Advanced Material Tuning'}</span>
              </button>

              <StudioButton
                size="sm"
                variant="ghost"
                data-testid="material-appearance-reset"
                onClick={handleResetAll}
              >
                <RotateCcw className="h-3 w-3" />
                {t('dynamic-island:glassMaterial.reset')}
              </StudioButton>
            </div>

            {advancedOpen && (
              <div
                data-testid="material-appearance-advanced"
                className="mt-3 space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)]/45 p-3"
              >
                {caps.supportsBlur && (
                  <div className="space-y-1">
                    <StudioToggle
                      checked={m.backdrop_lensing}
                      onChange={(checked) => setPatch({ backdrop_lensing: checked })}
                      label={t('dynamic-island:glassMaterial.lensing')}
                      description={t('dynamic-island:glassMaterial.lensingDesc')}
                    />
                    <StudioToggle
                      checked={m.adaptive_backdrop}
                      onChange={(checked) => setPatch({ adaptive_backdrop: checked })}
                      label={t('dynamic-island:glassMaterial.adaptive')}
                      description={t('dynamic-island:glassMaterial.adaptiveDesc')}
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {caps.advancedKeys.map(renderSlider)}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
