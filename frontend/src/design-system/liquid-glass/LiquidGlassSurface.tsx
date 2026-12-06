import type React from 'react';
import type { MotionStyle } from 'framer-motion';
import {
  LiquidGlassEngine,
  type GlassMaterialInput,
} from './LiquidGlassEngine';
import { useResolvedGlassMaterial } from './LiquidGlassProvider';
import { GLASS_ROLE_PRESETS, type GlassSurfaceRole } from './glass-presets';
import './liquid-glass.css';

export interface LiquidGlassSurfaceProps {
  children: React.ReactNode;
  material?: GlassMaterialInput;
  role?: GlassSurfaceRole;
  radiusPx?: number;
  elevated?: boolean;
  tone?: 'dark' | 'light' | 'adaptive';
  className?: string;
  style?: MotionStyle & React.CSSProperties;
}

export function computeLiquidGlassStyle(params: {
  variant: GlassMaterialInput;
  radiusPx: number;
  isLightSurface: boolean;
  dominantColor: string;
  tintAlphaHex: string;
  elevated?: boolean;
}): MotionStyle & React.CSSProperties {
  const baseInput: GlassMaterialInput =
    typeof params.variant === 'string'
      ? {
          preset: params.variant,
          borderRadius: params.radiusPx,
          appearance: params.isLightSurface ? 'light' : 'dark',
          shadowIntensity: params.elevated ? 0.52 : 0.28,
        }
      : {
          ...params.variant,
          borderRadius: params.variant.borderRadius ?? params.radiusPx,
          appearance:
            params.variant.appearance ?? (params.isLightSurface ? 'light' : 'dark'),
        };

  return LiquidGlassEngine.resolve(baseInput).containerStyle;
}

export function LiquidGlassSurface({
  children,
  material,
  role = 'panel',
  radiusPx,
  elevated,
  tone,
  className = '',
  style,
}: LiquidGlassSurfaceProps) {
  const rolePreset = GLASS_ROLE_PRESETS[role];
  const mergedInput: GlassMaterialInput =
    typeof material === 'string'
      ? {
          preset: material,
          ...(radiusPx !== undefined ? { borderRadius: radiusPx } : {}),
          ...(tone !== undefined ? { appearance: tone } : {}),
          ...(elevated !== undefined ? { shadowIntensity: elevated ? 0.5 : 0.24 } : {}),
        }
      : {
          preset: rolePreset.variant,
          ...(radiusPx !== undefined ? { borderRadius: radiusPx } : {}),
          ...(tone !== undefined ? { appearance: tone } : {}),
          ...(elevated !== undefined ? { shadowIntensity: elevated ? 0.5 : 0.24 } : {}),
          ...material,
        };

  const resolved = useResolvedGlassMaterial(mergedInput);

  return (
    <div
      style={{
        ...resolved.containerStyle,
        ...style,
      }}
      className={`lg-surface ${className}`}
    >
      {resolved.renderSpecularLayer && (
        <div aria-hidden className="lg-specular-layer" style={resolved.specularStyle} />
      )}
      {resolved.renderEdgeRing && (
        <div aria-hidden className="lg-edge-ring" style={resolved.edgeRingStyle} />
      )}
      <div className="relative z-10 h-full w-full">{children}</div>
    </div>
  );
}
