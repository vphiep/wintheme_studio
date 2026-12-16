import assert from 'node:assert/strict';
import test from 'node:test';
import {
  errorAction,
  firstMeaningfulText,
  formatDurationMs,
  isPlayable,
  newJobId,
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

test('newJobId is unique and accepted by the backend id rules', () => {
  const a = newJobId();
  const b = newJobId();
  assert.notEqual(a, b);
  assert.match(a, /^[A-Za-z0-9-]{8,64}$/);
});
