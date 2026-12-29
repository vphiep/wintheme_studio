import assert from 'node:assert/strict';
import test from 'node:test';
import {
  errorAction,
  firstMeaningfulText,
  formatDurationMs,
  isPlayable,
  isTrackList,
  looksSpotifyMade,
  newJobId,
  pastedImportText,
  progressRatio,
  toImportError,
  totalKnownDurationMs,
} from './musicLibraryHelpers.ts';

test('toImportError keeps import codes and maps generic IPC errors', () => {
  assert.deepEqual(
    toImportError({
      code: 'rate_limited',
      message: 'slow down',
      provider: 'youtube',
      retry_after_secs: 30,
    }),
    {
      code: 'rate_limited',
      message: 'slow down',
      provider: 'youtube',
      retry_after_secs: 30,
    },
  );
  assert.equal(toImportError({ code: 'VALIDATION_ERROR', message: 'bad key' }).code, 'invalid_url');
  assert.equal(toImportError({ code: 'WEIRD', message: 'x' }).code, 'provider');
  assert.equal(toImportError({ code: 'not_found', message: 'x', provider: 'evil' }).provider, null);
  assert.equal(toImportError('boom').message, 'boom');
  assert.equal(toImportError(undefined).code, 'provider');
});

test('errorAction offers sign-in only where the provider needs it', () => {
  assert.equal(errorAction({ code: 'auth_required', message: '', provider: 'spotify' }), 'sign_in');
  assert.equal(errorAction({ code: 'auth_expired', message: '', provider: 'spotify' }), 'sign_in');
  assert.equal(errorAction({ code: 'auth_expired', message: '', provider: 'youtube' }), 'credentials');
  assert.equal(
    errorAction({
      code: 'not_configured',
      message: '',
      provider: 'soundcloud',
    }),
    'credentials',
  );
  assert.equal(errorAction({ code: 'network', message: '' }), 'retry');
  assert.equal(errorAction({ code: 'unsupported_resource', message: '' }), 'edit_link');
  assert.equal(errorAction({ code: 'cancelled', message: '' }), 'none');
});

test('progressRatio is indeterminate without a total and clamps otherwise', () => {
  assert.equal(progressRatio(null), null);
  assert.equal(progressRatio({ job_id: 'j', phase: 'metadata', fetched: 0 }), null);
  assert.equal(progressRatio({ job_id: 'j', phase: 'tracks', fetched: 50, total: 200 }), 0.25);
  assert.equal(progressRatio({ job_id: 'j', phase: 'tracks', fetched: 300, total: 200 }), 1);
  assert.equal(progressRatio({ job_id: 'j', phase: 'ready', fetched: 0, total: 0 }), 1);
});

test('durations and availability helpers never invent values', () => {
  assert.equal(formatDurationMs(201_000), '3:21');
  assert.equal(formatDurationMs(null), '--:--');
  assert.equal(totalKnownDurationMs([{ duration_ms: 1000 }, { duration_ms: null }, {}]), 1000);
  assert.equal(isPlayable('preview'), true);
  assert.equal(isPlayable('region_restricted'), false);
});

test('firstMeaningfulText prefers the link line of multi-line clipboard text', () => {
  assert.equal(
    firstMeaningfulText('My playlist\r\nhttps://open.spotify.com/playlist/abc\n'),
    'https://open.spotify.com/playlist/abc',
  );
  assert.equal(firstMeaningfulText('  plain text  '), 'plain text');
  assert.equal(firstMeaningfulText(''), '');
});

test('pastedImportText keeps every song copied from Spotify, on one line', () => {
  const a = 'https://open.spotify.com/track/11dFghVXANMlKmJXsNCbNl?si=1';
  const b = 'https://open.spotify.com/intl-vi/track/4iV5W9uYEdYUVa79Axb7Rh';
  const playlist = 'https://open.spotify.com/playlist/37i9dQZF1DWVOaOWiVD1Lf';
  assert.equal(pastedImportText(`${a}\r\n${b}\r\n`), `${a} ${b}`);
  assert.equal(pastedImportText('spotify:track:11dFghVXANMlKmJXsNCbNl\nspotify:track:4iV5W9uYEdYUVa79Axb7Rh').split(' ').length, 2);
  // One song (even twice), a playlist link among songs, or other text: as before.
  assert.equal(pastedImportText(`${a}\n${a}`), a);
  assert.equal(pastedImportText(`${playlist}\n${a}\n${b}`), playlist);
  assert.equal(pastedImportText('plain text'), 'plain text');
  assert.equal(pastedImportText(null), '');
});

test('song lists and Spotify-made playlists are told apart from ordinary ones', () => {
  assert.equal(isTrackList({ provider_resource_id: 'tracks-00ff' }), true);
  assert.equal(isTrackList({ provider_resource_id: '37i9dQZF1DWVOaOWiVD1Lf' }), false);
  const spotify = { provider: 'spotify', kind: 'playlist', resource_id: '37i9dQZF1DWVOaOWiVD1Lf' };
  assert.equal(looksSpotifyMade(spotify), true);
  assert.equal(looksSpotifyMade({ ...spotify, resource_id: '5ABHKGoOzxkaa28ttQV9sE' }), false);
  assert.equal(looksSpotifyMade({ ...spotify, provider: 'youtube' }), false);
});

test('newJobId is unique and accepted by the backend id rules', () => {
  const a = newJobId();
  const b = newJobId();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9-]{8,64}$/);
});
