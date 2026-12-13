import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeVirtualWindow,
  formatTrackDuration,
  isQueueSupportedPath,
  resolveNextUpTrack,
} from './queueHelpers.ts';
import type { PlaybackQueueSnapshot, QueueTrack } from '../types/liquidGlass.ts';

function track(id: string, title: string): QueueTrack {
  return {
    id,
    title,
    artist: 'Artist',
    album: 'Album',
    duration_seconds: 185,
    source_kind: 'local_file',
    source_label: 'Local File',
    available: true,
    added_at_ms: 1,
  };
}

test('isQueueSupportedPath recognizes local audio and playlist files', () => {
  assert.equal(isQueueSupportedPath('C:\\Music\\track.flac'), true);
  assert.equal(isQueueSupportedPath('D:\\Lists\\mix.m3u8'), true);
  assert.equal(isQueueSupportedPath('C:\\Docs\\notes.pdf'), false);
});

test('formatTrackDuration formats mm:ss, h:mm:ss, and unknown lengths cleanly', () => {
  assert.equal(formatTrackDuration(0), '--:--');
  assert.equal(formatTrackDuration(185), '3:05');
  assert.equal(formatTrackDuration(3723), '1:02:03');
});

test('resolveNextUpTrack prioritizes Next in Queue over Playlist/Album context', () => {
  const base: PlaybackQueueSnapshot = {
    active_source: 'internal',
    current: track('now', 'Now'),
    is_playing: true,
    position_seconds: 12,
    duration_seconds: 185,
    next_in_queue: [track('q1', 'Explicit Queue')],
    next_from_context: [track('c1', 'Album Track')],
    recently_played: [],
    shuffle: false,
    repeat: 'none',
    capabilities: {
      mode: 'internal',
      can_control_queue: true,
      can_play_pause: true,
      can_skip_previous: true,
      can_skip_next: true,
      can_shuffle: true,
      can_repeat: true,
      can_seek: true,
    },
    total_upcoming: 2,
  };
  assert.equal(resolveNextUpTrack(base)?.id, 'q1');
  base.next_in_queue = [];
  assert.equal(resolveNextUpTrack(base)?.id, 'c1');
  base.next_from_context = [];
  assert.equal(resolveNextUpTrack(base), null);
});

test('computeVirtualWindow caps DOM rows for 500-item queues in O(1)', () => {
  const win = computeVirtualWindow(500, 52, 2600, 320, 3);
  assert.equal(win.totalHeight, 26000);
  assert.ok(win.start >= 40 && win.start <= 50);
  assert.ok(win.end - win.start <= 16);
});
