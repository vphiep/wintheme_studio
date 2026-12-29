import { useState } from 'react';
import { Layers, RotateCcw, Sun, Volume2, Waves } from 'lucide-react';
import { useLiquidGlass } from '../design-system/liquid-glass';
import { LiquidGlassMaterialQuickAdjust } from '../components/glass';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import type {
  CosmicFluidAnimationMode,
  DynamicIslandMode,
  GlassMaterialVariant,
  IslandAppearanceMode,
  IslandThemeId,
} from '../types/liquidGlass';
import { normalizeCosmicAnimationMode } from '../components/dynamic-island/artwork/cosmicFluidModel';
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
import { IslandThemePicker } from '../components/dynamic-island/IslandThemePicker';
import { getIslandTheme, isDarkMatteTheme } from '../components/dynamic-island/islandThemes';
import { MaterialAppearanceQuickAdjust } from '../components/dynamic-island/MaterialAppearanceQuickAdjust';
import { EntranceAnimationPanel } from '../components/dynamic-island/EntranceAnimationPanel';
import {
  DEFAULT_QUICK_ACTIVE_COLOR,
  QUICK_ACTIVE_COLOR_PRESETS,
  getQuickActiveTone,
  normalizeQuickActiveColor,
} from '../components/dynamic-island/notch/quickColor';

const APPEARANCE_MODES: IslandAppearanceMode[] = ['notch', 'dynamic_island', 'adaptive'];
const MATERIAL_VARIANTS: Array<{ value: GlassMaterialVariant; label: string }> = [
  { value: 'clear', label: 'Clear Glass' },
  { value: 'regular', label: 'Regular Glass' },
  { value: 'frosted', label: 'Frosted Glass' },
  { value: 'tinted', label: 'Tinted Glass' },
  { value: 'thin', label: 'Thin Glass' },
  { value: 'ultra-thin', label: 'Ultra Thin Glass' },
  { value: 'thick', label: 'Thick Glass' },
  { value: 'dark', label: 'Dark Glass' },
  { value: 'light', label: 'Light Glass' },
];

function AdvancedLiquidGlassQualitySection() {
  const { t } = useI18n();
  const { theme: glassTheme, setTheme: setGlassTheme, resetTheme: resetGlassTheme } = useLiquidGlass();

  return (
    <StudioSection
      title={t('settings:liquidGlass.qualityLabel')}
      right={
        <StudioButton size="sm" variant="ghost" onClick={resetGlassTheme}>
          <RotateCcw className="h-3 w-3" />
          {t('common:actions.reset')}
        </StudioButton>
      }
    >
      <div className="space-y-4">
        <StudioRow
          label={t('settings:liquidGlass.qualityLabel')}
          control={
            <div className="w-44">
              <StudioSelect
                value={glassTheme.performanceQuality}
                onChange={(e) =>
                  setGlassTheme({
                    performanceQuality: e.target.value as typeof glassTheme.performanceQuality,
                  })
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

        <StudioRow
          label="Global Material Family"
          description="Controls the shared material family across subscribed glass surfaces."
          control={
            <div className="w-44">
              <StudioSelect
                value={glassTheme.materialFamily}
                onChange={(e) =>
                  setGlassTheme({
                    materialFamily: e.target.value as typeof glassTheme.materialFamily,
                  })
                }
              >
                <option value="auto">Auto (By Surface Role)</option>
                <option value="clear">Clear Glass</option>
                <option value="regular">Regular Glass</option>
                <option value="frosted">Frosted Glass</option>
                <option value="tinted">Tinted Glass</option>
              </StudioSelect>
            </div>
          }
        />

        <StudioRow
          label="Glass Tint"
          description="Shared tint color propagated across glass surfaces."
          control={
            <div className="flex items-center gap-2">
              <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--surface-2)] px-2 py-1">
                <input
                  type="color"
                  value={glassTheme.glassTint}
                  onChange={(e) => setGlassTheme({ glassTint: e.target.value.toUpperCase() })}
                  aria-label="Global glass tint"
                  className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                />
                <span className="font-mono text-[10.5px] text-[var(--text-secondary)]">
                  {glassTheme.glassTint}
                </span>
              </label>
              {glassTheme.glassTint.toUpperCase() !== '#FFFFFF' && (
                <StudioButton
                  size="sm"
                  variant="ghost"
                  onClick={() => setGlassTheme({ glassTint: '#FFFFFF' })}
                  title="Reset neutral tint"
                >
                  <RotateCcw className="h-3 w-3" />
                </StudioButton>
              )}
            </div>
          }
        />

        <StudioToggle
          checked={glassTheme.transparency}
          onChange={(checked) => setGlassTheme({ transparency: checked })}
          label="Transparency"
          description="Disable for near-opaque surfaces while preserving adaptive typography."
        />

        <StudioSlider
          label={t('settings:liquidGlass.opacity')}
          valueLabel={`${Math.round(glassTheme.materialIntensity * 100)}%`}
          min={0.15}
          max={2.5}
          step={0.05}
          value={glassTheme.materialIntensity}
          onChange={(v) => setGlassTheme({ materialIntensity: v })}
        />

        <StudioSlider
          label="Blur & Diffusion Intensity"
          valueLabel={`${Math.round(glassTheme.blurIntensity * 100)}%`}
          min={0}
          max={2.0}
          step={0.05}
          value={glassTheme.blurIntensity}
          onChange={(v) => setGlassTheme({ blurIntensity: v })}
        />

        <StudioSlider
          label="Specular Intensity"
          valueLabel={`${Math.round(glassTheme.specularIntensity * 100)}%`}
          min={0}
          max={1.5}
          step={0.05}
          value={glassTheme.specularIntensity}
          onChange={(v) => setGlassTheme({ specularIntensity: v })}
        />

        <StudioSlider
          label="Optical Depth"
          valueLabel={`${Math.round(glassTheme.depthIntensity * 100)}%`}
          min={0}
          max={1.5}
          step={0.05}
          value={glassTheme.depthIntensity}
          onChange={(v) => setGlassTheme({ depthIntensity: v })}
        />
      </div>
    </StudioSection>
  );
}

export function AppearancePage() {
  const { t } = useI18n();
  const islandState = useAppStore((s) => s.islandState);
  const workspace = useAppStore((s) => s.workspace);
  const appearance = useAppStore((s) => s.appearance);
  const updateIslandConfig = useAppStore((s) => s.updateIslandConfig);
  const setThemeMode = useAppStore((s) => s.setThemeMode);
  const [hoveredThemeId, setHoveredThemeId] = useState<IslandThemeId | null>(null);
  const [previewMode, setPreviewMode] = useState<DynamicIslandMode>('media');
  const [showPreviewControls, setShowPreviewControls] = useState(true);
  const [previewHudKind, setPreviewHudKind] = useState<'volume' | 'brightness' | null>(null);
  const [materialQuickAdjustOpen, setMaterialQuickAdjustOpen] = useState(false);

  if (!islandState) return null;
  const cfg = islandState.config;
  const darkMode = (appearance?.app_mode ?? 'dark') === 'dark';
  const activeTheme = getIslandTheme(hoveredThemeId ?? cfg.theme_id ?? 'liquid-glass');
  const darkThemeSelected = isDarkMatteTheme(activeTheme.id);
  const cosmicFluidSelected = (cfg.theme_id ?? 'liquid-glass') === 'cosmic-fluid';
  const cosmicAnimationMode: CosmicFluidAnimationMode = normalizeCosmicAnimationMode(
    cfg.cosmic_animation_mode
  );

  const resetDimensions = () => {
    void updateIslandConfig({
      ...cfg,
      idle_width: 264,
      idle_height: 40,
      expanded_width: 476,
      expanded_height: 316,
      corner_radius: 26,
      top_offset_px: 12,
      animation_speed: 1.0,
    });
  };

  return (
    <div className="space-y-6">
      <StudioPageHeader
        title={t('studio:appearance.title')}
        description={t('studio:appearance.subtitle')}
      />

      {/* Whole-Island Theme Selector (Glass, Frosted, Solid Pitch-Black Notch) */}
      <StudioSection
        title={t('dynamic-island:themes.title')}
        description={t('dynamic-island:themes.subtitle')}
      >
        <div className="space-y-4">
          <IslandThemePicker
            value={cfg.theme_id ?? 'liquid-glass'}
            appearanceMode={cfg.appearance_mode}
            onHoverTheme={setHoveredThemeId}
            onChange={(themeId) =>
              void updateIslandConfig({
                ...cfg,
                theme_id: themeId,
              })
            }
          />

          {/* Cosmic Fluid Animation Mode selector (preserves Liquid Glass material & defaults to 2.5D Parallax) */}
          {cosmicFluidSelected && (
            <div
              data-testid="cosmic-animation-mode-section"
              className="rounded-xl border border-[var(--border-subtle)] bg-[var(--app-bg)]/85 p-3.5 transition"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Waves className="h-3.5 w-3.5 text-amber-400" />
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {t('dynamic-island:themes.cosmicAnimation.title')}
                    </span>
                    <StudioBadge
                      active
                      label={
                        cosmicAnimationMode === '3d-fluid'
                          ? t('dynamic-island:themes.cosmicAnimation.mode3dLabel')
                          : t('dynamic-island:themes.cosmicAnimation.mode25dLabel')
                      }
                    />
                  </div>
                  <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
                    {cosmicAnimationMode === '3d-fluid'
                      ? t('dynamic-island:themes.cosmicAnimation.mode3dDesc')
                      : t('dynamic-island:themes.cosmicAnimation.mode25dDesc')}
                  </p>
                </div>

                <div
                  role="radiogroup"
                  aria-label={t('dynamic-island:themes.cosmicAnimation.title')}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] p-1"
                >
                  {(
                    [
                      {
                        id: '2.5d' as const,
                        label: t('dynamic-island:themes.cosmicAnimation.mode25dLabel'),
                        Icon: Layers,
                      },
                      {
                        id: '3d-fluid' as const,
                        label: t('dynamic-island:themes.cosmicAnimation.mode3dLabel'),
                        Icon: Waves,
                      },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const selected = cosmicAnimationMode === id;
                    return (
                      <button
                        key={id}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        data-cosmic-mode-option={id}
                        onClick={() => {
                          if (selected) return;
                          void updateIslandConfig({
                            ...cfg,
                            cosmic_animation_mode: id,
                          });
                        }}
                        className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition ${
                          selected
                            ? 'bg-[var(--text-primary)] text-[var(--app-bg)] shadow-sm'
                            : 'text-[var(--text-secondary)] hover:bg-[var(--surface-2)] hover:text-[var(--text-primary)]'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5" />
                        <span>{label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* User-facing Material Appearance quick adjust directly under Surface Profile */}
          <MaterialAppearanceQuickAdjust
            config={cfg}
            onChange={(next) => void updateIslandConfig(next)}
            onOpenInteractivePad={() => setMaterialQuickAdjustOpen(true)}
          />

          {darkThemeSelected && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] px-3.5 py-2.5">
              <div className="min-w-0 flex-1 space-y-0.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-medium text-[var(--text-primary)]">
                    {t('studio:appearance.darkThemeVisualizerTitle')}
                  </span>
                  <StudioBadge
                    active={cfg.audio_visualization_enabled}
                    label={activeTheme.visualizerStyle}
                  />
                </div>
                <p className="text-[11px] leading-snug text-[var(--text-secondary)]">
                  {t('studio:appearance.darkThemeVisualizerDesc')}
                </p>
              </div>
              <div className="shrink-0">
                <StudioToggle
                  checked={cfg.audio_visualization_enabled}
                  onChange={(checked) =>
                    void updateIslandConfig({ ...cfg, audio_visualization_enabled: checked })
                  }
                  label={t('studio:lighting.enableVisualizer3d')}
                />
              </div>
            </div>
          )}
        </div>
      </StudioSection>

      {/* Live Theme & Surface Preview Stage */}
      <StudioSection
        title={t('studio:appearance.livePreviewTitle')}
        description={t('studio:appearance.livePreviewDesc')}
      >
        <IslandFeaturePreview
          state={islandState}
          lighting={workspace?.lighting}
          accentHex={appearance?.accent_color}
          darkMode={darkMode}
          mode={previewMode}
          notificationOverride={
            previewMode === 'notification'
              ? {
                  id: 'preview-surface-notif',
                  title: 'Theme Snapshot Saved',
                  body: 'Opaline Milk & adaptive controls synced cleanly.',
                }
              : null
          }
          showControlsPreview={showPreviewControls}
          systemHudOverride={
            previewHudKind === 'volume'
              ? { kind: 'volume', value: 72, muted: false, seq: 1 }
              : previewHudKind === 'brightness'
              ? { kind: 'brightness', value: 80, muted: false, seq: 2 }
              : null
          }
          configPatch={{ theme_id: hoveredThemeId ?? cfg.theme_id ?? 'liquid-glass' }}
          minHeightClassName={previewMode === 'expanded' || previewMode === 'media' ? 'min-h-[340px]' : 'min-h-[210px]'}
          toolbarLeft={
            <div className="flex flex-wrap items-center gap-1">
              {(['compact', 'media', 'expanded', 'notification'] as const).map((modeId) => (
                <button
                  key={modeId}
                  type="button"
                  onClick={() => setPreviewMode(modeId)}
                  className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                    previewMode === modeId
                      ? 'border-white bg-white text-[#090909]'
                      : 'border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  {t(`dynamic-island:modes.${modeId}`)}
                </button>
              ))}
              <button
                type="button"
                data-testid="toggle-preview-controls"
                aria-pressed={showPreviewControls}
                onClick={() => setShowPreviewControls((v) => !v)}
                className={`ml-1 rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                  showPreviewControls
                    ? 'border-white/70 bg-white/15 text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                {t('dynamic-island:smart.recenter')} &amp; HUD
              </button>
              <button
                type="button"
                data-testid="preview-hud-volume"
                aria-pressed={previewHudKind === 'volume'}
                onClick={() => setPreviewHudKind((k) => (k === 'volume' ? null : 'volume'))}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  previewHudKind === 'volume'
                    ? 'border-white/70 bg-white/15 text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                <Volume2 className="h-3 w-3" />
                {t('dynamic-island:notch.volume')}
              </button>
              <button
                type="button"
                data-testid="preview-hud-brightness"
                aria-pressed={previewHudKind === 'brightness'}
                onClick={() => setPreviewHudKind((k) => (k === 'brightness' ? null : 'brightness'))}
                className={`inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium transition ${
                  previewHudKind === 'brightness'
                    ? 'border-white/70 bg-white/15 text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-white'
                }`}
              >
                <Sun className="h-3 w-3" />
                {t('dynamic-island:notch.brightness')}
              </button>
            </div>
          }
        />
      </StudioSection>

      {/* Notch / Dynamic Island Appearance Mode */}
      <StudioSection
        title={t('dynamic-island:appearance.title')}
        description={t('dynamic-island:appearance.subtitle')}
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {APPEARANCE_MODES.map((modeOption) => {
            const active = (cfg.appearance_mode ?? 'adaptive') === modeOption;
            return (
              <button
                key={modeOption}
                type="button"
                onClick={() =>
                  void updateIslandConfig({ ...cfg, appearance_mode: modeOption })
                }
                className={`flex flex-col items-start gap-1.5 rounded-lg border p-3.5 text-left transition ${
                  active
                    ? 'border-white bg-[var(--surface-2)] text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-white'
                }`}
              >
                <div className="flex w-full items-center justify-between">
                  <span className="text-xs font-semibold text-white">
                    {t(`dynamic-island:appearance.modes.${modeOption}`)}
                  </span>
                  <span
                    className={`h-2 w-2 rounded-full ${
                      active ? 'bg-white' : 'bg-[var(--surface-3)]'
                    }`}
                  />
                </div>
                <p className="text-[11px] leading-relaxed text-[var(--text-secondary)]">
                  {t(`dynamic-island:appearance.modes.${modeOption}Desc`)}
                </p>
              </button>
            );
          })}
        </div>
      </StudioSection>

      {/* Essential Surface & System Theme */}
      <StudioSection
        title={t('studio:appearance.materialSection')}
        description={t('studio:appearance.materialSectionDesc')}
      >
        <div className="space-y-4">
          <StudioToggle
            checked={cfg.enabled}
            onChange={(checked) =>
              void updateIslandConfig({
                ...cfg,
                enabled: checked,
                overlay_window_open: checked ? cfg.overlay_window_open : false,
              })
            }
            label={t('studio:appearance.enableRuntime')}
            description={t('studio:appearance.enableRuntimeDesc')}
          />

          <StudioRow
            label={t('studio:appearance.windowsTheme')}
            description={t('studio:appearance.windowsThemeDesc')}
            control={
              <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => void setThemeMode('dark')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    darkMode ? 'bg-[var(--active-bg)] text-white' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {t('common:desktop.darkMode')}
                </button>
                <button
                  type="button"
                  onClick={() => void setThemeMode('light')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    !darkMode ? 'bg-[var(--active-bg)] text-white' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  {t('common:desktop.lightMode')}
                </button>
              </div>
            }
          />

          <StudioRow
            label={t('dynamic-island:placement.material')}
            control={
              <div className="w-44">
                <StudioSelect
                  value={cfg.material}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      material: e.target.value as GlassMaterialVariant,
                    })
                  }
                >
                  {MATERIAL_VARIANTS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </StudioSelect>
              </div>
            }
          />

          <StudioRow
            label={t('studio:appearance.quickActiveColor')}
            description={t('studio:appearance.quickActiveColorDesc')}
            control={
              <div className="flex flex-wrap items-center justify-end gap-2">
                <div className="flex items-center gap-1.5">
                  {QUICK_ACTIVE_COLOR_PRESETS.map((preset) => {
                    const currentColor = normalizeQuickActiveColor(cfg.quick_active_color);
                    const selected = currentColor === preset.hex;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() =>
                          void updateIslandConfig({
                            ...cfg,
                            quick_active_color: preset.hex,
                          })
                        }
                        title={preset.hex}
                        aria-label={`${t('studio:appearance.quickActiveColor')} ${preset.hex}`}
                        aria-pressed={selected}
                        className={`h-5 w-5 rounded-full border transition ${
                          selected
                            ? 'scale-110 border-white ring-2 ring-white/35'
                            : 'border-white/25 hover:scale-105 hover:border-white/60'
                        }`}
                        style={{ backgroundColor: preset.hex }}
                      />
                    );
                  })}
                </div>

                <label className="flex cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--border-default)] bg-[var(--surface-2)] px-2 py-1">
                  <input
                    type="color"
                    value={normalizeQuickActiveColor(cfg.quick_active_color)}
                    onChange={(e) =>
                      void updateIslandConfig({
                        ...cfg,
                        quick_active_color: normalizeQuickActiveColor(e.target.value),
                      })
                    }
                    aria-label={t('studio:appearance.quickActiveColorCustom')}
                    className="h-4 w-5 cursor-pointer border-0 bg-transparent p-0"
                  />
                  <span className="font-mono text-[10.5px] text-[var(--text-secondary)]">
                    {normalizeQuickActiveColor(cfg.quick_active_color)}
                  </span>
                </label>

                <span
                  className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[10.5px] font-semibold"
                  style={{
                    backgroundColor: getQuickActiveTone(cfg.quick_active_color).hex,
                    color: getQuickActiveTone(cfg.quick_active_color).textColor,
                  }}
                >
                  ON
                </span>

                {normalizeQuickActiveColor(cfg.quick_active_color) !==
                  DEFAULT_QUICK_ACTIVE_COLOR && (
                  <StudioButton
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      void updateIslandConfig({
                        ...cfg,
                        quick_active_color: DEFAULT_QUICK_ACTIVE_COLOR,
                      })
                    }
                    title={t('common:actions.reset')}
                  >
                    <RotateCcw className="h-3 w-3" />
                  </StudioButton>
                )}
              </div>
            }
          />
        </div>
      </StudioSection>

      {/* Advanced Appearance Customization (Quality, Dimensions, Glass Optics, Entrance Choreography) */}
      <StudioAdvancedSection
        title={t('studio:appearance.advancedTitle')}
        description={t('studio:appearance.advancedDesc')}
      >
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <AdvancedLiquidGlassQualitySection />

          <StudioSection
            title={t('dynamic-island:behavior.geometryTitle')}
            description={t('studio:appearance.geometryDesc')}
            right={
              <StudioButton size="sm" variant="ghost" onClick={resetDimensions}>
                <RotateCcw className="h-3 w-3" />
                {t('common:actions.reset')}
              </StudioButton>
            }
          >
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <StudioSlider
                label={t('dynamic-island:behavior.idleWidth')}
                valueLabel={`${cfg.idle_width ?? 264} px`}
                min={180}
                max={360}
                step={4}
                value={cfg.idle_width ?? 264}
                onChange={(v) => void updateIslandConfig({ ...cfg, idle_width: v })}
              />
              <StudioSlider
                label={t('dynamic-island:behavior.idleHeight')}
                valueLabel={`${cfg.idle_height ?? 42} px`}
                min={32}
                max={58}
                step={2}
                value={cfg.idle_height ?? 42}
                onChange={(v) => void updateIslandConfig({ ...cfg, idle_height: v })}
              />
              <StudioSlider
                label={t('dynamic-island:behavior.expandedWidth')}
                valueLabel={`${cfg.expanded_width ?? 476} px`}
                min={380}
                max={560}
                step={4}
                value={cfg.expanded_width ?? 476}
                onChange={(v) => void updateIslandConfig({ ...cfg, expanded_width: v })}
              />
              <StudioSlider
                label={t('dynamic-island:behavior.expandedHeight')}
                valueLabel={`${cfg.expanded_height ?? 316} px`}
                min={240}
                max={400}
                step={4}
                value={cfg.expanded_height ?? 316}
                onChange={(v) => void updateIslandConfig({ ...cfg, expanded_height: v })}
              />
              <StudioSlider
                label={t('dynamic-island:behavior.cornerRadius')}
                valueLabel={`${cfg.corner_radius ?? 26} px`}
                min={16}
                max={40}
                step={2}
                value={cfg.corner_radius ?? 26}
                onChange={(v) => void updateIslandConfig({ ...cfg, corner_radius: v })}
              />
              <StudioSlider
                label={t('dynamic-island:behavior.animationSpeed')}
                valueLabel={`${(cfg.animation_speed ?? 1).toFixed(2)}×`}
                min={0.5}
                max={2.0}
                step={0.05}
                value={cfg.animation_speed ?? 1}
                onChange={(v) => void updateIslandConfig({ ...cfg, animation_speed: v })}
              />
            </div>
          </StudioSection>
        </div>

        {/* Entrance animations (replays on the real overlay island via ISLAND_REPLAY_ENTRANCE_EVENT). */}
        <EntranceAnimationPanel
          config={cfg}
          lighting={workspace?.lighting}
          state={islandState}
          onChange={(next) => void updateIslandConfig(next)}
          onPreview={() => undefined}
        />
      </StudioAdvancedSection>

      <LiquidGlassMaterialQuickAdjust
        open={materialQuickAdjustOpen}
        onClose={() => setMaterialQuickAdjustOpen(false)}
      />
    </div>
  );
}
