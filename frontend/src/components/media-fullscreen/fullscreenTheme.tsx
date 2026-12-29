import { useMemo, type CSSProperties, type ReactNode } from 'react';
import type { MotionStyle } from 'framer-motion';
import { LiquidGlassEngine, type GlassMaterialConfig } from '../../design-system/liquid-glass/LiquidGlassEngine';
import { useLook } from './personalization/LookContext';

/** Glass surfaces the player uses, from the app's Liquid Glass material engine. */
export type GlassKind = 'pill' | 'button' | 'dock' | 'panel' | 'card' | 'sheet';

type PlayerMaterial = Partial<GlassMaterialConfig> & { preset: 'thin' | 'regular' | 'thick' };
const MATERIALS: Record<GlassKind, PlayerMaterial> = {
  pill: { preset: 'thin', borderRadius: 9999, appearance: 'dark', shadowIntensity: 0.25 },
  button: { preset: 'thin', borderRadius: 9999, appearance: 'dark', shadowIntensity: 0.3 },
  dock: { preset: 'regular', borderRadius: 24, appearance: 'dark', shadowIntensity: 0.55 },
  panel: { preset: 'regular', borderRadius: 36, appearance: 'dark', shadowIntensity: 0.6, depth: 0.7 },
  card: {
    preset: 'regular',
    borderRadius: 44,
    appearance: 'dark',
    blur: 40,
    // Dark smoked glass, as in the reference: bright thumbnails stay readable behind the text.
    opacity: 0.42,
    brightness: 0.78,
    shadowIntensity: 0.75,
    highlightIntensity: 0.8,
    depth: 0.8,
  },
  // The settings sheet: darker than the card, it floats over everything and holds small text.
  sheet: {
    preset: 'thick',
    borderRadius: 30,
    appearance: 'dark',
    blur: 48,
    opacity: 0.55,
    brightness: 0.7,
    shadowIntensity: 0.85,
    highlightIntensity: 0.7,
    depth: 0.6,
  },
};

export interface GlassSkin {
  /** Spread onto the element (background, blur, border, radius, shadows). */
  style: MotionStyle & CSSProperties;
  /** Specular sheen + edge ring: render as the element's first children. */
  layers: ReactNode;
}

/**
 * The Liquid Glass look for one element, or `null` when `enabled` is false (classic theme), so a
 * component keeps one element and only swaps its skin. The decorative layers sit at z-index -1
 * inside the element's own stacking context: over its glass, under its content.
 */
export function useGlassSkin(kind: GlassKind, enabled: boolean): GlassSkin | null {
  const { glass, cfg } = useLook();
  const depth = cfg['glass.depth'] / 100;
  const shadow = cfg['glass.shadow'] / 100;
  const resolved = useMemo(() => {
    const design = MATERIALS[kind];
    const input = {
      ...design,
      shadowIntensity: Math.min(1, (design.shadowIntensity ?? 0) * shadow),
      // A depth given by the design is final for the engine: the user's factor goes in here.
      ...(design.depth === undefined ? null : { depth: Math.min(1, design.depth * depth) }),
    };
    return LiquidGlassEngine.resolve(input, glass);
  }, [kind, glass, depth, shadow]);
  return useMemo(() => {
    if (!enabled) return null;
    return {
      style: { ...resolved.containerStyle, isolation: 'isolate', overflow: 'hidden' },
      layers: (
        <>
          {resolved.renderSpecularLayer && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{ ...resolved.specularStyle, zIndex: -1 }}
            />
          )}
          {resolved.renderEdgeRing && (
            <span
              aria-hidden
              className="pointer-events-none absolute inset-px"
              style={{ ...resolved.edgeRingStyle, zIndex: -1 }}
            />
          )}
        </>
      ),
    };
  }, [enabled, resolved]);
}
