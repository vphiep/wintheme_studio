import { useEffect, useState } from 'react';
import {
  BatteryCharging,
  Bell,
  Bluetooth,
  Search,
  SlidersHorizontal,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  DynamicIslandState,
  MediaSessionInfo,
} from '../../types/liquidGlass';
import { DynamicIsland } from '../island/DynamicIsland';
import { QuickAccessMenu, type QuickMenuAction } from './QuickAccessMenu';

interface TopStatusBarProps {
  islandState: DynamicIslandState;
  spectrum?: AudioSpectrumFrame;
  accentHex: string;
  darkMode: boolean;
  onIslandModeChange: (mode: DynamicIslandMode) => void;
  onUpdateMedia: (media: MediaSessionInfo) => void;
  onMediaAction: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onSetVolume: (percent: number) => void;
  onToggleMute: (muted: boolean) => void;
  onToggleThemeMode: () => void;
  onToggleControlCenter: () => void;
  onOpenLauncher: () => void;
  onPushTestNotification: () => void;
  onQuickAction: (action: QuickMenuAction) => void;
  onExitDesktop: () => void;
}

export function TopStatusBar({
  islandState,
  spectrum,
  accentHex,
  darkMode,
  onIslandModeChange,
  onUpdateMedia,
  onMediaAction,
  onSetVolume,
  onToggleMute,
  onToggleThemeMode,
  onToggleControlCenter,
  onOpenLauncher,
  onPushTestNotification,
  onQuickAction,
  onExitDesktop,
}: TopStatusBarProps) {
  const [nowText, setNowText] = useState(() =>
    new Date().toLocaleTimeString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    const id = window.setInterval(() => {
      setNowText(
        new Date().toLocaleTimeString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' })
      );
    }, 15_000);
    return () => window.clearInterval(id);
  }, []);

  const barStyle = buildGlassSurfaceStyle('thin', {
    radius: 'pill',
    reflection: true,
    adaptiveTintHex: accentHex,
  });

  return (
    <header className="relative z-30 flex items-start justify-between px-4 pt-2.5">
      {/* Left: Persistent Top-Left Quick Menu + Workspace + Launcher */}
      <div className="flex items-center gap-2">
        <QuickAccessMenu accentHex={accentHex} onAction={onQuickAction} />

        <div style={barStyle} className="flex h-9 items-center gap-1.5 px-2.5 text-xs">
          <span
            style={TYPOGRAPHY_TOKENS.caption}
            className="rounded-full bg-white/10 px-2.5 py-0.5 font-medium"
          >
            Desktop 1
          </span>

          <button
            onClick={onOpenLauncher}
            style={TYPOGRAPHY_TOKENS['body-small']}
            className="flex items-center gap-1.5 rounded-full px-2.5 py-1 opacity-85 hover:bg-white/10 hover:opacity-100"
          >
            <Search className="h-3 w-3" />
            <span>Apps</span>
          </button>
        </div>
      </div>

      {/* Center: Audio-Reactive Dynamic Island */}
      <div className="flex justify-center">
        <DynamicIsland
          state={islandState}
          spectrum={spectrum}
          accentHex={accentHex}
          darkMode={darkMode}
          onModeChange={onIslandModeChange}
          onUpdateMedia={onUpdateMedia}
          onMediaAction={onMediaAction}
          onSetVolume={onSetVolume}
          onToggleMute={onToggleMute}
          onToggleThemeMode={onToggleThemeMode}
        />
      </div>

      {/* Right: Status & Control Center */}
      <div style={barStyle} className="flex h-9 items-center gap-1.5 px-3 text-xs">
        <Wifi className="h-3.5 w-3.5 opacity-85" />
        <Bluetooth className="h-3.5 w-3.5 opacity-75" />
        <button
          onClick={() => onToggleMute(!islandState.telemetry.muted)}
          className="rounded-full p-1 hover:bg-white/10"
          title="Toggle Mute"
        >
          {islandState.telemetry.muted || islandState.telemetry.volume_percent === 0 ? (
            <VolumeX className="h-3.5 w-3.5 text-rose-400" />
          ) : (
            <Volume2 className="h-3.5 w-3.5 opacity-85" />
          )}
        </button>

        {islandState.telemetry.battery_percent !== undefined && (
          <div className="flex items-center gap-1 px-1 font-tabular text-[11px] opacity-85">
            <BatteryCharging className="h-3.5 w-3.5 text-emerald-400" />
            <span>{islandState.telemetry.battery_percent}%</span>
          </div>
        )}

        <button
          onClick={onPushTestNotification}
          className="rounded-full p-1 hover:bg-white/10"
          title="Notifications"
        >
          <Bell className="h-3.5 w-3.5 opacity-85" />
        </button>

        <button
          onClick={onToggleControlCenter}
          style={TYPOGRAPHY_TOKENS.caption}
          className="flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 font-tabular hover:bg-white/20"
        >
          <SlidersHorizontal className="h-3 w-3" style={{ color: accentHex }} />
          <span>{nowText}</span>
        </button>

        <button
          onClick={onExitDesktop}
          style={TYPOGRAPHY_TOKENS.caption}
          className="rounded-full border border-white/15 px-2 py-0.5 text-slate-300 hover:bg-rose-500/20 hover:text-rose-200"
          title="Exit Liquid Glass Desktop"
        >
          Exit
        </button>
      </div>
    </header>
  );
}
