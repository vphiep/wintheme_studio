import {
  easeInOutSine,
  easeOutCubic,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/**
 * Glass Unfold:
 * Razor-thin horizontal glass edge -> crisp horizontal opening -> smooth architectural
 * vertical unfolding with progressive corner curvature & sequential optical reveal (zero bounce).
 */
export const GlassUnfoldAnimation: EntranceStrategy = {
  id: 'glass_unfold',
  contourMode: 'glass_unfold',
  materialMode: 'glass_unfold',
  contentMode: 'unfold_reveal',

  prime(h, cfg) {
    const { w: W } = h.target();
    h.w.set(Math.max(48, W * Math.max(0.22, cfg.initialScale)));
    h.h.set(3);
    h.r.set(1.5);
    h.attach?.set(h.targetAttach?.() ?? 1);
    h.material.set(0.52);
    h.sweep.set(-0.4);
  },

  async play(ctx, cfg) {
    const { h, D, alive, target, setStage, drive } = ctx;
    const w0 = h.w.get();

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;

      if (p > 0.32 && p <= 0.64) setStage('MATERIAL_REVEAL');
      else if (p > 0.64 && p <= 0.9) setStage('CONTENT_REVEAL');
      else if (p > 0.9) setStage('GEOMETRY_SETTLE');

      const openX = easeInOutSine(smoothstep(0.0, 0.42, p));
      const unfoldY = easeOutCubic(smoothstep(0.24, 0.86, p));

      h.w.set(lerp(w0, t.w, openX));
      h.h.set(lerp(3, t.h, unfoldY));
      h.r.set(lerp(1.5, t.r, unfoldY));
      h.attach?.set(restAttach);

      h.material.set(lerp(0.52, 1, smoothstep(0.08, 0.85, p)));
      h.sweep.set(cfg.enableSpecularReveal ? lerp(-0.38, 1.38, smoothstep(0.12, 0.86, p)) : -1);
      h.content.set(cfg.enableContentReveal ? smoothstep(0.52, 0.96, p) : 1);
    });

    return alive();
  },
};
