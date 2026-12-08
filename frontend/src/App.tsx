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
import { isTauriRuntime } from './services/tauriClient';
import { useAppStore } from './stores/useAppStore';
import type { DynamicIslandState, LiquidGlassWorkspace } from './types/liquidGlass';
import type { NavSection } from './types/settings';

// Pages are code-split so only the visited ones are parsed and kept in the JS heap.
const AnimationPlaygroundPage = lazy(() => import('./pages/AnimationPlaygroundPage').then((m) => ({ default: m.AnimationPlaygroundPage })));
const AppearancePage = lazy(() => import('./pages/AppearancePage').then((m) => ({ default: m.AppearancePage })));
const DashboardPage = lazy(() => import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })));
const DynamicIslandPage = lazy(() => import('./pages/DynamicIslandPage').then((m) => ({ default: m.DynamicIslandPage })));
const IconsPage = lazy(() => import('./pages/IconsPage').then((m) => ({ default: m.IconsPage })));
const LiquidGlassPage = lazy(() => import('./pages/LiquidGlassPage').then((m) => ({ default: m.LiquidGlassPage })));
const LiquidGlassPlaygroundPage = lazy(() => import('./pages/LiquidGlassPlaygroundPage').then((m) => ({ default: m.LiquidGlassPlaygroundPage })));
const SettingsPage = lazy(() => import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })));
const StartMenuPage = lazy(() => import('./pages/StartMenuPage').then((m) => ({ default: m.StartMenuPage })));
const TaskbarPage = lazy(() => import('./pages/TaskbarPage').then((m) => ({ default: m.TaskbarPage })));
const ThemesPage = lazy(() => import('./pages/ThemesPage').then((m) => ({ default: m.ThemesPage })));
const WallpapersPage = lazy(() => import('./pages/WallpapersPage').then((m) => ({ default: m.WallpapersPage })));

const LAST_NAV_KEY = 'wintheme.studio.lastNav.v1';

export function App() {
  useSystemBootstrap();
  const activeNav = useAppStore((s) => s.activeNav);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const setRequestedIslandTab = useAppStore((s) => s.setRequestedIslandTab);
  const loading = useAppStore((s) => s.loading);
  const islandState = useAppStore((s) => s.islandState);
  const workspace = useAppStore((s) => s.workspace);
  const appearance = useAppStore((s) => s.appearance);

  useEffect(() => {
    const onBrowserNav = (ev: Event) => {
      const detail = (ev as CustomEvent<{ section?: NavSection }>).detail;
      if (detail?.section) setActiveNav(detail.section);
    };
    window.addEventListener('wintheme:navigate', onBrowserNav);

    // A recreated main window receives its target section via the URL (see lifecycle.rs).
    // `restore=1` means the window was released to the tray and is coming back: reopen the
    // page the user was on.
    const params = new URLSearchParams(window.location.search);
    const initialSection = params.get('section');
    if (initialSection) {
      setActiveNav(initialSection as NavSection);
    } else if (params.get('restore') === '1') {
      const last = window.localStorage.getItem(LAST_NAV_KEY);
      if (last) setActiveNav(last as NavSection);
    }

    if (!isTauriRuntime()) {
      return () => window.removeEventListener('wintheme:navigate', onBrowserNav);
    }

    let unlisten: (() => void) | undefined;
    let unlistenTab: (() => void) | undefined;
    void listen<NavSection>('studio:navigate', (ev) => {
      setActiveNav(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    void listen<'stage' | 'lighting'>('studio:island-tab', (ev) => {
      if (ev.payload === 'lighting' || ev.payload === 'stage') {
        setRequestedIslandTab(ev.payload);
      }
    }).then((fn) => {
      unlistenTab = fn;
    });
    return () => {
      window.removeEventListener('wintheme:navigate', onBrowserNav);
      unlisten?.();
      unlistenTab?.();
    };
  }, [setActiveNav, setRequestedIslandTab]);

  // Keep the Studio's island state in step with changes made outside this window (the native
  // System Tray toggle, the overlay's own controls). Only config/mode changes are applied, so the
  // frequent media/telemetry emits do not re-render the Studio.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let disposed = false;
    const unlisteners: (() => void)[] = [];
    const keep = (fn: () => void) => (disposed ? fn() : unlisteners.push(fn));
    void listen<DynamicIslandState>('island:state-changed', (ev) => {
      const next = ev.payload;
      const { islandState: cur, workspace: ws } = useAppStore.getState();
      if (cur && cur.mode === next.mode && JSON.stringify(cur.config) === JSON.stringify(next.config)) return;
      useAppStore.setState({
        islandState: cur ? { ...cur, mode: next.mode, config: next.config } : next,
        workspace: ws ? { ...ws, island: next.config } : ws,
      });
    }).then(keep);
    void listen<LiquidGlassWorkspace>('workspace:changed', (ev) => {
      useAppStore.setState({ workspace: ev.payload });
    }).then(keep);
    return () => {
      disposed = true;
      unlisteners.forEach((fn) => fn());
    };
  }, []);

  useEffect(() => {
    try {
      window.localStorage.setItem(LAST_NAV_KEY, activeNav);
    } catch {
      // ignore
    }
  }, [activeNav]);

  const renderPage = () => {
    switch (activeNav) {
      case 'dashboard':
        return <DashboardPage />;
      case 'liquid-glass':
        return <LiquidGlassPage />;
      case 'glass-playground':
        return <LiquidGlassPlaygroundPage />;
      case 'dynamic-island':
        return <DynamicIslandPage />;
      case 'animations':
        return <AnimationPlaygroundPage />;
      case 'themes':
        return <ThemesPage />;
      case 'taskbar':
        return <TaskbarPage />;
      case 'start-menu':
        return <StartMenuPage />;
      case 'appearance':
        return <AppearancePage />;
      case 'wallpapers':
        return <WallpapersPage />;
      case 'icons':
        return <IconsPage />;
      case 'settings':
        return <SettingsPage />;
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
                      initial={{ opacity: 0, y: 6 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -6 }}
                      transition={{ duration: 0.14 }}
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
    <div className="flex h-full items-center justify-center text-xs text-slate-400">
      {t('common:initializing')}
    </div>
  );
}

export default App;
