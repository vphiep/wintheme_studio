import { useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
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
  onRecenter: () => void;
}

/**
 * Floating Magnetic Recenter Beacon beside the Island whenever Smart Island has moved it off
 * center (`left` / `right`) or compacted it (`compact`). Normally a jewel-like pulsing target
 * pill with a directional homing arrow pointing back toward monitor center; expands on hover
 * to reveal the "Recenter" label.
 */
export function SmartRecenterPill({
  position,
  variant,
  themeId,
  tone,
  accentHex,
  height,
  isDesktopOverlay,
  onRecenter,
}: SmartRecenterPillProps) {
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
  const themeOverride = resolveAccessoryThemeOverrides(themeId);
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
      data-smart-recenter-pill
      data-smart-pos={position}
      data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
      data-glass-material={glass.family}
      data-glass-backend={glass.backend}
      initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.78, x: -8 }}
      animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1, x: 0 }}
      exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.78, x: -8 }}
      whileHover={reducedMotion ? undefined : { scale: 1.05 }}
      whileTap={reducedMotion ? undefined : { scale: 0.9 }}
      transition={spring}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onRecenter();
      }}
      title={t('dynamic-island:smart.recenterHint')}
      aria-label={label}
      style={{
        ...glass.surfaceStyle,
        ...themeOverride.style,
        height,
        minWidth: height,
        color: themeOverride.style?.color ?? 'var(--foreground-primary)',
      }}
      className="lg-surface pointer-events-auto relative flex shrink-0 items-center justify-center gap-1.5 overflow-hidden px-2.5"
    >
      {glass.renderSpecularLayer && !themeOverride.isMatte && (
        <div aria-hidden className="lg-specular-layer" style={glass.specularStyle} />
      )}
      {glass.renderEdgeRing && !themeOverride.isMatte && (
        <div aria-hidden className="lg-edge-ring" style={glass.edgeRingStyle} />
      )}

      <span className="relative z-10 flex items-center justify-center">
        {!reducedMotion && (
          <motion.span
            aria-hidden
            className="absolute inset-[-3px] rounded-full border"
            style={{ borderColor: accentHex }}
            initial={{ scale: 0.85, opacity: 0.65 }}
            animate={{ scale: [0.9, 1.45], opacity: [0.6, 0] }}
            transition={{ duration: 1.9, repeat: Infinity, ease: 'easeOut' }}
          />
        )}
        <LocateFixed className="relative h-3.5 w-3.5" style={{ color: accentHex }} />
      </span>

      {position === 'left' && (
        <ArrowRight className="relative z-10 h-3 w-3 opacity-80" aria-hidden />
      )}
      {position === 'right' && (
        <ArrowLeft className="relative z-10 h-3 w-3 opacity-80" aria-hidden />
      )}

      <AnimatePresence initial={false}>
        {hovered && (
          <motion.span
            key="recenter-label"
            initial={reducedMotion ? { opacity: 0 } : { opacity: 0, width: 0 }}
            animate={reducedMotion ? { opacity: 1 } : { opacity: 1, width: 'auto' }}
            exit={reducedMotion ? { opacity: 0 } : { opacity: 0, width: 0 }}
            transition={{ duration: 0.16 }}
            className="relative z-10 overflow-hidden whitespace-nowrap text-[10.5px] font-semibold"
          >
            {label}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  );
}
