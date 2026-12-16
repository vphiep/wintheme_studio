import { useState } from 'react';
import { Music2 } from 'lucide-react';
import { useI18n } from '../../localization';
import { PROVIDER_ACCENT, PROVIDER_NAME } from '../../media/musicLibraryHelpers';
import type { MusicProviderKind, TrackAvailability } from '../../types/musicLibrary';

/** Monochrome chip with a small brand dot — the Studio palette stays neutral. */
export function ProviderBadge({ provider, label }: { provider: MusicProviderKind; label?: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ backgroundColor: PROVIDER_ACCENT[provider] }}
        aria-hidden
      />
      {label ?? PROVIDER_NAME[provider]}
    </span>
  );
}

/** Remote artwork from an allowlisted provider CDN (enforced by the backend and the CSP). */
export function Artwork({
  url,
  size = 'md',
  rounded = 'rounded-lg',
}: {
  url?: string | null;
  size?: 'sm' | 'md' | 'lg' | 'fill';
  rounded?: string;
}) {
  const [failed, setFailed] = useState(false);
  const dims =
    size === 'sm'
      ? 'h-9 w-9'
      : size === 'md'
        ? 'h-12 w-12'
        : size === 'lg'
          ? 'h-24 w-24'
          : 'aspect-square w-full';
  return (
    <div
      className={`${dims} ${rounded} relative shrink-0 overflow-hidden border border-[var(--border-subtle)] bg-[var(--surface-2)]`}
    >
      {url && !failed ? (
        <img
          src={url}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
          <Music2 className={size === 'sm' ? 'h-3.5 w-3.5' : 'h-5 w-5'} />
        </div>
      )}
    </div>
  );
}

export function AvailabilityTag({ availability }: { availability: TrackAvailability }) {
  const { t } = useI18n();
  if (availability === 'available') return null;
  return (
    <span className="shrink-0 rounded border border-[var(--border-subtle)] bg-[var(--app-bg)] px-1.5 py-px text-[9.5px] font-medium text-[var(--text-muted)]">
      {t(`library:availability.${availability}`)}
    </span>
  );
}

/** `{{count}} tracks` with a singular variant (`<key>One`) when present. */
export function useCountLabel() {
  const { t } = useI18n();
  return (key: string, count: number, extra?: Record<string, string | number>) => {
    if (count === 1) {
      const one = t(`${key}One`, { count, ...extra });
      if (!one.endsWith('One')) return one;
    }
    return t(key, { count, ...extra });
  };
}
