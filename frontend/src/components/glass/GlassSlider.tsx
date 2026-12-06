import { useState } from 'react';
import { motion } from 'framer-motion';
import {
  useLiquidGlass,
  useResolvedGlassMaterial,
  type GlassMaterialInput,
} from '../../design-system/liquid-glass';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';

export interface GlassSliderProps {
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  label?: string;
  valueLabel?: string;
  accentHex?: string;
  material?: GlassMaterialInput;
  disabled?: boolean;
  className?: string;
}

/**
 * Liquid Glass slider with translucent frosted track and luminous crystal bead thumb.
 */
export function GlassSlider({
  value,
  min,
  max,
  step = 0.01,
  onChange,
  label,
  valueLabel,
  accentHex,
  material = 'ultra_thin',
  disabled = false,
  className = '',
}: GlassSliderProps) {
  const { theme } = useLiquidGlass();
  const { getSpring, reducedMotion } = useMotionEngine();
  const resolved = useResolvedGlassMaterial(material);
  const [dragging, setDragging] = useState(false);

  const safeSpan = max - min || 1;
  const clamped = Math.min(max, Math.max(min, value));
  const percent = ((clamped - min) / safeSpan) * 100;
  const activeAccent = accentHex ?? theme.accentColor;
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

  return (
    <div className={`select-none ${disabled ? 'opacity-50' : ''} ${className}`}>
      {(label || valueLabel) && (
        <div className="mb-1.5 flex items-center justify-between gap-2">
          {label && (
            <span
              className="text-xs font-medium"
              style={{ color: resolved.textColor }}
            >
              {label}
            </span>
          )}
          {valueLabel && (
            <span
              className="font-mono text-[11px]"
              style={{ color: resolved.mutedTextColor }}
            >
              {valueLabel}
            </span>
          )}
        </div>
      )}

      <div className="relative flex h-6 items-center">
        {/* Track */}
        <div
          className="relative h-1.5 w-full overflow-hidden rounded-full border"
          style={{
            backgroundColor: resolved.isLightSurface
              ? 'rgba(15,23,42,0.12)'
              : 'rgba(255,255,255,0.14)',
            borderColor: resolved.isLightSurface
              ? 'rgba(15,23,42,0.1)'
              : 'rgba(255,255,255,0.16)',
            boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.2)',
          }}
        >
          <div
            className="h-full rounded-full"
            style={{
              width: `${percent}%`,
              background: `linear-gradient(90deg, ${activeAccent}CC 0%, rgba(255,255,255,0.88) 100%)`,
              boxShadow: `0 0 10px ${activeAccent}55`,
            }}
          />
        </div>

        {/* Crystal Glass Bead Thumb */}
        <span
          aria-hidden
          className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2"
          style={{ left: `${percent}%` }}
        >
          <motion.span
            animate={{
              scale: dragging && !reducedMotion ? 1.18 : 1,
            }}
            transition={spring}
            className="block h-4 w-4 rounded-full"
            style={{
              background:
                'radial-gradient(circle at 32% 28%, rgba(255,255,255,0.92) 0%, rgba(220,232,255,0.42) 48%, rgba(16,24,40,0.68) 100%)',
              border: '1px solid rgba(255,255,255,0.78)',
              boxShadow:
                'inset 0 1px 1px rgba(255,255,255,0.85), 0 3px 10px rgba(0,0,0,0.38)',
              backdropFilter: 'blur(8px)',
            }}
          />
        </span>

        {/* Native Range Input overlay for keyboard + pointer drag */}
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={clamped}
          disabled={disabled}
          aria-label={label ?? 'Glass slider'}
          onPointerDown={() => setDragging(true)}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          onBlur={() => setDragging(false)}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
        />
      </div>
    </div>
  );
}
