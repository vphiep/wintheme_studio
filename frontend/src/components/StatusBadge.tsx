interface StatusBadgeProps {
  tone: 'native' | 'third-party' | 'warning' | 'active';
  label: string;
}

const TONE_CLASSES: Record<StatusBadgeProps['tone'], string> = {
  native: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300',
  'third-party': 'border-amber-500/30 bg-amber-500/10 text-amber-300',
  warning: 'border-rose-500/30 bg-rose-500/10 text-rose-300',
  active: 'border-cyanaccent-500/40 bg-cyanaccent-500/15 text-cyanaccent-400',
};

export function StatusBadge({ tone, label }: StatusBadgeProps) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] font-medium tracking-wide ${TONE_CLASSES[tone]}`}
    >
      {label}
    </span>
  );
}
