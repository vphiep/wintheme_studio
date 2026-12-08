import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createPatchReconciler } from './patchReconciler.ts';

interface Cfg {
  mode: string;
  glow: number;
  color: string;
}

const base: Cfg = { mode: 'orb', glow: 0.5, color: '#000' };

test('returns the base object untouched when nothing is pending', () => {
  const r = createPatchReconciler<Cfg>();
  assert.equal(r.overlay(base), base);
});

test('keeps a newer pending patch over an older server echo', () => {
  const r = createPatchReconciler<Cfg>();
  const a = r.begin({ glow: 0.6 });
  r.begin({ glow: 0.7 });
  // The response to `a` arrives first and only knows about glow = 0.6.
  r.end(a);
  assert.deepEqual(r.overlay({ ...base, glow: 0.6 }), { ...base, glow: 0.7 });
});

test('applies pending patches in send order and leaves other fields to the server', () => {
  const r = createPatchReconciler<Cfg>();
  r.begin({ mode: 'wave' });
  r.begin({ mode: 'spectrum', glow: 0.2 });
  // Another window changed `color` meanwhile.
  assert.deepEqual(r.overlay({ ...base, color: '#fff' }), {
    mode: 'spectrum',
    glow: 0.2,
    color: '#fff',
  });
});

test('a finished (or failed) patch no longer masks the server value', () => {
  const r = createPatchReconciler<Cfg>();
  const id = r.begin({ glow: 0.9 });
  r.end(id);
  assert.equal(r.pendingCount(), 0);
  assert.deepEqual(r.overlay(base), base);
});
