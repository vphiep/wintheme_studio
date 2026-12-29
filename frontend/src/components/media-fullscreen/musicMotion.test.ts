import assert from 'node:assert/strict';
import test from 'node:test';
import type { AudioSpectrumFrame } from '../../types/liquidGlass.ts';
import { BANDS, MusicMotion } from './musicMotion.ts';
import { studioFeed } from './studioFeed.ts';

const DT = 1 / 40;

/** Mastered music: displayed values pinned at the top, raw levels moving by a few decibels. */
function frame(levels: number[], over: Partial<AudioSpectrumFrame> = {}): AudioSpectrumFrame {
  return {
    playing: true,
    amplitude: 0.9,
    peak: 1,
    bass: 1,
    mid: 1,
    treble: 1,
    beat: 0,
    spectrum: Array(BANDS).fill(1),
    levels,
    ...over,
  };
}
const flat = (v: number) => Array(BANDS).fill(v) as number[];

/** Plays `seconds` of frames made by `at(time)` and returns `read(motion)` after each. */
function play<T>(m: MusicMotion, seconds: number, at: (t: number) => AudioSpectrumFrame | undefined, read: (m: MusicMotion) => T): T[] {
  return Array.from({ length: Math.round(seconds / DT) }, (_, i) => {
    m.hear(at(i * DT), true, DT);
    m.step(DT);
    return read(m);
  });
}

test('a band that swings by a few decibels at full loudness uses most of its range', () => {
  const m = new MusicMotion();
  // 8 dB up and down twice a second, near the top of the scale.
  const seen = play(m, 6, (t) => frame(flat(0.85 + 0.05 * Math.sin(t * Math.PI * 4))), (x) => x.bands[8]).slice(120);
  assert.ok(Math.max(...seen) > 0.75, `loudest ${Math.max(...seen)}`);
  assert.ok(Math.min(...seen) < 0.3, `quietest ${Math.min(...seen)}`);
});

test('a held note and near silence do not make a show', () => {
  const held = play(new MusicMotion(), 5, () => frame(flat(0.8)), (x) => x.bands[8]).slice(100);
  assert.ok(Math.max(...held) - Math.min(...held) < 0.05);
  const hiss = play(new MusicMotion(), 5, (t) => frame(flat(0.1 + 0.05 * Math.sin(t * 20))), (x) => x.bands[20]);
  assert.ok(Math.max(...hiss) < 0.05);
});

test('kicks jump at once, fade, and send a wave each', () => {
  const m = new MusicMotion();
  let landed = 0;
  const kicks: number[] = [];
  for (let i = 0; i < 80; i++) {
    m.hear(frame(flat(0.8), { beat: i % 20 === 0 ? 0.8 : 0 }), true, DT);
    if (m.step(DT)) landed++;
    kicks.push(m.kick);
  }
  assert.equal(landed, 4);
  assert.ok(kicks[40] > 0.8 && kicks[59] < 0.15);
  assert.equal(Array.from(m.waveStrength).filter((s) => s > 0).length, 4);
  assert.ok(Math.min(...m.waveAge) < 0.55);
});

test('a snare is told from a kick and from held notes', () => {
  const m = new MusicMotion();
  const hit = (from: number, to: number) => flat(0.6).map((v, i) => (i >= from && i <= to ? 0.8 : v));
  play(m, 2, () => frame(flat(0.6)), () => 0);
  play(m, DT, () => frame(hit(1, 6)), () => 0);
  assert.ok(m.snare < 0.05);
  play(m, 1, () => frame(flat(0.6)), () => 0);
  play(m, DT, () => frame(hit(13, 19)), () => 0);
  assert.ok(m.snare > 0.5, `snare ${m.snare}`);
});

test('the tune glides to clear notes and holds through unclear ones', () => {
  const m = new MusicMotion();
  play(m, 1, () => frame(flat(0.7), { melody: 0.9, melody_clarity: 0.8 }), () => 0);
  assert.ok(Math.abs(m.melody - 0.9) < 0.03);
  play(m, 1, () => frame(flat(0.7), { melody: 0.1, melody_clarity: 0.05 }), () => 0);
  assert.ok(Math.abs(m.melody - 0.9) < 0.03);
});

test('a chorus drives more than the verse before it, and silence rests', () => {
  const m = new MusicMotion();
  const verse = play(m, 12, (t) => frame(flat(0.6 + 0.03 * Math.sin(t * 12))), (x) => x.drive).at(-1)!;
  const chorus = play(m, 6, (t) => frame(flat(0.75 + 0.03 * Math.sin(t * 12))), (x) => x.drive).at(-1)!;
  assert.ok(chorus > verse + 0.25, `${verse} -> ${chorus}`);
  for (let i = 0; i < 300; i++) m.step(DT);
  assert.ok(m.level < 0.02 && m.drive < 0.02 && Math.max(...m.bands) < 0.02);
});

test('frames without raw levels (older backend, previews) still move the picture', () => {
  const seen = play(
    new MusicMotion(),
    4,
    (t) => frame([], { levels: undefined, spectrum: flat(0.5 + 0.3 * Math.sin(t * 12)) }),
    (x) => x.bands[8]
  ).slice(80);
  assert.ok(Math.max(...seen) - Math.min(...seen) > 0.5);
});

test('the island visualizer gets moving values on the big screen, and silence untouched', () => {
  let time = 1000;
  const feed = studioFeed(1.25, () => (time += 25));
  const out = Array.from({ length: 200 }, (_, i) =>
    feed(frame(flat(0.8 + 0.06 * Math.sin(i * 0.3)), { beat: i % 20 === 0 ? 0.8 : 0 }))
  ).slice(80);
  const swing = (read: (f: AudioSpectrumFrame) => number) => Math.max(...out.map(read)) - Math.min(...out.map(read));
  assert.ok(swing((f) => f.bass) > 0.4);
  assert.ok(swing((f) => f.mid) > 0.4);
  assert.ok(swing((f) => f.spectrum[12]) > 0.4);
  assert.ok(swing((f) => f.beat) > 0.7);
  const quiet = frame(flat(0), { playing: false, amplitude: 0 });
  assert.equal(feed(quiet), quiet);
});

test('sensitivity per part of the spectrum moves that part and leaves the others', () => {
  const swing = (over: Partial<Parameters<MusicMotion['tune']>[0]>) => {
    const m = new MusicMotion();
    m.tune({ gain: 1, bass: 1, mid: 1, treble: 1, attack: 0.016, release: 0.15, speed: 1, ...over });
    const seen = play(m, 6, (t) => frame(flat(0.8 + 0.05 * Math.sin(t * Math.PI * 4))), (x) => [x.low, x.mid, x.high]).slice(120);
    return [0, 1, 2].map((i) => seen.reduce((s, v) => s + v[i], 0) / seen.length);
  };
  const plain = swing({});
  const parts = ['bass', 'mid', 'treble'] as const;
  parts.forEach((part, i) => {
    const deaf = swing({ [part]: 0 });
    assert.ok(deaf[i] < plain[i] * 0.5, `${part} off: ${deaf[i]} of ${plain[i]}`);
    const far = i === 0 ? 2 : 0;
    assert.ok(Math.abs(deaf[far] - plain[far]) < 0.05, `${part} off moves ${parts[far]}: ${deaf[far]} of ${plain[far]}`);
  });
  const quiet = swing({ gain: 0.2 });
  assert.ok(quiet.every((v, i) => v < plain[i]), `${quiet} of ${plain}`);
});

test('a long release lets a band fall slowly, a long attack lets it rise slowly', () => {
  // Loud for two seconds, then quiet: where the band is 0.2 s after each change.
  const after = (attack: number, release: number) => {
    const m = new MusicMotion();
    m.tune({ gain: 1, bass: 1, mid: 1, treble: 1, attack, release, speed: 1 });
    const seen = play(m, 8, (t) => frame(flat(t % 4 < 2 ? 0.9 : 0.6)), (x) => x.bands[8]);
    return { up: seen[Math.round(4.2 / DT)], down: seen[Math.round(6.2 / DT)] };
  };
  const quick = after(0.004, 0.04);
  assert.ok(after(0.004, 1.2).down > quick.down + 0.2, `falls: ${after(0.004, 1.2).down} and ${quick.down}`);
  assert.ok(after(0.25, 0.04).up < quick.up - 0.1, `rises: ${after(0.25, 0.04).up} and ${quick.up}`);
});
