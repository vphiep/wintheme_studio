import assert from 'node:assert/strict';
import test from 'node:test';
import { edgeCueFor, enqueueStatusToast, greetingForHour, hudVisibleMs } from './islandHudQueue.ts';
import type { IslandHudEvent } from '../../../types/liquidGlass.ts';

const status = (event: IslandHudEvent['event'], label?: string): IslandHudEvent => ({
  kind: 'status',
  value: 0,
  muted: false,
  event,
  label,
});

test('status toasts stay up longer than level HUDs', () => {
  assert.equal(hudVisibleMs({ kind: 'volume', value: 40, muted: false }), 1600);
  assert.equal(hudVisibleMs(status('wifi_connected', 'Home')), 3000);
  assert.ok(hudVisibleMs(status('startup')) > hudVisibleMs(status('wifi_connected')));
});

test('queue keeps only the latest state per subject and caps its length', () => {
  let q: IslandHudEvent[] = [];
  q = enqueueStatusToast(q, status('network_lost', 'Home'));
  q = enqueueStatusToast(q, status('wifi_connected', 'Home'));
  assert.deepEqual(
    q.map((e) => e.event),
    ['wifi_connected'],
  );

  q = enqueueStatusToast(q, status('bluetooth_connected', 'Buds'));
  q = enqueueStatusToast(q, status('bluetooth_connected', 'Mouse'));
  q = enqueueStatusToast(q, status('bluetooth_disconnected', 'Buds'));
  assert.deepEqual(
    q.map((e) => `${e.event}:${e.label}`),
    ['wifi_connected:Home', 'bluetooth_connected:Mouse', 'bluetooth_disconnected:Buds'],
  );

  q = enqueueStatusToast(q, status('charging'));
  assert.equal(q.length, 3);
  assert.equal(q[2].event, 'charging');
});

test('greeting follows the local hour', () => {
  assert.equal(greetingForHour(6), 'morning');
  assert.equal(greetingForHour(12), 'afternoon');
  assert.equal(greetingForHour(19), 'evening');
  assert.equal(greetingForHour(23), 'night');
  assert.equal(greetingForHour(3), 'night');
});

test('battery warnings survive charger toasts and drive the edge cue', () => {
  let q: IslandHudEvent[] = [];
  q = enqueueStatusToast(q, status('battery_low'));
  q = enqueueStatusToast(q, status('charging'));
  assert.deepEqual(
    q.map((e) => e.event),
    ['battery_low', 'charging'],
  );
  q = enqueueStatusToast(q, status('battery_critical'));
  assert.deepEqual(
    q.map((e) => e.event),
    ['charging', 'battery_critical'],
  );

  assert.equal(edgeCueFor(status('charging')), 'charging');
  assert.equal(edgeCueFor(status('battery_critical')), 'low_battery');
  assert.equal(edgeCueFor(status('wifi_connected')), null);
  assert.equal(edgeCueFor({ kind: 'volume', value: 3, muted: false }), null);
  assert.equal(edgeCueFor(null), null);
});

test('privacy toasts are kept per app', () => {
  let q: IslandHudEvent[] = [];
  q = enqueueStatusToast(q, status('camera_in_use', 'Zoom'));
  q = enqueueStatusToast(q, status('mic_in_use', 'Recorder'));
  assert.equal(q.length, 2);
});
