import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Disc3,
  FlaskConical,
  Globe,
  Home,
  Library,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Scale,
  Settings,
  SlidersHorizontal,
  Sparkles,
  X,
  type LucideIcon,
} from 'lucide-react';
import { MIT_LICENSE_TEXT } from '../constants/appLicense';
import { MUSIC_LIBRARY_ENABLED } from '../constants/features';
import { useI18n, type SupportedLocale } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import type { NavSection } from '../types/settings';

type NavItem = { id: NavSection; labelKey: string; icon: LucideIcon };

const LANGUAGE_SWITCH_OPTIONS: Array<{
  id: SupportedLocale;
  shortLabel: string;
  labelKey: string;
}> = [
  { id: 'en-US', shortLabel: 'EN', labelKey: 'settings:language.english' },
  { id: 'vi-VN', shortLabel: 'VI', labelKey: 'settings:language.vietnamese' },
];

const ALL_NAV_ITEMS: NavItem[] = [
  { id: 'home', labelKey: 'common:nav.home', icon: Home },
  { id: 'appearance', labelKey: 'common:nav.appearance', icon: Palette },
  { id: 'lighting', labelKey: 'common:nav.lighting', icon: Sparkles },
  { id: 'media', labelKey: 'common:nav.media', icon: Disc3 },
  { id: 'library', labelKey: 'common:nav.library', icon: Library },
  { id: 'behavior', labelKey: 'common:nav.behavior', icon: SlidersHorizontal },
  { id: 'glass-lab', labelKey: 'common:nav.glassLab', icon: FlaskConical },
];

const PRIMARY_NAV_ITEMS: NavItem[] = ALL_NAV_ITEMS.filter(
  (item) => item.id !== 'library' || MUSIC_LIBRARY_ENABLED
);

interface SidebarProps {
  collapsed: boolean;
  mobileOpen: boolean;
  onToggleCollapse: () => void;
  onCloseMobile: () => void;
}

export function Sidebar({
  collapsed,
  mobileOpen,
  onToggleCollapse,
  onCloseMobile,
}: SidebarProps) {
  const { locale, setLocale, t } = useI18n();
  const activeNav = useAppStore((s) => s.activeNav);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const diagnostics = useAppStore((s) => s.diagnostics);
  const [licenseModalOpen, setLicenseModalOpen] = useState(false);

  const appVersion = diagnostics?.app_version ?? '0.2.0';
  const appLicense = diagnostics?.app_license ?? 'MIT';

  useEffect(() => {
    if (!licenseModalOpen && !mobileOpen) return;
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        if (licenseModalOpen) setLicenseModalOpen(false);
        else if (mobileOpen) onCloseMobile();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [licenseModalOpen, mobileOpen, onCloseMobile]);

  const handleSelectNav = (id: NavSection) => {
    setActiveNav(id);
    if (mobileOpen) onCloseMobile();
  };

  const renderNavButton = (
    id: NavSection,
    label: string,
    Icon: LucideIcon,
    mini: boolean
  ) => {
    const active = activeNav === id;
    return (
      <button
        key={id}
        type="button"
        onClick={() => handleSelectNav(id)}
        aria-current={active ? 'page' : undefined}
        aria-label={label}
        title={mini ? label : undefined}
        className={`group relative flex items-center rounded-lg border transition-colors ${
          mini
            ? 'mx-auto h-10 w-10 justify-center'
            : 'w-full gap-2.5 px-3 py-2 text-left text-xs font-medium'
        } ${
          active
            ? 'border-[var(--border-default)] bg-[var(--active-bg)] text-[var(--text-primary)] shadow-sm'
            : 'border-transparent text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]'
        }`}
      >
        <Icon
          className={`h-4 w-4 shrink-0 transition-transform ${
            active ? 'text-white' : 'text-[var(--text-secondary)] group-hover:text-white'
          }`}
          strokeWidth={active ? 2 : 1.75}
        />
        {!mini && <span className="truncate">{label}</span>}
      </button>
    );
  };

  const renderSidebarBody = (mini: boolean, isMobileDrawer: boolean) => (
    <div className="flex h-full flex-col justify-between p-2.5">
      {/* Top: Collapse / Expand header + Main navigation items */}
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        <div
          className={`flex items-center ${
            mini ? 'justify-center' : 'justify-between px-1.5'
          }`}
        >
          {!mini && (
            <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              {t('common:sidebar.menu')}
            </span>
          )}
          <button
            type="button"
            onClick={isMobileDrawer ? onCloseMobile : onToggleCollapse}
            aria-label={
              isMobileDrawer || !mini
                ? t('common:sidebar.close')
                : t('common:sidebar.open')
            }
            title={
              isMobileDrawer || !mini
                ? t('common:sidebar.close')
                : t('common:sidebar.open')
            }
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] transition hover:bg-[var(--hover-bg)] hover:text-white"
          >
            {isMobileDrawer ? (
              <X className="h-3.5 w-3.5" />
            ) : mini ? (
              <PanelLeftOpen className="h-3.5 w-3.5" />
            ) : (
              <PanelLeftClose className="h-3.5 w-3.5" />
            )}
          </button>
        </div>

        <nav
          aria-label="Primary navigation"
          className="flex-1 space-y-1 overflow-y-auto [scrollbar-width:none]"
        >
          {PRIMARY_NAV_ITEMS.map(({ id, labelKey, icon }) =>
            renderNavButton(id, t(labelKey), icon, mini)
          )}
        </nav>
      </div>

      {/* Bottom: Language switch + Settings + Version & License */}
      <div className="mt-2 space-y-2.5">
        {mini ? (
          <button
            type="button"
            onClick={() => setLocale(locale === 'vi-VN' ? 'en-US' : 'vi-VN')}
            aria-label={t('settings:language.title')}
            title={`${t('settings:language.title')}: ${
              locale === 'vi-VN' ? t('settings:language.vietnamese') : t('settings:language.english')
            }`}
            className="mx-auto flex h-10 w-10 flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] transition hover:border-[var(--border-default)] hover:bg-[var(--hover-bg)] hover:text-[var(--text-primary)]"
          >
            <Globe className="h-3.5 w-3.5" />
            <span className="font-tabular text-[9px] font-semibold leading-none tracking-wide">
              {locale === 'vi-VN' ? 'VI' : 'EN'}
            </span>
          </button>
        ) : (
          <div
            role="group"
            aria-label={t('settings:language.title')}
            className="grid grid-cols-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-0.5"
          >
            {LANGUAGE_SWITCH_OPTIONS.map((opt) => {
              const active = locale === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setLocale(opt.id)}
                  aria-pressed={active}
                  title={t(opt.labelKey)}
                  className={`relative flex h-7 items-center justify-center rounded-md text-[11px] font-semibold tracking-wider transition-colors ${
                    active
                      ? 'text-[var(--text-primary)]'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId={
                        isMobileDrawer ? 'sidebar-lang-pill-mobile' : 'sidebar-lang-pill'
                      }
                      transition={{ type: 'spring', stiffness: 520, damping: 36 }}
                      className="absolute inset-0 rounded-md border border-[var(--border-default)] bg-[var(--active-bg)] shadow-sm"
                    />
                  )}
                  <span className="relative z-10">{opt.shortLabel}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="space-y-1.5 border-t border-[var(--border-subtle)] pt-2.5">
          {renderNavButton('preferences', t('common:nav.settings'), Settings, mini)}

          {mini ? (
            <button
              type="button"
              onClick={() => setLicenseModalOpen(true)}
              aria-label={t('common:sidebar.versionLicense')}
              title={`${t('common:appName')} v${appVersion} · ${t('common:sidebar.license', {
                license: appLicense,
              })}`}
              className="mx-auto flex h-10 w-10 flex-col items-center justify-center gap-0.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] text-[var(--text-secondary)] transition hover:border-[var(--border-default)] hover:bg-[var(--hover-bg)] hover:text-white"
            >
              <Scale className="h-3.5 w-3.5" />
              <span className="font-tabular text-[8.5px] font-semibold leading-none">
                v{appVersion}
              </span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setLicenseModalOpen(true)}
              className="flex w-full items-center justify-between gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] px-2.5 py-2 text-left transition hover:border-[var(--border-default)] hover:bg-[var(--surface-2)]"
            >
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-[11px] font-semibold text-[var(--text-primary)]">
                    v{appVersion}
                  </span>
                  <span className="rounded border border-[var(--border-subtle)] bg-[var(--surface-1)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-secondary)]">
                    {appLicense}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                  {t('common:sidebar.license', { license: appLicense })}
                </p>
              </div>
              <Scale className="h-3.5 w-3.5 shrink-0 text-[var(--text-secondary)]" />
            </button>
          )}
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop / Tablet Sidebar (responsive mini items or expanded, collapsible via toggle) */}
      <aside
        className={`hidden shrink-0 border-r border-[var(--border-subtle)] bg-[var(--surface-1)] transition-[width] duration-200 sm:block ${
          collapsed ? 'w-[64px]' : 'w-[216px]'
        }`}
      >
        {renderSidebarBody(collapsed, false)}
      </aside>

      {/* Mobile Drawer Sidebar (< 640px) */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 top-12 z-40 flex sm:hidden">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={onCloseMobile}
              className="fixed inset-0 top-12 bg-black/60 backdrop-blur-sm"
            />
            <motion.aside
              initial={{ x: -220 }}
              animate={{ x: 0 }}
              exit={{ x: -220 }}
              transition={{ duration: 0.18, ease: 'easeOut' }}
              className="relative z-10 h-full w-[220px] border-r border-[var(--border-subtle)] bg-[var(--surface-1)] shadow-2xl"
            >
              {renderSidebarBody(false, true)}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      {/* Version & License Modal */}
      <AnimatePresence>
        {licenseModalOpen && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
            onClick={() => setLicenseModalOpen(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.96, y: 6 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 6 }}
              transition={{ duration: 0.15 }}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-lg rounded-xl border border-[var(--border-default)] bg-[var(--surface-1)] p-5 shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3 border-b border-[var(--border-subtle)] pb-3">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-semibold text-[var(--text-primary)]">
                      {t('common:appName')}
                    </h3>
                    <span className="rounded-md border border-white/25 bg-white/10 px-2 py-0.5 font-tabular text-[10.5px] font-medium text-white">
                      v{appVersion}
                    </span>
                    <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                      {t('common:sidebar.license', { license: appLicense })}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-[var(--text-secondary)]">
                    {t('studio:preferences.aboutDesc')}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setLicenseModalOpen(false)}
                  aria-label={t('common:actions.close')}
                  className="rounded-md p-1 text-[var(--text-secondary)] transition hover:bg-[var(--hover-bg)] hover:text-white"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <pre className="mt-3 max-h-64 overflow-y-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-3.5 font-mono text-[11px] leading-relaxed text-[var(--text-secondary)]">
                {MIT_LICENSE_TEXT}
              </pre>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
