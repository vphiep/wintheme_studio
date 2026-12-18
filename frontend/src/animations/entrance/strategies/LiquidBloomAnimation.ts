import {
  easeInOutSine,
  easeOutCubic,
  easeOutExpo,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Liquid Bloom:
 * Emerges from a compact circular meniscus jewel and blooms smoothly into the complete glass
 * pill or notch with synchronized edge propagation, subtle surface-tension breath, and crisp
 * WebGL2 SDF optical coherence from frame 0.
 */
export const LiquidBloomAnimation: EntranceStrategy = {
  id: 'liquid_bloom',
  contourMode: 'standard',
  materialMode: 'liquid_bloom',
  contentMode: 'bloom_emerge',

  prime(h, cfg) {
    const { w: W, h: H } = h.target();
    const restAttach = h.targetAttach?.() ?? 1;
    const seedH = Math.max(18, Math.min(34, H * 0.52));
    const seedW = Math.max(seedH, Math.min(W * 0.22, seedH * 1.5));
    h.w.set(seedW);
    h.h.set(seedH);
    h.r.set(seedH * 0.5);
    h.attach?.set(restAttach);
    h.sx.set(0.92);
    h.sy.set(0.92);
    h.y.set(restAttach > 0.5 ? 0 : -4);
    h.material.set(cfg.initialOpacity);
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const seedW = h.w.get();
    const seedH = h.h.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p > 0.3 && p <= 0.62) setStage('MATERIAL_REVEAL');
      else if (p > 0.62 && p <= 0.88) setStage('CONTENT_REVEAL');
      else if (p > 0.88) setStage('GEOMETRY_SETTLE');

      const bloomW = easeOutExpo(smoothstep(0.0, 0.72, p));
      const bloomH = easeOutCubic(smoothstep(0.06, 0.78, p));
      const breath =
        Math.sin(smoothstep(0.42, 0.96, p) * Math.PI) * (1 - smoothstep(0.84, 1.0, p));

      const w = lerp(seedW, t.w, bloomW) * (1 + 0.022 * k * breath);
      const hh = lerp(seedH, t.h, bloomH) + Math.min(t.h * 0.025, 4) * k * breath;
      const r = lerp(seedH * 0.5, t.r, smoothstep(0.1, 0.8, p));
      const sc = lerp(0.92, 1.0, easeOutCubic(smoothstep(0.0, 0.52, p)));
      const y = lerp(restAttach > 0.5 ? 0 : -4, 0, easeOutCubic(smoothstep(0.0, 0.55, p)));

      h.w.set(w);
      h.h.set(hh);
      h.r.set(r);
      h.attach?.set(restAttach);
      h.sx.set(sc);
      h.sy.set(sc);
      h.y.set(Math.abs(y) < 0.01 ? 0 : y);

      h.material.set(lerp(cfg.initialOpacity, 1, easeInOutSine(smoothstep(0.0, 0.7, p))));
      h.sweep.set(cfg.enableSpecularReveal ? lerp(-0.35, 1.35, smoothstep(0.2, 0.82, p)) : -1);
      h.content.set(cfg.enableContentReveal ? smoothstep(0.54, 0.95, p) : 1);
    });

    return alive();
  },
};
