import assert from 'node:assert/strict';
import test from 'node:test';
import {
  resolveEffectiveMediaArtwork,
  resolveMediaSiteBrand,
} from './mediaSiteBranding.ts';
import type { MediaSessionInfo } from '../types/liquidGlass.ts';

function baseBrowserSession(overrides: Partial<MediaSessionInfo> = {}): MediaSessionInfo {
  return {
    has_session: true,
    is_playing: true,
    title: 'Netflix',
    artist: '',
    album: '',
    source_app_id: 'Brave',
    source_app_name: 'Brave',
    progress_seconds: 120,
    duration_seconds: 3000,
    ...overrides,
  };
}

test('replaces Brave fallback artwork with Netflix SVG logo', () => {
  const res = resolveEffectiveMediaArtwork(
    baseBrowserSession({
      site_id: 'netflix',
      site_name: 'Netflix',
      artwork_data_url: 'data:image/png;base64,BRAVE_LION_ICON',
      artwork_is_browser_fallback: true,
    })
  );

  assert.equal(res.isSiteLogo, true);
  assert.equal(res.siteBrand?.siteId, 'netflix');
  assert.equal(res.siteBrand?.accentHex, '#E50914');
  assert.ok(res.primaryUrl?.startsWith('data:image/svg+xml;utf8,'));
  assert.notEqual(res.primaryUrl, 'data:image/png;base64,BRAVE_LION_ICON');
});

test('keeps genuine YouTube video poster artwork while still exposing site badge', () => {
  const poster = 'data:image/jpeg;base64,YOUTUBE_VIDEO_POSTER';
  const res = resolveEffectiveMediaArtwork(
    baseBrowserSession({
      title: 'Liquid Glass Breakdown',
      artist: 'Design Channel',
      site_id: 'youtube',
      site_name: 'YouTube',
      artwork_data_url: poster,
      artwork_is_browser_fallback: false,
    })
  );

  assert.equal(res.isSiteLogo, false);
  assert.equal(res.primaryUrl, poster);
  assert.equal(res.siteBrand?.siteId, 'youtube');
  assert.ok(res.siteBrand?.logoDataUrl.startsWith('data:image/svg+xml;utf8,'));
});

test('supports arbitrary websites via browser-extension favicon data URL', () => {
  const favicon = 'data:image/png;base64,iVBORw0KGgo=';
  const brand = resolveMediaSiteBrand(
    baseBrowserSession({
      title: 'Movie Episode 1',
      site_id: 'site:fptplay.vn',
      site_name: 'FPT Play',
      site_icon_data_url: favicon,
      artwork_is_browser_fallback: true,
      artwork_data_url: 'data:image/png;base64,BRAVE_ICON',
    })
  );

  assert.ok(brand);
  assert.equal(brand.siteName, 'FPT Play');
  assert.equal(brand.isBuiltinBrand, false);
  assert.equal(brand.logoDataUrl, favicon);

  const art = resolveEffectiveMediaArtwork(
    baseBrowserSession({
      title: 'Movie Episode 1',
      site_id: 'site:fptplay.vn',
      site_name: 'FPT Play',
      site_icon_data_url: favicon,
      artwork_is_browser_fallback: true,
      artwork_data_url: 'data:image/png;base64,BRAVE_ICON',
    })
  );
  assert.equal(art.isSiteLogo, true);
  assert.equal(art.primaryUrl, favicon);
});

test('rejects unsafe javascript/http site_icon_data_url strings', () => {
  const brand = resolveMediaSiteBrand(
    baseBrowserSession({
      site_id: 'site:evil.example',
      site_name: 'Evil',
      site_icon_data_url: 'javascript:alert(1)',
    })
  );
  assert.equal(brand, null);
});

test('ignores unrelated browser_context from another open tab when titles disagree', () => {
  const brand = resolveMediaSiteBrand(
    baseBrowserSession({
      title: 'Playing YouTube Song',
      browser_context: {
        source: 'browser',
        host: 'www.twitch.tv',
        page_url: 'https://www.twitch.tv/other',
        title: 'Other Stream',
        artist: '',
        site_name: 'Twitch',
        favicon_data_url: 'data:image/png;base64,TWITCH',
        has_video_element: true,
        video_width: 1280,
        video_height: 720,
        duration_is_infinite: true,
        paused: false,
        is_live_explicit: true,
        adapter_hint: 'twitch-live',
        updated_at_ms: 1000,
      },
    })
  );
  assert.equal(brand, null);
});
