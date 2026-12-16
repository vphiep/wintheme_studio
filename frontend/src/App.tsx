import { Suspense, lazy, useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AnimatePresence, motion } from 'framer-motion';
import { GlobalMotionProvider } from './animations/motion-provider';
import { AmbientColorProvider } from './design-system/ambient-color';
import {
  GlassEnvironmentProvider,
  LiquidGlassProvider,
} from './design-system/liquid-glass';
import { I18nProvider, useI18n } from './localization';
import { useSystemBootstrap } from './hooks/useSystemBootstrap';
import { AppShell } from './layouts/AppShell';
import { requestGarbageSweep } from './services/memoryJanitor';
import { isTauriRuntime } from './services/tauriClient';
import { normalizeNavSection, useAppStore } from './stores/useAppStore';

// Pages are code-split so only the visited ones are parsed and kept in the JS heap.
const HomePage = lazy(() => import('./pages/HomePage').then((m) => ({ default: m.HomePage })));
const AppearancePage = lazy(() =>
  import('./pages/AppearancePage').then((m) => ({ default: m.AppearancePage }))
);
const LightingStudioPage = lazy(() =>
  import('./pages/LightingStudioPage').then((m) => ({ default: m.LightingStudioPage }))
);
const MediaPage = lazy(() => import('./pages/MediaPage').then((m) => ({ default: m.MediaPage })));
const LibraryPage = lazy(() =>
  import('./pages/LibraryPage').then((m) => ({ default: m.LibraryPage }))
);
const BehaviorPage = lazy(() =>
  import('./pages/BehaviorPage').then((m) => ({ default: m.BehaviorPage }))
);
const GlassLabPage = lazy(() =>
  import('./pages/GlassLabPage').then((m) => ({ default: m.GlassLabPage }))
);
const PreferencesPage = lazy(() =>
  import('./pages/PreferencesPage').then((m) => ({ default: m.PreferencesPage }))
);

const LAST_NAV_KEY = 'wintheme.studio.lastNav.v1';

export function App() {
  useSystemBootstrap();
  const activeNav = useAppStore((s) => s.activeNav);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const loading = useAppStore((s) => s.loading);
  const islandState = useAppStore((s) => s.islandState);
  const workspace = useAppStore((s) => s.workspace);
  const appearance = useAppStore((s) => s.appearance);

  useEffect(() => {
    const onBrowserNav = (ev: Event) => {
      const detail = (ev as CustomEvent<{ section?: string; tab?: string }>).detail;
      if (detail?.section || detail?.tab) {
        setActiveNav(normalizeNavSection(detail.section, detail.tab));
      }
    };
    window.addEventListener('wintheme:navigate', onBrowserNav);

    // A recreated main window receives its target section via the URL (see lifecycle.rs).
    const params = new URLSearchParams(window.location.search);
    const initialSection = params.get('section');
    const initialTab = params.get('tab');
    if (initialSection || initialTab) {
      setActiveNav(normalizeNavSection(initialSection, initialTab));
    } else if (params.get('restore') === '1') {
      const last = window.localStorage.getItem(LAST_NAV_KEY);
      if (last) setActiveNav(normalizeNavSection(last));
    }

    if (!isTauriRuntime()) {
      return () => window.removeEventListener('wintheme:navigate', onBrowserNav);
    }

    let unlisten: (() => void) | undefined;
    let unlistenTab: (() => void) | undefined;
    void listen<string>('studio:navigate', (ev) => {
      setActiveNav(normalizeNavSection(ev.payload));
    }).then((fn) => {
      unlisten = fn;
    });
    void listen<string>('studio:island-tab', (ev) => {
      if (ev.payload === 'lighting') {
        setActiveNav('lighting');
      } else if (ev.payload === 'stage') {
        setActiveNav('appearance');
      }
    }).then((fn) => {
      unlistenTab = fn;
    });
    return () => {
      window.removeEventListener('wintheme:navigate', onBrowserNav);
      unlisten?.();
      unlistenTab?.();
    };
  }, [setActiveNav]);

  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_NAV_KEY, activeNav);
    } catch {
      // ignore
    }
    // The page that was just left (and its preview entrances) leaves a lot of dead DOM/style
    // objects behind; sweep them once the new page has settled.
    requestGarbageSweep();
  }, [activeNav]);

  const renderPage = () => {
    switch (activeNav) {
      case 'appearance':
        return <AppearancePage />;
      case 'lighting':
        return <LightingStudioPage />;
      case 'media':
        return <MediaPage />;
      case 'library':
        return <LibraryPage />;
      case 'behavior':
        return <BehaviorPage />;
      case 'preferences':
        return <PreferencesPage />;
      case 'glass-lab':
        return <GlassLabPage />;
      case 'home':
      default:
        return <HomePage />;
    }
  };

  return (
    <I18nProvider>
      <GlobalMotionProvider osReducedMotion={islandState?.telemetry.reduced_motion}>
        <LiquidGlassProvider>
          <AmbientColorProvider>
            <GlassEnvironmentProvider
              value={{
                appearance: (appearance?.app_mode ?? 'dark') === 'dark' ? 'dark' : 'light',
                dominantColor: workspace?.lighting.primary_color ?? '#38BDF8',
                accentColor: appearance?.accent_color ?? '#00E5FF',
              }}
            >
              <AppShell>
                {loading ? (
                  <LoadingStudioNotice />
                ) : (
                  <AnimatePresence mode="wait">
                    <motion.div
                      key={activeNav}
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.12 }}
                    >
                      <Suspense fallback={null}>{renderPage()}</Suspense>
                    </motion.div>
                  </AnimatePresence>
                )}
              </AppShell>
            </GlassEnvironmentProvider>
          </AmbientColorProvider>
        </LiquidGlassProvider>
      </GlobalMotionProvider>
    </I18nProvider>
  );
}

function LoadingStudioNotice() {
  const { t } = useI18n();
  return (
    <div className="flex h-64 items-center justify-center text-xs text-[var(--text-secondary)]">
      {t('common:initializing')}
    </div>
  );
}

export default App;
