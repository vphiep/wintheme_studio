import { useRef, type CSSProperties } from 'react';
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
import { useMotionEngine } from '../../../animations/motion-provider';
import { useI18n } from '../../../localization';
import { useForegroundTransition, useGlassSurface } from '../../../design-system/liquid-glass';
import type { IslandThemeId } from '../../../types/liquidGlass';
import { useIslandAppearanceContext } from '../islandAppearanceContext';
import { getIslandTheme, resolveAccessoryThemeOverrides } from '../islandThemes';
import { greetingForHour } from './islandHudQueue';
import { NOTCH_EAR_PX } from './notchGeometry';
import type { ActiveIslandHud } from './useIslandHud';

interface IslandSystemHudProps {
  hud: ActiveIslandHud | null;
  radius: number;
  accentHex: string;
  themeId?: IslandThemeId;
  tone?: 'dark' | 'light' | 'adaptive';
  silhouette?: 'notch' | 'dynamic_island';
  isDesktopOverlay?: boolean;
  /** True when the Island shell is currently expanded; docks OSD/toast as a compact top banner without blanking expanded content. */
  expanded?: boolean;
}

/**
 * MediaMate / NotchNook-style volume & brightness HUD drawn over the island itself, so the
 * island replaces the Windows OSD. Resolves its surface through the shared LiquidGlassEngine.
 */
export function IslandSystemHud({
  hud,
  radius,
  accentHex,
  themeId,
  tone,
  silhouette = 'dynamic_island',
  isDesktopOverlay = false,
  expanded = false,
}: IslandSystemHudProps) {
  const { t } = useI18n();
  const { reducedMotion } = useMotionEngine();
  const appearanceCtx = useIslandAppearanceContext();
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const effectiveThemeId = themeId ?? appearanceCtx?.themeId;
  const effectiveTone = tone ?? appearanceCtx?.tone;
  const themeOverride = resolveAccessoryThemeOverrides(effectiveThemeId, {
    tone: effectiveTone,
    accentHex,
  });
  const ctrl = themeOverride.controlTokens;
  const isCompactArtworkPassthrough = !expanded && Boolean(getIslandTheme(effectiveThemeId).artworkTheme);
  const isBrightness = hud?.kind === 'brightness';
  const isNotch = silhouette === 'notch';
  const effectiveRadius = expanded ? Math.min(radius, 18) : radius;
  const hudBorderRadius = expanded
    ? `${effectiveRadius}px`
    : isNotch
    ? `0 0 ${effectiveRadius}px ${effectiveRadius}px`
    : `${effectiveRadius}px`;
  const resolvedAppearance =
    themeOverride.toneOverride ??
    (effectiveTone && effectiveTone !== 'adaptive' ? effectiveTone : undefined);
  const glass = useGlassSurface({
    role: 'hud-toast',
    appearance: resolvedAppearance,
    borderRadius: effectiveRadius,
    tint: isBrightness ? ctrl.controlBrightnessAccent : ctrl.controlIconAccent,
    isDesktopOverlay,
  });
  useForegroundTransition(
    surfaceRef,
    glass.foregroundCssVars,
    undefined,
    reducedMotion,
    Boolean(hud && hud.kind !== 'status')
  );

  return (
    <AnimatePresence>
      {hud?.kind === 'status' ? (
        <IslandStatusToast
          key="island-status-toast"
          hud={hud}
          radius={radius}
          accentHex={accentHex}
          themeId={themeId}
          tone={tone}
          silhouette={silhouette}
          isDesktopOverlay={isDesktopOverlay}
          expanded={expanded}
        />
      ) : hud && (
        <motion.div
          key="island-system-hud"
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
          transition={{ duration: reducedMotion ? 0.01 : 0.16, ease: 'easeOut' }}
          role="status"
          aria-live="polite"
          data-island-hud="level"
          className={
            expanded
              ? 'pointer-events-none absolute inset-x-0 top-0 z-40 flex items-start justify-center px-3 pt-2.5'
              : 'pointer-events-none absolute inset-y-0 z-40 flex items-center justify-center'
          }
          style={{
            left: isNotch ? NOTCH_EAR_PX : 0,
            right: isNotch ? NOTCH_EAR_PX : 0,
            borderRadius: hudBorderRadius,
          }}
        >
          <div
            ref={surfaceRef}
            data-island-theme={ctrl.themeId}
            data-island-hud-artwork-passthrough={isCompactArtworkPassthrough ? 'true' : undefined}
            data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
            data-glass-material={glass.family}
            data-glass-backend={glass.backend}
            className={
              expanded
                ? 'lg-surface island-adaptive-control relative flex h-[44px] w-full max-w-[420px] items-center gap-3 overflow-hidden px-4'
                : 'lg-surface island-adaptive-control relative flex h-full max-h-[68px] w-full items-center gap-3 overflow-hidden px-4'
            }
            style={{
              ...(ctrl.cssVars as CSSProperties),
              ...(expanded
                ? { ['--island-ctrl-bg' as string]: ctrl.controlBackgroundHover }
                : isCompactArtworkPassthrough
                ? {
                    ['--island-ctrl-bg' as string]: 'rgba(8, 12, 26, 0.22)',
                    ['--island-ctrl-backdrop' as string]: 'none',
                    ['--island-ctrl-border' as string]: 'transparent',
                    ['--island-ctrl-shadow' as string]: 'none',
                    textShadow: '0 1px 6px rgba(4, 8, 20, 0.72)',
                  }
                : null),
              borderRadius: hudBorderRadius,
            }}
          >
            {!ctrl.isMatte && !isCompactArtworkPassthrough && ctrl.controlHighlightBackground !== 'none' && (
              <div
                aria-hidden
                className="lg-specular-layer"
                style={{ background: ctrl.controlHighlightBackground, borderRadius: hudBorderRadius }}
              />
            )}
            {glass.renderEdgeRing && !ctrl.isMatte && !isCompactArtworkPassthrough && (
              <div
                aria-hidden
                className="lg-edge-ring"
                style={{
                  ...glass.edgeRingStyle,
                  borderColor: ctrl.controlBorder,
                  ...(isNotch
                    ? { borderRadius: `0 0 ${Math.max(0, radius - 1)}px ${Math.max(0, radius - 1)}px` }
                    : null),
                }}
              />
            )}
            <div className="relative z-10 flex w-full items-center gap-3">
              <HudIcon
                hud={hud}
                accentHex={ctrl.controlIconAccent}
                brightnessAccent={ctrl.controlBrightnessAccent}
                dangerColor={ctrl.controlDangerColor}
              />
              <span
                className="shrink-0 text-[11px] font-medium"
                style={{ color: ctrl.controlMutedText }}
              >
                {isBrightness ? t('dynamic-island:notch.brightness') : t('dynamic-island:notch.volume')}
              </span>
              <div
                className="relative h-2 flex-1 overflow-hidden rounded-full"
                style={{ backgroundColor: ctrl.controlSliderTrack }}
              >
                <motion.div
                  className="absolute inset-0 origin-left rounded-full"
                  initial={false}
                  animate={{
                    scaleX: Math.max(
                      0,
                      Math.min(1, (hud.kind === 'volume' && hud.muted ? 0 : hud.value) / 100)
                    ),
                  }}
                  transition={reducedMotion ? { duration: 0.01 } : { type: 'spring', stiffness: 520, damping: 40 }}
                  style={{
                    background: isBrightness
                      ? ctrl.controlBrightnessTrackGradient
                      : `linear-gradient(90deg, ${ctrl.controlIconAccent}B8 0%, ${ctrl.controlIconAccent} 100%)`,
                    boxShadow:
                      ctrl.themeId === 'opaline-milk' || ctrl.isMatte
                        ? 'none'
                        : isBrightness
                        ? `0 0 10px ${ctrl.controlBrightnessAccent}66`
                        : `0 0 10px ${ctrl.controlIconAccent}55`,
                  }}
                />
              </div>
              <span
                className="w-10 text-right text-xs font-semibold tabular-nums"
                style={{ color: ctrl.controlText }}
              >
                {hud.kind === 'volume' && hud.muted
                  ? t('dynamic-island:notch.muted')
                  : `${hud.value}%`}
              </span>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

function HudIcon({
  hud,
  accentHex,
  brightnessAccent,
  dangerColor,
}: {
  hud: ActiveIslandHud;
  accentHex: string;
  brightnessAccent: string;
  dangerColor: string;
}) {
  if (hud.kind === 'brightness') {
    return (
      <Sun
        className="h-4 w-4 shrink-0"
        style={{ color: brightnessAccent }}
      />
    );
  }
  if (hud.muted || hud.value === 0) {
    return <VolumeX className="h-4 w-4 shrink-0" style={{ color: dangerColor }} />;
  }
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
  tone,
  silhouette = 'dynamic_island',
  isDesktopOverlay = false,
  expanded = false,
}: {
  hud: ActiveIslandHud;
  radius: number;
  accentHex: string;
  themeId?: IslandThemeId;
  tone?: 'dark' | 'light' | 'adaptive';
  silhouette?: 'notch' | 'dynamic_island';
  isDesktopOverlay?: boolean;
  expanded?: boolean;
}) {
  const { reducedMotion } = useMotionEngine();
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const { Icon, tint, title, subtitle, trailing, trailingIcon: TrailingIcon } = useStatusContent(hud, accentHex);
  const themeOverride = resolveAccessoryThemeOverrides(themeId, { tone, accentHex: tint });
  const ctrl = themeOverride.controlTokens;
  const isCompactArtworkPassthrough = !expanded && Boolean(getIslandTheme(themeId).artworkTheme);
  const isNotch = silhouette === 'notch';
  const effectiveRadius = expanded ? Math.min(radius, 18) : radius;
  const hudBorderRadius = expanded
    ? `${effectiveRadius}px`
    : isNotch
    ? `0 0 ${effectiveRadius}px ${effectiveRadius}px`
    : `${effectiveRadius}px`;
  const resolvedAppearance =
    themeOverride.toneOverride ?? (tone && tone !== 'adaptive' ? tone : undefined);
  const glass = useGlassSurface({
    role: 'notification-center',
    appearance: resolvedAppearance,
    borderRadius: effectiveRadius,
    tint,
    isDesktopOverlay,
  });
  useForegroundTransition(surfaceRef, glass.foregroundCssVars, undefined, reducedMotion);

  return (
    <motion.div
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.96 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.98 }}
      transition={{ duration: reducedMotion ? 0.01 : 0.18, ease: 'easeOut' }}
      role="status"
      aria-live="polite"
      data-island-hud="status"
      className={
        expanded
          ? 'pointer-events-none absolute inset-x-0 top-0 z-40 flex items-start justify-center px-3 pt-2.5'
          : 'pointer-events-none absolute inset-y-0 z-40 flex items-center justify-center'
      }
      style={{
        left: isNotch ? NOTCH_EAR_PX : 0,
        right: isNotch ? NOTCH_EAR_PX : 0,
        borderRadius: hudBorderRadius,
      }}
    >
      <div
        ref={surfaceRef}
        data-island-theme={ctrl.themeId}
        data-island-hud-artwork-passthrough={isCompactArtworkPassthrough ? 'true' : undefined}
        data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
        data-glass-material={glass.family}
        data-glass-backend={glass.backend}
        className={
          expanded
            ? 'lg-surface island-adaptive-control relative flex h-[44px] w-full max-w-[420px] items-center gap-2.5 overflow-hidden px-3.5'
            : 'lg-surface island-adaptive-control relative flex h-full max-h-[68px] w-full items-center gap-2.5 overflow-hidden px-3.5'
        }
        style={{
          ...(ctrl.cssVars as CSSProperties),
          ...(expanded
            ? { ['--island-ctrl-bg' as string]: ctrl.controlBackgroundHover }
            : isCompactArtworkPassthrough
            ? {
                ['--island-ctrl-bg' as string]: 'rgba(8, 12, 26, 0.22)',
                ['--island-ctrl-backdrop' as string]: 'none',
                ['--island-ctrl-border' as string]: 'transparent',
                ['--island-ctrl-shadow' as string]: 'none',
                textShadow: '0 1px 6px rgba(4, 8, 20, 0.72)',
              }
            : null),
          borderRadius: hudBorderRadius,
        }}
      >
        {!ctrl.isMatte && !isCompactArtworkPassthrough && ctrl.controlHighlightBackground !== 'none' && (
          <div
            aria-hidden
            className="lg-specular-layer"
            style={{ background: ctrl.controlHighlightBackground, borderRadius: hudBorderRadius }}
          />
        )}
        {glass.renderEdgeRing && !ctrl.isMatte && !isCompactArtworkPassthrough && (
          <div
            aria-hidden
            className="lg-edge-ring"
            style={{
              ...glass.edgeRingStyle,
              borderColor: ctrl.controlBorder,
              ...(isNotch
                ? { borderRadius: `0 0 ${Math.max(0, radius - 1)}px ${Math.max(0, radius - 1)}px` }
                : null),
            }}
          />
        )}
        <div className="relative z-10 flex w-full items-center gap-2.5">
          <motion.span
            key={hud.seq}
            initial={{ scale: 0.6, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ type: 'spring', stiffness: 520, damping: 26, delay: 0.04 }}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full"
            style={{
              background: `${ctrl.controlIconAccent}22`,
              boxShadow: `0 0 10px ${ctrl.controlIconAccent}35`,
            }}
          >
            <Icon className="h-3.5 w-3.5" style={{ color: ctrl.controlIconAccent }} />
          </motion.span>
          <span className="flex min-w-0 flex-1 flex-col justify-center leading-tight">
            <span className="truncate text-[11.5px] font-semibold" style={{ color: ctrl.controlText }}>
              {title}
            </span>
            {subtitle && (
              <span className="truncate text-[10px]" style={{ color: ctrl.controlMutedText }}>
                {subtitle}
              </span>
            )}
          </span>
          {trailing && (
            <span
              className="flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums"
              style={{ color: ctrl.controlIconAccent }}
            >
              {TrailingIcon && <TrailingIcon className="h-3.5 w-3.5" />}
              {trailing}
            </span>
          )}
        </div>
      </div>
    </motion.div>
  );
}
