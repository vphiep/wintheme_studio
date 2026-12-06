import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { SafetyBanner } from '../components/SafetyBanner';
import { StatusBadge } from '../components/StatusBadge';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import type { StartMenuConfig, StartMenuLayout } from '../types/theme';

const LAYOUT_VALUES: StartMenuLayout[] = ['more_pins', 'default', 'more_recommendations'];

export function StartMenuPage() {
  const { t } = useI18n();
  const appearance = useAppStore((s) => s.appearance);
  const updateStartMenu = useAppStore((s) => s.updateStartMenu);
  const [draft, setDraft] = useState<StartMenuConfig>(
    appearance?.start_menu ?? { layout: 'more_pins', show_recommendations: false }
  );

  useEffect(() => {
    if (appearance?.start_menu) setDraft(appearance.start_menu);
  }, [appearance]);

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            {t('settings:startMenu.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('settings:startMenu.subtitle')}
          </p>
        </div>

        <button
          onClick={() => void updateStartMenu(draft)}
          className="inline-flex items-center gap-2 rounded-lg bg-cyanaccent-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400"
        >
          <Save className="h-3.5 w-3.5" />
          {t('settings:startMenu.apply')}
        </button>
      </div>

      <SafetyBanner
        title={t('settings:taskbar.bannerTitle')}
        description={t('settings:startMenu.subtitle')}
      />

      <GlassCard className="space-y-4 p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">
            {t('settings:startMenu.layoutMode')}
          </h2>
          <StatusBadge tone="native" label="REGISTRY HKCU" />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {LAYOUT_VALUES.map((val) => (
            <button
              key={val}
              onClick={() => setDraft({ ...draft, layout: val })}
              className={`rounded-xl border p-4 text-left transition ${
                draft.layout === val
                  ? 'border-cyanaccent-500/50 bg-cyanaccent-500/10'
                  : 'border-white/10 bg-obsidian-950/60 hover:border-white/20'
              }`}
            >
              <p className="text-xs font-semibold text-white">
                {t(`settings:startMenu.layouts.${val}`)}
              </p>
            </button>
          ))}
        </div>

        <label className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 p-4">
          <p className="text-xs font-medium text-slate-100">
            {t('settings:startMenu.showRecommendations')}
          </p>
          <input
            type="checkbox"
            checked={draft.show_recommendations}
            onChange={(e) => setDraft({ ...draft, show_recommendations: e.target.checked })}
            className="h-4 w-4 accent-cyanaccent-500"
          />
        </label>
      </GlassCard>
    </div>
  );
}
