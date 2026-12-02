import { motion, useReducedMotion } from 'framer-motion';
import { getSpringTransition } from '../animations/motionPresets';

interface GlassToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  accentHex?: string;
}

export function GlassToggle({
  checked,
  onChange,
  label,
  description,
  accentHex = '#0A84FF',
}: GlassToggleProps) {
  const reducedMotion = Boolean(useReducedMotion());

  return (
    <div
      onClick={() => onChange(!checked)}
      role="switch"
      aria-checked={checked}
      tabIndex={0}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onChange(!checked);
        }
      }}
      className="flex cursor-pointer select-none items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 transition hover:border-white/20 hover:bg-white/[0.07]"
    >
      <div>
        <p className="text-xs font-medium text-slate-100">{label}</p>
        {description && <p className="mt-0.5 text-[11px] text-slate-400">{description}</p>}
      </div>

      <div
        className="relative flex h-6 w-11 shrink-0 items-center rounded-full border border-white/15 p-0.5 transition-colors"
        style={{ backgroundColor: checked ? accentHex : 'rgba(255,255,255,0.1)' }}
      >
        <motion.span
          layout
          transition={getSpringTransition('snappy', reducedMotion)}
          className="h-4.5 w-4.5 rounded-full bg-white shadow-md"
          style={{
            width: 18,
            height: 18,
            marginLeft: checked ? 'auto' : 0,
          }}
        />
      </div>
    </div>
  );
}
