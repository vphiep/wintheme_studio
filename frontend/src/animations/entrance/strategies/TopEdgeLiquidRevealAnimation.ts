import {
  clamp01,
  easeInOutSine,
  easeOutCubic,
  easeOutExpo,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Top-Edge Liquid Reveal:
 * One fluid, hitch-free curve: narrow glossy meniscus flush at top edge center ->
 * silky horizontal liquid spread & shoulder carving -> continuous downward contour
 * relaxation -> progressive glass optics + 5-slot staggered content reveal.
 */
export const TopEdgeLiquidRevealAnimation: EntranceStrategy = {
  id: 'top_edge_liquid_reveal',
  contourMode: 'standard',
  materialMode: 'top_edge_liquid_reveal',
  contentMode: 'slot_stagger',

  prime(h, cfg) {
    const { w: W, h: H } = h.target();
    const offsetY = h.topOffset?.() ?? 0;
    const k = cfg.deformationIntensity;
    const w0 = Math.max(24, Math.min(38, W * 0.08));
    const h0 = Math.max(6, Math.min(10, H * 0.24));
    h.w.set(w0);
    h.h.set(h0);
    h.r.set(Math.max(3, h0 * 0.5));
    h.attach?.set(1);
    h.bulge?.set(Math.min(1, 0.78 * Math.max(0.3, k)));
    h.y.set(offsetY > 0 ? -offsetY : 0);
    h.material.set(cfg.initialOpacity);
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const w0 = h.w.get();
    const h0 = h.h.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;
      const offsetY = h.topOffset?.() ?? 0;

      if (p > 0.35 && p <= 0.62) setStage('MATERIAL_REVEAL');
      else if (p > 0.62 && p <= 0.9) setStage('CONTENT_REVEAL');
      else if (p > 0.9) setStage('GEOMETRY_SETTLE');

      // Horizontal liquid spread leads smoothly (0.04..0.64), vertical drop follows seamlessly (0.14..0.82).
      const wP = easeOutExpo(smoothstep(0.02, 0.66, p));
      const hP = easeOutCubic(smoothstep(0.12, 0.82, p));
      const settleBounce = Math.sin(clamp01((p - 0.65) / 0.35) * Math.PI) * 0.02 * k * (1 - p);

      h.w.set(lerp(w0, t.w * (1 + settleBounce), wP));
      h.h.set(lerp(h0, t.h * (1 + settleBounce * 0.8), hP));
      h.r.set(lerp(Math.max(3, h0 * 0.5), t.r, hP));

      // Meniscus bell-curve: swells during mid-expansion then levels flat cleanly.
      const bulgeEnv = Math.sin(smoothstep(0.05, 0.88, p) * Math.PI);
      h.bulge?.set(Math.max(0, 0.65 * k * (1 - p) * (0.4 + 0.6 * bulgeEnv)));

      // If targeting floating Dynamic Island, smoothly detach from top edge in final 40%.
      const detachP = easeInOutSine(smoothstep(0.55, 0.98, p));
      h.attach?.set(lerp(1, restAttach, detachP));
      const curY = lerp(offsetY > 0 ? -offsetY : 0, 0, detachP);
      h.y.set(curY === 0 ? 0 : curY);

      h.material.set(lerp(cfg.initialOpacity, 1, smoothstep(0.0, 0.72, p)));
      h.sweep.set(cfg.enableSpecularReveal ? lerp(-0.38, 1.38, smoothstep(0.15, 0.82, p)) : -1);
      h.content.set(cfg.enableContentReveal ? smoothstep(0.54, 0.96, p) : 1);
    });

    return alive();
  },
};
