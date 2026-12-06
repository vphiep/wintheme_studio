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
    const playing = elements.find((el) => !el.paused && !el.ended);
    if (playing) return playing;
    return elements.find((el) => el.readyState > 0) || elements[0];
  }

  function collectSnapshot() {
    const el = pickActiveMediaElement();
    if (!el) return null;

    const isVideo = el.tagName.toLowerCase() === 'video';
    const adapterHint = detectAdapterHint(isVideo);
    const meta = navigator.mediaSession?.metadata;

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

  function pushSnapshot(force = false) {
    const snap = collectSnapshot();
    if (!snap || snap.paused) return;
    const keyPayload = JSON.stringify({ ...snap, updated_at_ms: 0 });
    if (!force && keyPayload === lastSentJson) return;
    lastSentJson = keyPayload;
    try {
      chrome.runtime.sendMessage({ type: 'wintheme-media-update', payload: snap });
    } catch {
      // Extension runtime unavailable.
    }
  }

  ['play', 'pause', 'loadedmetadata', 'seeked'].forEach((evt) => {
    document.addEventListener(evt, () => pushSnapshot(true), true);
  });
  window.setInterval(() => pushSnapshot(false), 1800);
})();
