import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ForegroundTransition,
  FOREGROUND_TRANSITION_MS,
  mixColorOklab,
  parseCssColor,
  type Rgba,
} from './foregroundTransition.ts';
import { relativeLuminance, resolveGlassAppearance } from './foregroundContrast.ts';

const WHITE = { '--foreground-primary': '#F8FAFC', '--foreground-secondary': 'rgba(248, 250, 252, 0.74)' };
const DARK = { '--foreground-primary': '#0F172A', '--foreground-secondary': 'rgba(15, 23, 42, 0.78)' };

const lum = (css: string) => {
  const c = parseCssColor(css)!;
  return relativeLuminance([c[0], c[1], c[2]]);
};

test('parseCssColor reads the token formats the resolver emits', () => {
  assert.deepEqual(parseCssColor('#0F172A'), [15, 23, 42, 1]);
  assert.deepEqual(parseCssColor('rgba(255, 255, 255, 0.16)'), [255, 255, 255, 0.16]);
  assert.deepEqual(parseCssColor('transparent'), [0, 0, 0, 0]);
  assert.equal(parseCssColor('var(--x)'), null);
});

test('OKLab mix keeps the ends and moves lightness monotonically', () => {
  const a: Rgba = [248, 250, 252, 1];
  const b: Rgba = [15, 23, 42, 1];
  assert.deepEqual(mixColorOklab(a, b, 0).map(Math.round), a);
  assert.deepEqual(mixColorOklab(a, b, 1).map(Math.round), b);
  let prev = Infinity;
  for (let t = 0; t <= 1.0001; t += 0.1) {
    const c = mixColorOklab(a, b, t);
    const l = relativeLuminance([c[0], c[1], c[2]]);
    assert.ok(l <= prev + 1e-9);
    prev = l;
  }
});

test('transition: no jump on retarget, settles on the exact target within the budget', () => {
  const ft = new ForegroundTransition(WHITE);
  assert.equal(ft.retarget(DARK, 0), true);
  const first = ft.sample(16).values['--foreground-primary'];
  assert.ok(lum(first) > 0.8, `one frame in it is still near white (${first})`);
  const mid = ft.sample(FOREGROUND_TRANSITION_MS / 2).values['--foreground-primary'];
  assert.ok(lum(mid) < 0.6 && lum(mid) > 0.01, `half way it is in between (${mid})`);
  const end = ft.sample(FOREGROUND_TRANSITION_MS * 1.5);
  assert.equal(end.settled, true);
  assert.deepEqual(end.values, DARK);
  // Same target again: nothing to do.
  assert.equal(ft.retarget(DARK, 400), false);
});

test('transition: semantic roles move on one clock', () => {
  const ft = new ForegroundTransition(WHITE);
  ft.retarget(DARK, 0);
  for (const t of [40, 90, 150, 220]) {
    const v = ft.sample(t).values;
    const p = lum(v['--foreground-primary']);
    const s = lum(v['--foreground-secondary']);
    // Both inks travel together: their lightness stays close (the alpha carries the hierarchy).
    assert.ok(Math.abs(p - s) < 0.08, `t=${t}: primary ${p} secondary ${s}`);
    assert.ok(parseCssColor(v['--foreground-secondary'])![3] < 0.8);
  }
});

test('transition: an interrupted transition bends back from where it is, not from the start', () => {
  // Desktop (white) -> bright browser (dark ink) -> dark app (white again) before it finished.
  const ft = new ForegroundTransition(WHITE);
  ft.retarget(DARK, 0);
  const at = 110;
  const shown = lum(ft.sample(at).values['--foreground-primary']);
  ft.retarget(WHITE, at);
  const after = lum(ft.sample(at).values['--foreground-primary']);
  assert.ok(Math.abs(after - shown) < 1e-6, 'retarget is continuous');
  // A frame later it is still close to where it was: no snap to either end.
  const next = lum(ft.sample(at + 16).values['--foreground-primary']);
  assert.ok(Math.abs(next - shown) < 0.2, `${shown} -> ${next}`);
  const end = ft.sample(at + FOREGROUND_TRANSITION_MS * 1.6);
  assert.equal(end.settled, true);
  assert.deepEqual(end.values, WHITE);
});

test('transition: rapid alternation never overshoots past either ink', () => {
  const ft = new ForegroundTransition(WHITE);
  const targets = [DARK, WHITE, DARK, WHITE, DARK];
  let t = 0;
  for (const target of targets) {
    ft.retarget(target, t);
    for (let k = 0; k < 6; k++) {
      t += 16;
      const l = lum(ft.sample(t).values['--foreground-primary']);
      assert.ok(l <= lum('#F8FAFC') + 0.02 && l >= lum('#0F172A') - 0.005, `t=${t} l=${l}`);
    }
  }
  const end = ft.sample(t + 600);
  assert.equal(end.settled, true);
  assert.deepEqual(end.values, DARK, 'the latest target wins');
});

test('transition: instant mode (reduced motion) applies the target at once', () => {
  const ft = new ForegroundTransition(WHITE);
  ft.retarget(DARK, 0, true);
  const s = ft.sample(0);
  assert.equal(s.settled, true);
  assert.deepEqual(s.values, DARK);
});

test('scheme hysteresis: a backdrop near the boundary does not flip the labels back and forth', () => {
  const base = {
    material: 'clear',
    explicitSurfaceMode: 'dark' as const,
    surfaceColor: '#121826',
    surfaceAlpha: 0.12,
  };
  // Find the backdrop luminance where the decision flips without history.
  let edge = -1;
  let prev: string | null = null;
  for (let l = 0.2; l <= 0.9; l += 0.005) {
    const s = resolveGlassAppearance({ ...base, backgroundLuminance: l }).appearanceInfo.foregroundScheme;
    if (prev && s !== prev) {
      edge = l;
      break;
    }
    prev = s;
  }
  assert.ok(edge > 0, 'there is a boundary');
  const just = (l: number, previousScheme?: 'light-content' | 'dark-content') =>
    resolveGlassAppearance({ ...base, backgroundLuminance: l, previousScheme }).appearanceInfo
      .foregroundScheme;
  // Wobbling around the edge keeps whatever is shown.
  assert.equal(just(edge + 0.02, 'light-content'), 'light-content');
  assert.equal(just(edge - 0.02, 'dark-content'), 'dark-content');
  // A clearly bright / dark app still switches immediately.
  assert.equal(just(0.97, 'light-content'), 'dark-content');
  assert.equal(just(0.1, 'dark-content'), 'light-content');
  // Without history the decision is unchanged.
  assert.equal(just(edge + 0.01), just(edge + 0.01, undefined));
});
