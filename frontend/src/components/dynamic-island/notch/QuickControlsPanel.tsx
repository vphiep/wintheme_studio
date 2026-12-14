import { useEffect, useState, type ReactNode } from 'react';
import {
  Bluetooth,
  Captions,
  Check,
  ChevronRight,
  Leaf,
  List,
  Lock,
  Mic,
  MicOff,
  Moon,
  Music2,
  PersonStanding,
  Plane,
  Settings,
  Speaker,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import type { QuickControlsSnapshot } from '../../../types/liquidGlass';

const LAVENDER = '#C4B5FD';

interface QuickTileDef {
  id: string;
  label: string;
  icon: ReactNode;
  active: boolean;
  onPress: () => void;
  onDetail?: () => void;
}

export function QuickControlsPanel({
  localVol,
  localMuted,
  localMic,
  localBrightness,
  darkMode,
  onVolumeChange,
  onBrightnessChange,
  onToggleMute,
  onToggleMic,
  onToggleThemeMode,
  onOpenMedia,
  onActivity,
}: {
  localVol: number;
  localMuted: boolean;
  localMic: boolean;
  localBrightness: number;
  darkMode: boolean;
  onVolumeChange: (val: number) => void;
  onBrightnessChange?: (val: number) => void;
  onToggleMute: () => void;
  onToggleMic: () => void;
  onToggleThemeMode?: () => void;
  onOpenMedia: () => void;
  onActivity: () => void;
}) {
  const { t } = useI18n();
  const [page, setPage] = useState<0 | 1>(0);
  const [devicesOpen, setDevicesOpen] = useState(false);
  const [snap, setSnap] = useState<QuickControlsSnapshot>(() => ({
    volume_percent: localVol,
    muted: localMuted,
    mic_muted: !localMic,
    brightness_percent: localBrightness,
    brightness_supported: true,
    output_devices: [],
    bluetooth_on: null,
    wifi_on: null,
    airplane_mode: false,
    energy_saver: false,
    live_captions: false,
    night_light: null,
    dark_mode: darkMode,
  }));

  const refreshSnap = async () => {
    try {
      const next = await tauriClient.getQuickControlsSnapshot();
      setSnap(next);
    } catch {
      // Ignore transient errors
    }
  };

  useEffect(() => {
    void refreshSnap();
  }, []);

  const defaultDevice =
    snap.output_devices.find((d) => d.is_default) ?? snap.output_devices[0];
  const displayVol = localMuted ? 0 : localVol;

  const handleToggleBluetooth = async () => {
    onActivity();
    try {
      const res = await tauriClient.toggleBluetoothRadio();
      if (res !== null) {
        setSnap((s) => ({ ...s, bluetooth_on: res }));
      } else {
        await tauriClient.openWindowsSettingsPage('bluetooth');
      }
    } catch {
      await tauriClient.openWindowsSettingsPage('bluetooth');
    }
  };

  const handleToggleWifi = async () => {
    onActivity();
    try {
      const res = await tauriClient.toggleWifiRadio();
      if (res !== null) {
        setSnap((s) => ({ ...s, wifi_on: res }));
      } else {
        await tauriClient.openWindowsSettingsPage('wifi');
      }
    } catch {
      await tauriClient.openWindowsSettingsPage('wifi');
    }
  };

  const handleToggleNightLight = async () => {
    onActivity();
    try {
      const res = await tauriClient.toggleNightLight();
      if (res !== null) {
        setSnap((s) => ({ ...s, night_light: res }));
      } else {
        await tauriClient.openWindowsSettingsPage('night_light');
      }
    } catch {
      await tauriClient.openWindowsSettingsPage('night_light');
    }
  };

  const handleToggleLiveCaptions = async () => {
    onActivity();
    try {
      const next = await tauriClient.toggleLiveCaptions();
      setSnap((s) => ({ ...s, live_captions: next }));
    } catch {
      await tauriClient.openWindowsSettingsPage('live_captions');
    }
  };

  const handleToggleEnergySaver = async () => {
    onActivity();
    try {
      const next = await tauriClient.toggleEnergySaver();
      setSnap((s) => ({ ...s, energy_saver: next }));
    } catch {
      await tauriClient.openWindowsSettingsPage('energy_saver');
    }
  };

  const handleSelectDevice = async (deviceId: string) => {
    onActivity();
    setDevicesOpen(false);
    try {
      await tauriClient.setDefaultAudioOutputDevice(deviceId);
      await refreshSnap();
    } catch {
      await tauriClient.openWindowsSettingsPage('sound');
    }
  };

  const page1Tiles: QuickTileDef[] = [
    {
      id: 'bluetooth',
      label: t('dynamic-island:quickControls.bluetooth'),
      icon: <Bluetooth className="h-[15px] w-[15px]" />,
      active: Boolean(snap.bluetooth_on),
      onPress: () => void handleToggleBluetooth(),
      onDetail: () => {
        onActivity();
        void tauriClient.openWindowsSettingsPage('bluetooth');
      },
    },
    {
      id: 'airplane',
      label: t('dynamic-island:quickControls.airplane'),
      icon: <Plane className="h-[15px] w-[15px]" />,
      active: snap.airplane_mode,
      onPress: () => {
        onActivity();
        void tauriClient.openWindowsSettingsPage('airplane');
      },
    },
    {
      id: 'accessibility',
      label: t('dynamic-island:quickControls.accessibility'),
      icon: <PersonStanding className="h-[15px] w-[15px]" />,
      active: false,
      onPress: () => {
        onActivity();
        void tauriClient.openWindowsSettingsPage('accessibility');
      },
      onDetail: () => {
        onActivity();
        void tauriClient.openWindowsSettingsPage('accessibility');
      },
    },
    {
      id: 'energy_saver',
      label: t('dynamic-island:quickControls.energySaver'),
      icon: <Leaf className="h-[15px] w-[15px]" />,
      active: snap.energy_saver,
      onPress: () => void handleToggleEnergySaver(),
    },
    {
      id: 'live_captions',
      label: t('dynamic-island:quickControls.liveCaptions'),
      icon: <Captions className="h-[15px] w-[15px]" />,
      active: snap.live_captions,
      onPress: () => void handleToggleLiveCaptions(),
    },
    {
      id: 'night_light',
      label: t('dynamic-island:quickControls.nightLight'),
      icon: <Moon className="h-[15px] w-[15px]" />,
      active: Boolean(snap.night_light),
      onPress: () => void handleToggleNightLight(),
    },
  ];

  const page2Tiles: QuickTileDef[] = [
    {
      id: 'wifi',
      label: t('dynamic-island:quickControls.wifi'),
      icon: <Wifi className="h-[15px] w-[15px]" />,
      active: Boolean(snap.wifi_on),
      onPress: () => void handleToggleWifi(),
      onDetail: () => {
        onActivity();
        void tauriClient.openWindowsSettingsPage('wifi');
      },
    },
    {
      id: 'mic',
      label: localMic
        ? t('dynamic-island:expanded.micActive')
        : t('dynamic-island:expanded.micMuted'),
      icon: localMic ? <Mic className="h-[15px] w-[15px]" /> : <MicOff className="h-[15px] w-[15px]" />,
      active: localMic,
      onPress: () => {
        onActivity();
        onToggleMic();
      },
    },
    {
      id: 'theme',
      label: darkMode ? t('common:desktop.darkMode') : t('common:desktop.lightMode'),
      icon: darkMode ? <Moon className="h-[15px] w-[15px]" /> : <Sun className="h-[15px] w-[15px]" />,
      active: darkMode,
      onPress: () => {
        onActivity();
        onToggleThemeMode?.();
      },
    },
    {
      id: 'sound',
      label: t('dynamic-island:quickControls.soundSettings'),
      icon: <Volume2 className="h-[15px] w-[15px]" />,
      active: false,
      onPress: () => {
        onActivity();
        void tauriClient.openWindowsSettingsPage('sound');
      },
    },
    {
      id: 'lock',
      label: t('dynamic-island:utilities.lock'),
      icon: <Lock className="h-[15px] w-[15px]" />,
      active: false,
      onPress: () => {
        onActivity();
        void tauriClient.lockWorkstation();
      },
    },
    {
      id: 'media',
      label: t('dynamic-island:expanded.mediaShort'),
      icon: <Music2 className="h-[15px] w-[15px]" />,
      active: false,
      onPress: () => {
        onActivity();
        onOpenMedia();
      },
    },
  ];

  const tiles = page === 0 ? page1Tiles : page2Tiles;

  return (
    <div
      className="flex h-full w-full items-stretch gap-3 px-4 pb-3 pt-1"
      onClick={(e) => {
        e.stopPropagation();
        setDevicesOpen(false);
        onActivity();
      }}
    >
      {/* Left Column: Volume Card (with output device selector) + Brightness Card */}
      <div className="flex w-[42%] min-w-0 flex-col justify-between gap-2">
        {/* Volume Card */}
        <div className="relative flex flex-1 flex-col justify-between rounded-2xl border border-white/[0.06] bg-white/[0.07] px-3 py-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  onToggleMute();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.1] text-white transition hover:bg-white/[0.18]"
                aria-label={t('dynamic-island:notch.muted')}
              >
                {localMuted || localVol === 0 ? (
                  <VolumeX className="h-3.5 w-3.5 text-rose-300" />
                ) : (
                  <Volume2 className="h-3.5 w-3.5" />
                )}
              </button>
              <span className="text-[12.5px] font-semibold text-white">
                {t('dynamic-island:notch.volume')}
              </span>
            </div>
            <span className="font-tabular text-[11px] font-medium text-white/60">
              {localVol}%
            </span>
          </div>

          {/* Lavender Volume Slider */}
          <div className="relative flex items-center py-1" onPointerDown={(e) => e.stopPropagation()}>
            <div className="relative h-[4px] w-full rounded-full bg-white/15">
              <div
                className="h-full rounded-full"
                style={{ width: `${displayVol}%`, backgroundColor: LAVENDER }}
              />
              <div
                className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                style={{ left: `${displayVol}%` }}
              />
            </div>
            <input
              type="range"
              min={0}
              max={100}
              value={displayVol}
              onChange={(e) => {
                onActivity();
                onVolumeChange(Number(e.target.value));
              }}
              aria-label={t('dynamic-island:notch.volume')}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            />
          </div>

          {/* Audio Output Selector + Mixer button */}
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setDevicesOpen((v) => !v);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex min-w-0 flex-1 items-center justify-between gap-1.5 rounded-full bg-white/[0.08] px-2.5 py-1 text-[10.5px] text-white/80 transition hover:bg-white/[0.14]"
            >
              <Speaker className="h-3 w-3 shrink-0 text-white/55" />
              <span className="min-w-0 flex-1 truncate text-left">
                {defaultDevice?.name ?? t('dynamic-island:utilities.noOutputDevice')}
              </span>
              <ChevronRight className="h-3 w-3 shrink-0 text-white/55" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                void tauriClient.openWindowsSettingsPage('audio_mixer');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('dynamic-island:quickControls.volumeMixer')}
              aria-label={t('dynamic-island:quickControls.volumeMixer')}
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.08] text-white/75 transition hover:bg-white/[0.16] hover:text-white"
            >
              <List className="h-3 w-3" />
            </button>
          </div>

          {devicesOpen && snap.output_devices.length > 0 && (
            <div
              onClick={(e) => e.stopPropagation()}
              onPointerDown={(e) => e.stopPropagation()}
              className="absolute bottom-9 left-2 right-2 z-30 max-h-[118px] overflow-y-auto rounded-xl border border-white/15 bg-slate-950/95 p-1 shadow-xl backdrop-blur-xl"
            >
              {snap.output_devices.map((dev) => (
                <button
                  key={dev.id}
                  type="button"
                  onClick={() => void handleSelectDevice(dev.id)}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1 text-left text-[10.5px] text-white/90 transition hover:bg-white/10"
                >
                  <span className="truncate">{dev.name}</span>
                  {dev.is_default && <Check className="h-3 w-3 shrink-0 text-violet-300" />}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Brightness Card */}
        <div className="flex flex-col justify-between gap-1.5 rounded-2xl border border-white/[0.06] bg-white/[0.07] px-3 py-2">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-white/[0.1] text-white">
                <Sun className="h-3.5 w-3.5" />
              </div>
              <span className="text-[12.5px] font-semibold text-white">
                {t('dynamic-island:notch.brightness')}
              </span>
            </div>
            <span className="font-tabular text-[11px] font-medium text-white/60">
              {snap.brightness_supported ? `${localBrightness}%` : '--'}
            </span>
          </div>

          <div className="relative flex items-center py-0.5" onPointerDown={(e) => e.stopPropagation()}>
            <div className="relative h-[4px] w-full rounded-full bg-white/15">
              <div
                className="h-full rounded-full"
                style={{ width: `${localBrightness}%`, backgroundColor: LAVENDER }}
              />
              <div
                className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow"
                style={{ left: `${localBrightness}%` }}
              />
            </div>
            <input
              type="range"
              min={10}
              max={100}
              disabled={!snap.brightness_supported || !onBrightnessChange}
              value={localBrightness}
              onChange={(e) => {
                onActivity();
                onBrightnessChange?.(Number(e.target.value));
              }}
              aria-label={t('dynamic-island:notch.brightness')}
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
            />
          </div>

          <div className="flex justify-end">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                void tauriClient.openWindowsSettingsPage('display');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('dynamic-island:quickControls.displaySettings')}
              aria-label={t('dynamic-island:quickControls.displaySettings')}
              className="rounded p-0.5 text-white/45 transition hover:text-white"
            >
              <Settings className="h-3 w-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Right Column: 3x2 Quick Action Grid + Vertical Page Dots */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5">
        <div className="grid h-full flex-1 grid-cols-3 grid-rows-2 gap-x-2 gap-y-2">
          {tiles.map((tile) => (
            <div key={tile.id} className="flex min-w-0 flex-col items-center justify-between gap-1">
              <div
                className={`flex w-full flex-1 overflow-hidden rounded-2xl border transition ${
                  tile.active
                    ? 'border-transparent text-slate-950'
                    : 'border-white/[0.06] bg-white/[0.08] text-white hover:bg-white/[0.13]'
                }`}
                style={tile.active ? { backgroundColor: LAVENDER } : undefined}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    tile.onPress();
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  className="flex h-full flex-1 items-center justify-center transition hover:opacity-90"
                  aria-pressed={tile.active}
                  aria-label={tile.label}
                >
                  {tile.icon}
                </button>
                {tile.onDetail && (
                  <>
                    <div
                      className={`my-2.5 w-[1px] ${
                        tile.active ? 'bg-slate-900/20' : 'bg-white/12'
                      }`}
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        tile.onDetail?.();
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      aria-label={`${tile.label} settings`}
                      className="flex h-full w-6 shrink-0 items-center justify-center transition hover:opacity-80"
                    >
                      <ChevronRight className="h-3 w-3" />
                    </button>
                  </>
                )}
              </div>
              <span className="max-w-full truncate text-[10px] font-medium text-white/85">
                {tile.label}
              </span>
            </div>
          ))}
        </div>

        {/* Vertical Page Dots */}
        <div className="flex shrink-0 flex-col items-center justify-center gap-1.5 pl-0.5">
          {[0, 1].map((idx) => (
            <button
              key={idx}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setPage(idx as 0 | 1);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={`Page ${idx + 1}`}
              className={`h-1.5 w-1.5 rounded-full transition ${
                page === idx ? 'bg-white scale-110' : 'bg-white/35 hover:bg-white/60'
              }`}
            />
          ))}
        </div>
      </div>
    </div>
  );
}
