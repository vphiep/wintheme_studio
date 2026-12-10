import test from 'node:test';
import assert from 'node:assert/strict';
import { lyricsWindow } from './lyricsWindow.ts';

test('lyricsWindow keeps the active line with three lines on each side', () => {
  const w = lyricsWindow(20, 10);
  assert.deepEqual(
    w.map((l) => l.index),
    [7, 8, 9, 10, 11, 12, 13]
  );
  assert.deepEqual(
    w.map((l) => l.offset),
    [-3, -2, -1, 0, 1, 2, 3]
  );
});

test('lyricsWindow clips at the start and end of the song', () => {
  assert.deepEqual(
    lyricsWindow(20, 1).map((l) => l.offset),
    [-1, 0, 1, 2, 3]
  );
  assert.deepEqual(
    lyricsWindow(20, 19).map((l) => l.index),
    [16, 17, 18, 19]
  );
  // An index past the end (lyrics swapped under a stale index) never yields phantom lines.
  assert.deepEqual(
    lyricsWindow(5, 9).map((l) => l.index),
    [1, 2, 3, 4]
  );
});

test('lyricsWindow before the first line shows what comes next, nothing active', () => {
  const w = lyricsWindow(10, -1);
  assert.deepEqual(
    w.map((l) => l.index),
    [0, 1, 2, 3]
  );
  assert.ok(w.every((l) => l.offset > 0));
});

test('lyricsWindow honours a smaller context and empty lyrics', () => {
  assert.equal(lyricsWindow(10, 5, 2).length, 5);
  assert.deepEqual(lyricsWindow(0, 0), []);
});
