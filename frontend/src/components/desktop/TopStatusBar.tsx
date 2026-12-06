import { useEffect, useState } from 'react';
import {
  Battery,
  BatteryCharging,
  Bell,
  Search,
  SlidersHorizontal,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { NetworkIcon } from '../dynamic-island/NetworkIcon';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import { useI18n } from '../../localization';
import { GlassSurface } from '../glass';
import type {
  AudioSpectrumFrame,
  DynamicIslandMode,
  DynamicIslandState,
  LightingStudioConfig,
  MediaSessionInfo,
} from '../../types/liquidGlass';
import { DynamicIsland } from '../dynamic-island/DynamicIsland';
import { QuickAccessMenu, type QuickMenuAction } from './QuickAccessMenu';

interface TopStatusBarProps {
  islandState: DynamicIslandState;
  lighting: LightingStudioConfig;
  spectrum?: AudioSpectrumFrame;
  accentHex: string;
  darkMode: boolean;
  onIslandModeChange: (mode: DynamicIslandMode) => void;
  onUpdateMedia: (media: MediaSessionInfo) => void;
  onMediaAction: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onSelectSession?: (sessionId: string | null) => void;
  onSetVolume: (percent: number) => void;
  onToggleMute: (muted: boolean) => void;
  onSetBrightness?: (percent: number) => void;
  onToggleThemeMode: () => void;
  onDismissNotification?: (notificationId?: string | null) => void;
  onToggleControlCenter: () => void;
  onOpenLauncher: () => void;
  onPushTestNotification: () => void;
  onQuickAction: (action: QuickMenuAction) => void;
  onExitDesktop: () => void;
}

export function TopStatusBar({
  islandState,
  lighting,
  spectrum,
  accentHex,
  darkMode,
  onIslandModeChange,
  onUpdateMedia,
  onMediaAction,
  onSelectSession,
  onSetVolume,
  onToggleMute,
  onSetBrightness,
  onToggleThemeMode,
  onDismissNotification,
  onToggleControlCenter,
  onOpenLauncher,
  onPushTestNotification,
  onQuickAction,
  onExitDesktop,
}: TopStatusBarProps) {
  const { locale, t, formatTime } = useI18n();
  const [nowText, setNowText] = useState(() =>
    formatTime(new Date(), { weekday: 'short', hour: '2-digit', minute: '2-digit' })
  );

  useEffect(() => {
    const updateClock = () =>
      setNowText(
        formatTime(new Date(), { weekday: 'short', hour: '2-digit', minute: '2-digit' })
      );
    updateClock();
    const id = window.setInterval(updateClock, 15_000);
    return () => window.clearInterval(id);
  }, [locale, formatTime]);

  const barMaterial = {
    preset: 'thin' as const,
    borderRadius: 999,
    reflectionIntensity: 0.65,
    tint: accentHex,
  };

  return (
    <header className="relative z-30 flex items-start justify-between px-4 pt-2.5">
      {/* Left: Persistent Top-Left Quick Menu + Workspace + Launcher */}
      <div className="flex items-center gap-2">
        <QuickAccessMenu accentHex={accentHex} onAction={onQuickAction} />

        <GlassSurface material={barMaterial} className="h-9 px-2.5 text-xs">
          <div className="flex h-full items-center gap-1.5">
            <span
              style={TYPOGRAPHY_TOKENS.caption}
              className="rounded-full bg-white/10 px-2.5 py-0.5 font-medium"
            >
              {t('common:desktop.desktopOne')}
            </span>

            <button
              onClick={onOpenLauncher}
              style={TYPOGRAPHY_TOKENS['body-small']}
              className="flex items-center gap-1.5 rounded-full px-2.5 py-1 opacity-85 hover:bg-white/10 hover:opacity-100"
            >
              <Search className="h-3 w-3" />
              <span>{t('common:desktop.apps')}</span>
            </button>
          </div>
        </GlassSurface>
      </div>

      {/* Center: Audio-Reactive Dynamic Island */}
      <div className="flex justify-center">
        <DynamicIsland
          state={islandState}
          lighting={lighting}
          accentHex={accentHex}
          darkMode={darkMode}
          spectrum={spectrum}
          dismissOnOutsideClick
          onModeChange={onIslandModeChange}
          onUpdateMedia={onUpdateMedia}
          onMediaAction={onMediaAction}
          onSelectSession={onSelectSession}
          onSeekMedia={(pos) =>
            import('../../services/tauriClient').then(({ tauriClient }) =>
              tauriClient
                .seekMediaSession(pos)
                .then(() => true)
                .catch(() => false)
            )
          }
          onSetVolume={onSetVolume}
          onToggleMute={onToggleMute}
          onSetBrightness={onSetBrightness}
          onToggleThemeMode={onToggleThemeMode}
          onDismissNotification={onDismissNotification}
        />
      </div>

      {/* Right: Status & Control Center */}
      <GlassSurface material={barMaterial} className="h-9 px-3 text-xs">
        <div className="flex h-full items-center gap-1.5">
          <span title={islandState.telemetry.network_label} className="flex items-center opacity-85">
            <NetworkIcon telemetry={islandState.telemetry} className="h-3.5 w-3.5" />
          </span>
          <button
            onClick={() => onToggleMute(!islandState.telemetry.muted)}
            className="rounded-full p-1 hover:bg-white/10"
            title={t('common:desktop.toggleMute')}
          >
            {islandState.telemetry.muted || islandState.telemetry.volume_percent === 0 ? (
              <VolumeX className="h-3.5 w-3.5 text-rose-400" />
            ) : (
              <Volume2 className="h-3.5 w-3.5 opacity-85" />
            )}
          </button>

          {islandState.telemetry.battery_percent !== undefined && (
            <div className="flex items-center gap-1 px-1 font-tabular text-[11px] opacity-85">
              {islandState.telemetry.on_ac_power ? (
                <BatteryCharging className="h-3.5 w-3.5 text-emerald-400" />
              ) : (
                <Battery
                  className={`h-3.5 w-3.5 ${
                    islandState.telemetry.battery_percent <= 20 ? 'text-amber-400' : 'opacity-85'
                  }`}
                />
              )}
              <span>{Math.round(islandState.telemetry.battery_percent)}%</span>
            </div>
          )}

          <button
            onClick={onPushTestNotification}
            className="rounded-full p-1 hover:bg-white/10"
            title={t('common:desktop.notifications')}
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
            title={t('common:desktop.exitDesktop')}
          >
            {t('common:actions.exit')}
          </button>
        </div>
      </GlassSurface>
    </header>
  );
}
