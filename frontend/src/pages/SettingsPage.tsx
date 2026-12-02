import { useState } from 'react';
import { Archive, History, RotateCcw, Shield } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { StatusBadge } from '../components/StatusBadge';
import { useAppStore } from '../stores/useAppStore';

export function SettingsPage() {
  const diagnostics = useAppStore((s) => s.diagnostics);
  const backups = useAppStore((s) => s.backups);
  const auditLogs = useAppStore((s) => s.auditLogs);
  const preferences = useAppStore((s) => s.preferences);
  const createBackup = useAppStore((s) => s.createBackup);
  const restoreBackup = useAppStore((s) => s.restoreBackup);
  const savePreferences = useAppStore((s) => s.savePreferences);

  const [label, setLabel] = useState('');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-semibold tracking-tight text-white">
          Settings, Backups & Diagnostics
        </h1>
        <p className="mt-0.5 text-xs text-slate-400">
          Manage safety preferences, restore points, third-party shell tool compatibility, and audit history.
        </p>
      </div>

      {/* Preferences + Third-Party Tools */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard className="space-y-3 p-5">
          <div className="flex items-center gap-2">
            <Shield className="h-4 w-4 text-cyanaccent-400" />
            <h2 className="text-sm font-semibold text-white">Safety Policies</h2>
          </div>

          {preferences &&
            (
              [
                ['auto_backup_before_apply', 'Auto-backup current appearance before applying themes'],
                ['confirm_risky_operations', 'Require confirmation before risky shell modifications'],
                ['live_preview_enabled', 'Enable live Windows 11 desktop preview'],
                ['third_party_warnings_enabled', 'Warn on conflicting Windhawk / TranslucentTB hooks'],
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
          <h2 className="text-sm font-semibold text-white">Third-Party Integration Probe</h2>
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
                  label={tool.installed ? 'DETECTED' : 'NOT INSTALLED'}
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
            <h2 className="text-sm font-semibold text-white">Configuration Snapshots</h2>
          </div>

          <div className="flex items-center gap-2">
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Snapshot label..."
              className="rounded-lg border border-white/10 bg-obsidian-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-600 focus:border-cyanaccent-500/50 focus:outline-none"
            />
            <button
              onClick={() => {
                void createBackup(label.trim() || `Manual Backup ${new Date().toLocaleTimeString()}`);
                setLabel('');
              }}
              className="rounded-lg bg-cyanaccent-500/15 px-3 py-1.5 text-xs font-medium text-cyanaccent-400 transition hover:bg-cyanaccent-500 hover:text-slate-950"
            >
              Create Snapshot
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
                  {b.is_baseline && <StatusBadge tone="native" label="BASELINE" />}
                </div>
                <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                  {b.created_at} · Scope: {b.scope}
                </p>
              </div>
              <button
                onClick={() => void restoreBackup(b.id)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 px-3 py-1 text-[11px] font-medium text-slate-200 transition hover:border-cyanaccent-500/40 hover:text-cyanaccent-400"
              >
                <RotateCcw className="h-3 w-3" />
                Restore
              </button>
            </div>
          ))}
        </div>
      </GlassCard>

      {/* Audit Log */}
      <GlassCard className="space-y-3 p-5">
        <div className="flex items-center gap-2">
          <History className="h-4 w-4 text-cyanaccent-400" />
          <h2 className="text-sm font-semibold text-white">Customization Audit Log</h2>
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
