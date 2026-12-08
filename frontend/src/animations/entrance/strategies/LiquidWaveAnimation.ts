import {
  easeInOutSine,
  easeOutExpo,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Liquid Wave:
 * Center-origin liquid band -> broad traveling sine wave crest propagates from center
 * toward left & right shoulders with synchronized specular highlight -> damps smoothly to calm.
 */
export const LiquidWaveAnimation: EntranceStrategy = {
  id: 'liquid_wave',
  contourMode: 'liquid_wave',
  materialMode: 'liquid_wave',
  contentMode: 'wave_reveal',

  prime(h, cfg) {
    const { w: W, h: H, r: R } = h.target();
    h.w.set(Math.max(70, W * 0.25));
    h.h.set(Math.max(20, H * 0.88));
    h.r.set(Math.min(R, H * 0.48));
    h.attach?.set(h.targetAttach?.() ?? 1);
    h.deform?.set(1);
    h.deformPhase?.set(0);
    h.material.set(Math.max(0.45, cfg.initialOpacity));
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const w0 = h.w.get();
    const h0 = h.h.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p > 0.35 && p <= 0.6) setStage('MATERIAL_REVEAL');
      else if (p > 0.6 && p <= 0.88) setStage('CONTENT_REVEAL');
      else if (p > 0.88) setStage('GEOMETRY_SETTLE');

      const wP = easeOutExpo(smoothstep(0.0, 0.68, p));
      const waveHeightBoost = Math.sin(smoothstep(0.05, 0.82, p) * Math.PI) * 10 * k;

      h.w.set(lerp(w0, t.w, wP));
      h.h.set(lerp(h0, t.h, smoothstep(0.1, 0.78, p)) + waveHeightBoost);
      h.r.set(lerp(Math.min(t.r, h0 * 0.48), t.r, smoothstep(0.15, 0.85, p)));
      h.attach?.set(restAttach);

      h.deformPhase?.set(p * 1.35);
      h.deform?.set(1 - easeInOutSine(smoothstep(0.42, 0.94, p)));
      h.material.set(lerp(Math.max(0.45, cfg.initialOpacity), 1, smoothstep(0.0, 0.62, p)));
      h.content.set(cfg.enableContentReveal ? smoothstep(0.52, 0.95, p) : 1);
    });

    return alive();
  },
};
