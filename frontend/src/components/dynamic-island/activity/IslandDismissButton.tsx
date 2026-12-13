import { EyeOff } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMotionEngine } from '../../../animations/motion-provider';
import { accessibleSpring } from '../../../animations/reduced-motion';
import { useResolvedGlassMaterial } from '../../../design-system/liquid-glass';
import type { GlassMaterialVariant, IslandThemeId } from '../../../types/liquidGlass';
import { resolveAccessoryThemeOverrides } from '../islandThemes';

/** Hover must rest this long before the button appears (passing the cursor over does nothing). */
export const DISMISS_HOVER_DWELL_MS = 280;
/** Clicks are ignored this long after the button appears (no accidental activation). */
export const DISMISS_ARM_DELAY_MS = 260;
export const DISMISS_BUTTON_SIZE = 28;

interface IslandDismissButtonProps {
  visible: boolean;
  variant: GlassMaterialVariant;
  themeId?: IslandThemeId;
  tone: 'dark' | 'light' | 'adaptive';
  accentHex: string;
  isDesktopOverlay?: boolean;
  /** Horizontal gap between the button and the island's left edge. */
  gapPx: number;
  /** Diameter; matches the activity capsules on the right so both sides read as one system. */
  size?: number;
  /** Vertical centre (px from the island top): the island's first row, not its middle. */
  centerY?: number;
  label: string;
  onDismiss: () => void;
  /** Glyph inside the button (default: the "hide" eye). */
  icon?: ReactNode;
  /** Position counted outwards from the island (0 = next to it, 1 = one button further). */
  slot?: number;
  /** Marker attribute for tests / hit testing (default `data-island-dismiss`). */
  marker?: string;
}

/**
 * Circular Liquid Glass "hide for N seconds" button, outside the island on its left,
 * vertically centred. Appears only after a hover dwell, arms after a short delay and needs a
 * full press + release on itself.
 */
export function IslandDismissButton({
  visible,
  variant,
  themeId,
  tone,
  accentHex,
  isDesktopOverlay,
  gapPx,
  size = DISMISS_BUTTON_SIZE,
  centerY,
  label,
  onDismiss,
  icon,
  slot = 0,
  marker = 'data-island-dismiss',
}: IslandDismissButtonProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
  const [shown, setShown] = useState(false);
  const shownAtRef = useRef(0);
  const pressedRef = useRef(false);
  const themeOverride = resolveAccessoryThemeOverrides(themeId);

  useEffect(() => {
    if (!visible) {
      setShown(false);
      return;
    }
    const id = window.setTimeout(() => {
      shownAtRef.current = performance.now();
      setShown(true);
    }, DISMISS_HOVER_DWELL_MS);
    return () => window.clearTimeout(id);
  }, [visible]);

  const glass = useResolvedGlassMaterial({
    preset: variant,
    appearance: themeOverride.toneOverride ?? tone,
    borderRadius: 999,
    tint: accentHex,
    opacity: isDesktopOverlay ? 0.36 : undefined,
    highlightIntensity: 0.78,
    reflectionIntensity: 0.6,
    borderOpacity: 0.46,
    shadowIntensity: 0.4,
  });

  return (
    <AnimatePresence>
      {shown && (
        <motion.button
          key={marker}
          type="button"
          {...{ [marker]: true }}
          aria-label={label}
          title={label}
          data-island-hit
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
          animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
          whileHover={reducedMotion ? undefined : { scale: 1.1 }}
          whileTap={reducedMotion ? undefined : { scale: 0.86 }}
          transition={spring}
          onPointerDown={(e) => {
            e.stopPropagation();
            pressedRef.current = true;
          }}
          onPointerLeave={() => {
            pressedRef.current = false;
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            const armed = performance.now() - shownAtRef.current >= DISMISS_ARM_DELAY_MS;
            const fullPress = pressedRef.current;
            pressedRef.current = false;
            if (armed && fullPress) onDismiss();
          }}
          style={{
            ...glass.containerStyle,
            ...themeOverride.style,
            position: 'absolute',
            top: centerY ?? '50%',
            right: `calc(100% + ${gapPx + slot * (size + 8)}px)`,
            marginTop: -size / 2,
            width: size,
            height: size,
            color: themeOverride.style?.color ?? glass.textColor,
          }}
          className="pointer-events-auto z-20 flex items-center justify-center overflow-hidden shadow-lg"
        >
          {glass.renderSpecularLayer && !themeOverride.isMatte && (
            <div aria-hidden className="lg-specular-layer" style={glass.specularStyle} />
          )}
          {icon ?? <EyeOff className="relative z-10 h-3.5 w-3.5 opacity-90" />}
        </motion.button>
      )}
    </AnimatePresence>
  );
}
