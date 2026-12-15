import { useState } from 'react';
import { MIT_LICENSE_TEXT } from '../constants/appLicense';
import { useI18n, type SupportedLocale } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import {
  StudioBadge,
  StudioPageHeader,
  StudioRow,
  StudioSection,
  StudioToggle,
} from '../components/studio/StudioPrimitives';

export function PreferencesPage() {
  const { locale, setLocale, t } = useI18n();
  const [showLicenseText, setShowLicenseText] = useState(false);
  const preferences = useAppStore((s) => s.preferences);
  const diagnostics = useAppStore((s) => s.diagnostics);
  const islandState = useAppStore((s) => s.islandState);
  const savePreferences = useAppStore((s) => s.savePreferences);

  const appVersion = diagnostics?.app_version ?? '0.2.0';
  const appLicense = diagnostics?.app_license ?? 'MIT';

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
      <StudioPageHeader
        title={t('settings:title')}
        description={t('settings:subtitle')}
      />

      {/* Language & Region */}
      <StudioSection
        title={t('settings:language.title')}
        description={t('settings:language.subtitle')}
        right={
          <span className="text-[11px] text-[var(--text-secondary)]">
            {t('settings:language.instantHint')}
          </span>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {languageOptions.map((opt) => {
            const active = locale === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLocale(opt.id)}
                className={`flex items-center justify-between rounded-lg border px-4 py-3 text-left transition ${
                  active
                    ? 'border-white bg-[var(--surface-2)] text-white'
                    : 'border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] hover:border-[var(--border-default)] hover:text-white'
                }`}
              >
                <div>
                  <p className="text-xs font-semibold text-white">{opt.name}</p>
                  <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{opt.desc}</p>
                </div>
                {active && <StudioBadge active label={t('common:actions.active')} />}
              </button>
            );
          })}
        </div>
      </StudioSection>

      {/* Startup & System Tray */}
      <StudioSection
        title={t('settings:trayStartup.title')}
        description={t('settings:trayStartup.subtitle')}
      >
        {preferences ? (
          <div>
            <StudioToggle
              checked={preferences.start_with_windows}
              onChange={(checked) =>
                void savePreferences({ ...preferences, start_with_windows: checked })
              }
              label={t('settings:trayStartup.startWithWindows')}
              description={t('settings:trayStartup.startWithWindowsDesc')}
            />
            <StudioToggle
              checked={preferences.start_minimized}
              onChange={(checked) =>
                void savePreferences({ ...preferences, start_minimized: checked })
              }
              label={t('settings:trayStartup.startMinimized')}
              description={t('settings:trayStartup.startMinimizedDesc')}
            />
            <StudioToggle
              checked={preferences.minimize_to_tray}
              onChange={(checked) =>
                void savePreferences({ ...preferences, minimize_to_tray: checked })
              }
              label={t('settings:trayStartup.minimizeToTray')}
            />
            <StudioToggle
              checked={preferences.close_to_tray}
              onChange={(checked) =>
                void savePreferences({ ...preferences, close_to_tray: checked })
              }
              label={t('settings:trayStartup.closeToTray')}
            />
            <StudioToggle
              checked={preferences.show_tray_icon}
              onChange={(checked) =>
                void savePreferences({ ...preferences, show_tray_icon: checked })
              }
              label={t('settings:trayStartup.showTrayIcon')}
            />
          </div>
        ) : null}
      </StudioSection>

      {/* Application Environment & Diagnostics */}
      <StudioSection title={t('studio:preferences.environmentTitle')}>
        <StudioRow
          label={t('studio:home.health.os')}
          description={t('common:sidebar.safeScope')}
          control={
            <span className="font-tabular text-xs text-[var(--text-secondary)]">
              {diagnostics?.windows.os_name ?? 'Windows 11'} ·{' '}
              {t('common:sidebar.windowsBuild', {
                build: diagnostics?.windows.build_number ?? '—',
              })}
            </span>
          }
        />
        <StudioRow
          label={t('studio:preferences.overlayState')}
          control={
            <StudioBadge
              active={Boolean(
                islandState?.config.enabled && islandState?.config.overlay_window_open
              )}
              label={
                islandState?.config.enabled && islandState?.config.overlay_window_open
                  ? t('common:titleBar.islandActive')
                  : t('common:titleBar.islandHidden')
              }
            />
          }
        />
      </StudioSection>

      {/* About & License */}
      <StudioSection
        title={t('studio:preferences.aboutTitle')}
        description={t('studio:preferences.aboutDesc')}
      >
        <StudioRow
          label={t('studio:preferences.appVersionLabel')}
          description={t('studio:preferences.appVersionDesc')}
          control={<StudioBadge active label={`v${appVersion}`} />}
        />
        <StudioRow
          label={t('studio:preferences.licenseLabel')}
          description={t('studio:preferences.licenseDesc')}
          control={
            <div className="flex items-center gap-2">
              <StudioBadge
                label={t('studio:preferences.licenseBadge', { license: appLicense })}
              />
              <button
                type="button"
                onClick={() => setShowLicenseText((prev) => !prev)}
                className="rounded-md border border-[var(--border-subtle)] bg-[var(--app-bg)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--border-default)] hover:text-white"
              >
                {showLicenseText
                  ? t('studio:preferences.hideLicense')
                  : t('studio:preferences.viewLicense')}
              </button>
            </div>
          }
        />
        {showLicenseText && (
          <pre className="mt-3 whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-3 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
            {MIT_LICENSE_TEXT}
          </pre>
        )}
      </StudioSection>
    </div>
  );
}
