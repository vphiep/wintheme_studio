import assert from 'node:assert/strict';
import test from 'node:test';
import {
  classifyMediaSession,
} from './MediaTypeClassifier.ts';
import { buildMediaOverrideKey } from './MediaOverrideStore.ts';
import type { MediaSessionInfo } from '../types/liquidGlass.ts';

function baseMedia(overrides: Partial<MediaSessionInfo> = {}): MediaSessionInfo {
  return {
    has_session: true,
    is_playing: true,
    is_paused: false,
    title: 'Sample Title',
    artist: '',
    album: '',
    progress_seconds: 10,
    duration_seconds: 180,
    position_seconds: 10,
    duration_precise_seconds: 180,
    playback_rate: 1.0,
    ...overrides,
  };
}

test('MediaTypeClassifier detects Music from Spotify and artist/album metadata', () => {
  const res = classifyMediaSession(
    baseMedia({
      source_app_id: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify',
      source_app_name: 'Spotify',
      playback_type_hint: 'music',
      title: 'Love Today',
      artist: 'MIKA',
      album: 'Life in Cartoon Motion',
      can_seek: true,
    })
  );
  assert.equal(res.type, 'music');
  assert.ok(res.confidence >= 0.7);
  assert.equal(res.source, 'smtc');
});

test('MediaTypeClassifier rejects classifying browser name or Infinity/zero duration alone', () => {
  const browserOnly = classifyMediaSession(
    baseMedia({
      source_app_id: 'chrome.exe',
      source_app_name: 'Google Chrome',
      title: 'Some Web Tab',
      duration_seconds: 0,
      duration_precise_seconds: 0,
      browser_context: {
        source: 'browser',
        host: 'example.org',
        page_url: 'https://example.org/watch',
        title: 'Some Web Tab',
        artist: '',
        has_video_element: false,
        video_width: 0,
        video_height: 0,
        duration_seconds: null,
        duration_is_infinite: true,
        paused: false,
        is_live_explicit: false,
        adapter_hint: 'generic-audio',
        updated_at_ms: 1000,
      },
    })
  );
  assert.equal(browserOnly.type, 'unknown');
});

test('MediaTypeClassifier does not misclassify songs titled Live as livestream', () => {
  const liveSong = classifyMediaSession(
    baseMedia({
      source_app_id: 'SpotifyAB.SpotifyMusic',
      source_app_name: 'Spotify',
      title: 'Live Forever',
      artist: 'Oasis',
      album: 'Definitely Maybe',
      can_seek: true,
      duration_seconds: 276,
      duration_precise_seconds: 276,
    })
  );
  assert.equal(liveSong.type, 'music');
});

test('MediaTypeClassifier detects Video from HTMLVideoElement dimensions & seekable timeline', () => {
  const video = classifyMediaSession(
    baseMedia({
      source_app_id: 'MSEdge',
      source_app_name: 'Microsoft Edge',
      title: 'Liquid Glass Architecture Deep Dive',
      duration_seconds: 620,
      duration_precise_seconds: 620,
      browser_context: {
        source: 'browser',
        host: 'www.youtube.com',
        page_url: 'https://www.youtube.com/watch?v=123',
        title: 'Liquid Glass Architecture Deep Dive',
        artist: 'Dev Channel',
        has_video_element: true,
        video_width: 1920,
        video_height: 1080,
        duration_seconds: 620,
        duration_is_infinite: false,
        seekable_start: 0,
        seekable_end: 620,
        current_time: 40,
        paused: false,
        is_live_explicit: false,
        adapter_hint: 'youtube-watch',
        updated_at_ms: 1000,
      },
    })
  );
  assert.equal(video.type, 'video');
  assert.equal(video.source, 'hybrid');
});

test('MediaTypeClassifier detects Livestream ONLY with explicit live signal and distinguishes Twitch VOD as video', () => {
  const twitchLive = classifyMediaSession(
    baseMedia({
      source_app_id: 'Chrome',
      source_app_name: 'Google Chrome',
      title: '24/7 Chill Beats',
      duration_seconds: 0,
      duration_precise_seconds: 0,
      browser_context: {
        source: 'browser',
        host: 'www.twitch.tv',
        page_url: 'https://www.twitch.tv/demo',
        title: '24/7 Chill Beats',
        artist: 'Creator',
        has_video_element: true,
        video_width: 1280,
        video_height: 720,
        duration_seconds: null,
        duration_is_infinite: true,
        paused: false,
        is_live_explicit: true,
        adapter_hint: 'twitch-live',
        updated_at_ms: 1000,
      },
    })
  );
  assert.equal(twitchLive.type, 'livestream');

  const twitchVod = classifyMediaSession(
    baseMedia({
      source_app_id: 'Chrome',
      source_app_name: 'Google Chrome',
      title: 'Previous Stream VOD',
      duration_seconds: 5400,
      duration_precise_seconds: 5400,
      browser_context: {
        source: 'browser',
        host: 'www.twitch.tv',
        page_url: 'https://www.twitch.tv/videos/999',
        title: 'Previous Stream VOD',
        artist: 'Creator',
        has_video_element: true,
        video_width: 1920,
        video_height: 1080,
        duration_seconds: 5400,
        duration_is_infinite: false,
        seekable_start: 0,
        seekable_end: 5400,
        paused: false,
        is_live_explicit: false,
        adapter_hint: 'twitch',
        updated_at_ms: 1000,
      },
    })
  );
  assert.equal(twitchVod.type, 'video');
});

test('MediaTypeClassifier honors manual overrides and builds stable override keys', () => {
  const sample = baseMedia({
    source_app_id: 'Chrome',
    browser_context: {
      source: 'browser',
      host: 'custom.radio.fm',
      page_url: 'https://custom.radio.fm',
      title: 'Custom Radio',
      artist: '',
      has_video_element: false,
      video_width: 0,
      video_height: 0,
      duration_is_infinite: true,
      paused: false,
      is_live_explicit: false,
      adapter_hint: 'generic-audio',
      updated_at_ms: 1000,
    },
  });
  assert.equal(buildMediaOverrideKey(sample), 'host:custom.radio.fm');
  const overridden = classifyMediaSession(sample, 'music');
  assert.equal(overridden.type, 'music');
  assert.equal(overridden.isManualOverride, true);
});

test('MediaTypeClassifier detects YouTube/browser video from SMTC PlaybackType=video with finite seekable duration', () => {
  const youtubeSmtc = classifyMediaSession(
    baseMedia({
      source_app_id: 'chrome.exe',
      source_app_name: 'Google Chrome',
      playback_type_hint: 'video',
      title: 'Địa Ngục Trần Gian (Thaz...) - Official MV',
      artist: 'Music Channel',
      album: '',
      can_seek: true,
      duration_seconds: 265,
      duration_precise_seconds: 265,
    })
  );
  assert.equal(youtubeSmtc.type, 'video');
});

test('MediaTypeClassifier does not misclassify albumless browser video feeds as music', () => {
  const braveFeed = classifyMediaSession(
    baseMedia({
      source_app_id: 'Brave',
      source_app_name: 'Brave',
      playback_type_hint: 'music',
      title: 'Có 2 thánh bán hàng đã từng làm mưa làm gió ở Việt Nam như thế này #xuhướng #trending',
      artist: 'HI-FEED',
      album: '',
      can_seek: true,
      duration_seconds: 95,
      duration_precise_seconds: 95,
    })
  );
  assert.equal(braveFeed.type, 'unknown');
});

test('MediaTypeClassifier detects Netflix on Brave as video via resolved site_id even without browser_context', () => {
  const netflix = classifyMediaSession(
    baseMedia({
      source_app_id: 'Brave',
      source_app_name: 'Brave',
      site_id: 'netflix',
      site_name: 'Netflix',
      title: 'Netflix',
      artist: '',
      album: '',
      playback_type_hint: 'unknown',
      can_seek: true,
      duration_seconds: 3013,
      duration_precise_seconds: 3013,
    })
  );
  assert.equal(netflix.type, 'video');
});
