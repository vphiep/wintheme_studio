import type { ResolvedAmbientVisuals } from '../core/AmbientColorTypes';

interface AmbientGradientProps {
  visuals: ResolvedAmbientVisuals;
}

/**
 * Multi-stop organic radial + linear gradient wash built purely with CSS (zero WebGL overhead).
 */
export function AmbientGradient({ visuals }: AmbientGradientProps) {
  return (
    <>
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: visuals.ambientBackgroundGradient,
          opacity: visuals.gradientOpacity,
          transition: 'opacity 320ms ease',
        }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          backgroundImage: visuals.radialSpotlightsGradient,
          opacity: visuals.opacity,
          transition: 'opacity 320ms ease',
        }}
      />
    </>
  );
}
