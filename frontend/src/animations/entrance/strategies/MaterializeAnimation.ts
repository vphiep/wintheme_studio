import {
  easeInOutSine,
  easeOutCubic,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Materialize:
 * Pure optical glass condensation — the contour rests at 94.5% scale while WebGL2 transmission,
 * frost diffusion, squircle bevel refraction, Fresnel rim, and a soft silver specular sweep
 * progressively emerge from undistorted desktop light (`uReveal: 0 -> 1`).
 */
export const MaterializeAnimation: EntranceStrategy = {
  id: 'materialize',
  contourMode: 'standard',
  materialMode: 'materialize',
  contentMode: 'glass_condense',

  prime(h, cfg) {
    const { w: W, h: H, r: R } = h.target();
    const restAttach = h.targetAttach?.() ?? 1;
    h.w.set(W);
    h.h.set(H);
    h.r.set(R);
    h.attach?.set(restAttach);
    h.sx.set(cfg.initialScale);
    h.sy.set(cfg.initialScale);
    h.y.set(restAttach > 0.5 ? 0 : -4);
    h.material.set(0);
    h.sweep.set(-0.35);
  },

  async play(ctx, cfg) {
    const { h, D, alive, target, setStage, drive } = ctx;
    const sc0 = cfg.initialScale;

    setStage('MATERIAL_REVEAL');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p <= 0.52) setStage('MATERIAL_REVEAL');
      else if (p <= 0.86) setStage('CONTENT_REVEAL');
      else setStage('GEOMETRY_SETTLE');

      const form = easeOutCubic(smoothstep(0.0, 0.72, p));
      const sc = lerp(sc0, 1.0, form);

      h.w.set(t.w);
      h.h.set(t.h);
      h.r.set(t.r);
      h.attach?.set(restAttach);
      h.sx.set(sc);
      h.sy.set(sc);
      const y = lerp(restAttach > 0.5 ? 0 : -4, 0, form);
      h.y.set(Math.abs(y) < 0.01 ? 0 : y);

      h.material.set(easeInOutSine(smoothstep(0.0, 0.82, p)));
      h.sweep.set(cfg.enableSpecularReveal ? lerp(-0.35, 1.35, smoothstep(0.14, 0.84, p)) : -1);
      h.content.set(cfg.enableContentReveal ? smoothstep(0.46, 0.94, p) : 1);
    });

    return alive();
  },
};
