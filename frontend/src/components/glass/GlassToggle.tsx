import { motion } from 'framer-motion';
import {
  useLiquidGlass,
  useResolvedGlassMaterial,
  type GlassMaterialInput,
} from '../../design-system/liquid-glass';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';

export interface GlassToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  accentHex?: string;
  material?: GlassMaterialInput;
  disabled?: boolean;
  className?: string;
}

/**
 * Tactile Liquid Glass switch using centralized glass surface tokens
 * and crystal-bead spring motion.
 */
export function GlassToggle({
  checked,
  onChange,
  label,
  description,
  accentHex,
  material,
  disabled = false,
  className = '',
}: GlassToggleProps) {
  const { theme } = useLiquidGlass();
  const { getSpring, reducedMotion } = useMotionEngine();
  const activeAccent = accentHex ?? theme.accentColor;

  const resolved = useResolvedGlassMaterial(
    material ?? {
      preset: 'ultra_thin',
      borderRadius: 16,
      highlightIntensity: 0.45,
      reflectionIntensity: 0.35,
      shadowIntensity: 0.16,
    }
  );

  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

  const toggle = () => {
    if (!disabled) {
      onChange(!checked);
    }
  };

  return (
    <div
      onClick={toggle}
      role="switch"
      aria-checked={checked}
      aria-disabled={disabled}
      tabIndex={disabled ? -1 : 0}
      onKeyDown={(e) => {
        if (!disabled && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault();
          onChange(!checked);
        }
      }}
      style={{
        ...resolved.containerStyle,
        ...resolved.foregroundCssVars,
      }}
      data-foreground-scheme={resolved.appearanceInfo.foregroundScheme}
      data-glass-material={resolved.appearanceInfo.material}
      className={`lg-surface flex select-none items-center justify-between gap-4 overflow-hidden px-4 py-3 transition-[filter] ${
        disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer hover:brightness-105'
      } ${className}`}
    >
      {resolved.renderEdgeRing && (
        <div
          aria-hidden
          className="lg-edge-ring"
          style={resolved.edgeRingStyle}
        />
      )}

      <div className="relative z-10 min-w-0">
        <p
          className="text-xs font-medium"
          style={{ color: resolved.textColor }}
        >
          {label}
        </p>
        {description && (
          <p
            className="mt-0.5 text-[11px]"
            style={{ color: resolved.mutedTextColor }}
          >
            {description}
          </p>
        )}
      </div>

      <div
        className="relative z-10 flex h-6 w-11 shrink-0 items-center rounded-full border p-0.5 transition-colors"
        style={{
          borderColor: checked
            ? `${activeAccent}88`
            : resolved.isLightSurface
            ? 'rgba(15,23,42,0.16)'
            : 'rgba(255,255,255,0.2)',
          backgroundColor: checked
            ? `${activeAccent}D9`
            : resolved.isLightSurface
            ? 'rgba(15,23,42,0.12)'
            : 'rgba(255,255,255,0.12)',
          boxShadow: checked
            ? `inset 0 1px 1px rgba(255,255,255,0.4), 0 0 12px ${activeAccent}55`
            : 'inset 0 1px 2px rgba(0,0,0,0.2)',
        }}
      >
        <motion.span
          layout
          transition={spring}
          className="rounded-full"
          style={{
            width: 18,
            height: 18,
            marginLeft: checked ? 'auto' : 0,
            background:
              'radial-gradient(circle at 35% 28%, rgba(255,255,255,0.98) 0%, rgba(236,242,255,0.88) 70%, rgba(205,215,235,0.82) 100%)',
            boxShadow:
              '0 2px 6px rgba(0,0,0,0.28), inset 0 1px 1px rgba(255,255,255,0.9)',
          }}
        />
      </div>
    </div>
  );
}
