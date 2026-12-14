import { Disc3, Film } from 'lucide-react';
import { resolveEffectiveMediaArtwork } from '../../media/mediaSiteBranding';
import type { MediaSessionInfo } from '../../types/liquidGlass';

interface MediaArtworkThumbProps {
  media: Partial<MediaSessionInfo>;
  alt: string;
  className?: string;
  fallbackKind?: 'disc' | 'film';
  tintHex?: string;
  /** Size of the bottom-right website badge when a real video/album poster is rendered. */
  badgeSize?: 'sm' | 'md';
  showSiteBadge?: boolean;
}

/**
 * Shared artwork renderer across Dynamic Island surfaces:
 * - Shows real track/video poster when present + a small website logo badge at the corner.
 * - Automatically swaps browser fallback icons (e.g. Brave icon on Netflix) for the crisp
 *   website brand logo or extension-provided favicon.
 */
export function MediaArtworkThumb({
  media,
  alt,
  className = 'h-full w-full',
  fallbackKind = 'disc',
  tintHex = '#38BDF8',
  badgeSize = 'sm',
  showSiteBadge = true,
}: MediaArtworkThumbProps) {
  const resolved = resolveEffectiveMediaArtwork(media);

  const badgePx = badgeSize === 'md' ? 'h-4 w-4 rounded-[5px]' : 'h-3.5 w-3.5 rounded-[4px]';

  return (
    <div className="relative h-full w-full overflow-hidden">
      {resolved.primaryUrl ? (
        <img
          src={resolved.primaryUrl}
          alt={alt}
          className={`${className} object-cover`}
          draggable={false}
        />
      ) : (
        <div
          className={`${className} flex items-center justify-center`}
          style={{
            background: `linear-gradient(145deg, ${tintHex}52, rgba(255,255,255,0.10))`,
          }}
        >
          {fallbackKind === 'film' ? (
            <Film className="h-4 w-4 text-white/80" />
          ) : (
            <Disc3 className="h-5 w-5 opacity-85" />
          )}
        </div>
      )}

      {showSiteBadge && !resolved.isSiteLogo && resolved.siteBrand && (
        <span
          title={resolved.siteBrand.siteName}
          className={`pointer-events-none absolute bottom-0.5 right-0.5 overflow-hidden shadow-sm ring-1 ring-black/60 ${badgePx}`}
          style={{ backgroundColor: resolved.siteBrand.badgeBgHex }}
        >
          <img
            src={resolved.siteBrand.logoDataUrl}
            alt={resolved.siteBrand.siteName}
            className="h-full w-full object-cover"
            draggable={false}
          />
        </span>
      )}
    </div>
  );
}
