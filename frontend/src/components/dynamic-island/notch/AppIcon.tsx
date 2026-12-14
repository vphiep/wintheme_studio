import { useEffect, useState, type ReactNode } from 'react';
import { resolveAppIconViewModel, sanitizeAppIconUri } from './appIconDisplay';

interface AppIconProps {
  name: string;
  iconUri?: string | null;
  size: number;
  fallback: ReactNode;
  className?: string;
}

/**
 * Renders a native extracted Windows PNG icon via the isolated `appicon` protocol,
 * gracefully falling back to the provided Lucide icon if missing or unreadable.
 */
export function AppIcon({ name, iconUri, size, fallback, className = '' }: AppIconProps) {
  const normalized = sanitizeAppIconUri(iconUri);
  const [loadedUri, setLoadedUri] = useState<string | null>(null);
  const [failedUri, setFailedUri] = useState<string | null>(null);

  useEffect(() => {
    if (!normalized) {
      setLoadedUri(null);
      setFailedUri(null);
    }
  }, [normalized]);

  const { safeUri, showImage, isLoaded } = resolveAppIconViewModel(
    iconUri,
    loadedUri,
    failedUri,
  );

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden ${className}`}
      style={{ width: size, height: size }}
    >
      <span
        className={`inline-flex items-center justify-center transition-opacity duration-150 ${
          isLoaded ? 'opacity-0' : 'opacity-100'
        }`}
        aria-hidden={isLoaded}
      >
        {fallback}
      </span>
      {showImage && safeUri && (
        <img
          src={safeUri}
          alt={name}
          width={size}
          height={size}
          loading="lazy"
          decoding="async"
          draggable={false}
          onLoad={() => setLoadedUri(safeUri)}
          onError={() => setFailedUri(safeUri)}
          className={`absolute inset-0 h-full w-full select-none object-contain transition-opacity duration-150 ${
            isLoaded ? 'opacity-100' : 'opacity-0'
          }`}
        />
      )}
    </span>
  );
}
