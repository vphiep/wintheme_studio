import type { BrowserMediaContext, MediaSessionInfo } from '../types/liquidGlass.ts';

export type MediaContentType = 'music' | 'video' | 'livestream' | 'unknown';

export interface MediaClassification {
  type: MediaContentType;
  confidence: number;
  reason: string[];
  source: 'smtc' | 'browser' | 'hybrid';
  isManualOverride?: boolean;
}

// Centralized app/host signature registries (kept strictly outside UI components).
const KNOWN_MUSIC_APP_SIGNATURES = [
  'spotify',
  'applemusic',
  'itunes',
  'tidal',
  'foobar2000',
  'musicbee',
  'aimp',
  'winamp',
  'deezer',
  'amazonmusic',
  'soundcloud',
  'youtubemusic',
  'zunemusic',
];

const KNOWN_VIDEO_APP_SIGNATURES = [
  'zunevideo',
  'potplayer',
  'mpc-hc',
  'mpc-be',
  'mpv',
  'netflix',
  'primevideo',
  'disneyplus',
  'kodi',
  'plex',
  'gomplayer',
  'kmplayer',
];

const KNOWN_BROWSER_APP_SIGNATURES = [
  'chrome',
  'msedge',
  'edge',
  'firefox',
  'brave',
  'opera',
  'vivaldi',
  'arc',
];

const MUSIC_HOSTS = [
  'music.youtube.com',
  'open.spotify.com',
  'music.apple.com',
  'soundcloud.com',
  'listen.tidal.com',
  'deezer.com',
  'bandcamp.com',
];

const VIDEO_HOSTS = [
  'youtube.com',
  'youtu.be',
  'netflix.com',
  'vimeo.com',
  'bilibili.com',
  'primevideo.com',
  'disneyplus.com',
];

const LIVESTREAM_HOSTS = [
  'twitch.tv',
  'kick.com',
  'chzzk.naver.com',
  'afreecatv.com',
  'live.bilibili.com',
];

function includesAny(haystack: string, needles: string[]): boolean {
  const lower = haystack.toLowerCase();
  return needles.some((n) => lower.includes(n));
}

function hostMatches(host: string, list: string[]): boolean {
  const lower = host.toLowerCase().trim();
  if (!lower) return false;
  return list.some((entry) => lower === entry || lower.endsWith(`.${entry}`));
}

function isBrowserContextValid(
  browser: BrowserMediaContext | null | undefined,
  media: MediaSessionInfo
): browser is BrowserMediaContext {
  if (!browser) return false;
  const appId = `${media.source_app_id ?? ''} ${media.source_app_name ?? ''}`;
  // When active session is an explicit dedicated non-browser native app (e.g. Spotify Desktop), ignore unrelated browser telemetry.
  if (
    appId.trim().length > 0 &&
    !includesAny(appId, KNOWN_BROWSER_APP_SIGNATURES) &&
    (includesAny(appId, KNOWN_MUSIC_APP_SIGNATURES) ||
      includesAny(appId, KNOWN_VIDEO_APP_SIGNATURES))
  ) {
    return false;
  }
  return Boolean(browser.host || browser.adapter_hint || browser.has_video_element);
}

/**
 * Pure weighted-evidence MediaTypeClassifier consuming Windows SMTC + optional Browser extension telemetry.
 * Never assumes browser names alone imply music/video, and never infers livestream solely from missing/Infinity duration.
 */
export function classifyMediaSession(
  media: MediaSessionInfo,
  manualOverride?: MediaContentType
): MediaClassification {
  if (!media.has_session) {
    return {
      type: 'unknown',
      confidence: 0,
      reason: ['No active media session'],
      source: 'smtc',
    };
  }

  if (manualOverride) {
    return {
      type: manualOverride,
      confidence: 1.0,
      reason: ['Manual user classification override'],
      source: media.browser_context ? 'hybrid' : 'smtc',
      isManualOverride: true,
    };
  }

  const browser = isBrowserContextValid(media.browser_context, media)
    ? media.browser_context
    : null;
  const source: MediaClassification['source'] = browser
    ? media.source_app_id || media.title
      ? 'hybrid'
      : 'browser'
    : 'smtc';

  const scores: Record<'music' | 'video' | 'livestream', number> = {
    music: 0,
    video: 0,
    livestream: 0,
  };
  const reasons: Record<'music' | 'video' | 'livestream', string[]> = {
    music: [],
    video: [],
    livestream: [],
  };

  const appSig = `${media.source_app_id ?? ''} ${media.source_app_name ?? ''}`;
  const isBrowserApp = includesAny(appSig, KNOWN_BROWSER_APP_SIGNATURES);
  const title = (media.title ?? '').trim();
  const artist = (media.artist ?? '').trim();
  const album = (media.album ?? '').trim();
  const duration = Math.max(0, media.duration_precise_seconds ?? media.duration_seconds ?? 0);
  const canSeek = Boolean(media.can_seek) || (duration > 0 && (media.max_seek_seconds ?? duration) > 0);

  // --- 1. SMTC Signals (weighted) ---
  if (includesAny(appSig, KNOWN_MUSIC_APP_SIGNATURES)) {
    scores.music += 0.62;
    reasons.music.push(`Known music app (${media.source_app_name || media.source_app_id})`);
  }

  if (includesAny(appSig, KNOWN_VIDEO_APP_SIGNATURES)) {
    scores.video += 0.56;
    reasons.video.push(`Known video player (${media.source_app_name || media.source_app_id})`);
  }

  if (media.playback_type_hint === 'music') {
    scores.music += 0.44;
    reasons.music.push('SMTC PlaybackType reports music');
  } else if (media.playback_type_hint === 'video') {
    scores.video += 0.48;
    reasons.video.push('SMTC PlaybackType reports video');
  }

  const resolvedSiteId = (media.site_id ?? '').toLowerCase();
  if (
    resolvedSiteId === 'youtube_music' ||
    resolvedSiteId === 'spotify' ||
    resolvedSiteId === 'soundcloud' ||
    resolvedSiteId === 'apple_music'
  ) {
    scores.music += 0.56;
    reasons.music.push(`Resolved music website (${media.site_name || resolvedSiteId})`);
  } else if (
    resolvedSiteId === 'netflix' ||
    resolvedSiteId === 'disney_plus' ||
    resolvedSiteId === 'prime_video'
  ) {
    scores.video += 0.58;
    reasons.video.push(`Resolved streaming video website (${media.site_name || resolvedSiteId})`);
  } else if (
    resolvedSiteId === 'youtube' ||
    resolvedSiteId === 'vimeo' ||
    resolvedSiteId === 'bilibili'
  ) {
    scores.video += 0.36;
    reasons.video.push(`Resolved video website (${media.site_name || resolvedSiteId})`);
  }

  if (artist.length > 0 && album.length > 0 && album.toLowerCase() !== 'standby') {
    // Artist + Album is a strong music metadata signal when not paired with large video dimensions.
    scores.music += 0.36;
    reasons.music.push('Track provides both artist and album metadata');
  } else if (artist.length > 0 && !isBrowserApp && !browser?.has_video_element) {
    scores.music += 0.16;
    reasons.music.push('Artist metadata present');
  }

  if (
    media.playback_type_hint === 'video' &&
    duration > 0 &&
    Number.isFinite(duration) &&
    canSeek
  ) {
    scores.video += 0.14;
    reasons.video.push('Finite seekable SMTC video timeline');
  }

  const hasMusicBrowserHost = Boolean(browser?.host && hostMatches(browser.host, MUSIC_HOSTS));
  if (
    duration >= 30 &&
    duration <= 1200 &&
    canSeek &&
    !browser?.has_video_element &&
    media.playback_type_hint !== 'video' &&
    (!isBrowserApp || album.length > 0 || hasMusicBrowserHost)
  ) {
    scores.music += 0.14;
    reasons.music.push('Finite song-length seekable duration');
  }

  // Note: A browser app name alone intentionally contributes ZERO classification score.

  // --- 2. Browser Media Session & HTMLMediaElement Signals ---
  if (browser) {
    const host = browser.host ?? '';
    const adapter = (browser.adapter_hint ?? '').toLowerCase();
    const hasVideoDim = browser.has_video_element && browser.video_width >= 160 && browser.video_height >= 90;
    const finiteBrowserDur =
      typeof browser.duration_seconds === 'number' &&
      Number.isFinite(browser.duration_seconds) &&
      browser.duration_seconds > 0 &&
      !browser.duration_is_infinite;
    const seekableSpan =
      typeof browser.seekable_end === 'number' &&
      typeof browser.seekable_start === 'number'
        ? Math.max(0, browser.seekable_end - browser.seekable_start)
        : 0;

    if (hostMatches(host, MUSIC_HOSTS) || adapter.includes('music')) {
      scores.music += 0.58;
      reasons.music.push(`Music service host/adapter (${host || adapter})`);
    }

    // Explicit livestream indicators from supported browser adapters (never inferred from duration alone).
    if (browser.is_live_explicit) {
      scores.livestream += 0.72;
      reasons.livestream.push('Explicit LIVE badge/status reported by web player adapter');
    }

    if (hostMatches(host, LIVESTREAM_HOSTS)) {
      if (browser.is_live_explicit || !finiteBrowserDur) {
        scores.livestream += 0.36;
        reasons.livestream.push(`Livestream platform (${host}) without VOD duration`);
      } else {
        // VOD replay on Twitch/Kick has a normal finite duration -> video, not livestream!
        scores.video += 0.45;
        reasons.video.push(`Finite VOD playback on ${host}`);
      }
    }

    if (hasVideoDim && !browser.is_live_explicit) {
      scores.video += 0.46;
      reasons.video.push(`Active HTML <video> element (${browser.video_width}×${browser.video_height})`);
    } else if (hasVideoDim && browser.is_live_explicit) {
      // Live video element still carries visual stream dimensions; boost livestream certainty without misclassifying as VOD.
      scores.livestream += 0.20;
      reasons.livestream.push('Active video stream accompanied by live player indicator');
    }

    if (finiteBrowserDur && seekableSpan > 0 && hasVideoDim && !hostMatches(host, MUSIC_HOSTS)) {
      scores.video += 0.24;
      reasons.video.push('Finite seekable browser video timeline');
    }

    if (hostMatches(host, VIDEO_HOSTS) && !hostMatches(host, MUSIC_HOSTS) && !browser.is_live_explicit) {
      scores.video += 0.28;
      reasons.video.push(`Video platform host (${host})`);
    }
  }

  // --- 3. Strict Negative & Ambiguity Guards ---
  // Explicit broadcast live prefix/suffix in SMTC ONLY accepted alongside non-music/missing duration (avoid matching songs like "Live Forever").
  const strictLiveTag = /(^\s*\[live\]\s*|\b🔴\s*live\b)/i.test(title);
  if (strictLiveTag && scores.music < 0.4) {
    scores.livestream += 0.56;
    reasons.livestream.push('Explicit broadcast [LIVE] tag without music album signals');
  }

  const ranked = (['music', 'video', 'livestream'] as const)
    .map((type) => ({ type, score: Math.min(1, scores[type]) }))
    .sort((a, b) => b.score - a.score);

  const best = ranked[0];
  const second = ranked[1];
  const CONFIDENCE_THRESHOLD = 0.55;
  const AMBIGUITY_MARGIN = 0.12;

  if (best.score < CONFIDENCE_THRESHOLD || best.score - second.score < AMBIGUITY_MARGIN) {
    const collectedReasons = [
      ...reasons[best.type],
      'Insufficient or ambiguous evidence; defaulting safely to unknown',
    ];
    return {
      type: 'unknown',
      confidence: Number(best.score.toFixed(2)),
      reason: collectedReasons,
      source,
    };
  }

  return {
    type: best.type,
    confidence: Number(best.score.toFixed(2)),
    reason: reasons[best.type],
    source,
  };
}
