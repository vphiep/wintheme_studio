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
  Sliders,
  Sparkles,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { NavSection } from '../types/settings';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';

interface NavItem {
  id: NavSection;
  labelKey: string;
  icon: ComponentType<{ className?: string }>;
}

const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', labelKey: 'common:nav.dashboard', icon: LayoutDashboard },
  { id: 'liquid-glass', labelKey: 'common:nav.liquidGlass', icon: Droplets },
  { id: 'glass-playground', labelKey: 'common:nav.glassPlayground', icon: Sliders },
  { id: 'dynamic-island', labelKey: 'common:nav.dynamicIsland', icon: Sparkles },
  { id: 'animations', labelKey: 'common:nav.animations', icon: Activity },
  { id: 'themes', labelKey: 'common:nav.themes', icon: Layers },
  { id: 'taskbar', labelKey: 'common:nav.taskbar', icon: PanelBottom },
  { id: 'start-menu', labelKey: 'common:nav.startMenu', icon: Grid2x2 },
  { id: 'appearance', labelKey: 'common:nav.appearance', icon: AppWindow },
  { id: 'wallpapers', labelKey: 'common:nav.wallpapers', icon: Image },
  { id: 'icons', labelKey: 'common:nav.icons', icon: Shapes },
  { id: 'settings', labelKey: 'common:nav.settings', icon: Settings },
];

export function Sidebar() {
  const { t } = useI18n();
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
              <span>{t(item.labelKey)}</span>
            </button>
          );
        })}
      </nav>

      <div className="rounded-xl border border-white/10 bg-obsidian-950/60 p-3 text-[11px]">
        <p className="font-medium text-slate-200">
          {diagnostics?.windows.os_name ?? 'Windows 11'} {diagnostics?.windows.display_version ?? ''}
        </p>
        <p className="mt-0.5 font-mono text-[10px] text-slate-400">
          {t('common:sidebar.windowsBuild', { build: diagnostics?.windows.build_number ?? '—' })}
        </p>
        <p className="mt-0.5 text-[10px] text-slate-500">
          {t('common:sidebar.safeScope')}
        </p>
      </div>
    </aside>
  );
}
