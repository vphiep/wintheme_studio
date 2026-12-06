import { AnimatePresence, motion } from 'framer-motion';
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
import { useMotionEngine } from '../../animations/motion-provider';
import { popoverVariants } from '../../animations/motion-variants';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useResolvedGlassMaterial } from '../../design-system/liquid-glass';
import { useI18n } from '../../localization';
import type { SystemTelemetry } from '../../types/liquidGlass';
import { GlassSlider } from '../glass';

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
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
  const resolved = useResolvedGlassMaterial({
    preset: 'thick',
    borderRadius: 28,
    tint: accentHex,
    shadowIntensity: 0.56,
  });

  return (
    <AnimatePresence>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={onClose} />
          <motion.div
            variants={popoverVariants}
            initial={reducedMotion ? false : 'initial'}
            animate="animate"
            exit="exit"
            transition={spring}
            style={{
              ...resolved.containerStyle,
              color: resolved.textColor,
              willChange: 'transform, opacity',
            }}
            className="lg-surface fixed right-4 top-14 z-50 w-80 overflow-hidden p-4 shadow-2xl"
          >
            {resolved.renderSpecularLayer && (
              <div aria-hidden className="lg-specular-layer" style={resolved.specularStyle} />
            )}
            {resolved.renderEdgeRing && (
              <div aria-hidden className="lg-edge-ring" style={resolved.edgeRingStyle} />
            )}
            <div className="relative z-10 space-y-3">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold">{t('common:desktop.controlCenter')}</span>
              <span className="text-[10px] opacity-65">{t('common:desktop.hybridSubtitle')}</span>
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
                  <p className="font-medium">{t('common:desktop.wifi')}</p>
                  <p className="text-[10px] opacity-65">{t('common:desktop.settingsLink')}</p>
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
                  <p className="font-medium">{t('common:desktop.bluetooth')}</p>
                  <p className="text-[10px] opacity-65">{t('common:desktop.settingsLink')}</p>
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
                  <p className="font-medium">
                    {darkMode ? t('common:desktop.darkMode') : t('common:desktop.lightMode')}
                  </p>
                  <p className="text-[10px] opacity-65">{t('common:desktop.nativeToggle')}</p>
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
                  <p className="font-medium">{t('common:desktop.nightLight')}</p>
                  <p className="text-[10px] opacity-65">{t('common:desktop.settingsLink')}</p>
                </div>
              </button>
            </div>

            {/* Real CoreAudio Volume Control */}
            <div className="space-y-2 rounded-2xl border border-white/10 bg-white/5 p-3">
              <div className="flex items-center justify-between text-[11px]">
                <span className="font-medium">{t('common:desktop.systemSound')}</span>
                <span className="font-mono opacity-75">
                  {telemetry.muted ? t('common:desktop.muted') : `${telemetry.volume_percent}%`}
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
                <div className="flex-1">
                  <GlassSlider
                    min={0}
                    max={100}
                    step={1}
                    value={telemetry.volume_percent}
                    accentHex={accentHex}
                    onChange={onSetVolume}
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/5 px-3 py-2 text-[11px]">
              <span className="flex items-center gap-1.5">
                <BatteryCharging className="h-3.5 w-3.5 text-emerald-400" />
                {t('common:desktop.battery', { percent: telemetry.battery_percent ?? 100 })}
              </span>
              <button
                onClick={() => onOpenSettingsUri('ms-settings:display')}
                className="text-sky-300 hover:underline"
              >
                {t('common:desktop.displaySettings')}
              </button>
            </div>
            </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}
