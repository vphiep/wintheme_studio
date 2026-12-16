import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { useResolvedGlassMaterial } from '../../design-system/liquid-glass';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';
import type { IslandThemeId } from '../../types/liquidGlass';
import { resolveAccessoryThemeOverrides } from './islandThemes';

interface SideHudPillProps {
  icon: ReactNode;
  value: number; // 0..100
  label: string;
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
 * Uses the centralized LiquidGlassMaterial Engine cleanly without creating separate glass styles.
 */
export function SideHudPill({
  icon,
  value,
  label,
  tintHex,
  themeId,
  isLightSurface = false,
  isDesktopOverlay = false,
  onChange,
  onIconClick,
  onActivity,
}: SideHudPillProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('smooth'), reducedMotion);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const themeOverride = resolveAccessoryThemeOverrides(themeId);
  const lightText = themeOverride.toneOverride ? themeOverride.toneOverride === 'light' : isLightSurface;

  const glass = useResolvedGlassMaterial({
    preset: 'regular',
    borderRadius: 999,
    appearance: lightText ? 'light' : 'dark',
    tint: tintHex,
    opacity: isDesktopOverlay ? 0.34 : undefined,
    highlightIntensity: 0.72,
    reflectionIntensity: 0.56,
    borderOpacity: 0.42,
    shadowIntensity: 0,
  });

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
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.9 }}
      transition={spring}
      data-island-hit
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        ...glass.containerStyle,
        ...glass.foregroundCssVars,
        ...themeOverride.style,
        color:
          themeOverride.style?.color ??
          glass.foregroundTokens?.primary ??
          (lightText ? '#0F172A' : '#FFFFFF'),
      }}
      className="pointer-events-auto relative flex h-9 w-[166px] shrink-0 items-center gap-2.5 overflow-hidden px-3"
      aria-label={label}
      title={`${label}: ${clamped}%`}
    >
      {glass.renderSpecularLayer && !themeOverride.isMatte && (
        <div aria-hidden className="lg-specular-layer" style={glass.specularStyle} />
      )}

      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          onIconClick?.();
        }}
        className="relative z-10 flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-fg-icon transition hover:bg-glass-hover hover:text-fg-primary"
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
            backgroundColor:
              glass.foregroundTokens?.surfaceSubtle ??
              (lightText ? 'rgba(15, 23, 42, 0.16)' : 'rgba(255, 255, 255, 0.24)'),
          }}
        >
          <div
            className="h-full rounded-full transition-[width] duration-75"
            style={{
              width: `${clamped}%`,
              backgroundColor: lightText ? '#0F172A' : 'rgba(255, 255, 255, 0.94)',
            }}
          />
          <span
            className="pointer-events-none absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full shadow"
            style={{
              left: `${clamped}%`,
              backgroundColor: '#FFFFFF',
              transform: `translate(-50%, -50%) scale(${dragging ? 1.15 : 1})`,
              transition: 'transform 120ms ease',
            }}
          />
        </div>
      </div>

      {dragging && (
        <span
          style={TYPOGRAPHY_TOKENS.caption}
          className="relative z-10 w-7 shrink-0 text-right font-tabular text-[10px] opacity-90"
        >
          {clamped}%
        </span>
      )}
    </motion.div>
  );
}
