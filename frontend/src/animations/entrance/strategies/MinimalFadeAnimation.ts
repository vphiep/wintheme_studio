import type { EntranceStrategy } from './types';

/** Minimal Fade (also the reduced-motion fallback): short, quiet dissolve with zero deformation. */
export const MinimalFadeAnimation: EntranceStrategy = {
  id: 'minimal_fade',
  contourMode: 'standard',
  materialMode: 'standard',
  contentMode: 'standard',

  prime(h, cfg) {
    const { w: W, h: H, r: R } = h.target();
    h.w.set(W);
    h.h.set(H);
    h.r.set(R);
    h.attach?.set(h.targetAttach?.() ?? 1);
    h.sx.set(cfg.initialScale);
    h.sy.set(cfg.initialScale);
    h.material.set(0);
  },

  async play(ctx, cfg) {
    const { h, D, alive, setStage, tween, settle, revealContent } = ctx;
    setStage('MATERIAL_REVEAL');
    const dur = Math.min(0.3, 0.32 * D);
    await Promise.all([
      settle(cfg),
      tween(h.material, 1, dur),
      revealContent(dur, 0.04),
    ]);
    return alive();
  },

  async exit(ctx, cfg) {
    const { h, D, alive, tween } = ctx;
    const dur = Math.min(0.24, 0.26 * D);
    await Promise.all([
      tween(h.content, 0, dur * 0.6, 'easeIn'),
      tween(h.material, 0, dur, 'easeIn'),
      tween(h.sx, cfg.initialScale, dur, 'easeIn'),
      tween(h.sy, cfg.initialScale, dur, 'easeIn'),
    ]);
    return alive();
  },
};
