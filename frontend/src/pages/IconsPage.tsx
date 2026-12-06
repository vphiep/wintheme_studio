import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { SafetyBanner } from '../components/SafetyBanner';
import { StatusBadge } from '../components/StatusBadge';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import type { IconsConfig } from '../types/theme';

export function IconsPage() {
  const { t } = useI18n();
  const appearance = useAppStore((s) => s.appearance);
  const updateDesktopIcons = useAppStore((s) => s.updateDesktopIcons);

  const [draft, setDraft] = useState<IconsConfig>(
    appearance?.icons ?? {
      show_this_pc: true,
      show_recycle_bin: true,
      show_user_files: false,
      show_network: false,
      show_control_panel: false,
      overrides: {},
    }
  );

  useEffect(() => {
    if (appearance?.icons) setDraft(appearance.icons);
  }, [appearance]);

  const items: Array<{ key: keyof Omit<IconsConfig, 'overrides'>; label: string; guid: string }> = [
    { key: 'show_this_pc', label: t('settings:icons.thisPc'), guid: '{20D04FE0-3AEA-1069-A2D8-08002B30309D}' },
    { key: 'show_recycle_bin', label: t('settings:icons.recycleBin'), guid: '{645FF040-5081-101B-9F08-00AA002F954E}' },
    { key: 'show_user_files', label: t('settings:icons.userFiles'), guid: '{59031a47-3f72-44a7-89c5-5595fe6b30ee}' },
    { key: 'show_network', label: t('settings:icons.network'), guid: '{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}' },
    { key: 'show_control_panel', label: t('settings:icons.controlPanel'), guid: '{5399E694-6CE5-4D6C-8FCE-1D8870FDCCA0}' },
  ];

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            {t('settings:icons.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('settings:icons.subtitle')}
          </p>
        </div>

        <button
          onClick={() => void updateDesktopIcons(draft)}
          className="inline-flex items-center gap-2 rounded-lg bg-cyanaccent-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400"
        >
          <Save className="h-3.5 w-3.5" />
          {t('settings:icons.apply')}
        </button>
      </div>

      <SafetyBanner
        title={t('common:sidebar.safeScope')}
        description={t('settings:icons.subtitle')}
      />

      <GlassCard className="space-y-3 p-5">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-white">
            {t('settings:icons.title')}
          </h2>
          <StatusBadge tone="native" label="REVERSIBLE HKCU" />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {items.map((item) => (
            <label
              key={item.key}
              className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 px-4 py-3"
            >
              <div>
                <p className="text-xs font-medium text-slate-100">{item.label}</p>
                <p className="font-mono text-[10px] text-slate-500">{item.guid}</p>
              </div>
              <input
                type="checkbox"
                checked={draft[item.key]}
                onChange={(e) => setDraft({ ...draft, [item.key]: e.target.checked })}
                className="h-4 w-4 accent-cyanaccent-500"
              />
            </label>
          ))}
        </div>
      </GlassCard>
    </div>
  );
}
