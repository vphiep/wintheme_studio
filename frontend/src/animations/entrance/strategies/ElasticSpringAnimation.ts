import {
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Elastic Spring:
 * Compact regular capsule -> snappy horizontal overshoot & inverse vertical squash ->
 * genuine underdamped harmonic oscillation settling cleanly -> content follows primary overshoot.
 */
export const ElasticSpringAnimation: EntranceStrategy = {
  id: 'elastic_spring',
  contourMode: 'standard',
  materialMode: 'elastic_spring',
  contentMode: 'overshoot_follow',

  prime(h, cfg) {
    const { w: W, h: H, r: R } = h.target();
    const scale = Math.max(0.42, Math.min(0.64, cfg.initialScale));
    h.w.set(W * scale);
    h.h.set(H * 0.78);
    h.r.set(Math.min(R, H * 0.45));
    h.attach?.set(h.targetAttach?.() ?? 1);
    h.material.set(0.35);
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const w0 = h.w.get();
    const h0 = h.h.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p > 0.25 && p <= 0.5) setStage('MATERIAL_REVEAL');
      else if (p > 0.5 && p <= 0.85) setStage('CONTENT_REVEAL');
      else if (p > 0.85) setStage('GEOMETRY_SETTLE');

      // Analytical underdamped spring response tapered smoothly to 0 at p=1 (zero end snap)
      const omega = 14.5;
      const zeta = 0.46 - 0.16 * Math.min(1, k);
      const decay = Math.exp(-zeta * omega * p) * (1 - smoothstep(0.86, 1.0, p));
      const osc = Math.cos(omega * Math.sqrt(1 - zeta * zeta) * p);
      const springUnit = 1 - decay * osc; // 0 -> overshoots >1 -> oscillates -> 1

      h.w.set(lerp(w0, t.w, springUnit));
      // Inverse volume-preserving squash ramped in smoothly from p=0 (zero start jump)
      const stretchEnv = smoothstep(0.08, 0.28, p) * (1 - smoothstep(0.84, 1.0, p));
      const stretchErr = (springUnit - 1) * 0.55 * stretchEnv;
      h.h.set(lerp(h0, t.h, smoothstep(0.0, 0.35, p)) * (1 - stretchErr));
      h.r.set(lerp(Math.min(t.r, h0 * 0.48), t.r, smoothstep(0.0, 0.45, p)));
      h.attach?.set(restAttach);
      h.material.set(lerp(0.35, 1, smoothstep(0.0, 0.4, p)));
      h.content.set(cfg.enableContentReveal ? smoothstep(0.36, 0.88, p) : 1);
    });

    return alive();
  },
};
