import {
  Activity,
  AppWindow,
  Droplets,
  Grid2x2,
  Image,
  LayoutDashboard,
  Layers,
  PanelBottom,
  Settings,
  Shapes,
  Sparkles,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { NavSection } from '../types/settings';
import { useAppStore } from '../stores/useAppStore';

interface NavItem {
  id: NavSection;
  label: string;
  icon: ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'liquid-glass', label: 'Liquid Glass', icon: Droplets },
  { id: 'dynamic-island', label: 'Dynamic Island', icon: Sparkles },
  { id: 'animations', label: 'Motion Engine', icon: Activity },
  { id: 'themes', label: 'Themes', icon: Layers },
  { id: 'taskbar', label: 'Taskbar', icon: PanelBottom },
  { id: 'start-menu', label: 'Start Menu', icon: Grid2x2 },
  { id: 'appearance', label: 'Windows Appearance', icon: AppWindow },
  { id: 'wallpapers', label: 'Wallpapers', icon: Image },
  { id: 'icons', label: 'Icons', icon: Shapes },
  { id: 'settings', label: 'Settings', icon: Settings },
];

export function Sidebar() {
  const activeNav = useAppStore((s) => s.activeNav);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const diagnostics = useAppStore((s) => s.diagnostics);

  return (
    <aside className="flex w-60 shrink-0 flex-col justify-between border-r border-white/10 bg-obsidian-900/80 p-3">
      <nav className="space-y-1">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const active = activeNav === item.id;
          return (
            <button
              key={item.id}
              onClick={() => setActiveNav(item.id)}
              className={`group flex w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-xs font-medium transition ${
                active
                  ? 'border border-cyanaccent-500/30 bg-cyanaccent-500/10 text-white'
                  : 'border border-transparent text-slate-400 hover:bg-white/5 hover:text-slate-100'
              }`}
            >
              <Icon
                className={`h-4 w-4 transition ${
                  active ? 'text-cyanaccent-400' : 'text-slate-400 group-hover:text-slate-200'
                }`}
              />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="rounded-xl border border-white/10 bg-obsidian-950/60 p-3 text-[11px]">
        <p className="font-medium text-slate-200">
          {diagnostics?.windows.os_name ?? 'Windows 11'} {diagnostics?.windows.display_version ?? ''}
        </p>
        <p className="mt-0.5 font-mono text-[10px] text-slate-400">
          Build {diagnostics?.windows.build_number ?? '—'} ·{' '}
          {diagnostics?.has_baseline_backup ? 'Baseline Saved' : 'Ready'}
        </p>
      </div>
    </aside>
  );
}
