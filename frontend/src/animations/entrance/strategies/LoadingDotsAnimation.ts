import { easeInOutSine, lerp, smoothstep, type EntranceStrategy } from './types.ts';

/** The dots need a beat to read as a loading indicator, so this preset runs 30% longer. */
const TIME_SCALE = 1.3;
const T_EMERGE = 0.4; // all five dots out
const T_MERGE_START = 0.52;
const T_MERGE_END = 0.82; // fused into the pill; the standard contour takes over
const T_CONTENT = 0.8;

/**
 * Loading Dots (the user's first sketch):
 * five small glass dots pop out from under the top edge one after another (left to right),
 * a loading hop runs along the row, then the dots grow, spread and fuse like liquid into the
 * pill. On the Notch the pill then joins the top edge and grows its ears; on the Dynamic Island
 * it glides down into its resting spot.
 */
export const LoadingDotsAnimation: EntranceStrategy = {
  id: 'loading_dots',
  contourMode: 'loading_dots',
  materialMode: 'loading_dots',
  contentMode: 'dots_merge',

  prime(h, cfg) {
    const t = h.target();
    const offsetY = h.topOffset?.() ?? 0;
    h.w.set(t.w);
    h.h.set(t.h);
    h.r.set(t.r);
    h.attach?.set(0);
    h.deform?.set(0); // merge
    h.deformPhase?.set(0); // emergence
    h.bulge?.set(0); // loading hop
    h.y.set(offsetY > 0 ? -offsetY : 0);
    h.material.set(cfg.initialOpacity);
  },

  async play(ctx, cfg) {
    const { h, D, alive, target, setStage, drive } = ctx;
    const notch = (h.targetAttach?.() ?? 1) > 0.5;
    let contourMode: 'loading_dots' | 'standard' = 'loading_dots';

    setStage('SHAPE_FORMATION');
    await drive(D * TIME_SCALE, (p) => {
      const t = target();
      const offsetY = h.topOffset?.() ?? 0;
      if (p > T_MERGE_START && p <= T_MERGE_END) setStage('MATERIAL_REVEAL');
      else if (p > T_MERGE_END && p <= 0.9) setStage('CONTENT_REVEAL');
      else if (p > 0.9) setStage('GEOMETRY_SETTLE');

      h.w.set(t.w);
      h.h.set(t.h);
      h.r.set(t.r);

      const merge = easeInOutSine(smoothstep(T_MERGE_START, T_MERGE_END, p));
      // Past the merge the contour is exactly the resting pill: hand over to the standard contour.
      // Decided from p alone (not a one-way flag) so the exit can run this timeline backwards.
      const contourHandedOver = p >= T_MERGE_END;
      const nextMode = contourHandedOver ? 'standard' : 'loading_dots';
      if (nextMode !== contourMode) {
        contourMode = nextMode;
        h.setContourMode?.(nextMode);
      }
      h.deformPhase?.set(Math.min(1, p / T_EMERGE));
      // `bulge` is the hop here, but the standard contour reads it as a bottom sag: zero it on handover.
      h.bulge?.set(contourHandedOver ? 0 : smoothstep(0.3, 0.56, p));
      h.deform?.set(contourHandedOver ? 0 : merge);

      // Notch: the pill already touches the top edge; it grows its ears. Island: glides down.
      h.attach?.set(notch ? smoothstep(0.84, 0.97, p) : 0);
      const y = notch ? 0 : lerp(offsetY > 0 ? -offsetY : 0, 0, easeInOutSine(smoothstep(0.5, 0.86, p)));
      h.y.set(y === 0 ? 0 : y);

      h.material.set(lerp(cfg.initialOpacity, 1, smoothstep(0, 0.55, p)));
      h.sweep.set(-1);
      h.content.set(cfg.enableContentReveal ? smoothstep(T_CONTENT, 1, p) : 1);
    });

    return alive();
  },
};
