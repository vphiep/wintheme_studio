import {
  easeInOutSine,
  easeOutCubic,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Morphing Blob:
 * Circular glass orb -> asymmetric fluid elongation with independent left/right curvature ->
 * traveling specular highlight -> continuous morph into final Notch/Island contour.
 */
export const MorphingBlobAnimation: EntranceStrategy = {
  id: 'morphing_blob',
  contourMode: 'morphing_blob',
  materialMode: 'morphing_blob',
  contentMode: 'morph_fade',

  prime(h, cfg) {
    const { h: H, r: R } = h.target();
    const d = Math.max(36, H * 1.18);
    h.w.set(d);
    h.h.set(d);
    h.r.set(Math.max(H, R));
    h.attach?.set(0);
    h.deform?.set(1);
    h.deformPhase?.set(0);
    h.material.set(Math.max(0.42, cfg.initialOpacity));
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const d0 = h.w.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p > 0.38 && p <= 0.65) setStage('MATERIAL_REVEAL');
      else if (p > 0.65 && p <= 0.88) setStage('CONTENT_REVEAL');
      else if (p > 0.88) setStage('GEOMETRY_SETTLE');

      const elong = easeInOutSine(smoothstep(0.0, 0.84, p));
      const hCushion = Math.sin(smoothstep(0.0, 0.8, p) * Math.PI) * 8 * k;

      h.w.set(lerp(d0, t.w, elong));
      h.h.set(lerp(d0, t.h, easeOutCubic(smoothstep(0.05, 0.85, p))) + hCushion);
      h.r.set(lerp(Math.max(d0, t.r), t.r, smoothstep(0.2, 0.9, p)));
      h.x.set(Math.sin(p * Math.PI * 1.5) * 6 * k * (1 - p));

      h.deformPhase?.set(p);
      h.deform?.set(1 - easeInOutSine(smoothstep(0.35, 0.94, p)));
      h.attach?.set(lerp(0, restAttach, easeInOutSine(smoothstep(0.5, 0.96, p))));
      h.material.set(lerp(Math.max(0.42, cfg.initialOpacity), 1, smoothstep(0.0, 0.62, p)));
      h.content.set(cfg.enableContentReveal ? smoothstep(0.58, 0.96, p) : 1);
    });

    return alive();
  },
};
