import { ShieldAlert, ShieldCheck } from 'lucide-react';

interface SafetyBannerProps {
  title: string;
  description: string;
  variant?: 'info' | 'caution';
}

export function SafetyBanner({ title, description, variant = 'info' }: SafetyBannerProps) {
  const isCaution = variant === 'caution';
  return (
    <div
      className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-xs ${
        isCaution
          ? 'border-amber-500/25 bg-amber-500/5 text-amber-200/90'
          : 'border-cyanaccent-500/20 bg-cyanaccent-500/5 text-slate-300'
      }`}
    >
      {isCaution ? (
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
      ) : (
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-cyanaccent-400" />
      )}
      <div className="space-y-0.5">
        <p className="font-medium text-slate-100">{title}</p>
        <p className="leading-relaxed text-slate-400">{description}</p>
      </div>
    </div>
  );
}
