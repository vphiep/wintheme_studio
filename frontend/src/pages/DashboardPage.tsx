import { RotateCcw, Sparkles, Monitor, Palette, PanelBottom, ShieldCheck, MonitorPlay } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { LiveThemePreview } from '../components/LiveThemePreview';
import { StatusBadge } from '../components/StatusBadge';
import { useAppStore } from '../stores/useAppStore';

export function DashboardPage() {
  const diagnostics = useAppStore((s) => s.diagnostics);
  const appearance = useAppStore((s) => s.appearance);
  const themes = useAppStore((s) => s.themes);
  const desktopShellOpen = useAppStore((s) => s.desktopShellOpen);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const previewTheme = useAppStore((s) => s.previewTheme);
  const restoreDefaults = useAppStore((s) => s.restoreDefaults);
  const launchDesktopShell = useAppStore((s) => s.launchDesktopShell);
  const closeDesktopShell = useAppStore((s) => s.closeDesktopShell);

  const activeTheme = themes.find((t) => t.is_active);
  const recentThemes = themes.slice(0, 3);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">Studio Dashboard</h1>
          <p className="mt-0.5 text-xs text-slate-400">
            Live Windows 11 shell telemetry, active theme state, and safe rollback controls.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() =>
              void (desktopShellOpen ? closeDesktopShell() : launchDesktopShell(0))
            }
            className="inline-flex items-center gap-2 rounded-lg bg-cyanaccent-500 px-3.5 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400"
          >
            <MonitorPlay className="h-3.5 w-3.5" />
            {desktopShellOpen ? 'Exit Liquid Glass Desktop' : 'Launch Liquid Glass Desktop'}
          </button>

          <button
            onClick={() => void restoreDefaults()}
            className="inline-flex items-center gap-2 rounded-lg border border-white/15 bg-white/5 px-3.5 py-2 text-xs font-medium text-slate-200 transition hover:border-rose-500/40 hover:bg-rose-500/10 hover:text-rose-200"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Restore Default Windows Appearance
          </button>
        </div>
      </div>

      {/* Top Metrics */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
        <GlassCard className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-slate-400">Active Theme</span>
            <Sparkles className="h-4 w-4 text-cyanaccent-400" />
          </div>
          <p className="mt-2 text-sm font-semibold text-white">
            {activeTheme?.manifest.name ?? 'Custom System State'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            {activeTheme ? `v${activeTheme.manifest.version} · ${activeTheme.manifest.category}` : 'Live OS values'}
          </p>
        </GlassCard>

        <GlassCard className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-slate-400">Windows Build</span>
            <Monitor className="h-4 w-4 text-cyanaccent-400" />
          </div>
          <p className="mt-2 text-sm font-semibold text-white">
            {diagnostics?.windows.os_name ?? 'Windows 11'} {diagnostics?.windows.display_version}
          </p>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400">
            Build {diagnostics?.windows.build_number ?? '—'} ({diagnostics?.windows.edition ?? 'Pro'})
          </p>
        </GlassCard>

        <GlassCard className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-slate-400">Appearance</span>
            <Palette className="h-4 w-4 text-cyanaccent-400" />
          </div>
          <div className="mt-2 flex items-center gap-2">
            <span
              className="h-3.5 w-3.5 rounded-full border border-white/20"
              style={{ backgroundColor: appearance?.accent_color ?? '#00E5FF' }}
            />
            <span className="text-sm font-semibold capitalize text-white">
              {appearance?.app_mode ?? 'dark'} Mode
            </span>
          </div>
          <p className="mt-0.5 font-mono text-[11px] text-slate-400">
            Accent {appearance?.accent_color ?? '#00E5FF'} ·{' '}
            {appearance?.transparency_enabled ? 'Glass On' : 'Opaque'}
          </p>
        </GlassCard>

        <GlassCard className="p-4">
          <div className="flex items-center justify-between">
            <span className="text-[11px] uppercase tracking-wider text-slate-400">Safety Guard</span>
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-sm font-semibold text-white">
            {diagnostics?.has_baseline_backup ? 'Baseline Protected' : 'Pending Snapshot'}
          </p>
          <p className="mt-0.5 text-[11px] text-slate-400">
            HKCU Allowlist + Pre-Apply Backup
          </p>
        </GlassCard>
      </div>

      {/* Live Preview + Quick Actions */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <GlassCard className="p-5 lg:col-span-2">
          <div className="mb-3 flex items-center justify-between">
            <div>
              <h2 className="text-sm font-semibold text-white">Live Windows 11 Shell Preview</h2>
              <p className="text-[11px] text-slate-400">
                Real-time simulation of current Dark/Light mode, accent, glass transparency & taskbar alignment.
              </p>
            </div>
            <StatusBadge tone="active" label="LIVE SYNC" />
          </div>
          {appearance && <LiveThemePreview appearance={appearance} />}
        </GlassCard>

        <GlassCard className="flex flex-col justify-between p-5">
          <div>
            <h2 className="text-sm font-semibold text-white">Quick Actions</h2>
            <p className="mt-0.5 text-[11px] text-slate-400">
              Jump directly to native Windows 11 customization modules.
            </p>
            <div className="mt-4 space-y-2">
              <button
                onClick={() => setActiveNav('themes')}
                className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-slate-200 transition hover:border-cyanaccent-500/40 hover:bg-cyanaccent-500/10"
              >
                <span>Browse Theme Packages</span>
                <span className="text-cyanaccent-400">→</span>
              </button>
              <button
                onClick={() => setActiveNav('taskbar')}
                className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-slate-200 transition hover:border-cyanaccent-500/40 hover:bg-cyanaccent-500/10"
              >
                <span className="flex items-center gap-2">
                  <PanelBottom className="h-3.5 w-3.5 text-slate-400" />
                  Configure Taskbar
                </span>
                <span className="text-cyanaccent-400">→</span>
              </button>
              <button
                onClick={() => setActiveNav('appearance')}
                className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-slate-200 transition hover:border-cyanaccent-500/40 hover:bg-cyanaccent-500/10"
              >
                <span>Accent & Glassmorphism</span>
                <span className="text-cyanaccent-400">→</span>
              </button>
              <button
                onClick={() => setActiveNav('settings')}
                className="flex w-full items-center justify-between rounded-lg border border-white/10 bg-white/5 px-3.5 py-2.5 text-xs font-medium text-slate-200 transition hover:border-cyanaccent-500/40 hover:bg-cyanaccent-500/10"
              >
                <span>Manage Backups & Audit Log</span>
                <span className="text-cyanaccent-400">→</span>
              </button>
            </div>
          </div>

          <div className="mt-5 border-t border-white/10 pt-4">
            <p className="mb-2 text-[11px] font-medium uppercase tracking-wider text-slate-400">
              Installed Theme Presets
            </p>
            <div className="space-y-1.5">
              {recentThemes.map((t) => (
                <div
                  key={t.id}
                  className="flex items-center justify-between rounded-lg border border-white/5 bg-obsidian-950/60 px-3 py-2 text-xs"
                >
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: t.manifest.appearance.accent_color }}
                    />
                    <span className="font-medium text-slate-200">{t.manifest.name}</span>
                  </div>
                  <button
                    onClick={() => void previewTheme(t.id)}
                    className="text-[11px] font-medium text-cyanaccent-400 hover:underline"
                  >
                    {t.is_active ? 'Active' : 'Preview'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </GlassCard>
      </div>
    </div>
  );
}
