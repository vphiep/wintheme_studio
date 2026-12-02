import { MonitorPlay, PowerOff } from 'lucide-react';
import { GLASS_MATERIALS } from '../design-system/materials';
import { GlassButton, GlassPanel, GlassToggle } from '../components/glass';
import { GlassDock } from '../components/dock/GlassDock';
import { GlassWidgetsGrid } from '../components/widgets/GlassWidgetsGrid';
import { SafetyBanner } from '../components/SafetyBanner';
import { tauriClient } from '../services/tauriClient';
import { useAppStore } from '../stores/useAppStore';
import type { GlassMaterialVariant } from '../types/liquidGlass';

const VARIANTS: GlassMaterialVariant[] = [
  'ultra-thin',
  'thin',
  'regular',
  'thick',
  'dark',
  'light',
];

export function LiquidGlassPage() {
  const workspace = useAppStore((s) => s.workspace);
  const islandState = useAppStore((s) => s.islandState);
  const appearance = useAppStore((s) => s.appearance);
  const desktopShellOpen = useAppStore((s) => s.desktopShellOpen);
  const saveWorkspace = useAppStore((s) => s.saveWorkspace);
  const launchDesktopShell = useAppStore((s) => s.launchDesktopShell);
  const closeDesktopShell = useAppStore((s) => s.closeDesktopShell);

  if (!workspace || !islandState) return null;
  const accent = appearance?.accent_color ?? '#0A84FF';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            Liquid Glass Desktop Environment
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Configure the 6 glass materials, Floating Glass Dock, and launch the full Custom Desktop Shell.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          {desktopShellOpen ? (
            <GlassButton variant="danger" onClick={() => void closeDesktopShell()}>
              <PowerOff className="h-3.5 w-3.5" />
              Exit Desktop Shell
            </GlassButton>
          ) : (
            <GlassButton
              variant="primary"
              accentHex={accent}
              onClick={() => void launchDesktopShell(0)}
            >
              <MonitorPlay className="h-3.5 w-3.5" />
              Launch Liquid Glass Desktop
            </GlassButton>
          )}
        </div>
      </div>

      <SafetyBanner
        title="How to Use Liquid Glass Desktop vs Native Windows Taskbar"
        description="Click 'Launch Liquid Glass Desktop' to open the Apple-inspired full-screen desktop shell (Top Status Bar + Dynamic Island + Floating Dock + Clock/Calendar/System Widgets + Control Center). Your Windows Explorer taskbar remains safe underneath—click 'Exit' or press Exit Desktop Shell anytime to return."
      />

      {/* 6 Glass Material Variants */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {VARIANTS.map((variant) => {
          const spec = GLASS_MATERIALS[variant];
          const selected = workspace.active_material === variant;
          return (
            <GlassPanel
              key={variant}
              variant={variant}
              interactive
              elevated={selected}
              adaptiveTintHex={workspace.adaptive_wallpaper_tint ? accent : undefined}
              onClick={() =>
                void saveWorkspace({
                  ...workspace,
                  active_material: variant,
                  dock: { ...workspace.dock, material: variant },
                })
              }
              className={`p-4 ${selected ? 'ring-2 ring-sky-400/70' : ''}`}
            >
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold">{spec.label}</p>
                {selected && (
                  <span className="rounded-full bg-white/20 px-2 py-0.5 text-[10px] font-semibold">
                    ACTIVE
                  </span>
                )}
              </div>
              <p className="mt-1.5 text-[11px] opacity-80">{spec.description}</p>
            </GlassPanel>
          );
        })}
      </div>

      <GlassToggle
        checked={workspace.adaptive_wallpaper_tint}
        onChange={(checked) =>
          void saveWorkspace({ ...workspace, adaptive_wallpaper_tint: checked })
        }
        label="Adaptive Wallpaper & Accent Luminance Tinting"
        description="Subtly harmonizes glass highlights and borders with the active Windows accent."
        accentHex={accent}
      />

      {/* Interactive Floating Glass Dock Preview & Controls */}
      <GlassPanel variant="regular" className="space-y-5 p-5" adaptiveTintHex={accent}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-white">Floating Glass Dock</h2>
            <p className="text-[11px] text-slate-400">
              Click any dock icon to launch its Windows app; hover for spring magnification. (Separate from Windows Taskbar.)
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs">
            <label className="flex items-center gap-2 text-slate-300">
              <span>Spacing</span>
              <input
                type="range"
                min={6}
                max={20}
                value={workspace.dock.icon_spacing}
                onChange={(e) =>
                  void saveWorkspace({
                    ...workspace,
                    dock: { ...workspace.dock, icon_spacing: Number(e.target.value) },
                  })
                }
                className="w-24 accent-sky-400"
              />
            </label>
            <label className="flex items-center gap-2 text-slate-300">
              <span>Magnify</span>
              <input
                type="range"
                min={1.1}
                max={1.75}
                step={0.05}
                value={workspace.dock.magnification_scale}
                onChange={(e) =>
                  void saveWorkspace({
                    ...workspace,
                    dock: { ...workspace.dock, magnification_scale: Number(e.target.value) },
                  })
                }
                className="w-24 accent-sky-400"
              />
            </label>
          </div>
        </div>

        <div className="rounded-2xl border border-white/10 bg-[radial-gradient(circle_at_top,_rgba(56,189,248,0.16),_rgba(7,10,16,0.9))] py-8">
          <GlassDock
            config={workspace.dock}
            accentHex={accent}
            onLaunchShortcut={(s) => void tauriClient.launchAppShortcut(s.target)}
          />
        </div>
      </GlassPanel>

      {/* Interactive Draggable Glass Widgets */}
      <div className="space-y-3">
        <div>
          <h2 className="text-sm font-semibold text-white">
            Desktop Widgets (Clock, Calendar & System Monitor)
          </h2>
          <p className="text-[11px] text-slate-400">
            Active inside the Liquid Glass Desktop Shell with persistent positions. Drag cards below to test spring inertia.
          </p>
        </div>

        <GlassWidgetsGrid
          widgets={workspace.widgets}
          telemetry={islandState.telemetry}
          accentHex={accent}
        />
      </div>
    </div>
  );
}
