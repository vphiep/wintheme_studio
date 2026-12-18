import { useCallback, useMemo, useRef, useState } from 'react';
import {
  Play,
  RotateCcw,
  SplitSquareHorizontal,
  Sparkles,
  LogOut,
  RefreshCw,
  Music2,
  Bell,
  Layers,
} from 'lucide-react';
import {
  ENTRANCE_PRESET_IDS,
  type EntrancePresetId,
  type EntranceStage,
} from '../../animations/entrance/entrance-presets';
import { stepAnalyticalSpring } from '../../animations/spring-physics';
import {
  DEFAULT_ISLAND_GLASS_MATERIAL,
  type IslandGlassMaterialSettings,
} from '../../design-system/liquid-glass/LiquidGlassOptics';
import type { GlassMaterialVariant } from '../../types/liquidGlass';
import { DynamicIslandGlass } from '../dynamic-island/DynamicIslandGlass';
import { DEFAULT_LIGHTING_CONFIG } from '../dynamic-island/DynamicIsland';
import {
  StudioBadge,
  StudioButton,
  StudioSection,
  StudioSelect,
  StudioSlider,
  StudioToggle,
} from '../studio/StudioPrimitives';

type PreviewModeId = 'compact' | 'hover' | 'notification' | 'media' | 'expanded';
type BackdropId = 'colorful' | 'bright' | 'dark' | 'sunset';

interface MotionLabDraft {
  presetA: EntrancePresetId;
  presetB: EntrancePresetId;
  exitPreset: EntrancePresetId;
  syncExitWithEntrance: boolean;
  compareAB: boolean;
  silhouette: 'dynamic_island' | 'notch';
  mode: PreviewModeId;
  variant: GlassMaterialVariant;
  backdrop: BackdropId;
  slowMo: number;
  durationScale: number;
  intensity: number;
  stiffness: number;
  damping: number;
  mass: number;
  previewScale: number;
  opacity: number;
  blur: number;
  refraction: number;
  edgeLighting: number;
  shadowDepth: number;
}

const DEFAULT_DRAFT: MotionLabDraft = {
  presetA: 'gravity_pull',
  presetB: 'materialize',
  exitPreset: 'materialize',
  syncExitWithEntrance: true,
  compareAB: false,
  silhouette: 'dynamic_island',
  mode: 'compact',
  variant: 'regular',
  backdrop: 'colorful',
  slowMo: 1,
  durationScale: 1,
  intensity: 0.65,
  stiffness: 420,
  damping: 34,
  mass: 0.85,
  previewScale: 1,
  opacity: DEFAULT_ISLAND_GLASS_MATERIAL.opacity,
  blur: DEFAULT_ISLAND_GLASS_MATERIAL.blur,
  refraction: DEFAULT_ISLAND_GLASS_MATERIAL.refraction,
  edgeLighting: DEFAULT_ISLAND_GLASS_MATERIAL.edge_lighting_intensity,
  shadowDepth: DEFAULT_ISLAND_GLASS_MATERIAL.depth,
};

const PRESET_LABELS: Record<EntrancePresetId, string> = {
  materialize: 'Materialize (New)',
  magnetic_snap: 'Magnetic Snap (New)',
  liquid_bloom: 'Liquid Bloom (New)',
  gravity_pull: 'Gravity Pull (Refined)',
  tumble_drop: 'Tumble Drop (Refined)',
  loading_dots: 'Loading Dots',
  top_edge_liquid_reveal: 'Top Edge Liquid Reveal (Refined)',
  liquid_drip: 'Liquid Drip',
  liquid_drop: 'Water Drop (Refined)',
  liquid_ink: 'Liquid Ink',
  elastic_spring: 'Elastic Spring (Refined)',
  morphing_blob: 'Morphing Blob',
  liquid_wave: 'Liquid Wave',
  glass_unfold: 'Glass Unfold',
  light_sweep: 'Light Sweep',
  minimal_fade: 'Minimal Fade',
};

const MODE_GEOMETRY: Record<
  PreviewModeId,
  { label: string; width: number; height: number; radius: number }
> = {
  compact: { label: 'Compact', width: 264, height: 42, radius: 21 },
  hover: { label: 'Hover', width: 328, height: 46, radius: 23 },
  notification: { label: 'Notification', width: 424, height: 88, radius: 28 },
  media: { label: 'Media', width: 416, height: 168, radius: 32 },
  expanded: { label: 'Expanded', width: 436, height: 210, radius: 34 },
};

const BACKDROPS: Record<
  BackdropId,
  { label: string; css: string; luminance: number; color: string }
> = {
  colorful: {
    label: 'Vibrant Wallpaper',
    css: 'linear-gradient(135deg, #1d4ed8 0%, #6d28d9 48%, #db2777 100%)',
    luminance: 0.34,
    color: '#5B4CE6',
  },
  bright: {
    label: 'Bright Desktop App',
    css: 'linear-gradient(180deg, #f8fafc 0%, #e2e8f0 55%, #cbd5e1 100%)',
    luminance: 0.89,
    color: '#EDF2F7',
  },
  dark: {
    label: 'Dark Studio Desktop',
    css: 'radial-gradient(circle at 20% 20%, #1e293b 0%, #0f172a 55%, #020617 100%)',
    luminance: 0.08,
    color: '#0F172A',
  },
  sunset: {
    label: 'Warm Sunset Horizon',
    css: 'linear-gradient(135deg, #f97316 0%, #ec4899 52%, #312e81 100%)',
    luminance: 0.44,
    color: '#EC4899',
  },
};

function computeSpringTelemetry(stiffness: number, damping: number, mass: number) {
  const zeta = damping / (2 * Math.sqrt(Math.max(1, stiffness) * Math.max(0.05, mass)));
  const config = { stiffness, damping, mass, restDelta: 0.001, restSpeed: 0.01 };
  let state = { value: 0, velocity: 0, settled: false };
  const dt = 1 / 120;
  let peak = 0;
  let settleMs = 0;
  const pts: Array<{ x: number; y: number }> = [{ x: 0, y: 0 }];
  for (let i = 1; i <= 180; i++) {
    state = stepAnalyticalSpring(state, 1, config, dt);
    if (state.value > peak) peak = state.value;
    if (i % 3 === 0) {
      pts.push({ x: (i / 180) * 100, y: state.value });
    }
    if (state.settled && settleMs === 0) {
      settleMs = Math.round(i * dt * 1000);
    }
  }
  if (settleMs === 0) settleMs = 1500;
  const overshootPct = Math.max(0, (peak - 1) * 100);
  const path = pts
    .map((p, idx) => {
      const sy = 36 - Math.max(-0.1, Math.min(1.35, p.y)) * 24;
      return `${idx === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${sy.toFixed(1)}`;
    })
    .join(' ');
  return { zeta, overshootPct, settleMs, path };
}

function LabIslandSampleContent({ mode }: { mode: PreviewModeId }) {
  if (mode === 'compact' || mode === 'hover') {
    return (
      <div className="flex h-full w-full items-center justify-between px-4 text-fg-primary">
        <div className="flex items-center gap-2">
          <span className="flex h-5 w-5 items-center justify-center rounded-full bg-gradient-to-br from-sky-400 to-indigo-500 text-white shadow-sm">
            <Music2 className="h-3 w-3" />
          </span>
          <span className="text-[12px] font-semibold tracking-tight">
            {mode === 'hover' ? 'Midnight Reflections' : 'Now Playing'}
          </span>
        </div>
        <span className="text-[11px] font-medium tabular-nums text-fg-secondary">
          {mode === 'hover' ? '2:14 / 3:48' : '120Hz'}
        </span>
      </div>
    );
  }
  if (mode === 'notification') {
    return (
      <div className="flex h-full w-full items-center gap-3 px-4 text-fg-primary">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 text-fg-primary">
          <Bell className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[12.5px] font-semibold leading-tight">
            WinTheme Dynamic Island
          </p>
          <p className="truncate text-[11px] text-fg-secondary">
            Real production surface &amp; choreography preview
          </p>
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-full w-full flex-col justify-between p-4 text-fg-primary">
      <div className="flex items-center gap-3">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-indigo-400 via-fuchsia-500 to-amber-400 text-white shadow-md">
          <Music2 className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <p className="truncate text-[13px] font-semibold">Liquid Glass Symphony</p>
          <p className="truncate text-[11px] text-fg-secondary">
            {mode === 'media' ? 'Production Media Surface' : 'Production Expanded Hub Surface'}
          </p>
        </div>
        <span className="rounded-full bg-white/12 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-fg-secondary">
          Live
        </span>
      </div>
      <div className="space-y-1.5">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
          <div className="h-full w-3/5 rounded-full bg-white/85" />
        </div>
        <div className="flex items-center justify-between text-[10px] tabular-nums text-fg-tertiary">
          <span>2:14</span>
          <span>Production WebGL / CSS Material</span>
          <span>-1:34</span>
        </div>
      </div>
    </div>
  );
}

/**
 * Motion & Glass Test Lab — renders real production `<DynamicIslandGlass>` instances with
 * isolated draft motion & optical overrides (zero mutation of persisted app settings).
 */
export function MotionTestLabPanel() {
  const [draft, setDraft] = useState<MotionLabDraft>(DEFAULT_DRAFT);
  const [hoveredA, setHoveredA] = useState(false);
  const [hoveredB, setHoveredB] = useState(false);
  const [pressedA, setPressedA] = useState(false);
  const [pressedB, setPressedB] = useState(false);
  const [stageA, setStageA] = useState<EntranceStage>('COMPLETE');
  const [stageB, setStageB] = useState<EntranceStage>('COMPLETE');
  const [replayNonce, setReplayNonce] = useState(0);
  const [exitNonce, setExitNonce] = useState(0);
  const cycleTimerRef = useRef<number | null>(null);

  const patch = useCallback(<K extends keyof MotionLabDraft>(key: K, value: MotionLabDraft[K]) => {
    setDraft((prev) => ({ ...prev, [key]: value }));
  }, []);

  const geom = MODE_GEOMETRY[draft.mode];
  const bg = BACKDROPS[draft.backdrop];
  const activeExitPreset = draft.syncExitWithEntrance ? draft.presetA : draft.exitPreset;
  const effectiveDurationScale = Number((draft.durationScale / draft.slowMo).toFixed(2));

  const draftMaterial = useMemo<Partial<IslandGlassMaterialSettings>>(
    () => ({
      ...DEFAULT_ISLAND_GLASS_MATERIAL,
      opacity: draft.opacity,
      blur: draft.blur,
      refraction: draft.refraction,
      edge_lighting_intensity: draft.edgeLighting,
      specular_intensity: draft.edgeLighting,
      inner_shadow_intensity: draft.shadowDepth,
      depth: draft.shadowDepth,
      backdrop_lensing: false,
    }),
    [draft.opacity, draft.blur, draft.refraction, draft.edgeLighting, draft.shadowDepth]
  );

  const springOverride = useMemo(
    () => ({
      stiffness: draft.stiffness,
      damping: draft.damping,
      mass: draft.mass,
    }),
    [draft.stiffness, draft.damping, draft.mass]
  );

  const springTelemetry = useMemo(
    () => computeSpringTelemetry(draft.stiffness, draft.damping, draft.mass),
    [draft.stiffness, draft.damping, draft.mass]
  );

  const triggerEntrance = useCallback(() => {
    if (cycleTimerRef.current !== null) {
      window.clearTimeout(cycleTimerRef.current);
      cycleTimerRef.current = null;
    }
    setExitNonce(0);
    setReplayNonce((n) => n + 1);
  }, []);

  const triggerExit = useCallback(() => {
    if (cycleTimerRef.current !== null) {
      window.clearTimeout(cycleTimerRef.current);
      cycleTimerRef.current = null;
    }
    setExitNonce((n) => n + 1);
  }, []);

  const triggerExitThenEnter = useCallback(() => {
    if (cycleTimerRef.current !== null) {
      window.clearTimeout(cycleTimerRef.current);
      cycleTimerRef.current = null;
    }
    setExitNonce((n) => n + 1);
    const delayMs = Math.round(780 * effectiveDurationScale);
    cycleTimerRef.current = window.setTimeout(() => {
      cycleTimerRef.current = null;
      setExitNonce(0);
      setReplayNonce((n) => n + 1);
    }, delayMs);
  }, [effectiveDurationScale]);

  const resetDraft = useCallback(() => {
    setDraft(DEFAULT_DRAFT);
    setExitNonce(0);
    setReplayNonce((n) => n + 1);
  }, []);

  const stageBackdrop = useMemo(
    () => ({ luminance: bg.luminance, color: bg.color, contrast: 0.35 }),
    [bg.luminance, bg.color]
  );

  const renderPreviewSurface = (
    slot: 'A' | 'B',
    preset: EntrancePresetId,
    exitPreset: EntrancePresetId,
    hovered: boolean,
    setHovered: (v: boolean) => void,
    pressed: boolean,
    setPressed: (v: boolean) => void,
    stage: EntranceStage,
    setStage: (s: EntranceStage) => void
  ) => (
    <div
      data-motion-lab-slot={slot}
      className="relative flex min-h-[280px] flex-col overflow-hidden rounded-2xl border border-[var(--border-default)]"
      style={{ background: bg.css }}
    >
      {/* Top slot telemetry strip */}
      <div className="pointer-events-none z-20 flex items-center justify-between px-3 py-2 text-[10.5px] font-medium">
        <span className="rounded-full bg-black/45 px-2.5 py-0.5 text-white backdrop-blur-md">
          {draft.compareAB ? `Slot ${slot}: ` : ''}
          {PRESET_LABELS[preset]}
        </span>
        <span className="rounded-full bg-black/45 px-2 py-0.5 font-mono text-[10px] text-white/90 backdrop-blur-md">
          {stage}
        </span>
      </div>

      {/* Screen-top anchor stage (Notch attaches at y=0, Dynamic Island floats with 16px top offset) */}
      <div
        className="relative flex flex-1 items-start justify-center overflow-visible"
        style={{
          paddingTop: draft.silhouette === 'notch' ? 0 : 16,
          transform: `scale(${draft.previewScale})`,
          transformOrigin: 'top center',
        }}
      >
        <div
          onMouseDown={() => setPressed(true)}
          onMouseUp={() => setPressed(false)}
          onMouseLeave={() => {
            setPressed(false);
            setHovered(false);
          }}
        >
          <DynamicIslandGlass
            variant={draft.variant}
            silhouette={draft.silhouette}
            isDesktopOverlay={false}
            stageBackdrop={stageBackdrop}
            width={geom.width}
            height={geom.height}
            radius={geom.radius}
            hovered={hovered}
            pressed={pressed}
            isPlaying={draft.mode === 'media'}
            hasMediaSession={draft.mode === 'media' || draft.mode === 'compact' || draft.mode === 'hover'}
            visualizerActive={false}
            lighting={DEFAULT_LIGHTING_CONFIG}
            material={draftMaterial}
            springOverride={springOverride}
            topOffsetPx={draft.silhouette === 'notch' ? 0 : 16}
            entrance={{
              enabled: true,
              notch_preset: preset,
              island_preset: preset,
              duration_ms: Math.min(2000, Math.max(300, Math.round(900 * effectiveDurationScale))),
              intensity: draft.intensity,
            }}
            entranceReplay={
              replayNonce > 0
                ? { nonce: replayNonce, preset, surface: draft.silhouette, force: true }
                : undefined
            }
            exitRequest={
              exitNonce > 0
                ? { nonce: exitNonce, preset: exitPreset, force: true }
                : null
            }
            onEntranceStage={setStage}
            onMouseEnter={() => setHovered(true)}
            onMouseLeave={() => {
              setHovered(false);
              setPressed(false);
            }}
            onClick={() => {
              patch('mode', draft.mode === 'compact' ? 'expanded' : 'compact');
            }}
          >
            <LabIslandSampleContent mode={draft.mode} />
          </DynamicIslandGlass>
        </div>
      </div>

      <div className="pointer-events-none z-10 flex items-center justify-between px-3 py-1.5 text-[10px] text-white/80">
        <span className="rounded bg-black/35 px-1.5 py-0.5 backdrop-blur-sm">
          {draft.silhouette === 'notch' ? 'MacBook Notch' : 'Dynamic Island'} · {geom.width}×{geom.height}px
        </span>
        <span className="rounded bg-black/35 px-1.5 py-0.5 backdrop-blur-sm">
          Hover or click Island to test live spring morph
        </span>
      </div>
    </div>
  );

  return (
    <StudioSection
      title="Dynamic Island Motion & Entrance Lab"
      description="Production-renderer sandbox for entrance/exit choreography, spring physics, Notch ↔ Island shape interpolation, and A/B preset comparison. All controls stay strictly in draft state and never modify persisted settings."
      right={
        <div className="flex flex-wrap items-center gap-2">
          <StudioBadge label="Draft Only" active />
          <StudioButton variant="secondary" size="sm" onClick={resetDraft}>
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Draft
          </StudioButton>
        </div>
      }
    >
      <div data-motion-test-lab className="space-y-4">
        {/* Top Playback & Mode Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--app-bg)]/60 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <StudioButton variant="primary" size="sm" onClick={triggerEntrance}>
              <Play className="h-3.5 w-3.5" />
              Replay Entrance
            </StudioButton>
            <StudioButton variant="secondary" size="sm" onClick={triggerExit}>
              <LogOut className="h-3.5 w-3.5" />
              Play Exit
            </StudioButton>
            <StudioButton variant="secondary" size="sm" onClick={triggerExitThenEnter}>
              <RefreshCw className="h-3.5 w-3.5" />
              Exit → Restore
            </StudioButton>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] p-0.5 text-[11px]">
              {([0.25, 0.5, 1] as const).map((speed) => (
                <button
                  key={speed}
                  type="button"
                  onClick={() => patch('slowMo', speed)}
                  className={`rounded-md px-2 py-0.5 font-mono transition ${
                    draft.slowMo === speed
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {speed}×
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)] p-0.5 text-[11px]">
              {(['dynamic_island', 'notch'] as const).map((s) => (
                <button
                  key={s}
                  type="button"
                  onClick={() => patch('silhouette', s)}
                  className={`rounded-md px-2.5 py-0.5 font-medium transition ${
                    draft.silhouette === s
                      ? 'bg-[var(--accent)] text-white'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {s === 'notch' ? 'Notch' : 'Dynamic Island'}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Shape State + A/B Switcher */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
              Entrance Effect {draft.compareAB ? '(Slot A — Baseline)' : ''}
            </label>
            <StudioSelect
              value={draft.presetA}
              onChange={(e) => {
                patch('presetA', e.target.value as EntrancePresetId);
                setExitNonce(0);
                setReplayNonce((n) => n + 1);
              }}
            >
              {ENTRANCE_PRESET_IDS.map((id) => (
                <option key={id} value={id}>
                  {PRESET_LABELS[id]}
                </option>
              ))}
            </StudioSelect>
          </div>

          {draft.compareAB ? (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Slot B — Experimental Compare
              </label>
              <StudioSelect
                value={draft.presetB}
                onChange={(e) => {
                  patch('presetB', e.target.value as EntrancePresetId);
                  setExitNonce(0);
                  setReplayNonce((n) => n + 1);
                }}
              >
                {ENTRANCE_PRESET_IDS.map((id) => (
                  <option key={id} value={id}>
                    {PRESET_LABELS[id]}
                  </option>
                ))}
              </StudioSelect>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                Exit Effect
              </label>
              <StudioSelect
                value={activeExitPreset}
                disabled={draft.syncExitWithEntrance}
                onChange={(e) => patch('exitPreset', e.target.value as EntrancePresetId)}
              >
                {ENTRANCE_PRESET_IDS.map((id) => (
                  <option key={id} value={id}>
                    {PRESET_LABELS[id]}
                  </option>
                ))}
              </StudioSelect>
            </div>
          )}

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
              Presentation State (Morph Target)
            </label>
            <StudioSelect
              value={draft.mode}
              onChange={(e) => patch('mode', e.target.value as PreviewModeId)}
            >
              {(Object.keys(MODE_GEOMETRY) as PreviewModeId[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_GEOMETRY[m].label} ({MODE_GEOMETRY[m].width}×{MODE_GEOMETRY[m].height})
                </option>
              ))}
            </StudioSelect>
          </div>

          <div>
            <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
              Backdrop Environment
            </label>
            <StudioSelect
              value={draft.backdrop}
              onChange={(e) => patch('backdrop', e.target.value as BackdropId)}
            >
              {(Object.keys(BACKDROPS) as BackdropId[]).map((b) => (
                <option key={b} value={b}>
                  {BACKDROPS[b].label}
                </option>
              ))}
            </StudioSelect>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <StudioToggle
            checked={draft.compareAB}
            onChange={(v) => patch('compareAB', v)}
            label="Side-by-Side A/B Comparison"
            description="Compare two entrance effects simultaneously over identical geometry & background."
          />
          {!draft.compareAB && (
            <StudioToggle
              checked={draft.syncExitWithEntrance}
              onChange={(v) => patch('syncExitWithEntrance', v)}
              label="Mirror Entrance Preset for Exit"
            />
          )}
        </div>

        {/* Live Production Preview Stage(s) */}
        <div
          className={
            draft.compareAB ? 'grid grid-cols-1 gap-4 xl:grid-cols-2' : 'grid grid-cols-1'
          }
        >
          {renderPreviewSurface(
            'A',
            draft.presetA,
            activeExitPreset,
            hoveredA,
            setHoveredA,
            pressedA,
            setPressedA,
            stageA,
            setStageA
          )}
          {draft.compareAB &&
            renderPreviewSurface(
              'B',
              draft.presetB,
              draft.presetB,
              hoveredB,
              setHoveredB,
              pressedB,
              setPressedB,
              stageB,
              setStageB
            )}
        </div>

        {/* Spring Physics + Optical Draft Parameter Grid */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          {/* Spring Physics Card */}
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--app-bg)]/50 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-primary)]">
                <Sparkles className="h-3.5 w-3.5 text-[var(--accent)]" />
                Spring Physics &amp; Choreography
              </div>
              <span className="font-mono text-[10.5px] text-[var(--text-secondary)]">
                ζ={springTelemetry.zeta.toFixed(2)} · Over={springTelemetry.overshootPct.toFixed(1)}% · {springTelemetry.settleMs}ms
              </span>
            </div>

            {/* Live Analytical Spring Trajectory Preview */}
            <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-1)]/70 px-2.5 py-1.5">
              <svg viewBox="0 0 100 40" className="h-10 w-full overflow-visible">
                <line
                  x1="0"
                  y1="12"
                  x2="100"
                  y2="12"
                  stroke="currentColor"
                  strokeOpacity="0.2"
                  strokeDasharray="2 2"
                  strokeWidth="0.6"
                />
                <path
                  d={springTelemetry.path}
                  fill="none"
                  stroke="var(--accent)"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                />
              </svg>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <StudioSlider
                label="Spring Stiffness (k)"
                value={draft.stiffness}
                min={180}
                max={640}
                step={10}
                valueLabel={`${draft.stiffness}`}
                onChange={(v) => patch('stiffness', v)}
              />
              <StudioSlider
                label="Spring Damping (c)"
                value={draft.damping}
                min={14}
                max={56}
                step={1}
                valueLabel={`${draft.damping}`}
                onChange={(v) => patch('damping', v)}
              />
              <StudioSlider
                label="Spring Mass (m)"
                value={draft.mass}
                min={0.5}
                max={1.8}
                step={0.05}
                valueLabel={`${draft.mass.toFixed(2)}`}
                onChange={(v) => patch('mass', v)}
              />
              <StudioSlider
                label="Entrance Intensity / Overshoot"
                value={draft.intensity}
                min={0}
                max={1}
                step={0.05}
                valueLabel={`${Math.round(draft.intensity * 100)}%`}
                onChange={(v) => patch('intensity', v)}
              />
              <StudioSlider
                label="Duration Scale"
                value={draft.durationScale}
                min={0.5}
                max={2.0}
                step={0.05}
                valueLabel={`${draft.durationScale.toFixed(2)}×`}
                onChange={(v) => patch('durationScale', v)}
              />
              <StudioSlider
                label="Preview Scale"
                value={draft.previewScale}
                min={0.75}
                max={1.25}
                step={0.05}
                valueLabel={`${Math.round(draft.previewScale * 100)}%`}
                onChange={(v) => patch('previewScale', v)}
              />
            </div>
          </div>

          {/* Optical Draft Overrides Card */}
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--app-bg)]/50 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-[var(--text-primary)]">
                <Layers className="h-3.5 w-3.5 text-[var(--accent)]" />
                Glass Optics Draft Overrides
              </div>
              <div className="inline-flex items-center gap-1 text-[10.5px]">
                <SplitSquareHorizontal className="h-3 w-3 text-[var(--text-tertiary)]" />
                <span className="capitalize text-[var(--text-secondary)]">{draft.variant}</span>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-[11px] font-medium text-[var(--text-secondary)]">
                  Material Variant
                </label>
                <StudioSelect
                  value={draft.variant}
                  onChange={(e) => patch('variant', e.target.value as GlassMaterialVariant)}
                >
                  <option value="clear">Clear</option>
                  <option value="regular">Regular</option>
                  <option value="thick">Frosted (Thick)</option>
                  <option value="tinted">Tinted</option>
                </StudioSelect>
              </div>
              <StudioSlider
                label="Opacity"
                value={draft.opacity}
                min={0.08}
                max={0.92}
                step={0.02}
                valueLabel={`${Math.round(draft.opacity * 100)}%`}
                onChange={(v) => patch('opacity', v)}
              />
              <StudioSlider
                label="Blur Radius"
                value={draft.blur}
                min={0}
                max={36}
                step={1}
                valueLabel={`${draft.blur}px`}
                onChange={(v) => patch('blur', v)}
              />
              <StudioSlider
                label="Refraction"
                value={draft.refraction}
                min={0}
                max={1}
                step={0.02}
                valueLabel={`${Math.round(draft.refraction * 100)}%`}
                onChange={(v) => patch('refraction', v)}
              />
              <StudioSlider
                label="Edge Lighting & Specular"
                value={draft.edgeLighting}
                min={0}
                max={1}
                step={0.02}
                valueLabel={`${Math.round(draft.edgeLighting * 100)}%`}
                onChange={(v) => patch('edgeLighting', v)}
              />
              <StudioSlider
                label="Shadow & Optical Depth"
                value={draft.shadowDepth}
                min={0}
                max={1}
                step={0.02}
                valueLabel={`${Math.round(draft.shadowDepth * 100)}%`}
                onChange={(v) => patch('shadowDepth', v)}
              />
            </div>
          </div>
        </div>
      </div>
    </StudioSection>
  );
}
