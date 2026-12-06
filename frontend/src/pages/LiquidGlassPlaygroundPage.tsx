import type React from 'react';
import { useMemo, useState } from 'react';
import {
  Bell,
  CreditCard,
  FileText,
  Home,
  Layers,
  PieChart,
  Play,
  RotateCcw,
  Sliders,
  Sparkles,
  Users,
  Wallet,
} from 'lucide-react';
import {
  GLASS_MATERIAL_PRESETS,
  type GlassAppearanceMode,
  type GlassMaterialConfig,
  type GlassMaterialPresetId,
  type GlassPerformanceQuality,
  useLiquidGlass,
} from '../design-system/liquid-glass';
import { useI18n } from '../localization';
import {
  GlassButton,
  GlassCard,
  GlassMenu,
  type GlassMenuItem,
  GlassPanel,
  GlassPopover,
  GlassSlider,
  GlassSurface,
  GlassToggle,
  GlassWindow,
} from '../components/glass';

type BackdropId = 'dark' | 'light' | 'mountain' | 'mono' | 'prism';

interface BackdropOption {
  id: BackdropId;
  label: string;
  isLight: boolean;
  style: React.CSSProperties;
}

const BACKDROPS: BackdropOption[] = [
  {
    id: 'dark',
    label: 'Obsidian Night',
    isLight: false,
    style: {
      background:
        'radial-gradient(circle at 20% 20%, rgba(56,189,248,0.28) 0%, transparent 45%), radial-gradient(circle at 80% 75%, rgba(168,85,247,0.3) 0%, transparent 48%), linear-gradient(145deg, #070B14 0%, #0E1525 55%, #090D16 100%)',
    },
  },
  {
    id: 'light',
    label: 'Warm Studio',
    isLight: true,
    style: {
      background:
        'radial-gradient(circle at 85% 15%, rgba(196,181,253,0.45) 0%, transparent 50%), radial-gradient(circle at 15% 85%, rgba(254,215,170,0.5) 0%, transparent 52%), linear-gradient(135deg, #F6EFEA 0%, #EFE8EA 50%, #E7DFEA 100%)',
    },
  },
  {
    id: 'mountain',
    label: 'Alpine Sunset',
    isLight: false,
    style: {
      background:
        'radial-gradient(circle at 52% 28%, rgba(251,146,60,0.85) 0%, rgba(244,63,94,0.42) 22%, transparent 48%), radial-gradient(circle at 22% 48%, rgba(253,186,116,0.6) 0%, transparent 32%), radial-gradient(circle at 78% 42%, rgba(249,115,22,0.55) 0%, transparent 34%), linear-gradient(180deg, #1E335C 0%, #314875 38%, #1E2E4E 70%, #0E182B 100%)',
    },
  },
  {
    id: 'mono',
    label: 'Monochrome Wave',
    isLight: false,
    style: {
      background:
        'radial-gradient(circle at 28% 24%, rgba(255,255,255,0.78) 0%, rgba(212,212,216,0.28) 26%, transparent 52%), radial-gradient(circle at 75% 68%, rgba(228,228,231,0.52) 0%, rgba(82,82,91,0.18) 32%, transparent 55%), linear-gradient(145deg, #09090B 0%, #27272A 46%, #050507 100%)',
    },
  },
  {
    id: 'prism',
    label: 'Cyan Prism',
    isLight: false,
    style: {
      background:
        'radial-gradient(circle at 30% 25%, rgba(14,165,233,0.75) 0%, transparent 46%), radial-gradient(circle at 75% 30%, rgba(168,85,247,0.7) 0%, transparent 45%), radial-gradient(circle at 55% 82%, rgba(20,184,166,0.55) 0%, transparent 48%), linear-gradient(155deg, #090D1F 0%, #131B38 55%, #070B17 100%)',
    },
  },
];

const PRESET_ORDER: { id: GlassMaterialPresetId; title: string; subtitle: string }[] = [
  { id: 'ultra_thin', title: 'ULTRA_THIN', subtitle: 'Whisper overlay' },
  { id: 'thin', title: 'THIN', subtitle: 'Light air refraction' },
  { id: 'regular', title: 'REGULAR', subtitle: 'Balanced glass depth' },
  { id: 'thick', title: 'THICK', subtitle: 'Rich frosted slab' },
  { id: 'dark', title: 'DARK', subtitle: 'Smoked obsidian glass' },
  { id: 'light', title: 'LIGHT', subtitle: 'Bright studio frost' },
  { id: 'adaptive', title: 'ADAPTIVE', subtitle: 'Follows environment' },
];

const TINT_SWATCHES = [
  { key: 'clear', value: '' },
  { key: 'sky', value: '#38BDF8' },
  { key: 'iris', value: '#8B5CF6' },
  { key: 'emerald', value: '#34D399' },
  { key: 'rose', value: '#FB7185' },
  { key: 'amber', value: '#F59E0B' },
];

export function LiquidGlassPlaygroundPage() {
  const { t } = useI18n();
  const { theme, setTheme, resetTheme } = useLiquidGlass();

  const localizedMenuItems: GlassMenuItem[] = useMemo(
    () => [
      { id: 'dashboard', label: t('settings:liquidGlass.demo.dashboard'), icon: <Home className="h-3.5 w-3.5" /> },
      { id: 'payment', label: t('settings:liquidGlass.demo.payment'), icon: <Wallet className="h-3.5 w-3.5" />, badge: t('settings:liquidGlass.demo.newBadge') },
      { id: 'customers', label: t('settings:liquidGlass.demo.customers'), icon: <Users className="h-3.5 w-3.5" /> },
      { id: 'analytics', label: t('settings:liquidGlass.demo.analytics'), icon: <PieChart className="h-3.5 w-3.5" /> },
      { id: 'cards', label: t('settings:liquidGlass.demo.cards'), icon: <CreditCard className="h-3.5 w-3.5" /> },
      { id: 'invoices', label: t('settings:liquidGlass.demo.invoices'), icon: <FileText className="h-3.5 w-3.5" /> },
    ],
    [t]
  );

  const [backdropId, setBackdropId] = useState<BackdropId>('mountain');
  const [selectedPreset, setSelectedPreset] = useState<GlassMaterialPresetId>('regular');
  const [overrides, setOverrides] = useState<Partial<GlassMaterialConfig>>({});

  // Interactive showcase states
  const [activeMenuId, setActiveMenuId] = useState('dashboard');
  const [popoverOpen, setPopoverOpen] = useState(true);
  const [demoSwitchA, setDemoSwitchA] = useState(true);
  const [demoSwitchB, setDemoSwitchB] = useState(false);
  const [demoProgress, setDemoProgress] = useState(0.42);
  const [windowVisible, setWindowVisible] = useState(true);
  const [globalSyncedToast, setGlobalSyncedToast] = useState(false);

  const activeBackdrop =
    BACKDROPS.find((b) => b.id === backdropId) ?? BACKDROPS[0];

  const effectivePreviewConfig: GlassMaterialConfig = useMemo(() => {
    const base = GLASS_MATERIAL_PRESETS[selectedPreset];
    return {
      ...base,
      ...overrides,
    };
  }, [selectedPreset, overrides]);

  const inspectedMaterial = useMemo(
    () => ({
      preset: selectedPreset,
      ...overrides,
    }),
    [selectedPreset, overrides]
  );

  const updateOverride = <K extends keyof GlassMaterialConfig>(
    key: K,
    value: GlassMaterialConfig[K]
  ) => {
    setOverrides((prev) => ({ ...prev, [key]: value }));
  };

  const handleSelectPreset = (preset: GlassMaterialPresetId) => {
    setSelectedPreset(preset);
    setOverrides({});
  };

  const handleSyncToGlobalTheme = () => {
    const base = GLASS_MATERIAL_PRESETS[selectedPreset];
    setTheme({
      appearance: effectivePreviewConfig.appearance,
      performanceQuality: effectivePreviewConfig.performanceQuality,
      glassTint: effectivePreviewConfig.tint || undefined,
      blurIntensity: Math.max(0.25, Math.min(2, effectivePreviewConfig.blur / Math.max(1, base.blur || 24))),
      transparency: effectivePreviewConfig.opacity < 0.88,
      materialIntensity: Math.max(
        0.25,
        Math.min(
          2,
          ((effectivePreviewConfig.highlightIntensity +
            effectivePreviewConfig.reflectionIntensity) /
            2) /
            Math.max(0.1, (base.highlightIntensity + base.reflectionIntensity) / 2)
        )
      ),
    });
    setGlobalSyncedToast(true);
    window.setTimeout(() => setGlobalSyncedToast(false), 1800);
  };

  const handleReset = () => {
    setOverrides({});
    setSelectedPreset('regular');
    resetTheme();
  };

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Sparkles className="h-4 w-4 text-cyanaccent-400" />
            <h1 className="text-xl font-semibold tracking-tight text-white">
              {t('settings:liquidGlass.playgroundTitle')}
            </h1>
            <span className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-medium text-cyanaccent-300">
              Engine v1.0
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            {t('settings:liquidGlass.playgroundSubtitle')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <GlassButton size="sm" variant="glass" onClick={handleReset}>
            <RotateCcw className="h-3.5 w-3.5" />
            {t('common:actions.resetDefault')}
          </GlassButton>
          <GlassButton
            size="sm"
            variant="primary"
            accentHex={theme.accentColor}
            onClick={handleSyncToGlobalTheme}
          >
            <Sliders className="h-3.5 w-3.5" />
            {globalSyncedToast ? t('settings:liquidGlass.syncedToEngine') : t('settings:liquidGlass.applyGlobalTheme')}
          </GlassButton>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left Controls Panel */}
        <div className="xl:col-span-4 space-y-4">
          <GlassCard
            material="thick"
            title={t('settings:liquidGlass.materialInspector')}
            subtitle={t('settings:liquidGlass.editingPreset', { preset: selectedPreset.toUpperCase() })}
            badge={
              <span className="rounded-full border border-white/15 bg-white/10 px-2 py-0.5 font-mono text-[10px] text-slate-200">
                {effectivePreviewConfig.blur}px / {Math.round(effectivePreviewConfig.opacity * 100)}%
              </span>
            }
          >
            <div className="space-y-4">
              {/* Appearance + Quality */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="mb-1.5 text-[11px] font-medium text-slate-300">
                    {t('settings:liquidGlass.appearanceLabel')}
                  </p>
                  <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/10 bg-black/25 p-1">
                    {(['adaptive', 'dark', 'light'] as GlassAppearanceMode[]).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => updateOverride('appearance', mode)}
                        className={`rounded-lg py-1 text-[10px] font-medium transition ${
                          effectivePreviewConfig.appearance === mode
                            ? 'bg-white/20 text-white shadow'
                            : 'text-slate-400 hover:text-slate-200'
                        }`}
                      >
                        {t(`settings:liquidGlass.appearanceModes.${mode}`)}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <p className="mb-1.5 text-[11px] font-medium text-slate-300">
                    {t('settings:liquidGlass.qualityLabel')}
                  </p>
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-white/10 bg-black/25 p-1">
                    {(['low', 'balanced', 'high', 'ultra'] as GlassPerformanceQuality[]).map(
                      (q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => updateOverride('performanceQuality', q)}
                          className={`rounded-lg py-0.5 text-[10px] font-medium transition ${
                            effectivePreviewConfig.performanceQuality === q
                              ? 'bg-white/20 text-white shadow'
                              : 'text-slate-400 hover:text-slate-200'
                          }`}
                        >
                          {t(`settings:liquidGlass.qualities.${q}`)}
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>

              {/* Tint Swatches */}
              <div>
                <p className="mb-1.5 text-[11px] font-medium text-slate-300">
                  {t('settings:liquidGlass.glassTintLabel')}
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  {TINT_SWATCHES.map((swatch) => {
                    const active = effectivePreviewConfig.tint === swatch.value;
                    return (
                      <button
                        key={swatch.key}
                        type="button"
                        onClick={() => updateOverride('tint', swatch.value)}
                        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[10px] transition ${
                          active
                            ? 'border-white/60 bg-white/15 text-white'
                            : 'border-white/10 bg-white/5 text-slate-300 hover:border-white/25'
                        }`}
                      >
                        <span
                          className="h-2.5 w-2.5 rounded-full border border-white/40"
                          style={{
                            backgroundColor: swatch.value ?? 'rgba(255,255,255,0.2)',
                          }}
                        />
                        {t(`settings:liquidGlass.tints.${swatch.key}`)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Sliders */}
              <div className="space-y-3 pt-1">
                <GlassSlider
                  label={t('settings:liquidGlass.backdropBlur')}
                  valueLabel={`${Math.round(effectivePreviewConfig.blur)} px`}
                  min={0}
                  max={60}
                  step={1}
                  value={effectivePreviewConfig.blur}
                  onChange={(v) => updateOverride('blur', v)}
                />
                <GlassSlider
                  label={t('settings:liquidGlass.opacity')}
                  valueLabel={`${Math.round(effectivePreviewConfig.opacity * 100)}%`}
                  min={0.02}
                  max={0.92}
                  step={0.01}
                  value={effectivePreviewConfig.opacity}
                  onChange={(v) => updateOverride('opacity', v)}
                />
                <GlassSlider
                  label={t('settings:liquidGlass.saturation')}
                  valueLabel={`${Math.round(effectivePreviewConfig.saturation)}%`}
                  min={100}
                  max={260}
                  step={2}
                  value={effectivePreviewConfig.saturation}
                  onChange={(v) => updateOverride('saturation', v)}
                />
                <GlassSlider
                  label={t('settings:liquidGlass.brightness')}
                  valueLabel={`${effectivePreviewConfig.brightness.toFixed(2)}x`}
                  min={0.75}
                  max={1.35}
                  step={0.02}
                  value={effectivePreviewConfig.brightness}
                  onChange={(v) => updateOverride('brightness', v)}
                />
                <GlassSlider
                  label={t('settings:liquidGlass.borderOpacity')}
                  valueLabel={`${Math.round(effectivePreviewConfig.borderOpacity * 100)}%`}
                  min={0.04}
                  max={0.85}
                  step={0.01}
                  value={effectivePreviewConfig.borderOpacity}
                  onChange={(v) => updateOverride('borderOpacity', v)}
                />
                <GlassSlider
                  label={t('settings:liquidGlass.cornerRadius')}
                  valueLabel={`${Math.round(effectivePreviewConfig.borderRadius)} px`}
                  min={0}
                  max={40}
                  step={1}
                  value={effectivePreviewConfig.borderRadius}
                  onChange={(v) => updateOverride('borderRadius', v)}
                />
                <GlassSlider
                  label={t('settings:liquidGlass.specularHighlight')}
                  valueLabel={`${Math.round(effectivePreviewConfig.highlightIntensity * 100)}%`}
                  min={0}
                  max={1}
                  step={0.02}
                  value={effectivePreviewConfig.highlightIntensity}
                  onChange={(v) => updateOverride('highlightIntensity', v)}
                />
                <GlassSlider
                  label={t('settings:liquidGlass.edgeReflection')}
                  valueLabel={`${Math.round(effectivePreviewConfig.reflectionIntensity * 100)}%`}
                  min={0}
                  max={1}
                  step={0.02}
                  value={effectivePreviewConfig.reflectionIntensity}
                  onChange={(v) => updateOverride('reflectionIntensity', v)}
                />
                <GlassSlider
                  label={t('settings:liquidGlass.ambientShadow')}
                  valueLabel={`${Math.round(effectivePreviewConfig.shadowIntensity * 100)}%`}
                  min={0}
                  max={1}
                  step={0.02}
                  value={effectivePreviewConfig.shadowIntensity}
                  onChange={(v) => updateOverride('shadowIntensity', v)}
                />
              </div>
            </div>
          </GlassCard>
        </div>

        {/* Right Live Preview Stage */}
        <div className="xl:col-span-8 space-y-5">
          {/* Backdrop Switcher */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-2.5">
            <span className="flex items-center gap-2 text-xs font-medium text-slate-300">
              <Layers className="h-3.5 w-3.5 text-cyanaccent-400" />
              {t('settings:liquidGlass.testBackdrop')}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {BACKDROPS.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setBackdropId(b.id)}
                  className={`rounded-full px-3 py-1 text-[11px] font-medium transition ${
                    backdropId === b.id
                      ? 'bg-cyanaccent-500/25 text-white border border-cyanaccent-400/50'
                      : 'border border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {t(`settings:liquidGlass.backdrops.${b.id}`)}
                </button>
              ))}
            </div>
          </div>

          {/* Interactive Backdrop Canvas */}
          <div
            className="relative overflow-hidden rounded-3xl border border-white/15 p-6 shadow-2xl"
            style={activeBackdrop.style}
          >
            {/* Simulated high-detail backdrop geometry so blur & saturation are clearly visible */}
            <div
              aria-hidden
              className="pointer-events-none absolute -left-16 top-16 h-56 w-56 rounded-full opacity-55 blur-2xl"
              style={{
                background: activeBackdrop.isLight
                  ? 'linear-gradient(135deg, #FDBA74, #C4B5FD)'
                  : 'linear-gradient(135deg, #38BDF8, #818CF8)',
              }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute bottom-12 right-12 h-64 w-64 rounded-full opacity-45 blur-3xl"
              style={{
                background: activeBackdrop.isLight
                  ? 'linear-gradient(135deg, #A5F3FC, #FDE68A)'
                  : 'linear-gradient(135deg, #FB7185, #F59E0B)',
              }}
            />

            <div className="relative z-10 space-y-6">
              {/* 1. All 7 Material Presets Grid */}
              <div>
                <div className="mb-3 flex items-center justify-between">
                  <span
                    className={`text-xs font-semibold uppercase tracking-wider ${
                      activeBackdrop.isLight ? 'text-slate-800' : 'text-white/90'
                    }`}
                  >
                    {t('settings:liquidGlass.allPresetsHint')}
                  </span>
                  <span
                    className={`text-[11px] ${
                      activeBackdrop.isLight ? 'text-slate-600' : 'text-white/65'
                    }`}
                  >
                    {t('settings:liquidGlass.globalThemeStatus', {
                      appearance: theme.appearance.toUpperCase(),
                      quality: theme.performanceQuality.toUpperCase(),
                    })}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
                  {PRESET_ORDER.map((item) => {
                    const presetCfg = GLASS_MATERIAL_PRESETS[item.id];
                    const isSelected = selectedPreset === item.id;
                    return (
                      <GlassCard
                        key={item.id}
                        interactive
                        onClick={() => handleSelectPreset(item.id)}
                        material={
                          isSelected
                            ? inspectedMaterial
                            : {
                                preset: item.id,
                                borderRadius: 18,
                              }
                        }
                        className="min-h-[110px]"
                        style={
                          isSelected
                            ? { outline: `2px solid ${theme.accentColor}` }
                            : undefined
                        }
                      >
                        <div className="flex h-full flex-col justify-between">
                          <div>
                            <p className="text-[11px] font-bold tracking-wide">
                              {item.title}
                            </p>
                            <p className="mt-0.5 text-[10px] opacity-75">
                              {t(`settings:liquidGlass.presetSubtitles.${item.id}`)}
                            </p>
                          </div>
                          <div className="mt-3 flex items-center justify-between font-mono text-[10px] opacity-80">
                            <span>{presetCfg.blur}px</span>
                            <span>{Math.round(presetCfg.opacity * 100)}%</span>
                          </div>
                        </div>
                      </GlassCard>
                    );
                  })}
                </div>
              </div>

              {/* 2. Component Showcase over Live Backdrop */}
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
                {/* Floating GlassMenu (inspired by Image 3) */}
                <div className="lg:col-span-4">
                  <GlassMenu
                    title={t('settings:liquidGlass.demo.navMenu')}
                    items={localizedMenuItems}
                    activeId={activeMenuId}
                    onSelect={setActiveMenuId}
                    material={inspectedMaterial}
                  />
                </div>

                {/* Window + Controls + Popover */}
                <div className="lg:col-span-8 space-y-4">
                  {windowVisible ? (
                    <GlassWindow
                      title={t('settings:liquidGlass.demo.nowPlayingTitle')}
                      subtitle={t('settings:liquidGlass.demo.nowPlayingSub')}
                      material={inspectedMaterial}
                      onClose={() => setWindowVisible(false)}
                      actions={
                        <GlassSurface
                          material={{ preset: 'ultra_thin', borderRadius: 999 }}
                          className="px-2.5 py-0.5 text-[10px] font-medium"
                        >
                          <span className="inline-flex items-center gap-1">
                            <Bell className="h-3 w-3" /> {t('common:actions.live')}
                          </span>
                        </GlassSurface>
                      }
                    >
                      <div className="space-y-4">
                        {/* Crystal Bead Slider (inspired by Image 4) */}
                        <GlassSlider
                          label={t('settings:liquidGlass.demo.scrubbing')}
                          valueLabel={`0:${String(Math.round(demoProgress * 59)).padStart(2, '0')} / 2:32`}
                          min={0}
                          max={1}
                          step={0.01}
                          value={demoProgress}
                          onChange={setDemoProgress}
                          accentHex={theme.accentColor}
                        />

                        {/* Toggles */}
                        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                          <GlassToggle
                            checked={demoSwitchA}
                            onChange={setDemoSwitchA}
                            label={t('settings:liquidGlass.demo.specularRim')}
                            description={t('settings:liquidGlass.demo.specularRimDesc')}
                            accentHex={theme.accentColor}
                          />
                          <GlassToggle
                            checked={demoSwitchB}
                            onChange={setDemoSwitchB}
                            label={t('settings:liquidGlass.demo.adaptiveTintLabel')}
                            description={t('settings:liquidGlass.demo.adaptiveTintDesc')}
                            accentHex={theme.accentColor}
                          />
                        </div>

                        {/* Buttons + Popover Trigger */}
                        <div className="flex flex-wrap items-center gap-2.5 pt-1">
                          <GlassButton
                            variant="primary"
                            accentHex={theme.accentColor}
                            onClick={() => setDemoProgress(0.68)}
                          >
                            <Play className="h-3.5 w-3.5" />
                            {t('settings:liquidGlass.demo.primaryAction')}
                          </GlassButton>
                          <GlassButton
                            variant="glass"
                            material={inspectedMaterial}
                            onClick={() => setPopoverOpen((v) => !v)}
                          >
                            {popoverOpen ? t('settings:liquidGlass.demo.hidePopover') : t('settings:liquidGlass.demo.showPopover')}
                          </GlassButton>
                          <GlassButton
                            variant="danger"
                            onClick={() => setDemoSwitchA(false)}
                          >
                            {t('settings:liquidGlass.demo.resetFlags')}
                          </GlassButton>
                        </div>
                      </div>
                    </GlassWindow>
                  ) : (
                    <GlassPanel
                      interactive
                      material={inspectedMaterial}
                      onClick={() => setWindowVisible(true)}
                      className="p-5 text-center"
                    >
                      <p className="text-xs font-medium">
                        {t('settings:liquidGlass.demo.windowClosed')}
                      </p>
                    </GlassPanel>
                  )}

                  {/* Popover + Panel Row */}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <GlassPanel material={inspectedMaterial} className="p-4">
                      <p className="text-xs font-semibold">{t('settings:liquidGlass.demo.panelSurface')}</p>
                      <p className="mt-1 text-[11px] opacity-80">
                        {t('settings:liquidGlass.demo.panelDesc', {
                          appearance: t(`settings:liquidGlass.appearanceModes.${effectivePreviewConfig.appearance}`),
                          quality: t(`settings:liquidGlass.qualities.${effectivePreviewConfig.performanceQuality}`),
                        })}
                      </p>
                    </GlassPanel>

                    <GlassPopover open={popoverOpen} material={inspectedMaterial}>
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="text-xs font-semibold">{t('settings:liquidGlass.demo.popoverTitle')}</p>
                          <p className="mt-0.5 text-[11px] opacity-80">
                            {t('settings:liquidGlass.demo.popoverDesc')}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setPopoverOpen(false)}
                          className="rounded-lg px-2 py-0.5 text-[10px] opacity-75 hover:opacity-100"
                        >
                          {t('common:actions.close')}
                        </button>
                      </div>
                    </GlassPopover>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
