import {
  easeInOutSine,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Light Sweep:
 * Final silhouette sits in place at 100% size from frame 0.
 * A luminous angled light scan sweeps left-to-right across the shape, revealing glass & content.
 */
export const LightSweepAnimation: EntranceStrategy = {
  id: 'light_sweep',
  contourMode: 'standard',
  materialMode: 'light_sweep',
  contentMode: 'scan_reveal',

  prime(h) {
    const { w: W, h: H, r: R } = h.target();
    h.w.set(W);
    h.h.set(H);
    h.r.set(R);
    h.attach?.set(h.targetAttach?.() ?? 1);
    h.bulge?.set(0);
    h.revealMask?.set(0);
    h.material.set(0);
    h.sweep.set(-0.35);
    h.content.set(0);
  },

  async play(ctx, cfg) {
    const { h, D, alive, target, setStage, drive } = ctx;

    setStage('MATERIAL_REVEAL');
    await drive(D, (p) => {
      const t = target();
      h.w.set(t.w);
      h.h.set(t.h);
      h.r.set(t.r);
      h.attach?.set(h.targetAttach?.() ?? 1);

      if (p > 0.35 && p <= 0.88) setStage('CONTENT_REVEAL');
      else if (p > 0.88) setStage('GEOMETRY_SETTLE');

      const scan = easeInOutSine(smoothstep(0.02, 0.86, p));
      h.revealMask?.set(scan);
      h.material.set(smoothstep(0.0, 0.72, p));
      h.sweep.set(cfg.enableSpecularReveal ? -0.25 + scan * 1.5 : -1);
      h.content.set(cfg.enableContentReveal ? easeInOutSine(smoothstep(0.14, 0.94, p)) : 1);
    });

    return alive();
  },
};
