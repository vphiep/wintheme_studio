import type { MediaSessionInfo } from '../types/liquidGlass.ts';

export interface MediaSiteBrand {
  siteId: string;
  siteName: string;
  accentHex: string;
  badgeBgHex: string;
  faviconDataUrl?: string;
  /** High-DPI SVG logo data URL for built-in platforms, or extension-supplied favicon data URL. */
  logoDataUrl: string;
  isBuiltinBrand: boolean;
}

export interface EffectiveMediaArtwork {
  /** Primary image URL to display and pass into AmbientColorEngine. */
  primaryUrl?: string;
  /** True when `primaryUrl` is a website logo/favicon rather than a track cover or video poster. */
  isSiteLogo: boolean;
  /** Resolved website brand metadata (used both as fallback logo and as corner badge over posters). */
  siteBrand: MediaSiteBrand | null;
  /** Concise subtitle appending resolved website name when playing in a browser. */
  siteDisplayName?: string;
}

function encodeSvgDataUrl(svg: string): string {
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg.trim())}`;
}

interface BuiltinSiteSpec {
  siteName: string;
  accentHex: string;
  badgeBgHex: string;
  logoDataUrl: string;
}

const BUILTIN_SITES: Record<string, BuiltinSiteSpec> = {
  netflix: {
    siteName: 'Netflix',
    accentHex: '#E50914',
    badgeBgHex: '#141414',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <defs>
          <linearGradient id="nfBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#1d090a"/>
            <stop offset="100%" stop-color="#0b0b0d"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#nfBg)"/>
        <path d="M19 50V14h8.2v36H19z" fill="#b20710"/>
        <path d="M36.8 50V14H45v36h-8.2z" fill="#b20710"/>
        <path d="M19 14l17.8 36H45L27.2 14H19z" fill="#e50914"/>
      </svg>
    `),
  },
  youtube: {
    siteName: 'YouTube',
    accentHex: '#FF0033',
    badgeBgHex: '#FF0000',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#18181b"/>
        <rect x="10" y="17" width="44" height="30" rx="8" fill="#ff0033"/>
        <path d="M27.5 24.5l14 7.5-14 7.5v-15z" fill="#ffffff"/>
      </svg>
    `),
  },
  youtube_music: {
    siteName: 'YouTube Music',
    accentHex: '#FF0033',
    badgeBgHex: '#FF0000',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#141416"/>
        <circle cx="32" cy="32" r="20" fill="#ff0033"/>
        <circle cx="32" cy="32" r="12.5" fill="none" stroke="#ffffff" stroke-width="2.2" opacity="0.9"/>
        <path d="M28.5 26.2L39.5 32l-11 5.8V26.2z" fill="#ffffff"/>
      </svg>
    `),
  },
  twitch: {
    siteName: 'Twitch',
    accentHex: '#9146FF',
    badgeBgHex: '#9146FF',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#1b122b"/>
        <path d="M18 14l-4 7v25h10v6h6l6-6h8l10-10V14H18zm32 19l-6 6h-10l-6 6v-6h-8V18h30v15z" fill="#9146ff"/>
        <rect x="28" y="23" width="4" height="10" rx="1" fill="#ffffff"/>
        <rect x="38" y="23" width="4" height="10" rx="1" fill="#ffffff"/>
      </svg>
    `),
  },
  disney_plus: {
    siteName: 'Disney+',
    accentHex: '#1A5CFF',
    badgeBgHex: '#0A1A4A',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <defs>
          <linearGradient id="dpBg" x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stop-color="#0b1f5e"/>
            <stop offset="100%" stop-color="#050b24"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#dpBg)"/>
        <path d="M14 34c7-11 26-14 36-4" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
        <path d="M20 44V26h7.5c6 0 9.5 3.6 9.5 9s-3.5 9-9.5 9H20zm5-4.4h2.5c3.2 0 4.8-1.8 4.8-4.6s-1.6-4.6-4.8-4.6H25v9.2z" fill="#ffffff"/>
        <path d="M44 30v12M38 36h12" stroke="#7dd3fc" stroke-width="3.2" stroke-linecap="round"/>
      </svg>
    `),
  },
  prime_video: {
    siteName: 'Prime Video',
    accentHex: '#00A8E1',
    badgeBgHex: '#0F172A',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#0d1624"/>
        <circle cx="32" cy="29" r="15" fill="#00a8e1"/>
        <path d="M27.5 23.2l11 5.8-11 5.8V23.2z" fill="#ffffff"/>
        <path d="M19 46c8 4.5 18 4.5 26 0" fill="none" stroke="#38bdf8" stroke-width="3" stroke-linecap="round"/>
      </svg>
    `),
  },
  spotify: {
    siteName: 'Spotify',
    accentHex: '#1DB954',
    badgeBgHex: '#121212',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#101a14"/>
        <circle cx="32" cy="32" r="19" fill="#1db954"/>
        <path d="M21 26.5c7.5-2.2 16-1.9 22.5 1.3" fill="none" stroke="#0c150f" stroke-width="3.3" stroke-linecap="round"/>
        <path d="M22.5 33c6-1.7 13-1.4 18.2 1.1" fill="none" stroke="#0c150f" stroke-width="2.9" stroke-linecap="round"/>
        <path d="M24 39c4.6-1.2 10-1 14 0.9" fill="none" stroke="#0c150f" stroke-width="2.5" stroke-linecap="round"/>
      </svg>
    `),
  },
  soundcloud: {
    siteName: 'SoundCloud',
    accentHex: '#FF5500',
    badgeBgHex: '#1B110B',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#1d110a"/>
        <path d="M16 39a5 5 0 0 1 2-9.6 7.5 7.5 0 0 1 14-3.4 9.5 9.5 0 0 1 16.5 4A6 6 0 0 1 47 42H19a5 5 0 0 1-3-3z" fill="#ff5500"/>
      </svg>
    `),
  },
  apple_music: {
    siteName: 'Apple Music',
    accentHex: '#FA243C',
    badgeBgHex: '#230A10',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <defs>
          <linearGradient id="amBg" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#fc3c44"/>
            <stop offset="100%" stop-color="#fa243c"/>
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="14" fill="url(#amBg)"/>
        <path d="M40 18l-15 3.6v18.9a5.2 5.2 0 1 1-3-4.7V20l21-5v21.8a5.2 5.2 0 1 1-3-4.7V18z" fill="#ffffff"/>
      </svg>
    `),
  },
  kick: {
    siteName: 'Kick',
    accentHex: '#53FC18',
    badgeBgHex: '#0B1408',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#0b1209"/>
        <path d="M18 14h10v11h6v-6h6v-5h8v12h-6v6h6v12h-8v-5h-6v-6h-6v11H18V14z" fill="#53fc18"/>
      </svg>
    `),
  },
  bilibili: {
    siteName: 'Bilibili',
    accentHex: '#00A1D6',
    badgeBgHex: '#0A1C24',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#0c1b22"/>
        <path d="M22 14l6 6M42 14l-6 6" stroke="#00a1d6" stroke-width="3" stroke-linecap="round"/>
        <rect x="13" y="20" width="38" height="27" rx="7" fill="none" stroke="#00a1d6" stroke-width="3.2"/>
        <path d="M23 31v5M41 31v5" stroke="#38bdf8" stroke-width="3.5" stroke-linecap="round"/>
      </svg>
    `),
  },
  vimeo: {
    siteName: 'Vimeo',
    accentHex: '#1AB7EA',
    badgeBgHex: '#0A1B24',
    logoDataUrl: encodeSvgDataUrl(`
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
        <rect width="64" height="64" rx="14" fill="#0c1b24"/>
        <path d="M48 21c-.2 5-3.7 11.9-10.6 20.6-4.2 5.4-7.8 8.1-10.7 8.1-2 0-3.7-1.9-5.1-5.7l-2.8-10.3c-1-3.8-2.2-5.7-3.4-5.7-.3 0-1.2.5-2.7 1.6L11 27.4c1.7-1.5 3.4-3 5-4.5 2.2-1.9 3.9-2.9 5-3 2.6-.3 4.3 1.5 4.9 5.4.7 4.2 1.2 6.8 1.5 7.8.8 3.7 1.7 5.6 2.7 5.6.8 0 1.9-1.2 3.4-3.7 1.5-2.4 2.3-4.3 2.4-5.6.2-2.1-.6-3.2-2.4-3.2-.9 0-1.8.2-2.7.6 1.8-5.9 5.3-8.8 10.3-8.6 3.7.1 5.5 2.5 5.4 7.2z" fill="#1ab7ea"/>
      </svg>
    `),
  },
};

function sanitizeImageDataUrl(raw: string | null | undefined): string | undefined {
  if (!raw) return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 140_000) return undefined;
  const lower = trimmed.toLowerCase();
  const allowed = [
    'data:image/png;base64,',
    'data:image/jpeg;base64,',
    'data:image/jpg;base64,',
    'data:image/webp;base64,',
    'data:image/x-icon;base64,',
    'data:image/vnd.microsoft.icon;base64,',
    'data:image/gif;base64,',
    'data:image/svg+xml;base64,',
    'data:image/svg+xml;utf8,',
  ];
  return allowed.some((prefix) => lower.startsWith(prefix)) ? trimmed : undefined;
}

function titlesRoughlyAgree(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = (a ?? '').trim().toLowerCase();
  const y = (b ?? '').trim().toLowerCase();
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

function inferSiteIdFromBrowserContext(
  media: Partial<MediaSessionInfo>
): { siteId: string; siteName?: string; favicon?: string } | null {
  const ctx = media.browser_context;
  if (!ctx) return null;

  const mediaTitle = (media.title ?? '').trim();
  if (mediaTitle) {
    const matchesTitle =
      titlesRoughlyAgree(ctx.title, mediaTitle) ||
      (Boolean(ctx.site_name?.trim()) && titlesRoughlyAgree(ctx.site_name, mediaTitle));
    if (!matchesTitle) return null;
  }

  let host = (ctx.host || '').trim().toLowerCase();
  if (!host && ctx.page_url) {
    try {
      host = new URL(ctx.page_url).hostname.toLowerCase();
    } catch {
      host = '';
    }
  }
  if (!host) return null;

  const isHost = (d: string) => host === d || host.endsWith(`.${d}`);
  const favicon = sanitizeImageDataUrl(ctx.favicon_data_url);
  if (isHost('netflix.com')) return { siteId: 'netflix', siteName: 'Netflix', favicon };
  if (isHost('music.youtube.com')) return { siteId: 'youtube_music', siteName: 'YouTube Music', favicon };
  if (isHost('youtube.com') || host === 'youtu.be') return { siteId: 'youtube', siteName: 'YouTube', favicon };
  if (isHost('twitch.tv')) return { siteId: 'twitch', siteName: 'Twitch', favicon };
  if (isHost('disneyplus.com')) return { siteId: 'disney_plus', siteName: 'Disney+', favicon };
  if (isHost('primevideo.com')) return { siteId: 'prime_video', siteName: 'Prime Video', favicon };
  if (isHost('open.spotify.com') || isHost('spotify.com')) return { siteId: 'spotify', siteName: 'Spotify', favicon };
  if (isHost('soundcloud.com')) return { siteId: 'soundcloud', siteName: 'SoundCloud', favicon };
  if (isHost('music.apple.com')) return { siteId: 'apple_music', siteName: 'Apple Music', favicon };
  if (isHost('kick.com')) return { siteId: 'kick', siteName: 'Kick', favicon };
  if (isHost('bilibili.com')) return { siteId: 'bilibili', siteName: 'Bilibili', favicon };
  if (isHost('vimeo.com')) return { siteId: 'vimeo', siteName: 'Vimeo', favicon };

  const clean = host.replace(/^(www|m|watch)\./, '');
  const root = clean.split('.')[0] || clean;
  const fallbackName = ctx.site_name?.trim() || (root ? root.charAt(0).toUpperCase() + root.slice(1) : host);
  return { siteId: `site:${clean}`, siteName: fallbackName, favicon };
}

function isBrowserSession(media: Partial<MediaSessionInfo>): boolean {
  const sig = `${media.source_app_id ?? ''} ${media.source_app_name ?? ''}`.toLowerCase();
  return (
    sig.includes('brave') ||
    sig.includes('chrome') ||
    sig.includes('msedge') ||
    sig.includes('edge') ||
    sig.includes('firefox') ||
    sig.includes('opera') ||
    sig.includes('vivaldi') ||
    sig.includes('arc')
  );
}

/**
 * Resolves brand logo, favicon, and accent for browser media sessions.
 * Prefers built-in crisp SVG logos for major streaming sites (Netflix, YouTube, Twitch, ...),
 * and extension-provided favicons for any arbitrary website.
 */
export function resolveMediaSiteBrand(
  media: Partial<MediaSessionInfo> | null | undefined
): MediaSiteBrand | null {
  if (!media) return null;

  let siteId = media.site_id?.trim() || '';
  let siteName = media.site_name?.trim() || '';
  let faviconDataUrl = sanitizeImageDataUrl(media.site_icon_data_url);

  if (!siteId) {
    const inferred = inferSiteIdFromBrowserContext(media);
    if (inferred) {
      siteId = inferred.siteId;
      siteName = siteName || inferred.siteName || '';
      faviconDataUrl = faviconDataUrl || inferred.favicon;
    }
  }

  if (!siteId && isBrowserSession(media)) {
    const titleNorm = (media.title || '').trim().toLowerCase();
    if (titleNorm === 'netflix') siteId = 'netflix';
    else if (titleNorm === 'youtube music') siteId = 'youtube_music';
    else if (titleNorm === 'youtube') siteId = 'youtube';
    else if (titleNorm === 'disney+' || titleNorm === 'disney plus') siteId = 'disney_plus';
    else if (titleNorm === 'prime video' || titleNorm === 'amazon prime video') siteId = 'prime_video';
    else if (titleNorm === 'twitch') siteId = 'twitch';
  }

  if (!siteId) return null;

  const builtin = BUILTIN_SITES[siteId];
  if (builtin) {
    return {
      siteId,
      siteName: siteName || builtin.siteName,
      accentHex: builtin.accentHex,
      badgeBgHex: builtin.badgeBgHex,
      faviconDataUrl,
      logoDataUrl: builtin.logoDataUrl,
      isBuiltinBrand: true,
    };
  }

  if (!faviconDataUrl) return null;

  return {
    siteId,
    siteName: siteName || siteId.replace(/^site:/, ''),
    accentHex: '#38BDF8',
    badgeBgHex: '#18181B',
    faviconDataUrl,
    logoDataUrl: faviconDataUrl,
    isBuiltinBrand: false,
  };
}

/**
 * Resolves the effective primary artwork + optional website corner badge.
 * Never exposes a browser-synthesized fallback icon (e.g. Brave's lion logo on Netflix)
 * when a website brand logo or favicon is known.
 */
export function resolveEffectiveMediaArtwork(
  media: Partial<MediaSessionInfo> | null | undefined
): EffectiveMediaArtwork {
  if (!media || !media.has_session) {
    return { isSiteLogo: false, siteBrand: null };
  }

  const siteBrand = resolveMediaSiteBrand(media);
  const rawArt = media.artwork_data_url?.trim() || undefined;
  const fallbackFlagged = Boolean(media.artwork_is_browser_fallback);

  if (rawArt && !fallbackFlagged) {
    return {
      primaryUrl: rawArt,
      isSiteLogo: false,
      siteBrand,
      siteDisplayName: siteBrand?.siteName,
    };
  }

  if (siteBrand) {
    return {
      primaryUrl: siteBrand.logoDataUrl,
      isSiteLogo: true,
      siteBrand,
      siteDisplayName: siteBrand.siteName,
    };
  }

  return {
    primaryUrl: fallbackFlagged ? undefined : rawArt,
    isSiteLogo: false,
    siteBrand: null,
  };
}
