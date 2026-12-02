import type { ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import { interactiveButtonMotion } from '../animations/motionPresets';

interface GlassButtonProps {
  children: ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  variant?: 'primary' | 'glass' | 'danger';
  accentHex?: string;
  className?: string;
  type?: 'button' | 'submit';
}

export function GlassButton({
  children,
  onClick,
  disabled = false,
  variant = 'glass',
  accentHex = '#0A84FF',
  className = '',
  type = 'button',
}: GlassButtonProps) {
  const reducedMotion = Boolean(useReducedMotion());
  const motionProps = interactiveButtonMotion(disabled, reducedMotion);

  const variantClass =
    variant === 'primary'
      ? 'text-white font-semibold shadow-lg'
      : variant === 'danger'
      ? 'border border-rose-400/30 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
      : 'border border-white/15 bg-white/[0.07] text-slate-100 hover:border-white/25 hover:bg-white/[0.12]';

  return (
    <motion.button
      type={type}
      disabled={disabled}
      onClick={onClick}
      {...motionProps}
      style={
        variant === 'primary'
          ? {
              backgroundColor: accentHex,
              boxShadow: `0 8px 24px -6px ${accentHex}66, inset 0 1px 0 rgba(255,255,255,0.28)`,
            }
          : { boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12)' }
      }
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-xs transition-colors disabled:pointer-events-none disabled:opacity-45 ${variantClass} ${className}`}
    >
      {children}
    </motion.button>
  );
}
