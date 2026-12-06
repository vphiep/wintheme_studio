import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { SafetyBanner } from '../components/SafetyBanner';
import { StatusBadge } from '../components/StatusBadge';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import type {
  MultiMonitorTaskbarMode,
  TaskbarAlignment,
  TaskbarConfig,
  TaskbarSearchMode,
} from '../types/theme';

export function TaskbarPage() {
  const { t } = useI18n();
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
          <h1 className="text-xl font-semibold tracking-tight text-white">
            {t('settings:taskbar.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('settings:taskbar.subtitle')}
          </p>
        </div>

        <button
          onClick={() => void updateTaskbar(draft)}
          className="inline-flex items-center gap-2 rounded-lg bg-cyanaccent-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400"
        >
          <Save className="h-3.5 w-3.5" />
          {t('settings:taskbar.apply')}
        </button>
      </div>

      <SafetyBanner
        title={t('settings:taskbar.bannerTitle')}
        description={t('settings:taskbar.bannerDesc')}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <GlassCard className="space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              {t('settings:taskbar.layoutTitle')}
            </h2>
            <StatusBadge tone="native" label="REGISTRY HKCU" />
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-slate-400">
              {t('settings:taskbar.alignment')}
            </label>
            <div className="grid grid-cols-2 gap-2">
              {(['left', 'center'] as TaskbarAlignment[]).map((align) => (
                <button
                  key={align}
                  onClick={() => setDraft({ ...draft, alignment: align })}
                  className={`rounded-lg border py-2 text-xs font-medium transition ${
                    draft.alignment === align
                      ? 'border-cyanaccent-500/50 bg-cyanaccent-500/15 text-cyanaccent-400'
                      : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10'
                  }`}
                >
                  {t(`settings:taskbar.${align}`)}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-slate-400">
              {t('settings:taskbar.searchMode')}
            </label>
            <select
              value={draft.search_mode ?? 'icon_only'}
              onChange={(e) =>
                setDraft({ ...draft, search_mode: e.target.value as TaskbarSearchMode })
              }
              className="w-full rounded-lg border border-white/10 bg-obsidian-950 px-3 py-2 text-xs text-slate-100 focus:border-cyanaccent-500/50 focus:outline-none"
            >
              <option value="hidden">{t('settings:taskbar.searchModes.hidden')}</option>
              <option value="icon_only">{t('settings:taskbar.searchModes.icon_only')}</option>
              <option value="search_box">{t('settings:taskbar.searchModes.search_box')}</option>
              <option value="icon_and_label">{t('settings:taskbar.searchModes.icon_and_label')}</option>
            </select>
          </div>

          <div>
            <label className="mb-1.5 block text-xs text-slate-400">
              {t('settings:taskbar.multiMonitor')}
            </label>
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
              <option value="all">{t('settings:taskbar.multiMonitorModes.all')}</option>
              <option value="main_and_open">{t('settings:taskbar.multiMonitorModes.main_and_open')}</option>
              <option value="open_only">{t('settings:taskbar.multiMonitorModes.open_only')}</option>
            </select>
          </div>
        </GlassCard>

        <GlassCard className="space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              {t('settings:taskbar.behaviorTitle')}
            </h2>
            <StatusBadge tone="third-party" label="HYBRID" />
          </div>

          {[
            {
              key: 'transparency' as const,
              title: t('settings:taskbar.transparency'),
              value: draft.transparency,
            },
            {
              key: 'show_widgets' as const,
              title: t('settings:taskbar.showWidgets'),
              value: draft.show_widgets ?? false,
            },
            {
              key: 'show_task_view' as const,
              title: t('settings:taskbar.showTaskView'),
              value: draft.show_task_view ?? true,
            },
          ].map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 p-3.5"
            >
              <span className="text-xs font-medium text-slate-100">{item.title}</span>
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
