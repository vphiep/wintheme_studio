import {
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react';
import { motion, type MotionStyle } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useForegroundTransition, useGlassSurface } from '../../design-system/liquid-glass';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import type { GlassMaterialVariant, IslandThemeId } from '../../types/liquidGlass';
import { useIslandAppearanceContext } from './islandAppearanceContext';
import { resolveAccessoryThemeOverrides } from './islandThemes';

interface SideHudPillProps {
  icon: ReactNode;
  value: number; // 0..100
  label: string;
  kind?: 'volume' | 'brightness';
  variant?: GlassMaterialVariant;
  tintHex?: string;
  themeId?: IslandThemeId;
  isLightSurface?: boolean;
  isDesktopOverlay?: boolean;
  onChange: (nextValue: number) => void;
  onIconClick?: () => void;
  onActivity?: () => void;
}

/**
 * Floating Liquid Glass HUD Pill (Brightness / Volume) inspired by MediaMate & NotchNook.
 * Uses the centralized LiquidGlassMaterial Engine and derives its visual surface from the active
 * Island Surface Profile cleanly without creating separate glass styles.
 */
export function SideHudPill({
  icon,
  value,
  label,
  kind = 'volume',
  variant,
  tintHex,
  themeId,
  isLightSurface,
  isDesktopOverlay = false,
  onChange,
  onIconClick,
  onActivity,
}: SideHudPillProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const appearanceCtx = useIslandAppearanceContext();
  const spring = accessibleSpring(getSpring('smooth'), reducedMotion);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const effectiveThemeId = themeId ?? appearanceCtx?.themeId;
  const fallbackTone =
    isLightSurface !== undefined
      ? isLightSurface
        ? 'light'
        : 'dark'
      : appearanceCtx?.tone ?? 'dark';
  const themeOverride = resolveAccessoryThemeOverrides(effectiveThemeId, {
    tone: fallbackTone,
    accentHex: tintHex ?? appearanceCtx?.accentHex,
  });
  const ctrl = themeOverride.controlTokens;
  const isBrightness = kind === 'brightness';
  const activeFillAccent = isBrightness ? ctrl.controlBrightnessAccent : ctrl.controlIconAccent;
  const resolvedAppearance =
    themeOverride.toneOverride ??
    (isLightSurface === undefined
      ? appearanceCtx?.tone && appearanceCtx.tone !== 'adaptive'
        ? appearanceCtx.tone
        : undefined
      : isLightSurface
      ? 'light'
      : 'dark');

  const glass = useGlassSurface({
    role: 'floating-pill',
    preset: variant,
    borderRadius: 999,
    appearance: resolvedAppearance,
    tint: activeFillAccent,
    isDesktopOverlay,
  });
  useForegroundTransition(surfaceRef, glass.foregroundCssVars, undefined, reducedMotion);

  const clamped = Math.max(0, Math.min(100, Math.round(value)));

  const computeFromPointer = (clientX: number): number => {
    const el = trackRef.current;
    if (!el) return clamped;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return clamped;
    return Math.round(Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * 100);
  };

  const handlePointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    onActivity?.();
    e.currentTarget.setPointerCapture(e.pointerId);
    setDragging(true);
    onChange(computeFromPointer(e.clientX));
  };

  const handlePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.stopPropagation();
    onActivity?.();
    onChange(computeFromPointer(e.clientX));
  };

  const handlePointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!dragging) return;
    e.stopPropagation();
    setDragging(false);
    onChange(computeFromPointer(e.clientX));
  };

  return (
    <motion.div
      ref={surfaceRef}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
      transition={spring}
      data-island-hit
      data-island-theme={ctrl.themeId}
      data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
      data-glass-material={glass.family}
      data-glass-backend={glass.backend}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        ...(ctrl.cssVars as MotionStyle),
        borderRadius: glass.surfaceStyle.borderRadius ?? 999,
      }}
      className="lg-surface island-adaptive-control pointer-events-auto relative flex h-9 w-[166px] shrink-0 items-center gap-2.5 overflow-hidden px-3"
      aria-label={label}
      title={`${label}: ${clamped}%`}
    >
      {!ctrl.isMatte && ctrl.controlHighlightBackground !== 'none' && (
        <div
          aria-hidden
          className="lg-specular-layer"
          style={{ background: ctrl.controlHighlightBackground, borderRadius: 'inherit' }}
        />
      )}
      {glass.renderEdgeRing && !ctrl.isMatte && (
        <div
          aria-hidden
          className="lg-edge-ring"
          style={{
            ...glass.edgeRingStyle,
            borderColor: ctrl.controlBorder,
          }}
        />
      )}

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          onIconClick?.();
        }}
        style={{ color: isBrightness ? ctrl.controlBrightnessAccent : ctrl.controlIcon }}
        className="relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-full transition hover:bg-glass-hover"
        aria-label={label}
      >
        {icon}
      </button>

      <div
        ref={trackRef}
        role="slider"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={clamped}
        tabIndex={0}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={() => setDragging(false)}
        className="relative z-10 flex h-5 flex-1 cursor-pointer items-center"
      >
        <div
          className="relative h-[5px] w-full rounded-full"
          style={{
            backgroundColor: ctrl.controlSliderTrack,
          }}
        >
          <div
            className="h-full rounded-full transition-[width] duration-75"
            style={{
              width: `${clamped}%`,
              background: isBrightness ? ctrl.controlBrightnessTrackGradient : activeFillAccent,
            }}
          />
          <span
            className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full shadow"
            style={{
              left: `${clamped}%`,
              backgroundColor: ctrl.controlSliderThumbBackground,
              border: `1.5px solid ${activeFillAccent}`,
              transform: `translate(-50%, -50%) scale(${dragging ? 1.15 : 1})`,
              transition: 'transform 120ms ease',
            }}
          />
        </div>
      </div>

      {dragging && (
        <span
          style={{ ...TYPOGRAPHY_TOKENS.caption, color: ctrl.controlText }}
          className="relative z-10 w-7 shrink-0 text-right font-tabular text-[10px] opacity-90"
        >
          {clamped}%
        </span>
      )}
    </motion.div>
  );
}
