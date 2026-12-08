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
    const dropH = Math.max(32, H * (1.15 + 0.15 * k));
    h.w.set(dropW);
    h.h.set(dropH);
    h.r.set(Math.max(dropH, R));
    h.attach?.set(0);
    h.deform?.set(1);
    h.deformPhase?.set(0);
    h.y.set(cfg.initialOffsetY - H * 1.35);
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

      // Gravity fall (0..0.34) -> impact squash & spread (0.34..1.0)
      const fallP = clamp01(p / 0.34);
      const yFall = lerp(startY, 0, fallP * fallP);
      const spreadP = easeOutCubic(smoothstep(0.32, 0.88, p));
      // Impact squash impulse peaking right around p=0.38
      const impact = Math.exp(-Math.pow((p - 0.38) / 0.09, 2));
      const rebound = Math.sin(clamp01((p - 0.36) / 0.64) * Math.PI * 2.2) * Math.exp(-3.5 * clamp01((p - 0.36) / 0.64));

      const wSpread = lerp(startW, t.w, spreadP) * (1 + 0.04 * k * rebound);
      const hFall = lerp(startH, Math.max(startH * 1.15, t.h * 1.25), fallP);
      const hSpread = lerp(t.h * (1 - 0.35 * k * impact), t.h * (1 + 0.06 * k * rebound), smoothstep(0.36, 0.92, p));

      h.y.set(p < 0.34 ? yFall : 0);
      h.w.set(p < 0.34 ? lerp(startW, startW * 0.86, fallP) : wSpread);
      h.h.set(p < 0.34 ? hFall : hSpread);
      h.r.set(lerp(Math.max(startH, t.r), t.r, spreadP));

      h.deformPhase?.set(smoothstep(0.28, 0.45, p));
      h.deform?.set(1 - easeInOutSine(smoothstep(0.38, 0.88, p)));
      h.attach?.set(lerp(0, restAttach, easeInOutSine(smoothstep(0.5, 0.95, p))));
      h.material.set(lerp(Math.max(0.55, cfg.initialOpacity), 1, smoothstep(0.0, 0.55, p)));
      h.content.set(cfg.enableContentReveal ? smoothstep(0.66, 0.98, p) : 1);
    });

    return alive();
  },
};
