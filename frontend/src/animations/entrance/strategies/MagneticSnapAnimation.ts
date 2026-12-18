import {
  clamp01,
  easeOutCubic,
  easeOutExpo,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Magnetic Snap:
 * Crisp, tactile magnetic capture into the resting anchor — fast initial attraction, silky
 * exponential deceleration, and a restrained micro-lock with zero harsh bounce or clipping.
 */
export const MagneticSnapAnimation: EntranceStrategy = {
  id: 'magnetic_snap',
  contourMode: 'standard',
  materialMode: 'magnetic_snap',
  contentMode: 'magnetic_lock',

  prime(h, cfg) {
    const { w: W, h: H, r: R } = h.target();
    const restAttach = h.targetAttach?.() ?? 1;
    const startY = restAttach > 0.5 ? -Math.min(10, H * 0.28) : cfg.initialOffsetY;
    h.w.set(W * 0.88);
    h.h.set(H * 0.86);
    h.r.set(R);
    h.attach?.set(restAttach);
    h.sx.set(0.96);
    h.sy.set(0.94);
    h.y.set(startY);
    h.material.set(cfg.initialOpacity);
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const w0 = h.w.get();
    const h0 = h.h.get();
    const y0 = h.y.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p > 0.28 && p <= 0.56) setStage('MATERIAL_REVEAL');
      else if (p > 0.56 && p <= 0.84) setStage('CONTENT_REVEAL');
      else if (p > 0.84) setStage('GEOMETRY_SETTLE');

      const pull = easeOutExpo(smoothstep(0.0, 0.64, p));
      const settleT = clamp01((p - 0.36) / 0.64);
      const settle =
        Math.sin(settleT * Math.PI) *
        Math.exp(-4.2 * settleT) *
        (1 - smoothstep(0.84, 1.0, p));

      const w = lerp(w0, t.w, pull) * (1 + 0.014 * k * settle);
      const hh = lerp(h0, t.h, pull) * (1 - 0.012 * k * settle);
      const yOver = restAttach > 0.5 ? 0 : Math.min(3.5, t.h * 0.06) * k * settle;
      const y = lerp(y0, 0, pull) + yOver;

      h.w.set(w);
      h.h.set(hh);
      h.r.set(t.r);
      h.attach?.set(restAttach);
      h.sx.set(lerp(0.96, 1.0, easeOutCubic(smoothstep(0.0, 0.55, p))));
      h.sy.set(lerp(0.94, 1.0, easeOutCubic(smoothstep(0.0, 0.58, p))));
      h.y.set(Math.abs(y) < 0.01 ? 0 : y);

      h.material.set(lerp(cfg.initialOpacity, 1, easeOutCubic(smoothstep(0.0, 0.48, p))));
      h.sweep.set(cfg.enableSpecularReveal ? lerp(-0.3, 1.3, smoothstep(0.24, 0.78, p)) : -1);
      h.content.set(cfg.enableContentReveal ? smoothstep(0.42, 0.88, p) : 1);
    });

    return alive();
  },
};
