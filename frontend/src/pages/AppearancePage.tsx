import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { LiveThemePreview } from '../components/LiveThemePreview';
import { StatusBadge } from '../components/StatusBadge';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import type { ThemeMode } from '../types/theme';

const ACCENT_PRESETS = ['#00E5FF', '#60A5FA', '#38BDF8', '#A78BFA', '#10B981', '#F43F5E', '#0078D4'];

export function AppearancePage() {
  const { t } = useI18n();
  const appearance = useAppStore((s) => s.appearance);
  const updateAppearance = useAppStore((s) => s.updateAppearance);

  const [appMode, setAppMode] = useState<ThemeMode>(appearance?.app_mode ?? 'dark');
  const [systemMode, setSystemMode] = useState<ThemeMode>(appearance?.system_mode ?? 'dark');
  const [accent, setAccent] = useState(appearance?.accent_color ?? '#00E5FF');
  const [transparency, setTransparency] = useState(appearance?.transparency_enabled ?? true);
  const [colorTitlebars, setColorTitlebars] = useState(appearance?.colorize_titlebars ?? false);
  const [colorTaskbar, setColorTaskbar] = useState(appearance?.colorize_taskbar ?? false);

  useEffect(() => {
    if (!appearance) return;
    setAppMode(appearance.app_mode);
    setSystemMode(appearance.system_mode);
    setAccent(appearance.accent_color);
    setTransparency(appearance.transparency_enabled);
    setColorTitlebars(appearance.colorize_titlebars);
    setColorTaskbar(appearance.colorize_taskbar);
  }, [appearance]);

  const previewState = appearance
    ? {
        ...appearance,
        app_mode: appMode,
        system_mode: systemMode,
        accent_color: accent,
        transparency_enabled: transparency,
        colorize_titlebars: colorTitlebars,
        colorize_taskbar: colorTaskbar,
      }
    : null;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            {t('settings:appearance.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('settings:appearance.subtitle')}
          </p>
        </div>

        <button
          onClick={() =>
            void updateAppearance({
              app_mode: appMode,
              system_mode: systemMode,
              accent_color: accent,
              transparency_enabled: transparency,
              colorize_titlebars: colorTitlebars,
              colorize_taskbar: colorTaskbar,
            })
          }
          className="inline-flex items-center gap-2 rounded-lg bg-cyanaccent-500 px-4 py-2 text-xs font-semibold text-slate-950 transition hover:bg-cyanaccent-400"
        >
          <Save className="h-3.5 w-3.5" />
          {t('settings:appearance.apply')}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <GlassCard className="space-y-5 p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-white">
              {t('settings:appearance.controlsTitle')}
            </h2>
            <StatusBadge tone="native" label="DWM + PERSONALIZE" />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="mb-1.5 block text-xs text-slate-400">
                {t('settings:appearance.defaultAppMode')}
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(['dark', 'light'] as ThemeMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setAppMode(m)}
                    className={`rounded-lg border py-2 text-xs font-medium ${
                      appMode === m
                        ? 'border-cyanaccent-500/50 bg-cyanaccent-500/15 text-cyanaccent-400'
                        : 'border-white/10 bg-white/5 text-slate-300'
                    }`}
                  >
                    {t(`settings:appearance.${m}`)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="mb-1.5 block text-xs text-slate-400">
                {t('settings:appearance.systemMode')}
              </label>
              <div className="grid grid-cols-2 gap-1.5">
                {(['dark', 'light'] as ThemeMode[]).map((m) => (
                  <button
                    key={m}
                    onClick={() => setSystemMode(m)}
                    className={`rounded-lg border py-2 text-xs font-medium ${
                      systemMode === m
                        ? 'border-cyanaccent-500/50 bg-cyanaccent-500/15 text-cyanaccent-400'
                        : 'border-white/10 bg-white/5 text-slate-300'
                    }`}
                  >
                    {t(`settings:appearance.${m}`)}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div>
            <label className="mb-2 block text-xs text-slate-400">
              {t('settings:appearance.accentColor')}
            </label>
            <div className="flex flex-wrap items-center gap-2.5">
              {ACCENT_PRESETS.map((hex) => (
                <button
                  key={hex}
                  onClick={() => setAccent(hex)}
                  aria-label={`${t('settings:appearance.accentColor')} ${hex}`}
                  className={`h-7 w-7 rounded-lg border transition ${
                    accent.toUpperCase() === hex
                      ? 'scale-110 border-white ring-2 ring-cyanaccent-400/50'
                      : 'border-white/20 hover:scale-105'
                  }`}
                  style={{ backgroundColor: hex }}
                />
              ))}
              <input
                type="text"
                value={accent}
                onChange={(e) => setAccent(e.target.value)}
                className="w-24 rounded-lg border border-white/10 bg-obsidian-950 px-2.5 py-1.5 font-mono text-xs text-slate-100"
              />
            </div>
          </div>

          <div className="space-y-2.5">
            {[
              {
                label: t('settings:appearance.enableTransparency'),
                checked: transparency,
                onChange: setTransparency,
              },
              {
                label: t('settings:appearance.colorizeTitlebars'),
                checked: colorTitlebars,
                onChange: setColorTitlebars,
              },
              {
                label: t('settings:appearance.colorizeTaskbar'),
                checked: colorTaskbar,
                onChange: setColorTaskbar,
              },
            ].map((toggle) => (
              <label
                key={toggle.label}
                className="flex cursor-pointer items-center justify-between rounded-xl border border-white/10 bg-obsidian-950/60 px-3.5 py-2.5 text-xs"
              >
                <span className="text-slate-200">{toggle.label}</span>
                <input
                  type="checkbox"
                  checked={toggle.checked}
                  onChange={(e) => toggle.onChange(e.target.checked)}
                  className="h-4 w-4 accent-cyanaccent-500"
                />
              </label>
            ))}
          </div>
        </GlassCard>

        <GlassCard className="p-5">
          <h2 className="mb-3 text-sm font-semibold text-white">
            {t('settings:appearance.livePreviewTitle')}
          </h2>
          {previewState && <LiveThemePreview appearance={previewState} />}
        </GlassCard>
      </div>
    </div>
  );
}
