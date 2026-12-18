import {
  clamp01,
  easeInOutSine,
  easeOutCubic,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Liquid Drop:
 * Teardrop glass bead accelerates downward -> smooth impact squash & lateral puddle spread ->
 * damped rebound into Notch/Island silhouette -> content pops in after impact & settling.
 */
export const LiquidDropAnimation: EntranceStrategy = {
  id: 'liquid_drop',
  contourMode: 'liquid_drop',
  materialMode: 'liquid_drop',
  contentMode: 'impact_settle',

  prime(h, cfg) {
    const { h: H, r: R } = h.target();
    const k = cfg.deformationIntensity;
    const dropW = Math.max(26, Math.min(34, H * 0.85));
    const dropH = Math.max(32, Math.min(H * (1.15 + 0.15 * k), H + 16));
    h.w.set(dropW);
    h.h.set(dropH);
    h.r.set(Math.max(dropH * 0.5, R));
    h.attach?.set(0);
    h.deform?.set(1);
    h.deformPhase?.set(0);
    h.y.set(cfg.initialOffsetY - Math.min(H * 1.35, 64));
    h.material.set(Math.max(0.55, cfg.initialOpacity));
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const startY = h.y.get();
    const startW = h.w.get();
    const startH = h.h.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p > 0.34 && p <= 0.68) setStage('MATERIAL_REVEAL');
      else if (p > 0.68 && p <= 0.9) setStage('CONTENT_REVEAL');
      else if (p > 0.9) setStage('GEOMETRY_SETTLE');

      // C1-continuous gravity fall -> impact squash & lateral spread (eliminates the p=0.34 snap)
      const fallP = clamp01(p / 0.34);
      const landBlend = smoothstep(0.28, 0.4, p);
      const spreadP = easeOutCubic(smoothstep(0.32, 0.88, p));
      const impact = Math.exp(-Math.pow((p - 0.38) / 0.085, 2));
      const reboundT = clamp01((p - 0.36) / 0.64);
      const rebound =
        Math.sin(reboundT * Math.PI * 2.0) *
        Math.exp(-3.8 * reboundT) *
        (1 - smoothstep(0.86, 1.0, p));

      const wFall = lerp(startW, startW * 0.88, fallP);
      const wSpread = lerp(startW * 0.88, t.w, spreadP) * (1 + 0.035 * k * rebound);
      const hFall = lerp(startH, Math.min(startH * 1.12, t.h + 18), fallP);
      const hSpread =
        t.h * (1 - 0.26 * k * impact) + Math.min(t.h * 0.055, 10) * k * rebound;
      const yVal = lerp(startY, 0, fallP * fallP) * (1 - landBlend);

      h.y.set(Math.abs(yVal) < 0.01 ? 0 : yVal);
      h.w.set(lerp(wFall, wSpread, landBlend));
      h.h.set(lerp(hFall, hSpread, landBlend));
      h.r.set(lerp(Math.max(startH * 0.5, t.r), t.r, spreadP));

      h.deformPhase?.set(smoothstep(0.28, 0.45, p));
      h.deform?.set(1 - easeInOutSine(smoothstep(0.38, 0.88, p)));
      h.attach?.set(lerp(0, restAttach, easeInOutSine(smoothstep(0.5, 0.95, p))));
      h.material.set(lerp(Math.max(0.55, cfg.initialOpacity), 1, smoothstep(0.0, 0.55, p)));
      h.content.set(cfg.enableContentReveal ? smoothstep(0.66, 0.98, p) : 1);
    });

    return alive();
  },
};
