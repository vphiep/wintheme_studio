import type {
  AmbientAudioLevels,
  ResolvedAmbientVisuals,
} from '../core/AmbientColorTypes';
import { AmbientBlur } from './AmbientBlur';
import { AmbientGlow } from './AmbientGlow';
import { AmbientGradient } from './AmbientGradient';

interface AmbientLightingProps {
  visuals: ResolvedAmbientVisuals;
  audio?: Partial<AmbientAudioLevels>;
  hovered?: boolean;
  className?: string;
}

/**
 * Shared Dynamic Ambient Lighting renderer consumed by Dynamic Island and opt-in surfaces.
 * Blurs ONLY the background ambient layers while keeping foreground text & artwork sharp.
 */
export function AmbientLighting({
  visuals,
  audio,
  hovered = false,
  className = '',
}: AmbientLightingProps) {
  if (!visuals.enabled) return null;

  const playing = Boolean(audio?.playing);
  const bass = audio?.bass ?? 0;
  const beat = audio?.beat ?? 0;

  return (
    <div
      aria-hidden
      data-ambient-preset={visuals.palette.sourceKey}
      className={`pointer-events-none absolute inset-0 z-0 overflow-hidden ${className}`}
      style={{ borderRadius: 'inherit' }}
    >
      {/* Background-only Gaussian blur & organic color diffusion */}
      <AmbientBlur
        blurPx={visuals.blurPx}
        brightnessFactor={visuals.brightnessFactor}
        saturationFactor={visuals.saturationFactor}
      >
        <AmbientGradient visuals={visuals} />
        <AmbientGlow
          visuals={visuals}
          bass={bass}
          beat={beat}
          playing={playing}
          hovered={hovered}
        />
      </AmbientBlur>

      {/* Contrast-safety veil ensuring typography stays crisp at 100% ambient intensity */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0"
        style={{
          borderRadius: 'inherit',
          background: visuals.isLightSurface
            ? `linear-gradient(180deg, rgba(255,255,255,${visuals.scrimOpacity.toFixed(
                3
              )}) 0%, rgba(250,250,250,${(visuals.scrimOpacity * 0.72).toFixed(
                3
              )}) 100%)`
            : `linear-gradient(180deg, rgba(12,12,14,${(
                visuals.scrimOpacity * 0.62
              ).toFixed(3)}) 0%, rgba(12,12,14,${visuals.scrimOpacity.toFixed(
                3
              )}) 100%)`,
        }}
      />
    </div>
  );
}
