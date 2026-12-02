import { motion } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { TYPOGRAPHY_TOKENS } from '../../design-system/typography';

interface SpringToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  accentHex?: string;
}

export function SpringToggle({
  checked,
  onChange,
  label,
  description,
  accentHex = '#0A84FF',
}: SpringToggleProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);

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
      className="flex cursor-pointer select-none items-center justify-between gap-4 rounded-2xl border border-white/10 bg-white/[0.04] px-4 py-3 transition-colors hover:border-white/20 hover:bg-white/[0.07]"
    >
      <div>
        <p style={TYPOGRAPHY_TOKENS['body-medium']} className="text-slate-100">
          {label}
        </p>
        {description && (
          <p style={TYPOGRAPHY_TOKENS['body-small']} className="mt-0.5 text-slate-400">
            {description}
          </p>
        )}
      </div>

      <div
        className="relative flex h-6 w-11 shrink-0 items-center rounded-full border border-white/15 p-0.5 transition-colors"
        style={{ backgroundColor: checked ? accentHex : 'rgba(255,255,255,0.12)' }}
      >
        <motion.span
          animate={{ x: checked ? 20 : 0 }}
          transition={spring}
          className="h-[18px] w-[18px] rounded-full bg-white shadow-md"
          style={{ willChange: 'transform' }}
        />
      </div>
    </div>
  );
}
