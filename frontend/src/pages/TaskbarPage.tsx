import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { SafetyBanner } from '../components/SafetyBanner';
import { StatusBadge } from '../components/StatusBadge';
import { useAppStore } from '../stores/useAppStore';
import type {
  MultiMonitorTaskbarMode,
  TaskbarAlignment,
  TaskbarConfig,
  TaskbarSearchMode,
} from '../types/theme';

export function TaskbarPage() {
  const appearance = useAppStore((s) => s.appearance);
  const updateTaskbar = useAppStore((s) => s.updateTaskbar);
  const [draft, setDraft] = useState<TaskbarConfig>(
    appearance?.taskbar ?? {
      alignment: 'center',
      transparency: true,
      auto_hide: false,
      search_mode: 'icon_only',
      show_widgets: false,
      show_task_view: true,
      multi_monitor_mode: 'all',
    }
  );

  useEffect(() => {
    if (appearance?.taskbar) setDraft(appearance.taskbar);
  }, [appearance]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Taskbar Customization</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Configure supported Windows 11 taskbar behaviors and multi-monitor layout.
          </p>
        </div>

        <button
          onClick={() => void updateTaskbar(draft)}
          className="inline-flex items-center gap-2 rounded-lg bg-cyanaccent-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400"
        >
          <Save className="h-3.5 w-3.5" />
          Apply Taskbar Settings
        </button>
      </div>

      <SafetyBanner
        title="Windows 11 API Scope & Protected Keys"
        description="Taskbar alignment (TaskbarAl), Search mode, Task View, system transparency, and multi-monitor mode use native HKCU Explorer keys. Note: Windows 11 24H2 protects TaskbarDa (Widgets) with an OS ACL (error 5), so WinTheme Studio safely skips locked keys without failing. For an Apple-style floating dock, launch Liquid Glass Desktop."
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <GlassCard className="space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Layout & Alignment</h2>
            <StatusBadge tone="native" label="NATIVE REGISTRY" />
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-slate-400">Taskbar Alignment (TaskbarAl)</label>
            <div className="grid grid-cols-2 gap-2">
              {(['left', 'center'] as TaskbarAlignment[]).map((align) => (
                <button
                  key={align}
                  onClick={() => setDraft({ ...draft, alignment: align })}
                  className={`rounded-lg border py-2 text-xs font-medium capitalize transition ${
                    draft.alignment === align
                      ? 'border-cyanaccent-500/50 bg-cyanaccent-500/15 text-cyanaccent-400'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {align}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-slate-400">Search Mode</label>
            <select
              value={draft.search_mode ?? 'icon_only'}
              onChange={(e) =>
                setDraft({ ...draft, search_mode: e.target.value as TaskbarSearchMode })
              }
              className="w-full rounded-lg border border-white/10 bg-obsidian-950 px-3 py-2 text-xs text-slate-100 focus:border-cyanaccent-500/50 focus:outline-none"
            >
              <option value="hidden">Hidden</option>
              <option value="icon_only">Search Icon Only</option>
              <option value="search_box">Search Box</option>
              <option value="icon_and_label">Search Icon & Label</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-slate-400">Multi-Monitor Taskbar</label>
            <select
              value={draft.multi_monitor_mode ?? 'all'}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  multi_monitor_mode: e.target.value as MultiMonitorTaskbarMode,
                })
              }
              className="w-full rounded-lg border border-white/10 bg-obsidian-950 px-3 py-2 text-xs text-slate-100 focus:border-cyanaccent-500/50 focus:outline-none"
            >
              <option value="all">Show on all displays</option>
              <option value="main_and_open">Main taskbar & where window is open</option>
              <option value="open_only">Only where window is open</option>
            </select>
          </div>
        </GlassCard>

        <GlassCard className="space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">Visibility & Effects</h2>
            <StatusBadge tone="third-party" label="HYBRID SUPPORT" />
          </div>

          {[
            {
              key: 'transparency' as const,
              title: 'System Transparency Effects',
              desc: 'Enables Windows 11 Acrylic/Mica taskbar & shell backdrop.',
              value: draft.transparency,
            },
            {
              key: 'show_widgets' as const,
              title: 'Show Widgets Button',
              desc: 'Displays or hides the Widgets entry on the taskbar.',
              value: draft.show_widgets ?? false,
            },
            {
              key: 'show_task_view' as const,
              title: 'Show Task View Button',
              desc: 'Displays or hides virtual desktops switcher icon.',
              value: draft.show_task_view ?? true,
            },
          ].map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 p-3.5"
            >
              <div>
                <p className="text-xs font-medium text-slate-100">{item.title}</p>
                <p className="mt-0.5 text-[11px] text-slate-400">{item.desc}</p>
              </div>
              <input
                type="checkbox"
                checked={item.value}
                onChange={(e) => setDraft({ ...draft, [item.key]: e.target.checked })}
                className="h-4 w-4 accent-cyanaccent-500"
              />
            </label>
          ))}
        </GlassCard>
      </div>
    </div>
  );
}
