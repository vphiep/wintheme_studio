import { useState } from 'react';
import { LayoutGrid, Play, RotateCcw } from 'lucide-react';
import { emit } from '@tauri-apps/api/event';
import { useI18n } from '../../localization';
import { isTauriRuntime } from '../../services/tauriClient';
import {
  DEFAULT_ENTRANCE_SETTINGS,
  ENTRANCE_PRESET_IDS,
  ISLAND_REPLAY_ENTRANCE_EVENT,
  normalizeEntranceSettings,
  type EntranceAnimationSettings,
  type EntrancePresetId,
} from '../../animations/entrance/entrance-presets';
import type {
  DynamicIslandConfig,
  DynamicIslandState,
  LightingStudioConfig,
} from '../../types/liquidGlass';
import { DynamicIslandGlass } from './DynamicIslandGlass';
import { DEFAULT_LIGHTING_CONFIG } from './DynamicIsland';
import {
  StudioButton,
  StudioSection,
  StudioSelect,
  StudioSlider,
  StudioToggle,
} from '../studio/StudioPrimitives';

const noop = () => {};

const COMPARE_BACKDROP =
  'radial-gradient(circle at 22% 28%, rgba(56,189,248,0.45) 0%, transparent 50%), radial-gradient(circle at 80% 70%, rgba(20,184,166,0.38) 0%, transparent 54%), linear-gradient(135deg, #0A192F 0%, #071120 100%)';

/**
 * Entrance Animation settings + optional Side-by-Side Visual Differentiation Preview.
 * Every preview replays the selected preset on the REAL LiquidGlassMaterial surface.
 */
export function EntranceAnimationPanel({
  config,
  lighting = DEFAULT_LIGHTING_CONFIG,
  state,
  onChange,
  onPreview,
}: {
  config: DynamicIslandConfig;
  lighting?: LightingStudioConfig;
  state?: DynamicIslandState;
  onChange: (next: DynamicIslandConfig) => void;
  onPreview: (preset: EntrancePresetId) => void;
}) {
  const { t } = useI18n();
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareSurface, setCompareSurface] = useState<'notch' | 'dynamic_island'>('notch');
  const [compareNonce, setCompareNonce] = useState(0);
  const e = normalizeEntranceSettings(config.entrance_animation);
  const defaultPreviewSurface: 'notch' | 'dynamic_island' =
    config.appearance_mode === 'notch' ? 'notch' : 'dynamic_island';
  const defaultPreviewPreset: EntrancePresetId =
    defaultPreviewSurface === 'notch' ? e.notch_preset : e.island_preset;
  const [inlineReplay, setInlineReplay] = useState<{ nonce: number; preset: EntrancePresetId }>({
    nonce: 1,
    preset: defaultPreviewPreset,
  });
  const set = (patch: Partial<EntranceAnimationSettings>) =>
    onChange({ ...config, entrance_animation: { ...e, ...patch } });

  const preview = (preset: EntrancePresetId) => {
    setInlineReplay((prev) => ({ nonce: prev.nonce + 1, preset }));
    onPreview(preset);
    if (isTauriRuntime()) {
      void emit(ISLAND_REPLAY_ENTRANCE_EVENT, { preset, surface: null });
    }
  };

  const presetRow = (label: string, key: 'notch_preset' | 'island_preset') => (
    <div className={`space-y-1.5 ${e.enabled ? '' : 'opacity-45'}`}>
      <span className="block text-[11px] text-[var(--text-secondary)]">{label}</span>
      <div className="flex gap-2">
        <StudioSelect
          value={e[key]}
          disabled={!e.enabled}
          onChange={(ev) => set({ [key]: ev.target.value as EntrancePresetId })}
        >
          {ENTRANCE_PRESET_IDS.map((id) => (
            <option key={id} value={id}>
              {t(`dynamic-island:entrance.presets.${id}`)}
            </option>
          ))}
        </StudioSelect>
        <StudioButton
          onClick={() => preview(e[key])}
          disabled={!e.enabled}
          aria-label={t('dynamic-island:entrance.preview')}
          className="shrink-0"
        >
          <Play className="h-3 w-3" />
          {t('dynamic-island:entrance.preview')}
        </StudioButton>
      </div>
    </div>
  );

  const batteryPct = state?.telemetry?.battery_percent ?? 82;
  const compareDims =
    compareSurface === 'notch'
      ? { w: 224, h: 32, r: 16 }
      : { w: 220, h: 38, r: 19 };

  return (
    <StudioSection
      title={t('dynamic-island:entrance.title')}
      description={t('dynamic-island:entrance.subtitle')}
      right={
        <>
          <StudioButton
            size="sm"
            variant={compareOpen ? 'primary' : 'secondary'}
            onClick={() => {
              const next = !compareOpen;
              setCompareOpen(next);
              if (next) setCompareNonce((n) => n + 1);
            }}
          >
            <LayoutGrid className="h-3 w-3" />
            {t('dynamic-island:entrance.compareAll')}
          </StudioButton>
          <StudioButton size="sm" variant="ghost" onClick={() => set({ ...DEFAULT_ENTRANCE_SETTINGS })}>
            <RotateCcw className="h-3 w-3" />
            {t('dynamic-island:entrance.reset')}
          </StudioButton>
        </>
      }
    >
      <div className="space-y-4">
      <StudioToggle
        checked={e.enabled}
        onChange={(enabled) => set({ enabled })}
        label={t('dynamic-island:entrance.enabled')}
        description={t('dynamic-island:entrance.enabledDesc')}
      />

      <div className="grid grid-cols-1 gap-4 border-t border-[var(--border-subtle)] pt-4 sm:grid-cols-2">
        {presetRow(t('dynamic-island:entrance.notchPreset'), 'notch_preset')}
        {presetRow(t('dynamic-island:entrance.islandPreset'), 'island_preset')}
        <StudioSlider
          label={t('dynamic-island:entrance.duration')}
          valueLabel={`${e.duration_ms} ms`}
          min={300}
          max={2000}
          step={50}
          value={e.duration_ms}
          disabled={!e.enabled}
          onChange={(v) => set({ duration_ms: v })}
        />
        <StudioSlider
          label={t('dynamic-island:entrance.intensity')}
          valueLabel={`${Math.round(e.intensity * 100)}%`}
          min={0}
          max={1}
          step={0.05}
          value={e.intensity}
          disabled={!e.enabled}
          onChange={(v) => set({ intensity: v })}
        />
      </div>

      {compareOpen && (
        <div className="space-y-3 border-t border-[var(--border-subtle)] pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-0.5 text-[11px]">
              {(['notch', 'dynamic_island'] as const).map((surf) => (
                <button
                  key={surf}
                  type="button"
                  onClick={() => {
                    setCompareSurface(surf);
                    setCompareNonce((n) => n + 1);
                  }}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    compareSurface === surf
                      ? 'bg-white text-[#090909]'
                      : 'text-[var(--text-secondary)] hover:text-white'
                  }`}
                >
                  {surf === 'notch'
                    ? t('dynamic-island:appearance.modes.notch')
                    : t('dynamic-island:appearance.modes.dynamic_island')}
                </button>
              ))}
            </div>
            <StudioButton size="sm" onClick={() => setCompareNonce((n) => n + 1)}>
              <Play className="h-3 w-3" />
              {t('dynamic-island:entrance.playAll')}
            </StudioButton>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {ENTRANCE_PRESET_IDS.map((id) => (
              <div
                key={id}
                onClick={() => preview(id)}
                className="group cursor-pointer overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] transition hover:border-[var(--border-default)]"
              >
                <div
                  className={`relative flex h-[96px] items-start justify-center overflow-hidden ${
                    compareSurface === 'notch' ? 'pt-0' : 'pt-4'
                  }`}
                  style={{ background: COMPARE_BACKDROP }}
                >
                  <DynamicIslandGlass
                    variant={config.material}
                    themeId={config.theme_id}
                    cosmicAnimationMode={config.cosmic_animation_mode}
                    tone="dark"
                    silhouette={compareSurface}
                    width={compareDims.w}
                    height={compareDims.h}
                    radius={compareDims.r}
                    hovered={false}
                    pressed={false}
                    isPlaying={false}
                    visualizerActive={false}
                    lighting={lighting}
                    material={config.glass_material}
                    entrance={e}
                    entranceReplay={{ nonce: compareNonce, preset: id }}
                    playEntranceOnMount
                    topOffsetPx={compareSurface === 'notch' ? 0 : 16}
                    onMouseEnter={noop}
                    onMouseLeave={noop}
                    onMouseMove={noop}
                    onClick={() => preview(id)}
                  >
                    <div className="flex h-full w-full items-center justify-between px-3 text-[11px] font-medium font-tabular">
                      <div className="flex items-center gap-1.5">
                        <span data-entrance-slot="weather" className="text-amber-300">☀</span>
                        <span data-entrance-slot="temp" className="opacity-85">26°</span>
                        <span data-entrance-slot="clock" className="font-bold">11:52</span>
                      </div>
                      <span data-entrance-slot="battery" className="opacity-85">{batteryPct}%</span>
                    </div>
                  </DynamicIslandGlass>
                </div>
                <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-3 py-2 text-[11px]">
                  <span className="font-medium text-[var(--text-primary)]">
                    {t(`dynamic-island:entrance.presets.${id}`)}
                  </span>
                  <span className="text-[10px] text-[var(--text-muted)] group-hover:text-white">
                    {t('dynamic-island:entrance.preview')} ↗
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Inline Live Entrance Preview Stage */}
      <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="text-[11px] font-medium text-[var(--text-secondary)]">
            {t(`dynamic-island:entrance.presets.${inlineReplay.preset}`)}
          </div>
          <StudioButton size="sm" variant="secondary" onClick={() => preview(inlineReplay.preset)}>
            <Play className="h-3 w-3" />
            {t('dynamic-island:entrance.preview')}
          </StudioButton>
        </div>
        <div
          onClick={() => preview(inlineReplay.preset)}
          className={`relative flex h-[92px] cursor-pointer items-start justify-center overflow-hidden rounded-lg border border-[var(--border-subtle)] ${
            defaultPreviewSurface === 'notch' ? 'pt-0' : 'pt-4'
          }`}
          style={{ background: COMPARE_BACKDROP }}
        >
          <DynamicIslandGlass
            variant={config.material}
            themeId={config.theme_id}
            cosmicAnimationMode={config.cosmic_animation_mode}
            tone="dark"
            silhouette={defaultPreviewSurface}
            width={defaultPreviewSurface === 'notch' ? 224 : 244}
            height={defaultPreviewSurface === 'notch' ? 32 : 40}
            radius={defaultPreviewSurface === 'notch' ? 16 : 22}
            hovered={false}
            pressed={false}
            isPlaying={false}
            visualizerActive={false}
            lighting={lighting}
            material={config.glass_material}
            entrance={e}
            entranceReplay={inlineReplay}
            playEntranceOnMount
            topOffsetPx={defaultPreviewSurface === 'notch' ? 0 : 16}
            onMouseEnter={noop}
            onMouseLeave={noop}
            onMouseMove={noop}
            onClick={() => preview(inlineReplay.preset)}
          >
            <div className="flex h-full w-full items-center justify-between px-3 text-[11px] font-medium font-tabular">
              <div className="flex items-center gap-1.5">
                <span data-entrance-slot="weather" className="text-amber-300">☀</span>
                <span data-entrance-slot="temp" className="opacity-85">26°</span>
                <span data-entrance-slot="clock" className="font-bold">11:52</span>
              </div>
              <span data-entrance-slot="battery" className="opacity-85">{batteryPct}%</span>
            </div>
          </DynamicIslandGlass>
        </div>
      </div>
      </div>
    </StudioSection>
  );
}
