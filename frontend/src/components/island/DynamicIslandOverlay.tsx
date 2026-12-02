import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { GlobalMotionProvider } from '../../animations/motion-provider';
import { tauriClient } from '../../services/tauriClient';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  DynamicIslandState,
  MediaSessionInfo,
} from '../../types/liquidGlass';
import { DynamicIsland } from './DynamicIsland';

export function DynamicIslandOverlay() {
  const [islandState, setIslandState] = useState<DynamicIslandState | null>(null);
  const [spectrum, setSpectrum] = useState<AudioSpectrumFrame | undefined>(undefined);
  const [darkMode, setDarkMode] = useState(true);

  useEffect(() => {
    document.documentElement.style.cssText = 'background: transparent !important; border: none !important;';
    document.body.style.cssText = 'background: transparent !important; border: none !important; overflow: hidden;';

    void tauriClient.getIslandState().then(setIslandState);
    void tauriClient
      .getCurrentAppearance()
      .then((a) => setDarkMode(a.app_mode === 'dark'));

    let unlistenState: (() => void) | undefined;
    let unlistenAudio: (() => void) | undefined;

    void listen<DynamicIslandState>('island:state-changed', (event) => {
      setIslandState(event.payload);
    }).then((fn) => {
      unlistenState = fn;
    });

    void listen<AudioSpectrumFrame>('audio:spectrum', (event) => {
      setSpectrum(event.payload);
    }).then((fn) => {
      unlistenAudio = fn;
    });

    return () => {
      unlistenState?.();
      unlistenAudio?.();
    };
  }, []);

  if (!islandState) return null;

  return (
    <GlobalMotionProvider osReducedMotion={islandState.telemetry.reduced_motion}>
      <div className="flex h-screen w-screen items-start justify-center bg-transparent pt-1">
        <DynamicIsland
          state={islandState}
          spectrum={spectrum}
          darkMode={darkMode}
          onModeChange={(mode: DynamicIslandMode) =>
            void tauriClient.setIslandMode(mode).then(setIslandState)
          }
          onUpdateMedia={(media: MediaSessionInfo) =>
            void tauriClient.updateIslandMedia(media).then(setIslandState)
          }
          onMediaAction={(action) =>
            void tauriClient.controlMediaSession(action).then(setIslandState)
          }
          onSetVolume={(percent) =>
            void tauriClient.setSystemVolume(percent).then((telemetry) =>
              setIslandState((prev) => (prev ? { ...prev, telemetry } : prev))
            )
          }
          onToggleMute={(muted) =>
            void tauriClient.setSystemMute(muted).then((telemetry) =>
              setIslandState((prev) => (prev ? { ...prev, telemetry } : prev))
            )
          }
          onToggleThemeMode={() => {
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
          }}
        />
      </div>
    </GlobalMotionProvider>
  );
}
