import {
  clamp01,
  easeInOutSine,
  easeOutCubic,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

/** Phase boundaries as fractions of the whole timeline (900 ms default). */
const T_PEAK = 0.4; // gravity activation + downward stretch end at maximum depth (~360 ms)
const T_FORM = 0.62; // shoulders formed (~560 ms)
const T_CONTENT = 0.74; // content starts once the silhouette has formed (~670 ms)

/**
 * Gravity Pull: dark liquid glass pulled down from the top edge.
 *
 * 1. Gravity activation: a shallow, narrow film hangs from the top edge; the centre starts to fall
 *    with increasing speed while the shoulders stay shallow.
 * 2. Downward stretch: the centre accelerates to slightly beyond the resting depth while the
 *    film widens and the shoulders begin to hang.
 * 3. Gravity formation: the pull relaxes, so the shoulders deepen into the final curves and the
 *    lower contour flattens into the resting floor.
 * 4. Surface tension: the centre retracts slightly above its rest depth and settles, while a small
 *    damped dimple travels from the centre out to both shoulders.
 * 5. Content reveal: staggered, only after the silhouette has formed; content never deforms.
 *
 * The top boundary never moves: only the lower contour is deformed (contour mode `gravity_pull`).
 */
export const GravityPullAnimation: EntranceStrategy = {
  id: 'gravity_pull',
  contourMode: 'gravity_pull',
  materialMode: 'gravity_pull',
  contentMode: 'gravity_settle',

  prime(h, cfg) {
    const { w: W, h: H, r: R } = h.target();
    const offsetY = h.topOffset?.() ?? 0;
    h.w.set(Math.max(64, W * 0.58));
    h.h.set(Math.max(4, H * 0.16));
    h.r.set(R);
    h.attach?.set(1);
    h.deform?.set(1);
    h.bulge?.set(0);
    h.deformPhase?.set(0);
    h.y.set(offsetY > 0 ? -offsetY : 0);
    h.material.set(cfg.initialOpacity);
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const w0 = h.w.get();
    const h0 = h.h.get();
    const over = cfg.overshoot;
    const pullMax = 0.6 + 0.4 * k;

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const restAttach = h.targetAttach?.() ?? 1;
      const offsetY = h.topOffset?.() ?? 0;

      if (p > T_PEAK && p <= T_FORM) setStage('MATERIAL_REVEAL');
      else if (p > T_FORM && p <= T_CONTENT) setStage('GEOMETRY_SETTLE');
      else if (p > T_CONTENT) setStage('CONTENT_REVEAL');

      // Width: the film widens progressively, slower than the centre falls.
      h.w.set(lerp(w0, t.w, easeOutCubic(smoothstep(0.04, T_FORM, p))));
      h.r.set(t.r);

      // Centre depth: gravity acceleration to the peak (capped to stay inside OVERLAY_PAD_BOTTOM),
      // then a damped surface-tension recovery that dips slightly above rest before settling exactly.
      const overPx = Math.min(t.h * over, 20);
      const peak = t.h + overPx;
      let depth: number;
      if (p < T_PEAK) {
        const s = smoothstep(0, 1, p / T_PEAK);
        depth = lerp(h0, peak, Math.pow(s, 1.7));
      } else {
        const tau = (p - T_PEAK) / (1 - T_PEAK);
        const osc = Math.exp(-2.6 * tau) * Math.cos(5.2 * tau);
        depth = t.h + overPx * osc * (1 - smoothstep(0.86, 1, p));
      }
      h.h.set(depth);

      // Centre-led pull starts cleanly at 1 (matching prime) and relaxes so shoulders form.
      const relax = 0.78 * smoothstep(0.18, 0.66, p) + 0.22 * smoothstep(0.58, 0.9, p);
      const activePull = lerp(1, pullMax, smoothstep(0, 0.14, p));
      h.deform?.set(clamp01(activePull * (1 - relax)));

      // Surface tension: a dimple travels outward from the centre and fades out.
      const ripple = smoothstep(0.5, T_FORM, p) * (1 - smoothstep(0.66, 0.92, p));
      h.bulge?.set(clamp01(ripple * (0.45 + 0.55 * k)));
      h.deformPhase?.set(Math.max(0, (p - 0.5) * 3.4));

      // Floating Dynamic Island: pulled from the top edge, then detaches into its resting spot.
      const detach = easeInOutSine(smoothstep(0.6, 0.96, p));
      h.attach?.set(lerp(1, restAttach, detach));
      const y = lerp(offsetY > 0 ? -offsetY : 0, 0, detach);
      h.y.set(y === 0 ? 0 : y);

      // Material is already glass when it starts moving: no fade-in, just the last few percent.
      h.material.set(
        lerp(cfg.initialOpacity, 0.985, smoothstep(0, 0.42, p)) + 0.015 * smoothstep(0.9, 1, p)
      );
      h.sweep.set(-1);
      h.content.set(cfg.enableContentReveal ? smoothstep(T_CONTENT, 1, p) : 1);
    });

    return alive();
  },
};
