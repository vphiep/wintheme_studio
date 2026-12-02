import { useState } from 'react';
import { FolderOpen, Image as ImageIcon, Monitor } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { StatusBadge } from '../components/StatusBadge';
import { useAppStore } from '../stores/useAppStore';
import type { WallpaperMode } from '../types/theme';

const MODES: WallpaperMode[] = ['fill', 'fit', 'stretch', 'tile', 'center', 'span'];

export function WallpapersPage() {
  const monitors = useAppStore((s) => s.monitors);
  const setWallpaper = useAppStore((s) => s.setWallpaper);
  const pickWallpaperFile = useAppStore((s) => s.pickWallpaperFile);
  const [selectedMonitor, setSelectedMonitor] = useState<string>('');
  const [imagePath, setImagePath] = useState('');
  const [mode, setMode] = useState<WallpaperMode>('fill');

  const handleBrowseFile = async () => {
    const picked = await pickWallpaperFile();
    if (picked) {
      setImagePath(picked);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Wallpaper Manager</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Multi-monitor wallpaper control backed by Windows COM IDesktopWallpaper.
          </p>
        </div>
        <StatusBadge tone="native" label="IDesktopWallpaper COM" />
      </div>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {monitors.map((m) => (
          <GlassCard key={m.monitor_id} className="p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <Monitor className="h-4 w-4 text-cyanaccent-400" />
                <div>
                  <p className="text-xs font-semibold text-white">{m.device_name}</p>
                  <p className="font-mono text-[10px] text-slate-400">
                    {m.width} × {m.height} {m.is_primary ? '· Primary' : ''}
                  </p>
                </div>
              </div>
              <button
                onClick={() =>
                  setSelectedMonitor((cur) => (cur === m.monitor_id ? '' : m.monitor_id))
                }
                className={`rounded-md border px-2.5 py-1 text-[11px] font-medium ${
                  selectedMonitor === m.monitor_id
                    ? 'border-cyanaccent-500/50 bg-cyanaccent-500/15 text-cyanaccent-400'
                    : 'border-white/10 text-slate-300 hover:bg-white/5'
                }`}
              >
                {selectedMonitor === m.monitor_id ? 'Targeted' : 'Target Monitor'}
              </button>
            </div>
            <p className="mt-3 truncate rounded-lg border border-white/5 bg-obsidian-950/60 px-2.5 py-1.5 font-mono text-[11px] text-slate-400">
              {m.wallpaper_path ?? 'System default / unset'}
            </p>
          </GlassCard>
        ))}
      </div>

      <GlassCard className="space-y-4 p-5">
        <h2 className="text-sm font-semibold text-white">Apply Wallpaper Image</h2>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div className="md:col-span-2">
            <label className="mb-1.5 block text-xs text-slate-400">
              Image File Path (.jpg, .png, .webp, .bmp)
            </label>
            <div className="flex gap-2">
              <input
                value={imagePath}
                onChange={(e) => setImagePath(e.target.value)}
                placeholder="Choose an image file or enter path..."
                className="flex-1 rounded-lg border border-white/10 bg-obsidian-950 px-3 py-2 font-mono text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyanaccent-500/50 focus:outline-none"
              />
              <button
                onClick={() => void handleBrowseFile()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-medium text-slate-200 transition hover:bg-white/10"
              >
                <FolderOpen className="h-3.5 w-3.5 text-cyanaccent-400" />
                Choose File
              </button>
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-slate-400">Display Mode</label>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as WallpaperMode)}
              className="w-full rounded-lg border border-white/10 bg-obsidian-950 px-3 py-2 text-xs capitalize text-slate-100"
            >
              {MODES.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="flex items-center justify-between pt-2">
          <span className="text-[11px] text-slate-400">
            Target: {selectedMonitor || 'All Connected Monitors'}
          </span>
          <button
            disabled={!imagePath.trim()}
            onClick={() =>
              void setWallpaper(imagePath.trim(), selectedMonitor || undefined, mode)
            }
            className="inline-flex items-center gap-2 rounded-lg bg-cyanaccent-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400 disabled:opacity-40"
          >
            <ImageIcon className="h-3.5 w-3.5" />
            Set Desktop Wallpaper
          </button>
        </div>
      </GlassCard>
    </div>
  );
}
