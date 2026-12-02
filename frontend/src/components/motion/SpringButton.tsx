import type { ReactNode } from 'react';
import { motion } from 'framer-motion';
import { Loader2, Check, AlertCircle } from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { motionTokens } from '../../animations/motion-tokens';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';

export type SpringButtonState = 'idle' | 'active' | 'disabled' | 'loading' | 'success' | 'error';

interface SpringButtonProps {
  children: ReactNode;
  onClick?: () => void;
  state?: SpringButtonState;
  variant?: 'primary' | 'glass' | 'danger';
  accentHex?: string;
  className?: string;
  type?: 'button' | 'submit';
}

export function SpringButton({
  children,
  onClick,
  state = 'idle',
  variant = 'glass',
  accentHex = '#0A84FF',
  className = '',
  type = 'button',
}: SpringButtonProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const isDisabled = state === 'disabled' || state === 'loading';
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

  const variantClass =
    state === 'error'
      ? 'border border-rose-400/50 bg-rose-500/20 text-rose-100'
      : state === 'success'
      ? 'border border-emerald-400/50 bg-emerald-500/20 text-emerald-100'
      : variant === 'primary'
      ? 'text-white font-semibold'
      : variant === 'danger'
      ? 'border border-rose-400/35 bg-rose-500/15 text-rose-200 hover:bg-rose-500/25'
      : state === 'active'
      ? 'border border-sky-400/60 bg-sky-500/20 text-white'
      : 'border border-white/15 bg-white/[0.07] text-slate-100 hover:border-white/25 hover:bg-white/[0.12]';

  return (
    <motion.button
      type={type}
      disabled={isDisabled}
      onClick={onClick}
      whileHover={isDisabled || reducedMotion ? undefined : { scale: motionTokens.scale.hover }}
      whileTap={isDisabled || reducedMotion ? undefined : { scale: motionTokens.scale.press }}
      transition={spring}
      style={{
        ...TYPOGRAPHY_TOKENS['body-medium'],
        ...(variant === 'primary' && state !== 'error' && state !== 'success'
          ? {
              backgroundColor: accentHex,
              boxShadow: `0 10px 26px -8px ${accentHex}75, inset 0 1px 0 rgba(255,255,255,0.28)`,
            }
          : { boxShadow: 'inset 0 1px 0 rgba(255,255,255,0.12)' }),
        willChange: 'transform',
      }}
      className={`inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2 outline-none focus-visible:ring-2 focus-visible:ring-sky-400/70 disabled:pointer-events-none disabled:opacity-45 ${variantClass} ${className}`}
    >
      {state === 'loading' && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
      {state === 'success' && <Check className="h-3.5 w-3.5 text-emerald-300" />}
      {state === 'error' && <AlertCircle className="h-3.5 w-3.5 text-rose-300" />}
      {children}
    </motion.button>
  );
}
