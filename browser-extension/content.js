/**
 * Reads accessible MediaSession & HTMLMediaElement properties for WinTheme Studio.
 * Never bypasses DRM, EME, or cross-origin restrictions.
 */
(() => {
  const HOST = location.hostname.toLowerCase();
  let lastSentJson = '';

  function detectAdapterHint(videoEl) {
    if (HOST.includes('music.youtube.com')) return 'youtube-music';
    if (HOST.includes('youtube.com') || HOST === 'youtu.be') {
      const liveBtn = document.querySelector('.ytp-live-badge');
      const isLiveVisible =
        liveBtn &&
        window.getComputedStyle(liveBtn).display !== 'none' &&
        liveBtn.getAttribute('disabled') !== null;
      return isLiveVisible ? 'youtube-live' : 'youtube-watch';
    }
    if (HOST.includes('netflix.com')) return 'netflix';
    if (HOST.includes('disneyplus.com')) return 'disney-plus';
    if (HOST.includes('primevideo.com')) return 'prime-video';
    if (HOST.includes('bilibili.com')) return 'bilibili';
    if (HOST.includes('vimeo.com')) return 'vimeo';
    if (HOST.includes('twitch.tv')) {
      const twitchLive =
        document.querySelector('[data-a-target="player-overlay-live-badge"]') ||
        document.querySelector('.tw-channel-status-text-indicator');
      return twitchLive ? 'twitch-live' : 'twitch';
    }
    if (HOST.includes('open.spotify.com')) return 'spotify-web';
    if (HOST.includes('music.apple.com')) return 'apple-music-web';
    if (HOST.includes('kick.com')) return 'kick';
    return videoEl ? 'generic-video' : 'generic-audio';
  }

  function detectSiteName(adapterHint) {
    switch (adapterHint) {
      case 'netflix':
        return 'Netflix';
      case 'youtube-music':
        return 'YouTube Music';
      case 'youtube-watch':
      case 'youtube-live':
        return 'YouTube';
      case 'twitch':
      case 'twitch-live':
        return 'Twitch';
      case 'spotify-web':
        return 'Spotify';
      case 'apple-music-web':
        return 'Apple Music';
      case 'kick':
        return 'Kick';
      case 'disney-plus':
        return 'Disney+';
      case 'prime-video':
        return 'Prime Video';
      case 'bilibili':
        return 'Bilibili';
      case 'vimeo':
        return 'Vimeo';
      default: {
        const clean = HOST.replace(/^(www|m|watch)\./, '');
        const brand = clean.split('.')[0] || '';
        return brand ? brand.charAt(0).toUpperCase() + brand.slice(1) : '';
      }
    }
  }

  function detectFaviconUrl() {
    let bestUrl = '';
    let bestScore = -1;
    const links = document.querySelectorAll(
      'link[rel~="icon"], link[rel="apple-touch-icon"], link[rel="shortcut icon"]'
    );
    for (const link of links) {
      const href = link.getAttribute('href');
      if (!href) continue;
      let resolved = '';
      try {
        resolved = new URL(href, location.origin).href;
      } catch {
        continue;
      }
      if (
        !resolved.startsWith('https://') &&
        !resolved.startsWith('http://') &&
        !resolved.startsWith('data:image/')
      ) {
        continue;
      }
      let score = 16;
      const sizes = (link.getAttribute('sizes') || '').toLowerCase();
      if (sizes === 'any' || resolved.endsWith('.svg')) {
        score = 256;
      } else {
        const match = sizes.match(/(\d+)x(\d+)/);
        if (match) {
          score = Math.min(256, parseInt(match[1], 10) || 16);
        } else if (link.getAttribute('rel') === 'apple-touch-icon') {
          score = 180;
        } else if (resolved.endsWith('.png') || resolved.endsWith('.webp')) {
          score = 64;
        }
      }
      if (score > bestScore) {
        bestScore = score;
        bestUrl = resolved;
      }
    }
    if (bestUrl) return bestUrl;
    if (location.origin.startsWith('http')) {
      return `${location.origin}/favicon.ico`;
    }
    return '';
  }

  function detectExplicitLiveIndicator(adapterHint) {
    if (adapterHint === 'youtube-live' || adapterHint === 'twitch-live') {
      return true;
    }
    if (HOST.includes('youtube.com')) {
      const liveBtn = document.querySelector('.ytp-live-badge');
      return Boolean(
        liveBtn &&
          window.getComputedStyle(liveBtn).display !== 'none' &&
          !liveBtn.classList.contains('ytp-live-badge-is-livehead') === false
      );
    }
    if (HOST.includes('twitch.tv')) {
      return Boolean(document.querySelector('.tw-channel-status-text-indicator'));
    }
    if (HOST.includes('kick.com')) {
      return Boolean(document.querySelector('[data-testid="live-badge"]'));
    }
    return false;
  }

  function pickActiveMediaElement() {
    const elements = Array.from(document.querySelectorAll('video, audio'));
    if (elements.length === 0) return null;
    const audiblePlaying = elements.find(
      (el) => !el.paused && !el.ended && !el.muted && el.volume > 0
    );
    if (audiblePlaying) return audiblePlaying;
    const playing = elements.find((el) => !el.paused && !el.ended);
    if (playing) return playing;
    return elements.find((el) => el.readyState > 0) || elements[0];
  }

  /** Largest cover the page published (Windows itself only receives a 150 px copy). */
  function detectArtworkUrl(meta) {
    const area = (img) =>
      Math.max(0, ...String(img?.sizes || '').split(/\s+/).map((s) => (parseInt(s, 10) || 0) ** 2));
    const best = Array.from(meta?.artwork || [])
      .filter((img) => typeof img?.src === 'string' && img.src.startsWith('https://') && img.src.length < 1024)
      .reduce((top, img) => (!top || area(img) >= area(top) ? img : top), null);
    return best ? best.src : null;
  }

  function collectSnapshot() {
    const el = pickActiveMediaElement();
    if (!el) return null;

    const isVideo = el.tagName.toLowerCase() === 'video';
    const adapterHint = detectAdapterHint(isVideo);
    const meta = navigator.mediaSession?.metadata;
    const isAudible = Boolean(!el.paused && !el.ended && !el.muted && el.volume > 0);

    const durationRaw = el.duration;
    const isInfinite = durationRaw === Infinity;
    const finiteDuration = Number.isFinite(durationRaw) && durationRaw > 0 ? durationRaw : null;

    let seekableStart = null;
    let seekableEnd = null;
    try {
      if (el.seekable && el.seekable.length > 0) {
        seekableStart = el.seekable.start(0);
        seekableEnd = el.seekable.end(el.seekable.length - 1);
      }
    } catch {
      // Ignore unavailable seekable ranges.
    }

    return {
      source: 'browser',
      host: HOST,
      page_url: location.href,
      title: (meta?.title || document.title || '').trim(),
      artist: (meta?.artist || '').trim(),
      site_name: detectSiteName(adapterHint),
      favicon_url: detectFaviconUrl(),
      has_media_artwork: Boolean(meta?.artwork && meta.artwork.length > 0),
      artwork_url: detectArtworkUrl(meta),
      is_audible: isAudible,
      has_video_element: isVideo,
      video_width: isVideo ? el.videoWidth || el.clientWidth || 0 : 0,
      video_height: isVideo ? el.videoHeight || el.clientHeight || 0 : 0,
      duration_seconds: finiteDuration,
      duration_is_infinite: isInfinite,
      seekable_start: Number.isFinite(seekableStart) ? seekableStart : null,
      seekable_end: Number.isFinite(seekableEnd) ? seekableEnd : null,
      current_time: Number.isFinite(el.currentTime) ? el.currentTime : null,
      paused: Boolean(el.paused),
      is_live_explicit: detectExplicitLiveIndicator(adapterHint),
      adapter_hint: adapterHint,
      updated_at_ms: Date.now(),
    };
  }

  function pushSnapshot(force = false, allowPaused = false) {
    const snap = collectSnapshot();
    if (!snap || (snap.paused && !allowPaused)) return;
    const keyPayload = JSON.stringify({ ...snap, updated_at_ms: 0 });
    if (!force && keyPayload === lastSentJson) return;
    lastSentJson = keyPayload;
    try {
      chrome.runtime.sendMessage({ type: 'wintheme-media-update', payload: snap });
    } catch {
      // Extension runtime unavailable.
    }
  }

  ['play', 'loadedmetadata', 'seeked', 'volumechange'].forEach((evt) => {
    document.addEventListener(evt, () => pushSnapshot(true, false), true);
  });
  ['pause', 'ended'].forEach((evt) => {
    document.addEventListener(evt, () => pushSnapshot(true, true), true);
  });
  window.setInterval(() => pushSnapshot(false, false), 1800);
})();
