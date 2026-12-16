import assert from 'node:assert/strict';
import test from 'node:test';
import { privacyIndicator } from './privacyIndicator.ts';

test('camera wins over microphone, like the iPhone dots', () => {
  assert.equal(privacyIndicator({}), null);
  assert.equal(privacyIndicator({ mic_in_use: false, mic_apps: [], camera_apps: [] }), null);
  assert.deepEqual(privacyIndicator({ mic_in_use: true, mic_apps: ['Teams'] })?.apps, ['Teams']);
  assert.equal(privacyIndicator({ mic_in_use: true })?.kind, 'mic', 'older backends send no app list');
  const call = privacyIndicator({
    mic_in_use: true,
    camera_in_use: true,
    mic_apps: ['Zoom'],
    camera_apps: ['Zoom'],
  });
  assert.equal(call?.kind, 'camera');
  assert.deepEqual(call?.micApps, ['Zoom']);
});
