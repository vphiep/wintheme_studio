import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  BatteryCharging,
  Bluetooth,
  Monitor,
  Moon,
  Sun,
  Volume2,
  VolumeX,
  Wifi,
} from 'lucide-react';
import { buildGlassSurfaceStyle } from '../../design-system/materials';
import type { SystemTelemetry } from '../../types/liquidGlass';
import { modalVariants, getSpringTransition } from '../animations/motionPresets';

interface ControlCenterPopoverProps {
  open: boolean;
  telemetry: SystemTelemetry;
  darkMode: boolean;
  accentHex: string;
  onSetVolume: (percent: number) => void;
  onToggleMute: (muted: boolean) => void;
  onToggleThemeMode: () => void;
  onOpenSettingsUri: (uri: string) => void;
  onClose: () => void;
}

export function ControlCenterPopover({
  open,
  telemetry,
  darkMode,
  accentHex,
  onSetVolume,
  onToggleMute,
  onToggleThemeMode,
  onOpenSettingsUri,
  onClose,
}: ControlCenterPopoverProps) {
  const reducedMotion = Boolean(useReducedMotion());

  return (
    <AnimatePresence>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} />
          <motion.div
            variants={modalVariants}
            initial="initial"
            animate="animate"
            exit="exit"
            transition={getSpringTransition('snappy', reducedMotion)}
            style={buildGlassSurfaceStyle('thick', {
              radius: 'xl',
              elevated: true,
              reflection: true,
              adaptiveTintHex: accentHex,
            })}
            className="fixed right-4 top-14 z-50 w-80 space-y-3 p-4 shadow-2xl"
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">Control Center</span>
              <span className="text-[10px] opacity-65">Windows 11 Hybrid</span>
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs">
              <button
                onClick={() => onOpenSettingsUri('ms-settings:network-wifi')}
                className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 p-3 text-left hover:bg-white/10"
              >
                <div
                  className="flex h-8 w-8 items-center justify-center rounded-full"
                  style={{ backgroundColor: `${accentHex}30` }}
                >
                  <Wifi className="h-4 w-4" style={{ color: accentHex }} />
                </div>
                <div>
                  <p className="font-medium">Wi-Fi</p>
                  <p className="text-[10px] opacity-65">Settings ↗</p>
                </div>
              </button>

              <button
                onClick={() => onOpenSettingsUri('ms-settings:bluetooth')}
                className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 p-3 text-left hover:bg-white/10"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-blue-500/20">
                  <Bluetooth className="h-4 w-4 text-blue-300" />
                </div>
                <div>
                  <p className="font-medium">Bluetooth</p>
                  <p className="text-[10px] opacity-65">Settings ↗</p>
                </div>
              </button>

              <button
                onClick={onToggleThemeMode}
                className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 p-3 text-left hover:bg-white/10"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10">
                  {darkMode ? (
                    <Moon className="h-4 w-4" style={{ color: accentHex }} />
                  ) : (
                    <Sun className="h-4 w-4 text-amber-300" />
                  )}
                </div>
                <div>
                  <p className="font-medium">{darkMode ? 'Dark Mode' : 'Light Mode'}</p>
                  <p className="text-[10px] opacity-65">Native Toggle</p>
                </div>
              </button>

              <button
                onClick={() => onOpenSettingsUri('ms-settings:nightlight')}
                className="flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/5 p-3 text-left hover:bg-white/10"
              >
                <div className="flex h-8 w-8 items-center justify-center rounded-full bg-amber-500/20">
                  <Monitor className="h-4 w-4 text-amber-300" />
                </div>
                <div>
                  <p className="font-medium">Night Light</p>
                  <p className="text-[10px] opacity-65">Settings ↗</p>
                </div>
              </button>
            </div>

            {/* Real CoreAudio Volume Control */}
            <div className="space-y-2 rounded-2xl border border-white/10 bg-white/5 p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium">System Sound</span>
                <span className="font-mono opacity-75">
                  {telemetry.muted ? 'Muted' : `${telemetry.volume_percent}%`}
                </span>
              </div>
              <div className="flex items-center gap-2.5">
                <button
                  onClick={() => onToggleMute(!telemetry.muted)}
                  className="rounded-lg p-1 hover:bg-white/10"
                >
                  {telemetry.muted || telemetry.volume_percent === 0 ? (
                    <VolumeX className="h-4 w-4 text-rose-400" />
                  ) : (
                    <Volume2 className="h-4 w-4" style={{ color: accentHex }} />
                  )}
                </button>
                <input
                  type="range"
                  min={0}
                  max={100}
                  value={telemetry.volume_percent}
                  onChange={(e) => onSetVolume(Number(e.target.value))}
                  className="h-1.5 flex-1 accent-sky-400"
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-[11px]">
              <span className="flex items-center gap-1.5">
                <BatteryCharging className="h-3.5 w-3.5 text-emerald-400" />
                Battery {telemetry.battery_percent ?? 100}%
              </span>
              <button
                onClick={() => onOpenSettingsUri('ms-settings:display')}
                className="text-sky-300 hover:underline"
              >
                Display Settings ↗
              </button>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
