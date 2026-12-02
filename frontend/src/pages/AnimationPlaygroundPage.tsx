import { useState } from 'react';
import { motion } from 'framer-motion';
import { Sliders, Sparkles } from 'lucide-react';
import { useMotionEngine } from '../animations/motion-provider';
import {
  SPRING_PRESETS,
  SPRING_PRESET_META,
  type SpringPresetName,
} from '../animations/spring-presets';
import { accessibleSpring } from '../animations/reduced-motion';
import { DynamicIsland } from '../components/island/DynamicIsland';
import {
  SpringButton,
  type SpringButtonState,
} from '../components/motion/SpringButton';
import { SpringDock } from '../components/motion/SpringDock';
import { SpringPanel } from '../components/motion/SpringPanel';
import { SpringPopover } from '../components/motion/SpringPopover';
import { SpringToggle } from '../components/motion/SpringToggle';
import { buildGlassSurfaceStyle } from '../design-system/materials';
import { TYPOGRAPHY_TOKENS } from '../design-system/typography';
import { useAppStore } from '../stores/useAppStore';
import type { DynamicIslandMode } from '../types/liquidGlass';

export function AnimationPlaygroundPage() {
  const { preset, customSpring, activeSpring, reducedMotion, setPreset, setCustomSpring } =
    useMotionEngine();
  const appearance = useAppStore((s) => s.appearance);
  const workspace = useAppStore((s) => s.workspace);
  const islandState = useAppStore((s) => s.islandState);

  const [islandDemoMode, setIslandDemoMode] = useState<DynamicIslandMode>('compact');
  const [toggleChecked, setToggleChecked] = useState(true);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [btnState, setBtnState] = useState<SpringButtonState>('idle');
  const [snappedPos, setSnappedPos] = useState<{ x: number; y: number }>({ x: 24, y: 24 });

  const accent = appearance?.accent_color ?? '#00E5FF';
  const spring = accessibleSpring(activeSpring, reducedMotion);

  const handlePresetClick = (id: Exclude<SpringPresetName, 'custom'>) => {
    setPreset(id);
    const p = SPRING_PRESETS[id];
    setCustomSpring({ stiffness: p.stiffness, damping: p.damping, mass: p.mass });
  };

  const handleButtonCycle = () => {
    setBtnState('loading');
    window.setTimeout(() => {
      setBtnState('success');
      window.setTimeout(() => setBtnState('idle'), 1200);
    }, 850);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 style={TYPOGRAPHY_TOKENS['heading-large']} className="text-white">
            Global Spring Motion Playground
          </h1>
          <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-0.5 text-slate-400">
            Tune stiffness, damping, and mass globally across Dynamic Island, Dock, Panels, Toggles, and Widgets.
          </p>
        </div>

        <div className="rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 font-tabular text-xs text-slate-300">
          Active: <span className="font-semibold text-cyan-300 uppercase">{preset}</span> · k=
          {activeSpring.stiffness} c={activeSpring.damping} m={activeSpring.mass}
        </div>
      </div>

      {/* 7. Animation Preset Selector + Live Stiffness/Damping/Mass Sliders */}
      <SpringPanel variant="regular" className="space-y-4 p-5" adaptiveTintHex={accent}>
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-cyan-400" />
          <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
            Spring Preset & Physics Tuner
          </h2>
        </div>

        <div className="grid grid-cols-2 gap-2.5 md:grid-cols-5">
          {SPRING_PRESET_META.map((meta) => {
            const active = preset === meta.id;
            const p = SPRING_PRESETS[meta.id];
            return (
              <button
                key={meta.id}
                onClick={() => handlePresetClick(meta.id)}
                className={`rounded-xl border p-3 text-left transition ${
                  active
                    ? 'border-cyan-400/60 bg-cyan-400/15 text-white'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                <p style={TYPOGRAPHY_TOKENS['body-medium']} className="font-semibold">
                  {meta.label}
                </p>
                <p style={TYPOGRAPHY_TOKENS.caption} className="mt-0.5 font-tabular opacity-75">
                  k={p.stiffness} · c={p.damping} · m={p.mass}
                </p>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-4 rounded-2xl border border-white/10 bg-black/25 p-4 md:grid-cols-3 font-tabular">
          <label className="space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-300">Stiffness</span>
              <span className="text-cyan-300">{customSpring.stiffness}</span>
            </div>
            <input
              type="range"
              min={60}
              max={600}
              step={10}
              value={customSpring.stiffness}
              onChange={(e) => {
                setPreset('custom');
                setCustomSpring({ ...customSpring, stiffness: Number(e.target.value) });
              }}
              className="w-full accent-cyan-400"
            />
          </label>

          <label className="space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-300">Damping</span>
              <span className="text-cyan-300">{customSpring.damping}</span>
            </div>
            <input
              type="range"
              min={8}
              max={50}
              step={1}
              value={customSpring.damping}
              onChange={(e) => {
                setPreset('custom');
                setCustomSpring({ ...customSpring, damping: Number(e.target.value) });
              }}
              className="w-full accent-cyan-400"
            />
          </label>

          <label className="space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-300">Mass</span>
              <span className="text-cyan-300">{customSpring.mass.toFixed(2)}</span>
            </div>
            <input
              type="range"
              min={0.5}
              max={2.0}
              step={0.05}
              value={customSpring.mass}
              onChange={(e) => {
                setPreset('custom');
                setCustomSpring({ ...customSpring, mass: Number(e.target.value) });
              }}
              className="w-full accent-cyan-400"
            />
          </label>
        </div>
      </SpringPanel>

      {/* 1. Dynamic Island Expansion + 2. Floating Glass Panel / Popover + 3. Spring Button + 6. Spring Toggle */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpringPanel variant="thin" className="space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
              1. Dynamic Island Elastic Expansion
            </h2>
            <div className="flex gap-1.5">
              {(['compact', 'media', 'expanded'] as DynamicIslandMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => setIslandDemoMode(m)}
                  className={`rounded-lg border px-2.5 py-1 text-[11px] capitalize ${
                    islandDemoMode === m
                      ? 'border-cyan-400/60 bg-cyan-400/20 text-white'
                      : 'border-white/10 bg-white/5 text-slate-300'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div className="flex min-h-[235px] items-start justify-center rounded-2xl border border-white/10 bg-black/30 pt-4">
            {islandState && (
              <DynamicIsland
                state={{ ...islandState, mode: islandDemoMode }}
                accentHex={accent}
                onModeChange={setIslandDemoMode}
              />
            )}
          </div>
        </SpringPanel>

        <SpringPanel variant="thin" className="space-y-4 p-5">
          <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
            2, 3 & 6. Floating Panel, Spring Button & Toggle
          </h2>

          <div className="relative flex flex-wrap items-center gap-3">
            <SpringButton variant="primary" accentHex={accent} state={btnState} onClick={handleButtonCycle}>
              <Sparkles className="h-3.5 w-3.5" />
              {btnState === 'loading'
                ? 'Applying...'
                : btnState === 'success'
                ? 'Applied'
                : 'Test Spring Action'}
            </SpringButton>

            <SpringButton variant="glass" onClick={() => setPopoverOpen((v) => !v)}>
              Toggle Floating Popover
            </SpringButton>

            <SpringPopover
              open={popoverOpen}
              onClose={() => setPopoverOpen(false)}
              accentHex={accent}
              className="absolute left-0 top-12 w-72 p-4"
            >
              <p style={TYPOGRAPHY_TOKENS['body-medium']} className="font-semibold text-white">
                Spring Liquid Popover
              </p>
              <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-1 text-slate-300">
                Uses shared motion tokens and GPU-accelerated transform + opacity interpolation.
              </p>
            </SpringPopover>
          </div>

          <SpringToggle
            checked={toggleChecked}
            onChange={setToggleChecked}
            label="Liquid Glass Spring Switch"
            description="Test immediate spring thumb response against live physics sliders."
            accentHex={accent}
          />
        </SpringPanel>
      </div>

      {/* 4. Dock Magnification + 5. Draggable Widget with Snap Guide */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <SpringPanel variant="regular" className="space-y-4 p-5">
          <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
            4. Dock Magnification Physics
          </h2>
          <div className="rounded-2xl border border-white/10 bg-black/30 py-8">
            {workspace && <SpringDock config={workspace.dock} accentHex={accent} />}
          </div>
        </SpringPanel>

        <SpringPanel variant="regular" className="space-y-3 p-5">
          <div className="flex items-center justify-between">
            <h2 style={TYPOGRAPHY_TOKENS['heading-medium']} className="text-white">
              5. Draggable Widget (Snap-to-Grid)
            </h2>
            <span style={TYPOGRAPHY_TOKENS.caption} className="font-tabular text-slate-400">
              x={snappedPos.x} · y={snappedPos.y}
            </span>
          </div>

          <div className="relative h-44 overflow-hidden rounded-2xl border border-white/10 bg-[radial-gradient(#ffffff18_1px,transparent_1px)] [background-size:24px_24px]">
            <motion.div
              drag={!reducedMotion}
              dragElastic={0.14}
              dragMomentum={false}
              animate={{ x: snappedPos.x, y: snappedPos.y }}
              onDragEnd={(_, info) => {
                const rawX = Math.max(8, Math.min(240, snappedPos.x + info.offset.x));
                const rawY = Math.max(8, Math.min(88, snappedPos.y + info.offset.y));
                setSnappedPos({
                  x: Math.round(rawX / 24) * 24,
                  y: Math.round(rawY / 24) * 24,
                });
              }}
              whileDrag={{ scale: 1.04 }}
              transition={spring}
              style={{
                ...buildGlassSurfaceStyle('thin', { radius: 'md', elevated: true, reflection: true }),
                willChange: 'transform',
              }}
              className="absolute w-44 cursor-grab p-3.5 active:cursor-grabbing"
            >
              <p style={TYPOGRAPHY_TOKENS['micro-label']} className="text-cyan-300">
                Snap Widget
              </p>
              <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-1 text-slate-200">
                Drag and release to snap cleanly to 24px guides.
              </p>
            </motion.div>
          </div>
        </SpringPanel>
      </div>
    </div>
  );
}
