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
 * Liquid Drip (user's multi-lobe dripping sketch):
 * Viscous glass film along top edge -> 5 smooth asymmetric molten-glass drops ooze downward ->
 * surface tension smoothly pulls the drops up with a soft elastic cushion into the Notch/Island.
 */
export const LiquidDripAnimation: EntranceStrategy = {
  id: 'liquid_drip',
  contourMode: 'liquid_drip',
  materialMode: 'liquid_drip',
  contentMode: 'drip_merge',

  prime(h, cfg) {
    const { w: W, h: H } = h.target();
    const offsetY = h.topOffset?.() ?? 0;
    h.w.set(Math.max(90, W * 0.52));
    h.h.set(Math.max(10, H * 0.34));
    h.r.set(Math.max(5, H * 0.32));
    h.attach?.set(1);
    h.deform?.set(1);
    h.deformPhase?.set(0);
    h.y.set(offsetY > 0 ? -offsetY : 0);
    h.material.set(Math.max(0.52, cfg.initialOpacity));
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

      if (p > 0.4 && p <= 0.65) setStage('MATERIAL_REVEAL');
      else if (p > 0.65 && p <= 0.88) setStage('CONTENT_REVEAL');
      else if (p > 0.88) setStage('GEOMETRY_SETTLE');

      const wP = easeOutExpo(smoothstep(0.0, 0.45, p));
      h.w.set(lerp(w0, t.w, wP));
      h.r.set(lerp(Math.max(5, h0 * 0.32), t.r, smoothstep(0.3, 0.9, p)));

      // Smooth single-arc drip height: rises from h0 to dripPeak around p=0.38, then retracts cleanly to t.h.
      const dripPeak = Math.max(t.h + 22 * Math.max(0.45, k), t.h * (1.45 + 0.25 * k));
      const grow = easeOutCubic(smoothstep(0.0, 0.38, p));
      const retract = easeInOutSine(smoothstep(0.36, 0.88, p));
      const curH = p < 0.38 ? lerp(h0, dripPeak, grow) : lerp(dripPeak, t.h, retract);
      h.h.set(curH);

      // Deform holds strong through drip peak, then coalesces smoothly to 0.
      const deformVal = 1 - easeInOutSine(smoothstep(0.36, 0.9, p));
      h.deform?.set(clamp01(deformVal));
      h.deformPhase?.set(p);

      const detachP = easeInOutSine(smoothstep(0.58, 0.96, p));
      h.attach?.set(lerp(1, restAttach, detachP));
      const curY = lerp(offsetY > 0 ? -offsetY : 0, 0, detachP);
      h.y.set(curY === 0 ? 0 : curY);

      h.material.set(lerp(Math.max(0.52, cfg.initialOpacity), 1, smoothstep(0.0, 0.65, p)));
      h.sweep.set(cfg.enableSpecularReveal ? lerp(-0.35, 1.35, smoothstep(0.2, 0.85, p)) : -1);
      h.content.set(cfg.enableContentReveal ? smoothstep(0.62, 0.96, p) : 1);
    });

    return alive();
  },
};
