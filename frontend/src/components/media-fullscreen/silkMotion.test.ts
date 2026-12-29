import assert from 'node:assert/strict';
import test from 'node:test';
import { SILK_LOOKS } from './silkLooks.ts';
import { CLOTH_U, CLOTH_V, Glide, SilkCloth, SilkWind, type RibbonShape } from './silkMotion.ts';

const RIBBON: RibbonShape = {
  x: 0, y: 0, z: 0, reach: 1.3, climb: 0.1, sweep: 0.86, depth: 0.45, width: 0.9, twist: 1.7, roll: 1.35, bends: 1.25, seed: 7.7, light: 1,
};
const NO_GUST = { waveAge: new Float32Array(4).fill(60), waveStrength: new Float32Array(4) };
const music = (level: number, kick = 0) => ({ bands: new Float32Array(24).fill(level), kick, drive: level, melody: 0.5 });
const FPS = 60;
/** Middle of the ribbon. */
const MIDDLE = (3 * CLOTH_U + 23) * 4;
const place = (c: SilkCloth) => [c.points[MIDDLE], c.points[MIDDLE + 1], c.points[MIDDLE + 2]];
const gap = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

/** Wind that only changes in the ways a test asks for: the resting shape stands still. */
function still(over: Partial<SilkWind> = {}): SilkWind {
  return Object.assign(new SilkWind(), over);
}

test('a glide starts and stops without a jolt and never overshoots', () => {
  const g = new Glide(1);
  const seen = Array.from({ length: 240 }, () => g.step(1, 1 / FPS));
  assert.ok(seen[0] < 0.01, `first step ${seen[0]}`);
  assert.ok(Math.max(...seen) <= 1);
  assert.ok(seen[239] > 0.99);
  // Any step length leads to the same place.
  const coarse = new Glide(1);
  coarse.step(1, 0.5);
  assert.ok(Math.abs(coarse.value - seen[29]) < 1e-6);
});

test('a flickering spectrum reaches the wind as a calm, continuous value', () => {
  const w = new SilkWind();
  const seen: number[] = [];
  for (let i = 0; i < 300; i++) {
    w.step(music(i % 2), 1 / FPS);
    seen.push(w.swell);
  }
  const steps = seen.slice(1).map((v, i) => Math.abs(v - seen[i]));
  assert.ok(Math.max(...steps) < 0.05, `largest change in one frame ${Math.max(...steps)}`);
  const late = seen.slice(200);
  assert.ok(Math.max(...late) - Math.min(...late) < 0.02);
});

test('a kick pushes the cloth softly: hardly at first, most a moment later', () => {
  const cloth = new SilkCloth([RIBBON]);
  const calm = new SilkCloth([RIBBON]);
  const wind = still();
  const gust = { waveAge: new Float32Array(4).fill(60), waveStrength: new Float32Array(4) };
  gust.waveAge[0] = 0;
  gust.waveStrength[0] = 1;
  const seen: number[] = [];
  for (let i = 0; i < 180; i++) {
    cloth.step(1 / FPS, wind, gust);
    calm.step(1 / FPS, wind, NO_GUST);
    seen.push(gap(place(cloth), place(calm)));
    gust.waveAge[0] += 1 / FPS;
  }
  const most = Math.max(...seen);
  assert.ok(most > 0.05, `pushed by ${most}`);
  assert.ok(seen[2] < most * 0.05, `after three frames ${seen[2]}`);
  const when = seen.indexOf(most) / FPS;
  assert.ok(when > 0.2 && when < 1.5, `furthest after ${when} s`);
});

test('the cloth has weight: it goes on moving when the wind stops, then comes to rest', () => {
  const cloth = new SilkCloth([RIBBON]);
  const loud = still({ swell: 1, sway: 1 });
  for (let i = 0; i < 240; i++) {
    loud.drift += 1 / FPS;
    cloth.step(1 / FPS, loud, NO_GUST);
  }
  const quiet = still({ drift: loud.drift });
  const speeds: number[] = [];
  let last = place(cloth);
  for (let i = 0; i < 900; i++) {
    cloth.step(1 / FPS, quiet, NO_GUST);
    const now = place(cloth);
    speeds.push(gap(now, last) * FPS);
    last = now;
  }
  assert.ok(Math.max(...speeds.slice(20, 60)) > 0.05, 'still moving after a third of a second');
  assert.ok(Math.max(...speeds.slice(-60)) < 0.002, 'at rest after a quarter of a minute');
});

test('the motion is the same at every frame rate, and even between the simulated steps', () => {
  const run = (fps: number) => {
    const cloth = new SilkCloth([RIBBON]);
    const wind = still({ swell: 0.8, sway: 0.6 });
    const seen: number[][] = [];
    for (let i = 0; i < 3 * fps; i++) {
      wind.drift += 1 / fps;
      cloth.step(1 / fps, wind, NO_GUST);
      seen.push(place(cloth));
    }
    return seen;
  };
  const slow = run(30);
  const fast = run(144);
  assert.ok(gap(slow[89], fast[431]) < 0.02, `apart by ${gap(slow[89], fast[431])}`);
  const speeds = fast.slice(1).map((p, i) => gap(p, fast[i]) * 144).slice(200);
  const jolts = speeds.slice(1).map((v, i) => Math.abs(v - speeds[i]));
  assert.ok(Math.max(...jolts) < 0.05, `speed jumps by ${Math.max(...jolts)}`);
});

test('a long storm neither tears nor stretches the cloth', () => {
  const cloth = new SilkCloth([RIBBON, { ...RIBBON, width: 0.42, light: 1.45, seed: 3 }]);
  const wind = new SilkWind();
  const gust = { waveAge: new Float32Array(4).fill(60), waveStrength: new Float32Array(4).fill(1) };
  for (let i = 0; i < 60 * FPS; i++) {
    if (i % 12 === 0) gust.waveAge[(i / 12) % 4] = 0;
    wind.step(music(1, i % 12 === 0 ? 1 : 0), 1 / FPS);
    cloth.step(1 / FPS, wind, gust);
    gust.waveAge.forEach((_, g) => (gust.waveAge[g] += 1 / FPS));
  }
  const { points } = cloth;
  assert.ok(points.every((v) => Number.isFinite(v) && Math.abs(v) < 5));
  for (let row = 0; row < 2 * CLOTH_V; row++) {
    for (let i = 1; i < CLOTH_U; i++) {
      const n = (row * CLOTH_U + i) * 4;
      const d = Math.hypot(points[n] - points[n - 4], points[n + 1] - points[n - 3], points[n + 2] - points[n - 2]);
      assert.ok(d < 0.6, `neighbours ${d} apart`);
    }
  }
});

/** Plays a loud, busy song to a style and hands over its cloth ten times a second. */
function perform(style: keyof typeof SILK_LOOKS, seconds: number, aspect: number, look: (points: Float32Array) => void) {
  const { ribbons, pace } = SILK_LOOKS[style];
  const cloth = new SilkCloth(ribbons);
  cloth.aspect = aspect;
  const wind = new SilkWind(pace);
  const gust = { waveAge: new Float32Array(4).fill(60), waveStrength: new Float32Array(4).fill(1) };
  for (let i = 0; i < seconds * FPS; i++) {
    const kick = i % 30 === 0;
    if (kick) gust.waveAge[(i / 30) % 4] = 0;
    wind.step(music(0.5 + 0.4 * Math.sin(i / 40), kick ? 1 : 0), 1 / FPS);
    cloth.step(1 / FPS, wind, gust);
    gust.waveAge.forEach((_, g) => (gust.waveAge[g] += 1 / FPS));
    if (i % 6 === 0) look(cloth.points);
  }
}

for (const aspect of [9 / 16, 16 / 9, 32 / 9]) {
  test(`no style ever loses its cloth on a screen of ${aspect.toFixed(2)}`, () => {
    for (const style of Object.keys(SILK_LOOKS) as (keyof typeof SILK_LOOKS)[]) {
      let worst = 0;
      perform(style, 20, aspect, (p) => {
        for (let i = 0; i < p.length; i++) if (!(Math.abs(p[i]) <= worst)) worst = Math.abs(p[i]);
      });
      assert.ok(worst < 4 + 3 * aspect, `${style}: a point ${worst} away`);
    }
  });
}

test('the loop comes in from one side, turns back and leaves on the same side', () => {
  let nearer = 0;
  perform('loop', 60, 16 / 9, (p) => {
    const x = (i: number) => p[(3 * CLOTH_U + i) * 4];
    const z = (i: number) => p[(3 * CLOTH_U + i) * 4 + 2];
    const fold = Math.min(...Array.from({ length: CLOTH_U }, (_, i) => x(i)));
    assert.ok(fold > -2 && fold < -0.7, `fold at ${fold}`);
    assert.ok(x(0) > 1.4 && x(CLOTH_U - 1) > 1.4, `ends at ${x(0)} and ${x(CLOTH_U - 1)}`);
    nearer += z(Math.round(CLOTH_U * 0.7)) - z(Math.round(CLOTH_U * 0.3));
  });
  assert.ok(nearer > 0, 'the way back is the nearer one');
});

test('the scarf stays on the screen, on wide and on upright ones', () => {
  for (const aspect of [16 / 9, 21 / 9, 9 / 16]) {
    let out = 0;
    let frames = 0;
    perform('scarf', 90, aspect, (p) => {
      let seen = 0;
      for (let i = 0; i < CLOTH_U; i++) {
        const n = (3 * CLOTH_U + i) * 4;
        if (Math.abs(p[n]) < aspect && Math.abs(p[n + 1]) < 1) seen++;
      }
      frames++;
      if (seen < CLOTH_U * 0.8) out++;
    });
    assert.ok(out / frames < 0.05, `at ${aspect.toFixed(2)}: mostly outside in ${out} of ${frames} frames`);
  }
});
