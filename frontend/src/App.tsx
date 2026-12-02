import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { AnimatePresence, motion } from 'framer-motion';
import { GlobalMotionProvider } from './animations/motion-provider';
import { useSystemBootstrap } from './hooks/useSystemBootstrap';
import { AppShell } from './layouts/AppShell';
import { AnimationPlaygroundPage } from './pages/AnimationPlaygroundPage';
import { AppearancePage } from './pages/AppearancePage';
import { DashboardPage } from './pages/DashboardPage';
import { DynamicIslandPage } from './pages/DynamicIslandPage';
import { IconsPage } from './pages/IconsPage';
import { LiquidGlassPage } from './pages/LiquidGlassPage';
import { SettingsPage } from './pages/SettingsPage';
import { StartMenuPage } from './pages/StartMenuPage';
import { TaskbarPage } from './pages/TaskbarPage';
import { ThemesPage } from './pages/ThemesPage';
import { WallpapersPage } from './pages/WallpapersPage';
import { isTauriRuntime } from './services/tauriClient';
import { useAppStore } from './stores/useAppStore';
import type { NavSection } from './types/settings';

export function App() {
  useSystemBootstrap();
  const activeNav = useAppStore((s) => s.activeNav);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const loading = useAppStore((s) => s.loading);
  const islandState = useAppStore((s) => s.islandState);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;
    void listen<NavSection>('studio:navigate', (ev) => {
      setActiveNav(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, [setActiveNav]);

  const renderPage = () => {
    switch (activeNav) {
      case 'dashboard':
        return <DashboardPage />;
      case 'liquid-glass':
        return <LiquidGlassPage />;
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
    <GlobalMotionProvider osReducedMotion={islandState?.telemetry.reduced_motion}>
      <AppShell>
        {loading ? (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">
            Initializing WinTheme Studio...
          </div>
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={activeNav}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.14 }}
            >
              {renderPage()}
            </motion.div>
          </AnimatePresence>
        )}
      </AppShell>
    </GlobalMotionProvider>
  );
}

export default App;
