import { useEffect, useRef, useState, type ReactNode, type WheelEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Bluetooth,
  Captions,
  ChevronRight,
  Leaf,
  Lock,
  Mic,
  MicOff,
  Moon,
  PersonStanding,
  Plane,
  Settings,
  SlidersHorizontal,
  Speaker,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import type { IslandThemeId, QuickControlsSnapshot } from '../../../types/liquidGlass';
import { useIslandAppearanceContext } from '../islandAppearanceContext';
import { resolveIslandControlTokens } from '../islandThemes';
import {
  BluetoothSubView,
  DeviceChooserSubView,
  VolumeMixerSubView,
  WifiSubView,
  type QuickControlsSubView,
} from './QuickControlsSubViews';
import {
  QUICK_ACTIVE_COLOR_PRESETS,
  getQuickActiveTone,
  normalizeQuickActiveColor,
} from './quickColor';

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
  themeId,
  activeColor,
  onChangeActiveColor,
  onVolumeChange,
  onBrightnessChange,
  onToggleMute,
  onToggleMic,
  onToggleThemeMode,
  onActivity,
}: {
  localVol: number;
  localMuted: boolean;
  localMic: boolean;
  localBrightness: number;
  darkMode: boolean;
  themeId?: IslandThemeId;
  activeColor?: string;
  onChangeActiveColor?: (color: string) => void;
  onVolumeChange: (val: number) => void;
  onBrightnessChange?: (val: number) => void;
  onToggleMute: () => void;
  onToggleMic: () => void;
  onToggleThemeMode?: () => void;
  onOpenMedia: () => void;
  onActivity: () => void;
}) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const appearanceCtx = useIslandAppearanceContext();
  const effectiveThemeId = themeId ?? appearanceCtx?.themeId;
  const ctrl = resolveIslandControlTokens(effectiveThemeId, {
    tone: appearanceCtx?.tone ?? (darkMode ? 'dark' : 'light'),
    accentHex: activeTone.hex,
  });
  const sliderVolumeFill =
    ctrl.themeId === 'opaline-milk' || ctrl.themeId === 'minimal-ink'
      ? ctrl.controlIconAccent
      : activeTone.hex;
  const [page, setPage] = useState<0 | 1>(0);
  const [subView, setSubView] = useState<QuickControlsSubView>('grid');
  const lastWheelAtRef = useRef(0);
  const [snap, setSnap] = useState<QuickControlsSnapshot>(() => ({
    volume_percent: localVol,
    muted: localMuted,
    mic_muted: !localMic,
    mic_volume_percent: 100,
    brightness_percent: localBrightness,
    brightness_supported: true,
    output_devices: [],
    input_devices: [],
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

  const defaultOutput =
    snap.output_devices.find((d) => d.is_default) ?? snap.output_devices[0];
  const defaultInput =
    snap.input_devices.find((d) => d.is_default) ?? snap.input_devices[0];
  const displayVol = localMuted ? 0 : localVol;

  const handleToggleBluetooth = async () => {
    onActivity();
    try {
      const res = await tauriClient.toggleBluetoothRadio();
      if (res !== null) {
        setSnap((s) => ({ ...s, bluetooth_on: res }));
      } else {
        setSubView('bluetooth');
      }
    } catch {
      setSubView('bluetooth');
    }
  };

  const handleToggleWifi = async () => {
    onActivity();
    try {
      const res = await tauriClient.toggleWifiRadio();
      if (res !== null) {
        setSnap((s) => ({ ...s, wifi_on: res }));
      } else {
        setSubView('wifi');
      }
    } catch {
      setSubView('wifi');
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

  const handleSelectOutputDevice = async (deviceId: string) => {
    onActivity();
    try {
      await tauriClient.setDefaultAudioOutputDevice(deviceId);
      await refreshSnap();
    } catch {
      await tauriClient.openWindowsSettingsPage('sound');
    }
  };

  const handleSelectInputDevice = async (deviceId: string) => {
    onActivity();
    try {
      await tauriClient.setDefaultAudioInputDevice(deviceId);
      await refreshSnap();
    } catch {
      await tauriClient.openWindowsSettingsPage('sound');
    }
  };

  const handleMicVolumeChange = (pct: number) => {
    onActivity();
    setSnap((s) => ({ ...s, mic_volume_percent: pct }));
    void tauriClient.setMicVolume(pct);
  };

  const handleTilesWheel = (e: WheelEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const primaryDelta = Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(primaryDelta) < 4) return;
    const now = performance.now();
    if (now - lastWheelAtRef.current < 220) return;
    lastWheelAtRef.current = now;
    onActivity();
    setPage((prev) => (primaryDelta > 0 ? 1 : prev === 1 ? 0 : 0));
  };

  if (subView === 'wifi') {
    return (
      <WifiSubView
        wifiOn={snap.wifi_on}
        activeColor={activeTone.hex}
        onToggleRadio={handleToggleWifi}
        onBack={() => {
          void refreshSnap();
          setSubView('grid');
        }}
        onActivity={onActivity}
      />
    );
  }

  if (subView === 'bluetooth') {
    return (
      <BluetoothSubView
        bluetoothOn={snap.bluetooth_on}
        activeColor={activeTone.hex}
        onToggleRadio={handleToggleBluetooth}
        onBack={() => {
          void refreshSnap();
          setSubView('grid');
        }}
        onActivity={onActivity}
      />
    );
  }

  if (subView === 'mixer') {
    return (
      <VolumeMixerSubView
        localVol={localVol}
        localMuted={localMuted}
        activeColor={activeTone.hex}
        onVolumeChange={onVolumeChange}
        onToggleMute={onToggleMute}
        onBack={() => setSubView('grid')}
        onActivity={onActivity}
      />
    );
  }

  if (subView === 'mic') {
    return (
      <DeviceChooserSubView
        kind="input"
        devices={snap.input_devices}
        activeColor={activeTone.hex}
        micMuted={!localMic}
        micVolume={snap.mic_volume_percent}
        onToggleMic={onToggleMic}
        onMicVolumeChange={handleMicVolumeChange}
        onSelect={handleSelectInputDevice}
        onBack={() => setSubView('grid')}
        onActivity={onActivity}
      />
    );
  }

  if (subView === 'outputs') {
    return (
      <DeviceChooserSubView
        kind="output"
        devices={snap.output_devices}
        activeColor={activeTone.hex}
        onSelect={handleSelectOutputDevice}
        onBack={() => setSubView('grid')}
        onActivity={onActivity}
      />
    );
  }

  const page1Tiles: QuickTileDef[] = [
    {
      id: 'wifi',
      label: t('dynamic-island:quickControls.wifi'),
      icon: <Wifi className="h-[15px] w-[15px]" />,
      active: Boolean(snap.wifi_on),
      onPress: () => void handleToggleWifi(),
      onDetail: () => {
        onActivity();
        setSubView('wifi');
      },
    },
    {
      id: 'bluetooth',
      label: t('dynamic-island:quickControls.bluetooth'),
      icon: <Bluetooth className="h-[15px] w-[15px]" />,
      active: Boolean(snap.bluetooth_on),
      onPress: () => void handleToggleBluetooth(),
      onDetail: () => {
        onActivity();
        setSubView('bluetooth');
      },
    },
    {
      id: 'volume_mixer',
      label: t('dynamic-island:quickControls.volumeMixer'),
      icon: <SlidersHorizontal className="h-[15px] w-[15px]" />,
      active: false,
      onPress: () => {
        onActivity();
        setSubView('mixer');
      },
    },
    {
      id: 'night_light',
      label: t('dynamic-island:quickControls.nightLight'),
      icon: <Moon className="h-[15px] w-[15px]" />,
      active: Boolean(snap.night_light),
      onPress: () => void handleToggleNightLight(),
    },
    {
      id: 'energy_saver',
      label: t('dynamic-island:quickControls.energySaver'),
      icon: <Leaf className="h-[15px] w-[15px]" />,
      active: snap.energy_saver,
      onPress: () => void handleToggleEnergySaver(),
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
  ];

  const page2Tiles: QuickTileDef[] = [
    {
      id: 'sound',
      label: t('dynamic-island:quickControls.soundSettings'),
      icon: <Speaker className="h-[15px] w-[15px]" />,
      active: false,
      onPress: () => {
        onActivity();
        setSubView('outputs');
      },
      onDetail: () => {
        onActivity();
        void tauriClient.openWindowsSettingsPage('sound');
      },
    },
    {
      id: 'mic',
      label: t('dynamic-island:quickControls.micChooser'),
      icon: localMic ? <Mic className="h-[15px] w-[15px]" /> : <MicOff className="h-[15px] w-[15px]" />,
      active: localMic,
      onPress: () => {
        onActivity();
        onToggleMic();
      },
      onDetail: () => {
        onActivity();
        setSubView('mic');
      },
    },
    {
      id: 'live_captions',
      label: t('dynamic-island:quickControls.liveCaptions'),
      icon: <Captions className="h-[15px] w-[15px]" />,
      active: snap.live_captions,
      onPress: () => void handleToggleLiveCaptions(),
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
  ];

  const tiles = page === 0 ? page1Tiles : page2Tiles;
  const isCustomColor = !QUICK_ACTIVE_COLOR_PRESETS.some((p) => p.hex === activeTone.hex);

  return (
    <div
      className="flex h-full w-full flex-col gap-1.5 px-3.5 pb-2.5 pt-1"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Top Center: Compact Circle Color Dots (no labels) */}
      <div
        className="flex shrink-0 items-center justify-center gap-1.5 py-0.5"
        onPointerDown={(e) => e.stopPropagation()}
      >
        {QUICK_ACTIVE_COLOR_PRESETS.map((preset) => {
          const selected = activeTone.hex === preset.hex;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                onChangeActiveColor?.(preset.hex);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label={preset.hex}
              aria-pressed={selected}
              className={`h-3 w-3 rounded-full border transition ${
                selected
                  ? 'scale-[1.15] border-fg-primary ring-1 ring-glass-border-strong'
                  : 'border-glass-border-strong opacity-80 hover:scale-110 hover:opacity-100'
              }`}
              style={{ backgroundColor: preset.hex }}
            />
          );
        })}

        <label
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className={`relative h-3 w-3 cursor-pointer rounded-full border transition ${
            isCustomColor
              ? 'scale-[1.15] border-fg-primary ring-1 ring-glass-border-strong'
              : 'border-glass-border-strong opacity-85 hover:scale-110 hover:opacity-100'
          }`}
          style={{
            background: isCustomColor
              ? activeTone.hex
              : 'conic-gradient(#F472B6, #FBBF24, #34D399, #38BDF8, #C4B5FD, #F472B6)',
          }}
        >
          <input
            type="color"
            value={activeTone.hex}
            onChange={(e) => {
              onActivity();
              onChangeActiveColor?.(normalizeQuickActiveColor(e.target.value));
            }}
            aria-label={activeTone.hex}
            className="sr-only"
          />
        </label>
      </div>

      <div className="flex min-h-0 flex-1 items-stretch gap-2.5">
      {/* Left Column: Volume + Output/Mixer, Brightness, and Mic Chooser */}
      <div className="flex w-[42%] min-w-0 flex-col justify-between gap-1.5">
        {/* Volume Card */}
        <div
          data-island-theme={ctrl.themeId}
          data-quick-control="volume"
          className="flex flex-1 flex-col justify-between rounded-2xl border border-glass-border bg-glass-subtle px-2.5 py-2"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  onToggleMute();
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover"
                aria-label={t('dynamic-island:notch.muted')}
              >
                {localMuted || localVol === 0 ? (
                  <VolumeX className="h-3 w-3" style={{ color: ctrl.controlDangerColor }} />
                ) : (
                  <Volume2 className="h-3 w-3" style={{ color: ctrl.controlIcon }} />
                )}
              </button>
              <span className="text-[11.5px] font-semibold text-fg-primary">
                {t('dynamic-island:notch.volume')}
              </span>
            </div>
            <span className="font-tabular text-[10.5px] font-medium text-fg-secondary">
              {localVol}%
            </span>
          </div>

          {/* Volume Slider */}
          <div className="relative flex items-center py-0.5" onPointerDown={(e) => e.stopPropagation()}>
            <div
              className="relative h-[4px] w-full rounded-full"
              style={{ backgroundColor: ctrl.controlSliderTrack }}
            >
              <div
                className="h-full rounded-full"
                style={{ width: `${displayVol}%`, backgroundColor: sliderVolumeFill }}
              />
              <div
                className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full shadow"
                style={{
                  left: `${displayVol}%`,
                  backgroundColor: ctrl.controlSliderThumbBackground,
                  border: `1.5px solid ${sliderVolumeFill}`,
                }}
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

          {/* Output Chooser + In-Island Mixer Trigger */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setSubView('outputs');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="flex min-w-0 flex-1 items-center justify-between gap-1 rounded-full bg-glass-subtle px-2 py-0.5 text-[10px] text-fg-interactive transition hover:bg-glass-hover hover:text-fg-interactive-hover"
            >
              <Speaker className="h-2.5 w-2.5 shrink-0 text-fg-icon-muted" />
              <span className="min-w-0 flex-1 truncate text-left">
                {defaultOutput?.name ?? t('dynamic-island:utilities.noOutputDevice')}
              </span>
              <ChevronRight className="h-2.5 w-2.5 shrink-0 text-fg-icon-muted" />
            </button>

            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                setSubView('mixer');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('dynamic-island:quickControls.volumeMixer')}
              aria-label={t('dynamic-island:quickControls.volumeMixer')}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover hover:text-fg-interactive-hover"
            >
              <SlidersHorizontal className="h-2.5 w-2.5" />
            </button>
          </div>
        </div>

        {/* Mic Input Selector Bar */}
        <div className="flex items-center gap-1.5 rounded-2xl border border-glass-border bg-glass-subtle px-2.5 py-1.5">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              onToggleMic();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            aria-label={t('dynamic-island:quickControls.micChooser')}
            className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition ${
              localMic ? '' : 'bg-glass-subtle text-fg-danger hover:bg-glass-hover'
            }`}
            style={
              localMic
                ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                : undefined
            }
          >
            {localMic ? <Mic className="h-3 w-3" /> : <MicOff className="h-3 w-3" />}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              setSubView('mic');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex min-w-0 flex-1 items-center justify-between gap-1 text-left text-[10.5px] text-fg-interactive transition hover:text-fg-interactive-hover"
          >
            <span className="truncate">
              {defaultInput?.name ?? t('dynamic-island:quickControls.micChooser')}
            </span>
            <ChevronRight className="h-3 w-3 shrink-0 text-fg-icon-muted" />
          </button>
        </div>

        {/* Brightness Card */}
        <div
          data-island-theme={ctrl.themeId}
          data-quick-control="brightness"
          className="flex flex-col justify-between gap-1 rounded-2xl border border-glass-border bg-glass-subtle px-2.5 py-1.5"
        >
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1.5">
              <div
                className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-glass-subtle"
                style={{ color: ctrl.controlBrightnessAccent }}
              >
                <Sun className="h-3 w-3" />
              </div>
              <span className="text-[11.5px] font-semibold text-fg-primary">
                {t('dynamic-island:notch.brightness')}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <span className="font-tabular text-[10.5px] font-medium text-fg-secondary">
                {snap.brightness_supported ? `${localBrightness}%` : '--'}
              </span>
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
                className="rounded p-0.5 text-fg-icon-muted transition hover:text-fg-interactive-hover"
              >
                <Settings className="h-2.5 w-2.5" />
              </button>
            </div>
          </div>

          <div className="relative flex items-center py-0.5" onPointerDown={(e) => e.stopPropagation()}>
            <div
              className="relative h-[4px] w-full rounded-full"
              style={{ backgroundColor: ctrl.controlSliderTrack }}
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${localBrightness}%`,
                  background: ctrl.controlBrightnessTrackGradient,
                }}
              />
              <div
                className="pointer-events-none absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full shadow"
                style={{
                  left: `${localBrightness}%`,
                  backgroundColor: ctrl.controlSliderThumbBackground,
                  border: `1.5px solid ${ctrl.controlBrightnessAccent}`,
                }}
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
        </div>
      </div>

      {/* Right Column: 3x2 Interactive Quick Action Grid + Wheel-Scrollable Page Dots */}
      <div
        className="flex min-w-0 flex-1 items-center gap-1.5"
        onWheel={handleTilesWheel}
      >
        <div className="relative h-full flex-1 overflow-hidden">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={page}
              initial={{ opacity: 0, y: page === 1 ? 10 : -10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: page === 1 ? -10 : 10 }}
              transition={{ duration: 0.16, ease: 'easeOut' }}
              className="grid h-full w-full grid-cols-3 grid-rows-2 gap-x-2 gap-y-1.5"
            >
              {tiles.map((tile) => (
                <div key={tile.id} className="flex min-w-0 flex-col items-center justify-between gap-0.5">
                  <div
                    className={`flex w-full flex-1 overflow-hidden rounded-2xl border transition ${
                      tile.active
                        ? 'border-transparent'
                        : 'border-glass-border bg-glass-subtle text-fg-primary hover:bg-glass-hover'
                    }`}
                    style={
                      tile.active
                        ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                        : undefined
                    }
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
                          className={`my-2 w-[1px] ${tile.active ? '' : 'bg-glass-border'}`}
                          style={tile.active ? { backgroundColor: activeTone.dividerColor } : undefined}
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            tile.onDetail?.();
                          }}
                          onPointerDown={(e) => e.stopPropagation()}
                          aria-label={`${tile.label} options`}
                          className="flex h-full w-6 shrink-0 items-center justify-center transition hover:bg-glass-hover"
                        >
                          <ChevronRight className="h-3 w-3" />
                        </button>
                      </>
                    )}
                  </div>
                  <span className="max-w-full truncate text-[9.5px] font-medium text-fg-secondary">
                    {tile.label}
                  </span>
                </div>
              ))}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Vertical Page Dots (Clickable + Wheel-scrollable) */}
        <div className="flex shrink-0 flex-col items-center justify-center gap-1.5 pl-0.5">
          {[0, 1].map((idx) => {
            const active = page === idx;
            return (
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
                aria-current={active ? 'page' : undefined}
                className={`w-1.5 rounded-full transition-all ${
                  active ? 'h-4 bg-fg-primary' : 'h-1.5 bg-fg-disabled hover:bg-fg-secondary'
                }`}
              />
            );
          })}
        </div>
      </div>
      </div>
    </div>
  );
}
