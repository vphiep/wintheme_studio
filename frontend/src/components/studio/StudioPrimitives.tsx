import { useState, type ButtonHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { ChevronDown, SlidersHorizontal } from 'lucide-react';

/**
 * Monochrome application-level UI primitives for the WinTheme Studio desktop window.
 * Kept strictly isolated from the Dynamic Island runtime LiquidGlassMaterial engine.
 */

export function StudioPageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[var(--border-subtle)] pb-4">
      <div className="min-w-0">
        <h1 className="text-lg font-semibold tracking-tight text-[var(--text-primary)]">
          {title}
        </h1>
        {description && (
          <p className="mt-1 text-xs leading-relaxed text-[var(--text-secondary)]">
            {description}
          </p>
        )}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
    </div>
  );
}

export function StudioSection({
  title,
  description,
  right,
  children,
  className = '',
}: {
  title?: string;
  description?: string;
  right?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-1)] ${className}`}
    >
      {(title || right) && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <div className="min-w-0">
            {title && (
              <h2 className="text-[13px] font-medium text-[var(--text-primary)]">{title}</h2>
            )}
            {description && (
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{description}</p>
            )}
          </div>
          {right && <div className="flex shrink-0 items-center gap-2">{right}</div>}
        </div>
      )}
      <div className="p-4">{children}</div>
    </section>
  );
}

export function StudioRow({
  label,
  description,
  control,
}: {
  label: string;
  description?: string;
  control: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0 [&:not(:last-child)]:border-b [&:not(:last-child)]:border-[var(--border-subtle)]">
      <div className="min-w-0">
        <p className="text-xs font-medium text-[var(--text-primary)]">{label}</p>
        {description && (
          <p className="mt-0.5 text-[11px] leading-snug text-[var(--text-secondary)]">
            {description}
          </p>
        )}
      </div>
      <div className="shrink-0">{control}</div>
    </div>
  );
}

export function StudioToggle({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0 [&:not(:last-child)]:border-b [&:not(:last-child)]:border-[var(--border-subtle)]">
      <div className="min-w-0">
        <p className="text-xs font-medium text-[var(--text-primary)]">{label}</p>
        {description && (
          <p className="mt-0.5 text-[11px] leading-snug text-[var(--text-secondary)]">
            {description}
          </p>
        )}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors focus:outline-none disabled:cursor-not-allowed disabled:opacity-45 ${
          checked
            ? 'border-white bg-white'
            : 'border-[var(--border-default)] bg-[var(--surface-3)] hover:border-[#52525B]'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full transition-transform ${
            checked
              ? 'translate-x-[18px] bg-[#090909]'
              : 'translate-x-[2px] bg-[var(--text-secondary)]'
          }`}
        />
      </button>
    </div>
  );
}

export function StudioButton({
  variant = 'secondary',
  size = 'md',
  className = '',
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost';
  size?: 'sm' | 'md';
}) {
  const variantClasses =
    variant === 'primary'
      ? 'border border-white bg-white text-[#090909] hover:bg-[#E4E4E7]'
      : variant === 'ghost'
      ? 'border border-transparent bg-transparent text-[var(--text-secondary)] hover:bg-[var(--hover-bg)] hover:text-white'
      : 'border border-[var(--border-default)] bg-[var(--surface-2)] text-white hover:bg-[var(--hover-bg)]';

  const sizeClasses = size === 'sm' ? 'h-7 px-2.5 text-[11px]' : 'h-8 px-3.5 text-xs';

  return (
    <button
      type="button"
      className={`inline-flex items-center justify-center gap-1.5 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-45 ${variantClasses} ${sizeClasses} ${className}`}
      {...rest}
    >
      {children}
    </button>
  );
}

export function StudioSelect({
  className = '',
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select
      className={`h-8 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-2)] px-2.5 text-xs text-[var(--text-primary)] outline-none transition focus:border-white/50 disabled:cursor-not-allowed disabled:opacity-45 ${className}`}
      {...rest}
    >
      {children}
    </select>
  );
}

export function StudioSlider({
  label,
  valueLabel,
  value,
  min,
  max,
  step = 1,
  onChange,
  disabled = false,
}: {
  label: string;
  valueLabel?: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  onChange: (value: number) => void;
  disabled?: boolean;
}) {
  return (
    <label className={`block space-y-1.5 ${disabled ? 'opacity-45' : ''}`}>
      <div className="flex items-center justify-between gap-2 text-[11px]">
        <span className="text-[var(--text-secondary)]">{label}</span>
        <span className="font-tabular font-medium text-[var(--text-primary)]">
          {valueLabel ?? value}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer appearance-none rounded-full bg-[var(--surface-3)] accent-white disabled:cursor-not-allowed"
      />
    </label>
  );
}

export function StudioMetric({
  label,
  value,
  sublabel,
  onClick,
}: {
  label: string;
  value: string;
  sublabel?: string;
  onClick?: () => void;
}) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={`rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-1)] px-4 py-3 text-left transition ${
        onClick ? 'hover:border-[var(--border-default)] hover:bg-[var(--surface-2)]' : ''
      }`}
    >
      <p className="text-[11px] font-medium text-[var(--text-secondary)]">{label}</p>
      <p className="mt-1 font-tabular text-sm font-semibold text-[var(--text-primary)]">
        {value}
      </p>
      {sublabel && (
        <p className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">{sublabel}</p>
      )}
    </Tag>
  );
}

export function StudioBadge({
  label,
  active = false,
}: {
  label: string;
  active?: boolean;
}) {
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10.5px] font-medium ${
        active
          ? 'border-white/30 bg-white/10 text-white'
          : 'border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)]'
      }`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${
          active ? 'bg-white' : 'bg-[var(--text-muted)]'
        }`}
      />
      {label}
    </span>
  );
}

/**
 * Collapsible Advanced Settings container so primary pages stay concise for everyday users
 * while preserving every fine-grained control for creators.
 */
export function StudioAdvancedSection({
  title,
  description,
  badge,
  defaultOpen = false,
  children,
}: {
  title: string;
  description?: string;
  badge?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-1)]/75">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-[var(--surface-2)]/50"
      >
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)]">
            <SlidersHorizontal className="h-3.5 w-3.5" />
          </span>
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-[13px] font-medium text-[var(--text-primary)]">
                {title}
              </span>
              {badge && (
                <span className="rounded-full border border-[var(--border-subtle)] bg-[var(--app-bg)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)]">
                  {badge}
                </span>
              )}
            </div>
            {description && (
              <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{description}</p>
            )}
          </div>
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-[var(--text-secondary)] transition-transform duration-200 ${
            open ? 'rotate-180' : ''
          }`}
        />
      </button>
      {open && (
        <div className="space-y-5 border-t border-[var(--border-subtle)] p-4">
          {children}
        </div>
      )}
    </section>
  );
}
