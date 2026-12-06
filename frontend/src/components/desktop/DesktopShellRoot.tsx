import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { getCurrentWebviewWindow } from '@tauri-apps/api/webviewWindow';
import { GlobalMotionProvider } from '../../animations/motion-provider';
import { AmbientColorProvider } from '../../design-system/ambient-color';
import {
  GlassEnvironmentProvider,
  LiquidGlassProvider,
} from '../../design-system/liquid-glass';
import { I18nProvider } from '../../localization';
import { isTauriRuntime, tauriClient } from '../../services/tauriClient';
import type {
  DynamicIslandMode,
  DynamicIslandState,
  InstalledAppShortcut,
  LiquidGlassWorkspace,
  MediaSessionInfo,
} from '../../types/liquidGlass';
import { SpringDock } from '../motion/SpringDock';
import { GlassWidgetsGrid } from '../widgets/GlassWidgetsGrid';
import { AppLauncherModal } from './AppLauncherModal';
import { ControlCenterPopover } from './ControlCenterPopover';
import type { QuickMenuAction } from './QuickAccessMenu';
import { TopStatusBar } from './TopStatusBar';

export function DesktopShellRoot() {
  const [workspace, setWorkspace] = useState<LiquidGlassWorkspace | null>(null);
  const [islandState, setIslandState] = useState<DynamicIslandState | null>(null);
  const [accentHex, setAccentHex] = useState('#00E5FF');
  const [darkMode, setDarkMode] = useState(true);
  const [controlOpen, setControlOpen] = useState(false);
  const [launcherOpen, setLauncherOpen] = useState(false);
  const [apps, setApps] = useState<InstalledAppShortcut[]>([]);

  useEffect(() => {
    void Promise.all([
      tauriClient.getLiquidGlassWorkspace(),
      tauriClient.getIslandState(),
      tauriClient.getCurrentAppearance(),
      tauriClient.discoverInstalledApps(),
    ]).then(([ws, island, appearance, discovered]) => {
      setWorkspace(ws);
      setIslandState(island);
      setAccentHex(appearance.accent_color || '#00E5FF');
      setDarkMode(appearance.app_mode === 'dark');
      setApps(discovered);
    });

    let unlistenIsland: (() => void) | undefined;
    let unlistenWorkspace: (() => void) | undefined;
    if (isTauriRuntime()) {
      void listen<DynamicIslandState>('island:state-changed', (ev) => {
        setIslandState(ev.payload);
      }).then((fn) => {
        unlistenIsland = fn;
      });
      void listen<LiquidGlassWorkspace>('workspace:changed', (ev) => {
        if (ev.payload) setWorkspace(ev.payload);
      }).then((fn) => {
        unlistenWorkspace = fn;
      });
    }

    const id = window.setInterval(() => {
      void tauriClient.getLiveTelemetry().then((telemetry) => {
        setIslandState((prev) => (prev ? { ...prev, telemetry } : prev));
      });
    }, 2500);

    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setLauncherOpen((v) => !v);
      } else if (e.key === 'Escape') {
        setLauncherOpen(false);
        setControlOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      unlistenIsland?.();
      unlistenWorkspace?.();
      window.clearInterval(id);
      window.removeEventListener('keydown', onKey);
    };
  }, []);

  if (!workspace || !islandState) return null;

  const handleWidgetMove = (id: string, x: number, y: number) => {
    const nextWs: LiquidGlassWorkspace = {
      ...workspace,
      widgets: workspace.widgets.map((w) => (w.id === id ? { ...w, x, y } : w)),
    };
    setWorkspace(nextWs);
    void tauriClient.saveLiquidGlassWorkspace(nextWs);
  };

  const handleToggleThemeMode = () => {
    void tauriClient.getCurrentAppearance().then((cur) => {
      const nextMode = cur.app_mode === 'dark' ? 'light' : 'dark';
      setDarkMode(nextMode === 'dark');
      return tauriClient.updateAppearance({
        app_mode: nextMode,
        system_mode: nextMode,
        accent_color: cur.accent_color,
        transparency_enabled: cur.transparency_enabled,
        colorize_titlebars: cur.colorize_titlebars,
        colorize_taskbar: cur.colorize_taskbar,
      });
    });
  };

  const handleQuickAction = (action: QuickMenuAction) => {
    if (action.kind === 'exit-desktop') {
      void tauriClient.closeDesktopShell();
    } else if (action.kind === 'restart-desktop') {
      void tauriClient.closeDesktopShell().then(() => tauriClient.launchDesktopShell(0));
    } else if (isTauriRuntime()) {
      void getCurrentWebviewWindow().emit('studio:navigate', action.section);
    }
  };

  return (
    <I18nProvider>
      <GlobalMotionProvider osReducedMotion={islandState.telemetry.reduced_motion}>
      <LiquidGlassProvider>
        <AmbientColorProvider>
          <GlassEnvironmentProvider
            value={{
              appearance: darkMode ? 'dark' : 'light',
              dominantColor: workspace.lighting.primary_color,
              accentColor: accentHex,
            }}
          >
        <div
          className="relative flex h-screen w-screen flex-col justify-between overflow-hidden select-none text-slate-100"
          style={{
            background: darkMode
              ? `radial-gradient(circle at 20% 20%, ${accentHex}2A 0%, transparent 46%), radial-gradient(circle at 80% 75%, #1E293B 0%, #050810 68%)`
              : `radial-gradient(circle at 25% 20%, ${accentHex}33 0%, transparent 46%), linear-gradient(135deg, #CBD8EA 0%, #9EB8D8 100%)`,
          }}
        >
          <TopStatusBar
            islandState={islandState}
            lighting={workspace.lighting}
          accentHex={accentHex}
          darkMode={darkMode}
          onIslandModeChange={(mode: DynamicIslandMode) =>
            void tauriClient.setIslandMode(mode).then(setIslandState)
          }
          onUpdateMedia={(media: MediaSessionInfo) =>
            void tauriClient.updateIslandMedia(media).then(setIslandState)
          }
          onMediaAction={(action) =>
            void tauriClient.controlMediaSession(action).then(setIslandState)
          }
          onSelectSession={(sid) =>
            void tauriClient.selectMediaSession(sid).then(setIslandState)
          }
          onSetVolume={(pct) =>
            void tauriClient
              .setSystemVolume(pct)
              .then((telemetry) => setIslandState((p) => (p ? { ...p, telemetry } : p)))
          }
          onToggleMute={(muted) =>
            void tauriClient
              .setSystemMute(muted)
              .then((telemetry) => setIslandState((p) => (p ? { ...p, telemetry } : p)))
          }
          onSetBrightness={(pct) =>
            void tauriClient
              .setSystemBrightness(pct)
              .then((telemetry) => setIslandState((p) => (p ? { ...p, telemetry } : p)))
          }
          onToggleThemeMode={handleToggleThemeMode}
          onDismissNotification={(id) =>
            void tauriClient.dismissIslandNotification(id).then(setIslandState)
          }
          onToggleControlCenter={() => setControlOpen((v) => !v)}
          onOpenLauncher={() => setLauncherOpen(true)}
          onPushTestNotification={() =>
            void tauriClient
              .pushIslandNotification('WinTheme Desktop', 'Liquid Glass Desktop active.')
              .then(setIslandState)
          }
          onQuickAction={handleQuickAction}
          onExitDesktop={() => void tauriClient.closeDesktopShell()}
        />

        <div className="relative flex-1">
          <GlassWidgetsGrid
            widgets={workspace.widgets}
            telemetry={islandState.telemetry}
            accentHex={accentHex}
            freePosition
            onPositionChange={handleWidgetMove}
          />
        </div>

        <footer className="pb-4">
          <SpringDock
            config={workspace.dock}
            accentHex={accentHex}
            onLaunchShortcut={(s) => void tauriClient.launchAppShortcut(s.target)}
            onOpenLauncher={() => setLauncherOpen(true)}
          />
        </footer>

        <ControlCenterPopover
          open={controlOpen}
          telemetry={islandState.telemetry}
          darkMode={darkMode}
          accentHex={accentHex}
          onSetVolume={(pct) =>
            void tauriClient
              .setSystemVolume(pct)
              .then((telemetry) => setIslandState((p) => (p ? { ...p, telemetry } : p)))
          }
          onToggleMute={(muted) =>
            void tauriClient
              .setSystemMute(muted)
              .then((telemetry) => setIslandState((p) => (p ? { ...p, telemetry } : p)))
          }
          onToggleThemeMode={handleToggleThemeMode}
          onOpenSettingsUri={(uri) => void tauriClient.launchAppShortcut(uri)}
          onClose={() => setControlOpen(false)}
        />

        <AppLauncherModal
          open={launcherOpen}
          apps={apps}
          accentHex={accentHex}
          onLaunch={(target) => void tauriClient.launchAppShortcut(target)}
          onClose={() => setLauncherOpen(false)}
        />
      </div>
      </GlassEnvironmentProvider>
        </AmbientColorProvider>
      </LiquidGlassProvider>
    </GlobalMotionProvider>
    </I18nProvider>
  );
}
