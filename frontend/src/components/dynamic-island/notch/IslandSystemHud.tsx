import { AnimatePresence, motion } from 'framer-motion';
import {
  BatteryCharging,
  BatteryLow,
  BatteryMedium,
  BatteryWarning,
  Bluetooth,
  BluetoothOff,
  EthernetPort,
  Headphones,
  Laptop,
  Mic,
  Moon,
  Mouse,
  Signal,
  Smartphone,
  Sun,
  Sunrise,
  Sunset,
  Video,
  Volume1,
  Volume2,
  VolumeX,
  Wifi,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import type { IslandThemeId } from '../../../types/liquidGlass';
import { resolveAccessoryThemeOverrides } from '../islandThemes';
import { greetingForHour } from './islandHudQueue';
import type { ActiveIslandHud } from './useIslandHud';

interface IslandSystemHudProps {
  hud: ActiveIslandHud | null;
  radius: number;
  accentHex: string;
  themeId?: IslandThemeId;
}

/**
 * MediaMate / NotchNook-style volume & brightness HUD drawn over the island itself, so the
 * island replaces the Windows OSD. Distinguishes Volume (accent wave bar) vs Brightness
 * (warm golden sunbeam glow) and adapts to the active whole-island theme.
 */
export function IslandSystemHud({ hud, radius, accentHex, themeId }: IslandSystemHudProps) {
  const { t } = useI18n();
  const themeOverride = resolveAccessoryThemeOverrides(themeId);
  const isLight = themeOverride.toneOverride === 'light';
  const isBrightness = hud?.kind === 'brightness';

  return (
    <AnimatePresence>
      {hud?.kind === 'status' ? (
        <IslandStatusToast
          key="island-status-toast"
          hud={hud}
          radius={radius}
          accentHex={accentHex}
          themeId={themeId}
        />
      ) : hud && (
        <motion.div
          key="island-system-hud"
          initial={{ opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={{ opacity: 0, scale: 0.98 }}
          transition={{ duration: 0.16, ease: 'easeOut' }}
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center"
          style={{ borderRadius: radius }}
        >
          <div
            className="flex h-full max-h-[68px] w-full items-center gap-3 px-4"
            style={{
              borderRadius: radius,
              background: isBrightness
                ? isLight
                  ? 'linear-gradient(90deg, rgba(254,243,199,0.92), rgba(255,255,255,0.94))'
                  : 'linear-gradient(90deg, rgba(40,26,8,0.94), rgba(14,14,18,0.94))'
                : themeOverride.style?.background ?? 'rgba(8, 10, 14, 0.94)',
              backdropFilter: themeOverride.style?.backdropFilter ?? 'blur(20px)',
              WebkitBackdropFilter: themeOverride.style?.WebkitBackdropFilter ?? 'blur(20px)',
              color: themeOverride.style?.color ?? 'var(--foreground-primary)',
              boxShadow: isBrightness
                ? 'inset 0 1px 0 rgba(253,230,138,0.22)'
                : 'inset 0 1px 0 rgba(255,255,255,0.12)',
            }}
          >
            <HudIcon hud={hud} accentHex={accentHex} />
            <span className="shrink-0 text-[11px] font-medium text-fg-secondary">
              {isBrightness ? t('dynamic-island:notch.brightness') : t('dynamic-island:notch.volume')}
            </span>
            <div
              className="relative h-2 flex-1 overflow-hidden rounded-full bg-glass-track"
            >
              <motion.div
                className="absolute inset-y-0 left-0 rounded-full"
                initial={false}
                animate={{ width: `${hud.kind === 'volume' && hud.muted ? 0 : hud.value}%` }}
                transition={{ type: 'spring', stiffness: 520, damping: 40 }}
                style={{
                  background: isBrightness
                    ? 'linear-gradient(90deg, #F59E0B 0%, #FDE68A 100%)'
                    : `linear-gradient(90deg, ${accentHex}B8 0%, ${accentHex} 100%)`,
                  boxShadow: isBrightness
                    ? '0 0 10px rgba(251, 191, 36, 0.55)'
                    : `0 0 10px ${accentHex}66`,
                }}
              />
            </div>
            <span className="w-10 text-right text-xs font-semibold tabular-nums">
              {hud.kind === 'volume' && hud.muted
                ? t('dynamic-island:notch.muted')
                : `${hud.value}%`}
            </span>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function HudIcon({ hud, accentHex }: { hud: ActiveIslandHud; accentHex: string }) {
  if (hud.kind === 'brightness') return <Sun className="h-4 w-4 shrink-0 text-amber-300" />;
  if (hud.muted || hud.value === 0) return <VolumeX className="h-4 w-4 shrink-0 text-rose-400" />;
  const Icon = hud.value < 50 ? Volume1 : Volume2;
  return <Icon className="h-4 w-4 shrink-0" style={{ color: accentHex }} />;
}

interface StatusContent {
  Icon: LucideIcon;
  tint: string;
  title: string;
  subtitle?: string;
  trailing?: string;
  trailingIcon?: LucideIcon;
}

function useStatusContent(hud: ActiveIslandHud, accentHex: string): StatusContent {
  const { t, formatDate, formatTime } = useI18n();
  const k = (key: string) => t(`dynamic-island:notch.status.${key}`);
  const label = hud.label?.trim() || undefined;
  switch (hud.event) {
    case 'startup': {
      const now = new Date();
      const part = greetingForHour(now.getHours());
      const Icon = part === 'morning' ? Sunrise : part === 'afternoon' ? Sun : part === 'evening' ? Sunset : Moon;
      return {
        Icon,
        tint: part === 'night' ? '#A5B4FC' : '#FBBF24',
        title: k(part),
        subtitle: formatDate(now, { weekday: 'long', day: 'numeric', month: 'long' }),
      };
    }
    case 'wake':
      return { Icon: Sun, tint: '#FBBF24', title: k('wake'), subtitle: formatTime(new Date()) };
    case 'wifi_connected':
      return { Icon: Wifi, tint: accentHex, title: k('wifi_connected'), subtitle: label };
    case 'ethernet_connected':
      return { Icon: EthernetPort, tint: accentHex, title: k('ethernet_connected'), subtitle: label };
    case 'cellular_connected':
      return { Icon: Signal, tint: accentHex, title: k('cellular_connected'), subtitle: label };
    case 'network_lost':
      return { Icon: WifiOff, tint: '#FB7185', title: k('network_lost'), subtitle: label ?? k('noInternet') };
    case 'bluetooth_connected':
    case 'bluetooth_disconnected': {
      const connected = hud.event === 'bluetooth_connected';
      const Icon = !connected
        ? BluetoothOff
        : hud.detail === 'audio'
          ? Headphones
          : hud.detail === 'peripheral'
            ? Mouse
            : hud.detail === 'phone'
              ? Smartphone
              : hud.detail === 'computer'
                ? Laptop
                : Bluetooth;
      return {
        Icon,
        tint: connected ? '#60A5FA' : '#94A3B8',
        title: label ?? 'Bluetooth',
        subtitle: k(hud.event),
        // "Buds Pro · 80%": only when Windows actually reported a level.
        trailing: connected && typeof hud.battery === 'number' ? `${hud.battery}%` : undefined,
        trailingIcon: connected && typeof hud.battery === 'number' ? (hud.battery <= 20 ? BatteryLow : BatteryMedium) : undefined,
      };
    }
    case 'charging':
      return { Icon: BatteryCharging, tint: '#34D399', title: k('charging'), trailing: `${hud.value}%` };
    case 'unplugged':
      return { Icon: BatteryMedium, tint: '#FBBF24', title: k('unplugged'), trailing: `${hud.value}%` };
    case 'battery_low':
    case 'battery_critical':
      return {
        Icon: hud.event === 'battery_critical' ? BatteryWarning : BatteryLow,
        tint: hud.event === 'battery_critical' ? '#F43F5E' : '#FB923C',
        title: k(hud.event),
        subtitle: k('batteryLowHint'),
        trailing: `${hud.value}%`,
      };
    case 'mic_in_use':
      // iOS convention: orange = microphone, green = camera.
      return { Icon: Mic, tint: '#FB923C', title: label ?? k('mic_in_use'), subtitle: k('mic_in_use') };
    case 'camera_in_use':
      return { Icon: Video, tint: '#22C55E', title: label ?? k('camera_in_use'), subtitle: k('camera_in_use') };
    default:
      return { Icon: Bluetooth, tint: accentHex, title: label ?? '' };
  }
}

/** Compact two-line system toast drawn over the island (startup, network, Bluetooth, charger). */
function IslandStatusToast({
  hud,
  radius,
  accentHex,
  themeId,
}: {
  hud: ActiveIslandHud;
  radius: number;
  accentHex: string;
  themeId?: IslandThemeId;
}) {
  const themeOverride = resolveAccessoryThemeOverrides(themeId);
  const isLight = themeOverride.toneOverride === 'light';
  const { Icon, tint, title, subtitle, trailing, trailingIcon: TrailingIcon } = useStatusContent(hud, accentHex);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.98 }}
      transition={{ duration: 0.18, ease: 'easeOut' }}
      role="status"
      aria-live="polite"
      className="pointer-events-none absolute inset-0 z-40 flex items-center justify-center"
      style={{ borderRadius: radius }}
    >
      <div
        className="flex h-full max-h-[68px] w-full items-center gap-2.5 px-3.5"
        style={{
          borderRadius: radius,
          background: themeOverride.style?.background ?? 'rgba(8, 10, 14, 0.94)',
          backdropFilter: themeOverride.style?.backdropFilter ?? 'blur(20px)',
          WebkitBackdropFilter: themeOverride.style?.WebkitBackdropFilter ?? 'blur(20px)',
          color: themeOverride.style?.color ?? (isLight ? '#0F172A' : '#FFFFFF'),
          boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12)',
        }}
      >
        <motion.span
          key={hud.seq}
          initial={{ scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ type: 'spring', stiffness: 520, damping: 26, delay: 0.04 }}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
          style={{ background: `${tint}26`, boxShadow: `0 0 12px ${tint}40` }}
        >
          <Icon className="h-3.5 w-3.5" style={{ color: tint }} />
        </motion.span>
        <span className="flex min-w-0 flex-1 flex-col justify-center leading-tight">
          <span className="truncate text-[11.5px] font-semibold">{title}</span>
          {subtitle && <span className="truncate text-[10px] opacity-70">{subtitle}</span>}
        </span>
        {trailing && (
          <span
            className="flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums"
            style={{ color: tint }}
          >
            {TrailingIcon && <TrailingIcon className="h-3.5 w-3.5" />}
            {trailing}
          </span>
        )}
      </div>
    </motion.div>
  );
}
