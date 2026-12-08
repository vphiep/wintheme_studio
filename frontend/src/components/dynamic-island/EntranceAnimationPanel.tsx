import { useState } from 'react';
import { LayoutGrid, Play, Sparkles } from 'lucide-react';
import { emit } from '@tauri-apps/api/event';
import { GlassButton, GlassPanel, GlassToggle } from '../glass';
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
  const set = (patch: Partial<EntranceAnimationSettings>) =>
    onChange({ ...config, entrance_animation: { ...e, ...patch } });

  const preview = (preset: EntrancePresetId) => {
    onPreview(preset);
    if (isTauriRuntime()) {
      void emit(ISLAND_REPLAY_ENTRANCE_EVENT, { preset, surface: null });
    }
  };

  const presetRow = (label: string, key: 'notch_preset' | 'island_preset') => (
    <div>
      <label className="mb-1 block text-slate-400">{label}</label>
      <div className="flex gap-2">
        <select
          value={e[key]}
          disabled={!e.enabled}
          onChange={(ev) => set({ [key]: ev.target.value as EntrancePresetId })}
          className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100 disabled:opacity-50"
        >
          {ENTRANCE_PRESET_IDS.map((id) => (
            <option key={id} value={id}>
              {t(`dynamic-island:entrance.presets.${id}`)}
            </option>
          ))}
        </select>
        <GlassButton size="sm" onClick={() => preview(e[key])} aria-label={t('dynamic-island:entrance.preview')}>
          <Play className="h-3.5 w-3.5" />
          <span className="ml-1">{t('dynamic-island:entrance.preview')}</span>
        </GlassButton>
      </div>
    </div>
  );

  const batteryPct = state?.telemetry?.battery_percent ?? 82;
  const compareDims =
    compareSurface === 'notch'
      ? { w: 224, h: 32, r: 16 }
      : { w: 220, h: 38, r: 19 };

  return (
    <GlassPanel variant="thin" className="space-y-4 p-5 lg:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-slate-300" />
          <div>
            <h2 className="text-sm font-semibold text-white">{t('dynamic-island:entrance.title')}</h2>
            <p className="text-[11px] text-slate-400">{t('dynamic-island:entrance.subtitle')}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <GlassButton
            size="sm"
            onClick={() => {
              const next = !compareOpen;
              setCompareOpen(next);
              if (next) setCompareNonce((n) => n + 1);
            }}
          >
            <LayoutGrid className="h-3.5 w-3.5" />
            <span className="ml-1">{t('dynamic-island:entrance.compareAll')}</span>
          </GlassButton>
          <GlassButton size="sm" onClick={() => set({ ...DEFAULT_ENTRANCE_SETTINGS })}>
            {t('dynamic-island:entrance.reset')}
          </GlassButton>
        </div>
      </div>

      <GlassToggle
        checked={e.enabled}
        onChange={(enabled) => set({ enabled })}
        label={t('dynamic-island:entrance.enabled')}
        description={t('dynamic-island:entrance.enabledDesc')}
      />

      <div className="grid gap-3 text-xs sm:grid-cols-2">
        {presetRow(t('dynamic-island:entrance.notchPreset'), 'notch_preset')}
        {presetRow(t('dynamic-island:entrance.islandPreset'), 'island_preset')}
        <div>
          <label className="mb-1 block text-slate-400">
            {t('dynamic-island:entrance.duration')}: {e.duration_ms}ms
          </label>
          <input
            type="range"
            min={300}
            max={2000}
            step={50}
            value={e.duration_ms}
            disabled={!e.enabled}
            onChange={(ev) => set({ duration_ms: Number(ev.target.value) })}
            className="w-full accent-slate-300"
          />
        </div>
        <div>
          <label className="mb-1 block text-slate-400">
            {t('dynamic-island:entrance.intensity')}: {Math.round(e.intensity * 100)}%
          </label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={e.intensity}
            disabled={!e.enabled}
            onChange={(ev) => set({ intensity: Number(ev.target.value) })}
            className="w-full accent-slate-300"
          />
        </div>
      </div>

      {compareOpen && (
        <div className="space-y-3 border-t border-white/10 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 text-xs">
              {(['notch', 'dynamic_island'] as const).map((surf) => (
                <button
                  key={surf}
                  type="button"
                  onClick={() => {
                    setCompareSurface(surf);
                    setCompareNonce((n) => n + 1);
                  }}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                    compareSurface === surf
                      ? 'border-sky-400/60 bg-sky-400/20 text-white'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {surf === 'notch'
                    ? t('dynamic-island:appearance.modes.notch')
                    : t('dynamic-island:appearance.modes.dynamic_island')}
                </button>
              ))}
            </div>
            <GlassButton size="sm" onClick={() => setCompareNonce((n) => n + 1)}>
              <Play className="h-3.5 w-3.5" />
              <span className="ml-1">{t('dynamic-island:entrance.playAll')}</span>
            </GlassButton>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {ENTRANCE_PRESET_IDS.map((id) => (
              <div
                key={id}
                onClick={() => preview(id)}
                className="group cursor-pointer overflow-hidden rounded-xl border border-white/10 bg-obsidian-950/60 transition hover:border-sky-400/50"
              >
                <div
                  className={`relative flex h-[96px] items-start justify-center overflow-hidden ${
                    compareSurface === 'notch' ? 'pt-0' : 'pt-4'
                  }`}
                  style={{ background: COMPARE_BACKDROP }}
                >
                  <DynamicIslandGlass
                    variant={config.material}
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
                <div className="flex items-center justify-between px-3 py-2 text-[11px]">
                  <span className="font-medium text-slate-200">
                    {t(`dynamic-island:entrance.presets.${id}`)}
                  </span>
                  <span className="text-[10px] text-slate-400 group-hover:text-sky-300">
                    {t('dynamic-island:entrance.preview')} ↗
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </GlassPanel>
  );
}
