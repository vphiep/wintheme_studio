import type { ReactNode } from 'react';

interface AmbientBlurProps {
  blurPx: number;
  brightnessFactor?: number;
  saturationFactor?: number;
  children: ReactNode;
}

/**
 * Isolated Gaussian blur layer strictly confined beneath foreground UI controls and artwork.
 * Oversized negative inset with feathered container parent clipping prevents rectangular canvas fringes.
 */
export function AmbientBlur({
  blurPx,
  brightnessFactor = 1.0,
  saturationFactor = 1.1,
  children,
}: AmbientBlurProps) {
  return (
    <div
      aria-hidden
      className="pointer-events-none absolute -inset-6 z-0"
      style={{
        filter: `blur(${blurPx}px) saturate(${Math.round(saturationFactor * 100)}%) brightness(${brightnessFactor.toFixed(
          3
        )})`,
        transform: 'translateZ(0)',
        willChange: 'opacity',
      }}
    >
      {children}
    </div>
  );
}
