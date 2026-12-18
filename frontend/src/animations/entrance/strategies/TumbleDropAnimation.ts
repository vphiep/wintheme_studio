import {
  clamp01,
  easeInOutSine,
  easeOutCubic,
  lerp,
  smoothstep,
  type EntranceStrategy,
} from './types.ts';

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Horizontal spread with a small, single overshoot that is gone before the end. */
const spread = (x: number, overshoot: number) => {
  const t = clamp01(x);
  return easeOutCubic(t) + overshoot * 0.12 * Math.sin(Math.PI * clamp01(t * 1.25));
};

/**
 * Tumble Drop (the user's second sketch): a small glass square falls from above the top edge,
 * tumbling a quarter turn, lands with a short squash and spreads sideways into the pill.
 * On the Notch it lands just below the edge, then rises while spreading, joins the edge and
 * grows its concave ears.
 */
export const TumbleDropAnimation: EntranceStrategy = {
  id: 'tumble_drop',
  contourMode: 'standard',
  materialMode: 'tumble_drop',
  contentMode: 'tumble_land',

  prime(h, cfg) {
    const { h: H } = h.target();
    const notch = (h.targetAttach?.() ?? 1) > 0.5;
    const offsetY = h.topOffset?.() ?? 0;
    const s = clamp(H * 0.9, 22, 34);
    h.w.set(s);
    h.h.set(s);
    h.r.set(s * 0.24);
    // Starts just above the top edge: the surface rests at (or ~16 px below) the edge, so a longer
    // off-screen fall would hide the whole tumble.
    h.y.set(notch ? -s * 1.05 : -(offsetY + s * 0.75));
    h.attach?.set(0);
    h.rot?.set(0);
    h.deformPhase?.set(0);
    h.material.set(cfg.initialOpacity);
  },

  async play(ctx, cfg) {
    const { h, D, k, alive, target, setStage, drive } = ctx;
    const notch = (h.targetAttach?.() ?? 1) > 0.5;
    const size = h.w.get();
    const y0 = h.y.get();
    const r0 = h.r.get();
    const over = cfg.overshoot;

    setStage('SHAPE_FORMATION');
    await drive(D, (p) => {
      const t = target();
      const isNotch = (h.targetAttach?.() ?? (notch ? 1 : 0)) > 0.5;
      if (p > 0.45 && p <= 0.68) setStage('MATERIAL_REVEAL');
      else if (p > 0.68 && p <= 0.84) setStage('CONTENT_REVEAL');
      else if (p > 0.84) setStage('GEOMETRY_SETTLE');

      // 1. Gravity fall with a quarter-turn tumble that lands strictly while still a 1:1 square
      //    so the 90° -> 0° symmetry reset at p = 0.46 is completely invisible.
      const fall = clamp01(p / 0.46);
      const landY = isNotch ? size * 0.3 : 0;
      h.rot?.set(fall >= 1 ? 0 : 90 * smoothstep(0, 1, fall));
      // 2. Short squash strictly AFTER landing (p > 0.46) so the square never flips mid-squash.
      const squash =
        p <= 0.46
          ? 0
          : Math.exp(-Math.pow((p - 0.52) / 0.045, 2)) * smoothstep(0.46, 0.5, p) * k;
      const wS = size * (1 + 0.28 * squash);
      const hS = size * (1 - 0.24 * squash);
      // 3. Spread sideways into the pill (Notch: rising into the edge and growing its ears).
      h.w.set(lerp(wS, t.w, spread((p - 0.5) / 0.42, over)));
      h.h.set(lerp(hS, t.h, smoothstep(0.5, 0.82, p)));
      h.r.set(lerp(r0, t.r, smoothstep(0.5, 0.78, p)));
      if (fall < 1) {
        h.y.set(lerp(y0, landY, Math.pow(fall, 1.5)));
      } else {
        const rise = easeInOutSine(smoothstep(0.52, 0.7, p));
        const y = lerp(landY, 0, rise);
        h.y.set(Math.abs(y) < 0.01 ? 0 : y);
      }
      h.attach?.set(isNotch ? smoothstep(0.58, 0.76, p) : 0);

      h.deformPhase?.set(p);
      h.material.set(lerp(cfg.initialOpacity, 1, smoothstep(0, 0.6, p)));
      h.sweep.set(-1);
      h.content.set(cfg.enableContentReveal ? smoothstep(0.7, 1, p) : 1);
    });

    return alive();
  },
};
