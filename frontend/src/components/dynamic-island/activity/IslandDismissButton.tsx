import { EyeOff } from 'lucide-react';
import { AnimatePresence, motion, type MotionStyle } from 'framer-motion';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useMotionEngine } from '../../../animations/motion-provider';
import { accessibleSpring } from '../../../animations/reduced-motion';
import { useForegroundTransition, useGlassSurface } from '../../../design-system/liquid-glass';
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
  /** Optional active state (e.g. temporary hide countdown feedback). */
  active?: boolean;
  /** Optional disabled state. */
  disabled?: boolean;
  /** Optional remaining countdown seconds shown inside the pill when active. */
  countdownSeconds?: number | null;
  /** Studio preview showcase mode: renders immediately without waiting for hover dwell. */
  forceVisible?: boolean;
}

/**
 * Circular Liquid Glass "hide for N seconds" button, outside the island on its left,
 * vertically centred. Appears only after a hover dwell, arms after a short delay and needs a
 * full press + release on itself. Derives its material tokens from the active Surface Profile.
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
  active = false,
  disabled = false,
  countdownSeconds = null,
  forceVisible = false,
}: IslandDismissButtonProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
  const [shown, setShown] = useState(forceVisible);
  const shownAtRef = useRef(0);
  const pressedRef = useRef(false);
  const surfaceRef = useRef<HTMLButtonElement | null>(null);
  const themeOverride = resolveAccessoryThemeOverrides(themeId, { tone, accentHex });
  const ctrl = themeOverride.controlTokens;

  useEffect(() => {
    if (forceVisible) {
      shownAtRef.current = performance.now() - DISMISS_ARM_DELAY_MS;
      setShown(true);
      return;
    }
    if (!visible) {
      setShown(false);
      return;
    }
    const id = window.setTimeout(() => {
      shownAtRef.current = performance.now();
      setShown(true);
    }, DISMISS_HOVER_DWELL_MS);
    return () => window.clearTimeout(id);
  }, [visible, forceVisible]);

  const glass = useGlassSurface({
    role: 'floating-pill',
    preset: variant,
    appearance: themeOverride.toneOverride ?? tone,
    borderRadius: 999,
    tint: accentHex,
    isDesktopOverlay,
  });
  useForegroundTransition(surfaceRef, glass.foregroundCssVars, undefined, reducedMotion, shown);

  const hasCountdown =
    typeof countdownSeconds === 'number' && Number.isFinite(countdownSeconds) && countdownSeconds > 0;

  return (
    <AnimatePresence>
      {shown && (
        <motion.button
          ref={surfaceRef}
          key={marker}
          type="button"
          disabled={disabled}
          aria-disabled={disabled || undefined}
          {...{ [marker]: true }}
          data-island-theme={ctrl.themeId}
          data-active={active || hasCountdown ? 'true' : undefined}
          data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
          data-glass-material={glass.family}
          data-glass-backend={glass.backend}
          aria-label={label}
          title={label}
          data-island-hit
          initial={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
          animate={reducedMotion ? { opacity: 1 } : { opacity: 1, scale: 1 }}
          exit={reducedMotion ? { opacity: 0 } : { opacity: 0, scale: 0.7 }}
          whileHover={reducedMotion || disabled ? undefined : { scale: 1.08 }}
          whileTap={reducedMotion || disabled ? undefined : { scale: 0.88 }}
          transition={spring}
          onPointerDown={(e) => {
            e.stopPropagation();
            if (!disabled) pressedRef.current = true;
          }}
          onPointerLeave={() => {
            pressedRef.current = false;
          }}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            if (disabled) return;
            const armed =
              forceVisible || performance.now() - shownAtRef.current >= DISMISS_ARM_DELAY_MS;
            const fullPress = pressedRef.current || forceVisible;
            pressedRef.current = false;
            if (armed && fullPress) onDismiss();
          }}
          style={{
            ...(ctrl.cssVars as MotionStyle),
            borderRadius: glass.surfaceStyle.borderRadius ?? 999,
            position: 'absolute',
            top: centerY ?? '50%',
            right: `calc(100% + ${gapPx + slot * (size + 8)}px)`,
            marginTop: -size / 2,
            width: hasCountdown ? 'auto' : size,
            minWidth: size,
            height: size,
            paddingInline: hasCountdown ? 9 : 0,
          }}
          className="lg-surface island-adaptive-control island-adaptive-control--secondary pointer-events-auto z-20 flex items-center justify-center gap-1 overflow-hidden"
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
          <span
            className="relative z-10 flex items-center justify-center"
            style={{ color: active || hasCountdown ? ctrl.controlIconAccent : ctrl.controlIcon }}
          >
            {icon ?? <EyeOff className="h-3.5 w-3.5 opacity-95" />}
          </span>
          {hasCountdown && (
            <span
              className="relative z-10 font-tabular text-[10px] font-semibold leading-none whitespace-nowrap"
              style={{ color: ctrl.controlText }}
            >
              {Math.ceil(countdownSeconds)}s
            </span>
          )}
        </motion.button>
      )}
    </AnimatePresence>
  );
}
