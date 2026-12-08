import {
  easeInOutSine,
  easeOutExpo,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Ink Splash:
 * Compact multi-lobe organic pool at center -> 3 smooth fluid lobes expand outward unevenly ->
 * lobes merge & smooth into Notch/Island -> content blooms outward from center.
 */
export const InkSplashAnimation: EntranceStrategy = {
  id: 'liquid_ink',
  contourMode: 'ink_splash',
  materialMode: 'ink_splash',
  contentMode: 'center_emerge',

  prime(h, cfg) {
    const { h: H, r: R } = h.target();
    h.w.set(Math.max(44, H * 1.35));
    h.h.set(Math.max(30, H * 1.05));
    h.r.set(Math.max(H, R));
    h.attach?.set(0);
    h.deform?.set(1);
    h.deformPhase?.set(0);
    h.material.set(Math.max(0.4, cfg.initialOpacity));
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const w0 = h.w.get();
    const h0 = h.h.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p > 0.35 && p <= 0.62) setStage('MATERIAL_REVEAL');
      else if (p > 0.62 && p <= 0.88) setStage('CONTENT_REVEAL');
      else if (p > 0.88) setStage('GEOMETRY_SETTLE');

      const expand = easeOutExpo(smoothstep(0.0, 0.82, p));
      const hSwell = Math.sin(smoothstep(0.0, 0.78, p) * Math.PI) * 10 * k;
      const swayX = Math.sin(p * Math.PI * 2) * 7 * k * (1 - p);

      h.w.set(lerp(w0, t.w, expand));
      h.h.set(lerp(h0, t.h, expand) + hSwell);
      h.r.set(lerp(Math.max(h0, t.r), t.r, smoothstep(0.25, 0.9, p)));
      h.x.set(swayX);

      h.deformPhase?.set(p);
      h.deform?.set(1 - easeInOutSine(smoothstep(0.32, 0.92, p)));
      h.attach?.set(lerp(0, restAttach, easeInOutSine(smoothstep(0.48, 0.95, p))));
      h.material.set(lerp(Math.max(0.4, cfg.initialOpacity), 1, smoothstep(0.0, 0.6, p)));
      h.content.set(cfg.enableContentReveal ? smoothstep(0.56, 0.96, p) : 1);
    });

    return alive();
  },
};
