import { useRef, useState } from 'react';
import { AnimatePresence, motion, type MotionStyle } from 'framer-motion';
import { ArrowLeft, ArrowRight, LocateFixed } from 'lucide-react';
import { useMotionEngine } from '../../../animations/motion-provider';
import { accessibleSpring } from '../../../animations/reduced-motion';
import { useForegroundTransition, useGlassSurface } from '../../../design-system/liquid-glass';
import { useI18n } from '../../../localization';
import type {
  GlassMaterialVariant,
  IslandThemeId,
  SmartIslandPosition,
} from '../../../types/liquidGlass';
import { resolveAccessoryThemeOverrides } from '../islandThemes';

interface SmartRecenterPillProps {
  position: SmartIslandPosition;
  variant: GlassMaterialVariant;
  themeId?: IslandThemeId;
  tone: 'dark' | 'light' | 'adaptive';
  accentHex: string;
  height: number;
  isDesktopOverlay: boolean;
  disabled?: boolean;
  onRecenter: () => void;
}

/**
 * Floating Magnetic Recenter Beacon beside the Island whenever Smart Island has moved it off
 * center (`left` / `right`) or compacted it (`compact`). Derives its surface, border, specular
 * highlight, shadow, and icon contrast from the active Island Surface Profile so it integrates
 * seamlessly with the Island body.
 */
export function SmartRecenterPill({
  position,
  variant,
  themeId,
  tone,
  accentHex,
  height,
  isDesktopOverlay,
  disabled = false,
  onRecenter,
}: SmartRecenterPillProps) {
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
  const themeOverride = resolveAccessoryThemeOverrides(themeId, { tone, accentHex });
  const ctrl = themeOverride.controlTokens;
  const [hovered, setHovered] = useState(false);
  const surfaceRef = useRef<HTMLButtonElement | null>(null);

  const glass = useGlassSurface({
    role: 'floating-pill',
    preset: variant,
    appearance: themeOverride.toneOverride ?? tone,
    borderRadius: 999,
    tint: accentHex,
    isDesktopOverlay,
  });
  useForegroundTransition(surfaceRef, glass.foregroundCssVars, undefined, reducedMotion);

  const label = t('dynamic-island:smart.recenter');

  return (
    <motion.button
      ref={surfaceRef}
      type="button"
      disabled={disabled}
      aria-disabled={disabled || undefined}
      data-smart-recenter-pill
      data-smart-pos={position}
      data-island-theme={ctrl.themeId}
      data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
      data-glass-material={glass.family}
      data-glass-backend={glass.backend}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.78, x: -8 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, x: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.78, x: -8 }}
      whileHover={reducedMotion || disabled ? undefined : { scale: 1.05 }}
      whileTap={reducedMotion || disabled ? undefined : { scale: 0.9 }}
      transition={spring}
      onMouseEnter={() => {
        if (!disabled) setHovered(true);
      }}
      onMouseLeave={() => setHovered(false)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        if (!disabled) onRecenter();
      }}
      title={t('dynamic-island:smart.recenterHint')}
      aria-label={label}
      style={{
        ...(ctrl.cssVars as MotionStyle),
        borderRadius: glass.surfaceStyle.borderRadius ?? 999,
        height,
        minWidth: height,
      }}
      className="lg-surface island-adaptive-control pointer-events-auto relative flex shrink-0 items-center justify-center gap-1.5 overflow-hidden px-2.5"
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

      <span className="relative z-10 flex items-center justify-center">
        {!reducedMotion && !disabled && (
          <motion.span
            aria-hidden
            className="absolute inset-[-3px] rounded-full border"
            style={{ borderColor: ctrl.controlIconAccent }}
            initial={{ scale: 0.85, opacity: 0.65 }}
            animate={{ scale: [0.9, 1.45], opacity: [0.6, 0] }}
            transition={{ duration: 1.9, repeat: Infinity, ease: 'easeOut' }}
          />
        )}
        <LocateFixed className="relative h-3.5 w-3.5" style={{ color: ctrl.controlIconAccent }} />
      </span>

      {position === 'left' && (
        <ArrowRight
          className="relative z-10 h-3 w-3 opacity-85"
          style={{ color: ctrl.controlIcon }}
          aria-hidden
        />
      )}
      {position === 'right' && (
        <ArrowLeft
          className="relative z-10 h-3 w-3 opacity-85"
          style={{ color: ctrl.controlIcon }}
          aria-hidden
        />
      )}

      <AnimatePresence initial={false}>
        {hovered && !disabled && (
          <motion.span
            key="recenter-label"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, width: 0 }}
            animate={reducedMotion ? { opacity: 1 } : { opacity: 1, width: 'auto' }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, width: 0 }}
            transition={{ duration: 0.16 }}
            style={{ color: ctrl.controlText }}
            className="relative z-10 overflow-hidden whitespace-nowrap text-[10.5px] font-semibold"
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}
