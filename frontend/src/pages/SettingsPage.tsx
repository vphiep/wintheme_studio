import { useState } from 'react';
import { Archive, Globe, History, MonitorCog, RotateCcw, Shield } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { StatusBadge } from '../components/StatusBadge';
import { useI18n, type SupportedLocale } from '../localization';
import { useAppStore } from '../stores/useAppStore';

export function SettingsPage() {
  const { locale, setLocale, t, formatTime } = useI18n();
  const diagnostics = useAppStore((s) => s.diagnostics);
  const backups = useAppStore((s) => s.backups);
  const auditLogs = useAppStore((s) => s.auditLogs);
  const preferences = useAppStore((s) => s.preferences);
  const createBackup = useAppStore((s) => s.createBackup);
  const restoreBackup = useAppStore((s) => s.restoreBackup);
  const savePreferences = useAppStore((s) => s.savePreferences);

  const [label, setLabel] = useState('');

  const languageOptions: Array<{
    id: SupportedLocale;
    name: string;
    desc: string;
  }> = [
    {
      id: 'en-US',
      name: t('settings:language.english'),
      desc: t('settings:language.englishDesc'),
    },
    {
      id: 'vi-VN',
      name: t('settings:language.vietnamese'),
      desc: t('settings:language.vietnameseDesc'),
    },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">
          {t('settings:title')}
        </h1>
        <p className="mt-0.5 text-xs text-slate-400">
          {t('settings:subtitle')}
        </p>
      </div>

      {/* Language & Region Switcher */}
      <GlassCard className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Globe className="h-4 w-4 text-cyanaccent-400" />
            <div>
              <h2 className="text-sm font-semibold text-white">
                {t('settings:language.title')}
              </h2>
              <p className="text-[11px] text-slate-400">
                {t('settings:language.subtitle')}
              </p>
            </div>
          </div>
          <span className="text-[11px] text-cyanaccent-300">
            {t('settings:language.instantHint')}
          </span>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {languageOptions.map((opt) => {
            const active = locale === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLocale(opt.id)}
                className={`flex items-center justify-between rounded-xl border px-4 py-3 text-left transition ${
                  active
                    ? 'border-cyanaccent-500/50 bg-cyanaccent-500/15 text-white'
                    : 'border-white/10 bg-obsidian-950/60 text-slate-300 hover:border-white/20'
                }`}
              >
                <div>
                  <p className="text-xs font-semibold">{opt.name}</p>
                  <p className="mt-0.5 text-[11px] opacity-70">{opt.desc}</p>
                </div>
                {active && (
                  <StatusBadge tone="active" label={t('common:actions.active')} />
                )}
              </button>
            );
          })}
        </div>
      </GlassCard>

      {/* Startup & System Tray */}
      <GlassCard className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <MonitorCog className="h-4 w-4 text-cyanaccent-400" />
          <div>
            <h2 className="text-sm font-semibold text-white">
              {t('settings:trayStartup.title')}
            </h2>
            <p className="text-[11px] text-slate-400">
              {t('settings:trayStartup.subtitle')}
            </p>
          </div>
        </div>

        {preferences && (
          <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
            {(
              [
                [
                  'start_with_windows',
                  t('settings:trayStartup.startWithWindows'),
                  t('settings:trayStartup.startWithWindowsDesc'),
                ],
                [
                  'start_minimized',
                  t('settings:trayStartup.startMinimized'),
                  t('settings:trayStartup.startMinimizedDesc'),
                ],
                ['minimize_to_tray', t('settings:trayStartup.minimizeToTray'), undefined],
                ['close_to_tray', t('settings:trayStartup.closeToTray'), undefined],
                ['show_tray_icon', t('settings:trayStartup.showTrayIcon'), undefined],
              ] as const
            ).map(([key, labelText, descText]) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between gap-3 rounded-xl border border-white/10 bg-obsidian-950/60 px-3.5 py-2.5 text-xs transition hover:border-white/20"
              >
                <div className="min-w-0">
                  <p className="font-medium text-slate-200">{labelText}</p>
                  {descText && (
                    <p className="mt-0.5 text-[10.5px] text-slate-400">{descText}</p>
                  )}
                </div>
                <input
                  type="checkbox"
                  checked={preferences[key]}
                  onChange={(e) =>
                    void savePreferences({ ...preferences, [key]: e.target.checked })
                  }
                  className="h-4 w-4 shrink-0 accent-cyanaccent-500"
                />
              </label>
            ))}
          </div>
        )}
      </GlassCard>

      {/* Preferences + Third-Party Tools */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-cyanaccent-400" />
            <h2 className="text-sm font-semibold text-white">
              {t('settings:safety.title')}
            </h2>
          </div>

          {preferences &&
            (
              [
                ['auto_backup_before_apply', t('settings:safety.autoBackup')],
                ['confirm_risky_operations', t('settings:safety.confirmRisky')],
                ['live_preview_enabled', t('settings:safety.livePreview')],
                ['third_party_warnings_enabled', t('settings:safety.thirdPartyWarnings')],
              ] as const
            ).map(([key, text]) => (
              <label
                key={key}
                className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 px-3.5 py-2.5 text-xs"
              >
                <span className="text-slate-200">{text}</span>
                <input
                  type="checkbox"
                  checked={preferences[key]}
                  onChange={(e) =>
                    void savePreferences({ ...preferences, [key]: e.target.checked })
                  }
                  className="h-4 w-4 accent-cyanaccent-500"
                />
              </label>
            ))}
        </GlassCard>

        <GlassCard className="space-y-3 p-5">
          <h2 className="text-sm font-semibold text-white">
            {t('settings:tools.title')}
          </h2>
          <div className="space-y-2">
            {diagnostics?.third_party_tools.map((tool) => (
              <div
                key={tool.id}
                className="flex items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 px-3.5 py-2.5 text-xs"
              >
                <div>
                  <p className="font-medium text-slate-100">{tool.name}</p>
                  <p className="text-[11px] text-slate-400">{tool.role}</p>
                </div>
                <StatusBadge
                  tone={tool.installed ? 'active' : 'third-party'}
                  label={
                    tool.installed
                      ? t('settings:tools.detected')
                      : t('settings:tools.notInstalled')
                  }
                />
              </div>
            ))}
          </div>
        </GlassCard>
      </div>

      {/* Backups */}
      <GlassCard className="space-y-4 p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Archive className="h-4 w-4 text-cyanaccent-400" />
            <h2 className="text-sm font-semibold text-white">
              {t('settings:backups.title')}
            </h2>
          </div>

          <div className="flex items-center gap-2">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t('settings:backups.placeholder')}
              className="rounded-lg border border-white/10 bg-obsidian-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyanaccent-500/50 focus:outline-none"
            />
            <button
              onClick={() => {
                void createBackup(
                  label.trim() ||
                    t('settings:backups.manualLabel', {
                      time: formatTime(new Date()),
                    })
                );
                setLabel('');
              }}
              className="rounded-lg bg-cyanaccent-500/15 px-3 py-1.5 text-xs font-medium text-cyanaccent-400 transition hover:bg-cyanaccent-500 hover:text-slate-950"
            >
              {t('settings:backups.create')}
            </button>
          </div>
        </div>

        <div className="space-y-2">
          {backups.map((b) => (
            <div
              key={b.id}
              className="flex items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 px-4 py-2.5 text-xs"
            >
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-100">{b.label}</span>
                  {b.is_baseline && (
                    <StatusBadge tone="native" label={t('settings:backups.baseline')} />
                  )}
                </div>
                <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                  {b.created_at} · {t('settings:backups.scope', { scope: b.scope })}
                </p>
              </div>
              <button
                onClick={() => void restoreBackup(b.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1 text-[11px] font-medium text-slate-200 transition hover:border-cyanaccent-500/40 hover:text-cyanaccent-400"
              >
                <RotateCcw className="h-3 w-3" />
                {t('common:actions.restore')}
              </button>
            </div>
          ))}
        </div>
      </GlassCard>

      {/* Audit Log */}
      <GlassCard className="space-y-3 p-5">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-cyanaccent-400" />
          <h2 className="text-sm font-semibold text-white">
            {t('settings:audit.title')}
          </h2>
        </div>

        <div className="max-h-60 space-y-1.5 overflow-y-auto pr-1">
          {auditLogs.map((entry) => (
            <div
              key={entry.id}
              className="flex items-center justify-between rounded-lg border border-white/5 bg-obsidian-950/50 px-3 py-2 text-[11px]"
            >
              <div>
                <span className="font-mono text-cyanaccent-400">{entry.action}</span>
                <span className="mx-1.5 text-slate-600">·</span>
                <span className="text-slate-300">{entry.details}</span>
              </div>
              <span className="font-mono text-[10px] text-slate-500">{entry.status}</span>
            </div>
          ))}
        </div>
      </GlassCard>
    </div>
  );
}
