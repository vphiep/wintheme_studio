import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Bell, Monitor, Sparkles, Waves } from 'lucide-react';
import { GlassButton, GlassPanel, GlassToggle } from '../components/glass';
import { DynamicIsland } from '../components/island/DynamicIsland';
import { isTauriRuntime } from '../services/tauriClient';
import { useAppStore } from '../stores/useAppStore';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  GlassMaterialVariant,
  IslandHorizontalAnchor,
} from '../types/liquidGlass';

const MODES: Array<{ id: DynamicIslandMode; label: string }> = [
  { id: 'compact', label: 'Compact' },
  { id: 'expanded', label: 'Expanded' },
  { id: 'interactive', label: 'Interactive' },
  { id: 'notification', label: 'Notification' },
  { id: 'media', label: 'Media' },
  { id: 'system_status', label: 'System Status' },
];

export function DynamicIslandPage() {
  const islandState = useAppStore((s) => s.islandState);
  const displays = useAppStore((s) => s.displays);
  const appearance = useAppStore((s) => s.appearance);
  const setIslandMode = useAppStore((s) => s.setIslandMode);
  const updateIslandConfig = useAppStore((s) => s.updateIslandConfig);
  const pushIslandNotification = useAppStore((s) => s.pushIslandNotification);
  const updateIslandMedia = useAppStore((s) => s.updateIslandMedia);
  const setSystemVolume = useAppStore((s) => s.setSystemVolume);
  const setSystemMute = useAppStore((s) => s.setSystemMute);
  const updateAppearance = useAppStore((s) => s.updateAppearance);
  const controlMediaSession = useAppStore((s) => s.controlMediaSession);

  const [notifTitle, setNotifTitle] = useState('Liquid Glass Ready');
  const [notifBody, setNotifBody] = useState('Dynamic Island synchronized across desktop.');
  const [spectrum, setSpectrum] = useState<AudioSpectrumFrame | undefined>(undefined);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    void listen<AudioSpectrumFrame>('audio:spectrum', (ev) => {
      setSpectrum(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  if (!islandState) return null;
  const accent = appearance?.accent_color ?? '#0A84FF';
  const darkMode = (appearance?.app_mode ?? 'dark') === 'dark';
  const cfg = islandState.config;

  const handleToggleThemeMode = () => {
    if (!appearance) return;
    const nextMode = appearance.app_mode === 'dark' ? 'light' : 'dark';
    void updateAppearance({
      app_mode: nextMode,
      system_mode: nextMode,
      accent_color: appearance.accent_color,
      transparency_enabled: appearance.transparency_enabled,
      colorize_titlebars: appearance.colorize_titlebars,
      colorize_taskbar: appearance.colorize_taskbar,
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            Dynamic Island Prototype
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Borderless floating pill with smooth spring transitions, real CoreAudio volume, and 3s inactivity auto-collapse.
          </p>
        </div>

        <GlassButton
          variant="primary"
          accentHex={accent}
          onClick={() =>
            void updateIslandConfig({
              ...cfg,
              overlay_window_open: !cfg.overlay_window_open,
            })
          }
        >
          <Sparkles className="h-3.5 w-3.5" />
          {cfg.overlay_window_open ? 'Close Desktop Overlay Window' : 'Launch Desktop Overlay Window'}
        </GlassButton>
      </div>

      {/* Live Interactive Sandbox */}
      <GlassPanel variant="regular" elevated className="space-y-5 p-6" adaptiveTintHex={accent}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-semibold text-white">
            Live Interactive Stage (auto-collapses after 3s when idle & not playing media)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {MODES.map((m) => (
              <button
                key={m.id}
                onClick={() => void setIslandMode(m.id)}
                className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                  islandState.mode === m.id
                    ? 'border-sky-400/60 bg-sky-400/20 text-white'
                    : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex min-h-[250px] items-start justify-center rounded-2xl border border-white/10 bg-[radial-gradient(circle_at_top,_rgba(10,132,255,0.18),_rgba(7,10,16,0.94))] pt-6">
          <DynamicIsland
            state={islandState}
            spectrum={spectrum}
            accentHex={accent}
            darkMode={darkMode}
            onModeChange={(mode) => void setIslandMode(mode)}
            onUpdateMedia={(media) => void updateIslandMedia(media)}
            onMediaAction={(action) => void controlMediaSession(action)}
            onSetVolume={(pct) => void setSystemVolume(pct)}
            onToggleMute={(muted) => void setSystemMute(muted)}
            onToggleThemeMode={handleToggleThemeMode}
          />
        </div>
      </GlassPanel>

      {/* Configuration & Notification Tester */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassPanel variant="thin" className="space-y-4 p-5">
          <div className="flex items-center gap-2">
            <Monitor className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">Placement & Material</h2>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="mb-1.5 block text-slate-400">Target Display</label>
              <select
                value={cfg.monitor_index}
                onChange={(e) =>
                  void updateIslandConfig({ ...cfg, monitor_index: Number(e.target.value) })
                }
                className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
              >
                {displays.map((d) => (
                  <option key={d.index} value={d.index}>
                    Display {d.index + 1} ({d.width}×{d.height}){d.is_primary ? ' · Primary' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-slate-400">Horizontal Anchor</label>
              <select
                value={cfg.anchor}
                onChange={(e) =>
                  void updateIslandConfig({
                    ...cfg,
                    anchor: e.target.value as IslandHorizontalAnchor,
                  })
                }
                className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
              >
                <option value="center">Center (Default)</option>
                <option value="left">Top Left</option>
                <option value="right">Top Right</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-slate-400">Glass Material</label>
              <select
                value={cfg.material}
                onChange={(e) =>
                  void updateIslandConfig({
                    ...cfg,
                    material: e.target.value as GlassMaterialVariant,
                  })
                }
                className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
              >
                <option value="dark">Dark Glass</option>
                <option value="regular">Regular Glass</option>
                <option value="thin">Thin Glass</option>
                <option value="ultra-thin">Ultra Thin Glass</option>
                <option value="thick">Thick Glass</option>
                <option value="light">Light Glass</option>
              </select>
            </div>

            <div>
              <label className="mb-1.5 block text-slate-400">
                Top Margin ({cfg.top_offset_px}px)
              </label>
              <input
                type="range"
                min={4}
                max={48}
                value={cfg.top_offset_px}
                onChange={(e) =>
                  void updateIslandConfig({ ...cfg, top_offset_px: Number(e.target.value) })
                }
                className="mt-2 w-full accent-sky-400"
              />
            </div>
          </div>

          <GlassToggle
            checked={cfg.respect_fullscreen}
            onChange={(checked) => void updateIslandConfig({ ...cfg, respect_fullscreen: checked })}
            label="Respect Fullscreen Applications"
            description="Prevents floating overlays from interfering with fullscreen games or videos."
            accentHex={accent}
          />

          <GlassToggle
            checked={cfg.audio_visualization_enabled}
            onChange={(checked) =>
              void updateIslandConfig({ ...cfg, audio_visualization_enabled: checked })
            }
            label="WASAPI Audio-Reactive Spectrum & Glow"
            description="Captures local loopback FFT locally (no audio stored). Disable independently of media controls."
            accentHex={accent}
          />

          <div className="flex items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 px-3.5 py-2.5 text-xs">
            <span className="flex items-center gap-2 text-slate-300">
              <Waves className="h-3.5 w-3.5 text-cyan-400" />
              Spectrum Refresh Rate
            </span>
            <select
              value={cfg.visualization_fps}
              onChange={(e) =>
                void updateIslandConfig({ ...cfg, visualization_fps: Number(e.target.value) })
              }
              className="rounded-lg border border-white/10 bg-obsidian-900 px-2.5 py-1 text-xs text-slate-100"
            >
              <option value={15}>15 FPS (Eco)</option>
              <option value={30}>30 FPS (Balanced)</option>
              <option value={60}>60 FPS (High)</option>
            </select>
          </div>
        </GlassPanel>

        <GlassPanel variant="thin" className="space-y-4 p-5">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-sky-400" />
            <h2 className="text-sm font-semibold text-white">Notification Expansion Test</h2>
          </div>

          <div className="space-y-3 text-xs">
            <input
              value={notifTitle}
              onChange={(e) => setNotifTitle(e.target.value)}
              placeholder="Notification title..."
              className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
            />
            <input
              value={notifBody}
              onChange={(e) => setNotifBody(e.target.value)}
              placeholder="Notification message..."
              className="w-full rounded-xl border border-white/10 bg-obsidian-950 px-3 py-2 text-slate-100"
            />
            <div className="flex items-center justify-between pt-1">
              <span className="text-[11px] text-slate-400">
                Auto-collapses after 3s when mouse is not hovering
              </span>
              <GlassButton
                variant="primary"
                accentHex={accent}
                onClick={() => void pushIslandNotification(notifTitle, notifBody)}
              >
                Trigger Island Notification
              </GlassButton>
            </div>
          </div>
        </GlassPanel>
      </div>
    </div>
  );
}
