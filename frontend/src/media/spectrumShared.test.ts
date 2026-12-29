import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { SharedSpectrum } from './spectrumShared.ts';

// Written by the Rust test `layout_matches_the_page`: frame 1 (with levels) and frame 2 (without).
const golden: number[] = JSON.parse(readFileSync(new URL('./spectrumShared.golden.json', import.meta.url), 'utf8'));
const LATEST = 8;
const slotOf = (seq: number) => 16 + (seq % 2) * 112;
const memory = () => new Uint32Array(golden);

test('reads the frames the native side writes', () => {
  const words = memory();
  words[LATEST] = 1;
  const first = SharedSpectrum.over(words.buffer)!.next()!;
  assert.equal(first.capturedAt, 1_790_000_000_123.5);
  const f = first.frame;
  assert.equal(f.playing, true);
  assert.deepEqual(
    [f.amplitude, f.peak, f.sub_bass, f.bass, f.mid, f.high_mid, f.treble, f.beat, f.transient, f.energy, f.melody, f.melody_clarity],
    [0.25, 0.75, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1, 0.0625, 0.03125]
  );
  assert.deepEqual(f.spectrum, Array.from({ length: 24 }, (_, i) => 0.25 + i / 32));
  assert.deepEqual(f.waveform, Array.from({ length: 32 }, (_, i) => 0.25 - i / 16));
  assert.deepEqual(f.levels, Array.from({ length: 24 }, (_, i) => 0.75 - i / 64));

  const second = SharedSpectrum.over(memory().buffer)!.next()!;
  assert.equal(second.capturedAt, 1_790_000_000_148.25);
  assert.equal(second.frame.amplitude, 0.5);
  assert.equal(second.frame.levels, undefined);
});

test('a frame is handed out once', () => {
  const words = memory();
  words[LATEST] = 1;
  const shared = SharedSpectrum.over(words.buffer)!;
  assert.ok(shared.next());
  assert.equal(shared.next(), null);
  words[LATEST] = 2;
  assert.equal(shared.next()?.frame.amplitude, 0.5);
  assert.equal(shared.next(), null);
});

test('nothing yet, and a slot being rewritten, give no frame', () => {
  const words = memory();
  const shared = SharedSpectrum.over(words.buffer)!;
  words[LATEST] = 0;
  assert.equal(shared.next(), null);
  words[LATEST] = 2;
  words[slotOf(2)] = 4; // the writer has started frame 4 here
  assert.equal(shared.next(), null);
  words[slotOf(2) + 1] = 4;
  words[LATEST] = 4;
  assert.ok(shared.next());
});

test('numbers past 2^31 still find their slot', () => {
  const words = memory();
  const seq = 0xffffffff;
  words.copyWithin(slotOf(1), slotOf(2), slotOf(2) + 112);
  words[slotOf(1)] = words[slotOf(1) + 1] = words[LATEST] = seq;
  assert.equal(SharedSpectrum.over(words.buffer)!.next()?.frame.amplitude, 0.5);
});

test('foreign or short memory is refused', () => {
  assert.equal(SharedSpectrum.over(new ArrayBuffer(64)), null);
  const other = memory();
  other[1] = 2;
  assert.equal(SharedSpectrum.over(other.buffer), null);
});
