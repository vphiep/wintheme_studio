export const NOTCH_EAR_PX = 18;

export type ContourDeformMode =
  | 'standard'
  | 'liquid_drop'
  | 'ink_splash'
  | 'morphing_blob'
  | 'liquid_wave'
  | 'liquid_drip'
  | 'glass_unfold'
  | 'gravity_pull'
  | 'loading_dots';

export interface SilhouettePathResult {
  totalWidth: number;
  curveE: number;
  curveR: number;
  xStart: number;
  xEnd: number;
  fillPath: string;
  edgePath: string;
  /** Top bezel edge segment (used to fade the top rim stroke cleanly when detaching into Dynamic Island). */
  topEdgePath: string;
  topEdgeOpacity: number;
}

const clamp01 = (n: number) => (Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : 0);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / Math.max(1e-4, e1 - e0));
  return t * t * (3 - 2 * t);
};
const fmt = (n: number) => n.toFixed(2);

/** Converts a closed loop of 2D points into a C1-continuous cubic Bézier SVG path. */
function catmullRomClosedPath(pts: [number, number][], tension = 0.45): string {
  const n = pts.length;
  if (n < 3) return '';
  const k = (2 * tension) / 6;
  const out: string[] = [`M ${fmt(pts[0][0])} ${fmt(pts[0][1])}`];
  for (let i = 0; i < n; i++) {
    const p0 = pts[(i - 1 + n) % n];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    const p3 = pts[(i + 2) % n];
    const c1x = p1[0] + (p2[0] - p0[0]) * k;
    const c1y = p1[1] + (p2[1] - p0[1]) * k;
    const c2x = p2[0] - (p3[0] - p1[0]) * k;
    const c2y = p2[1] - (p3[1] - p1[1]) * k;
    out.push(`C ${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(p2[0])} ${fmt(p2[1])}`);
  }
  out.push('Z');
  return out.join(' ');
}

/**
 * Arc-length parameterized point & outward normal along a rounded rectangle `[0..W] × [0..H]`.
 * Prevents point bunching on high-aspect-ratio shapes (e.g. 440×34) so Catmull-Rom curves stay smooth.
 */
function sampleCapsuleArc(
  u: number,
  W: number,
  H: number,
  r: number
): { x: number; y: number; nx: number; ny: number } {
  const rad = Math.max(1, Math.min(r, W * 0.48, H * 0.48));
  const straightX = Math.max(0.5, W - 2 * rad);
  const straightY = Math.max(0.5, H - 2 * rad);
  const quarterArc = (Math.PI * 0.5) * rad;
  const perim = 2 * straightX + 2 * straightY + 4 * quarterArc;
  let d = (((u % 1) + 1) % 1) * perim;

  // Top edge (left -> right)
  if (d < straightX) {
    return { x: rad + d, y: 0, nx: 0, ny: -1 };
  }
  d -= straightX;
  // Top-right arc
  if (d < quarterArc) {
    const a = -Math.PI * 0.5 + (d / quarterArc) * (Math.PI * 0.5);
    return {
      x: W - rad + Math.cos(a) * rad,
      y: rad + Math.sin(a) * rad,
      nx: Math.cos(a),
      ny: Math.sin(a),
    };
  }
  d -= quarterArc;
  // Right edge (top -> bottom)
  if (d < straightY) {
    return { x: W, y: rad + d, nx: 1, ny: 0 };
  }
  d -= straightY;
  // Bottom-right arc
  if (d < quarterArc) {
    const a = (d / quarterArc) * (Math.PI * 0.5);
    return {
      x: W - rad + Math.cos(a) * rad,
      y: H - rad + Math.sin(a) * rad,
      nx: Math.cos(a),
      ny: Math.sin(a),
    };
  }
  d -= quarterArc;
  // Bottom edge (right -> left)
  if (d < straightX) {
    return { x: W - rad - d, y: H, nx: 0, ny: 1 };
  }
  d -= straightX;
  // Bottom-left arc
  if (d < quarterArc) {
    const a = Math.PI * 0.5 + (d / quarterArc) * (Math.PI * 0.5);
    return {
      x: rad + Math.cos(a) * rad,
      y: H - rad + Math.sin(a) * rad,
      nx: Math.cos(a),
      ny: Math.sin(a),
    };
  }
  d -= quarterArc;
  // Left edge (bottom -> top)
  if (d < straightY) {
    return { x: 0, y: H - rad - d, nx: -1, ny: 0 };
  }
  d -= straightY;
  // Top-left arc
  const a = Math.PI + (d / Math.max(1e-4, quarterArc)) * (Math.PI * 0.5);
  return {
    x: rad + Math.cos(a) * rad,
    y: rad + Math.sin(a) * rad,
    nx: Math.cos(a),
    ny: Math.sin(a),
  };
}

/**
 * Unified continuous silhouette generator for both MacBook Notch (attach = 1) and
 * floating Dynamic Island (attach = 0), with smooth morphing between them and an
 * optional organic bottom liquid-meniscus bulge (`bulge` in 0..1) during expansion.
 */
export function buildUnifiedSilhouettePaths(
  outerWidth: number,
  height: number,
  radius: number,
  opts: { attach?: number; bulge?: number; earPad?: number } = {}
): SilhouettePathResult {
  const W = Math.max(6, outerWidth);
  const H = Math.max(2, height);
  const r = Math.max(0.5, radius);
  const a = clamp01(opts.attach ?? 1);
  const b = clamp01(opts.bulge ?? 0);
  const earPad = opts.earPad ?? NOTCH_EAR_PX;

  const maxEar = Math.min(earPad, W * 0.34);
  const ear = maxEar * a;
  const xL = ear;
  const xR = W - ear;
  const bodyW = Math.max(2, xR - xL);

  const curveE =
    a > 0.001 ? Math.min(maxEar, H * 0.5, Math.max(Math.min(8, maxEar), H * 0.42)) : 0;
  const islandR = Math.max(0.5, Math.min(r, H * 0.5, W * 0.5));
  const topY = lerp(islandR, curveE, a);

  const p0x = lerp(islandR, xL - curveE, a);
  const p1x = lerp(islandR * 0.4477, xL - curveE * 0.44, a);
  const p2x = lerp(0, xL, a);
  const p2y = lerp(islandR * 0.4477, curveE * 0.44, a);
  const p3x = p2x;
  const p3y = topY;

  const rawNotchBottomR = Math.max(
    Math.min(4, H * 0.25),
    Math.min(r, Math.max(0.5, H - curveE - 0.5), bodyW * 0.48)
  );
  const rawCurveR = lerp(islandR, rawNotchBottomR, a);

  const maxVerticalRoom = Math.max(0.3, H - topY - 0.2);
  const rawSag = Math.min(b * H * 0.32, maxVerticalRoom * 0.55);
  const useMeniscus = rawSag >= 0.08 && W - p3x * 2 > 3;
  const sag = useMeniscus ? rawSag : 0;
  const sideBottomY = H - sag;
  const curveR = Math.max(0.4, Math.min(rawCurveR, bodyW * 0.48, maxVerticalRoom - sag));
  const k = curveR * 0.4477;

  const xStart = p0x;
  const xEnd = W - p0x;
  const xRightWall = W - p3x;
  const xBotL = p3x + curveR;
  const xBotR = xRightWall - curveR;
  const hasVerticalWall = sideBottomY - curveR > p3y + 0.05;

  const parts: string[] = [
    `M ${fmt(xStart)} 0`,
    `C ${fmt(p1x)} 0 ${fmt(p2x)} ${fmt(p2y)} ${fmt(p3x)} ${fmt(p3y)}`,
  ];

  if (hasVerticalWall) {
    parts.push(`L ${fmt(p3x)} ${fmt(sideBottomY - curveR)}`);
  }
  parts.push(
    `C ${fmt(p3x)} ${fmt(sideBottomY - k)} ${fmt(p3x + k)} ${fmt(sideBottomY)} ${fmt(xBotL)} ${fmt(sideBottomY)}`
  );

  if (useMeniscus && xBotR - xBotL > 1) {
    const span = xBotR - xBotL;
    const midX = W * 0.5;
    parts.push(
      `C ${fmt(xBotL + span * 0.22)} ${fmt(sideBottomY)} ${fmt(midX - span * 0.22)} ${fmt(H)} ${fmt(midX)} ${fmt(H)}`,
      `C ${fmt(midX + span * 0.22)} ${fmt(H)} ${fmt(xBotR - span * 0.22)} ${fmt(sideBottomY)} ${fmt(xBotR)} ${fmt(sideBottomY)}`
    );
  } else {
    parts.push(`L ${fmt(xBotR)} ${fmt(sideBottomY)}`);
  }

  parts.push(
    `C ${fmt(xRightWall - k)} ${fmt(sideBottomY)} ${fmt(xRightWall)} ${fmt(sideBottomY - k)} ${fmt(xRightWall)} ${fmt(sideBottomY - curveR)}`
  );
  if (hasVerticalWall) {
    parts.push(`L ${fmt(xRightWall)} ${fmt(p3y)}`);
  }
  parts.push(
    `C ${fmt(xRightWall)} ${fmt(p2y)} ${fmt(W - p1x)} 0 ${fmt(xEnd)} 0`
  );

  const openContour = parts.join(' ');
  const topEdgePath = `M ${fmt(xEnd)} 0 L ${fmt(xStart)} 0`;

  return {
    totalWidth: W,
    curveE,
    curveR,
    xStart,
    xEnd,
    fillPath: `${openContour} Z`,
    edgePath: openContour,
    topEdgePath,
    topEdgeOpacity: 1 - a,
  };
}

/**
 * Strategy-aware silhouette contour generator.
 * Uses arc-length sampling and low-frequency sculptural Béziers so liquid deformations
 * look smooth and glass-like at any aspect ratio, never spiky or jagged.
 */
export function buildDeformedSilhouettePaths(
  outerWidth: number,
  height: number,
  radius: number,
  opts: {
    mode?: ContourDeformMode;
    attach?: number;
    bulge?: number;
    deform?: number;
    phase?: number;
    earPad?: number;
  } = {}
): SilhouettePathResult {
  const mode = opts.mode ?? 'standard';
  const deform = clamp01(opts.deform ?? 0);
  const phase = Number.isFinite(opts.phase) ? (opts.phase as number) : 0;
  const attach = clamp01(opts.attach ?? 1);
  const earPad = opts.earPad ?? NOTCH_EAR_PX;

  if (mode === 'loading_dots') {
    // `phase` = row emergence, `bulge` = loading hop, `deform` = merge into the pill.
    return buildLoadingDotsPaths(outerWidth, height, radius, {
      emerge: phase,
      hop: clamp01(opts.bulge ?? 0),
      merge: deform,
    });
  }

  if (mode === 'gravity_pull') {
    // `deform` = centre pull, `bulge` = surface-tension ripple amplitude, `phase` = ripple travel.
    return buildGravityPullPaths(outerWidth, height, radius, {
      attach,
      pull: deform,
      ripple: clamp01(opts.bulge ?? 0),
      phase,
      earPad,
    });
  }

  const base = buildUnifiedSilhouettePaths(outerWidth, height, radius, {
    attach,
    bulge: opts.bulge,
    earPad,
  });

  if (mode === 'standard' || mode === 'glass_unfold' || deform <= 0.004) {
    return base;
  }

  const W = Math.max(6, outerWidth);
  const H = Math.max(2, height);

  if (mode === 'liquid_drop') {
    // Smooth pear-shaped falling teardrop (phase 0) -> soft impact lens (phase 1) -> resting shape.
    const N = 32;
    const pts: [number, number][] = [];
    const squash = clamp01(phase);
    const inset = Math.min(3, Math.min(W, H) * 0.1);
    for (let i = 0; i < N; i++) {
      const u = i / N;
      const cap = sampleCapsuleArc(u, W, H, radius);
      const yNorm = (cap.y / H) * 2 - 1; // -1 top .. +1 bottom
      // Teardrop narrows gently near top, widens into round drop at bottom.
      const dropX = 0.34 + 0.66 * smoothstep(-1.0, 0.35, yNorm);
      const impactX = 0.86 + 0.14 * (1 - yNorm * yNorm);
      const scaleX = lerp(dropX, impactX, squash);
      const tx = W * 0.5 + (cap.x - W * 0.5) * scaleX;
      const ty = Math.max(inset * 0.25, Math.min(H - inset * 0.25, cap.y));
      pts.push([lerp(cap.x, tx, deform), lerp(cap.y, ty, deform)]);
    }
    const path = catmullRomClosedPath(pts, 0.45);
    return {
      ...base,
      xStart: 0,
      xEnd: W,
      fillPath: path,
      edgePath: path,
      topEdgePath: 'M 0 0 L 0 0',
      topEdgeOpacity: 0,
    };
  }

  if (mode === 'ink_splash' || mode === 'morphing_blob') {
    // Arc-length sampled low-frequency organic fluid contours — zero jagged spikes on wide bars.
    const N = 36;
    const padX = Math.min(W * 0.12, Math.max(2, H * 0.28)) * deform;
    const padY = Math.min(H * 0.18, 6) * deform;
    const innerW = Math.max(4, W - padX * 2);
    const innerH = Math.max(2, H - padY * 2);
    const pts: [number, number][] = [];

    for (let i = 0; i < N; i++) {
      const u = i / N;
      const phi = u * Math.PI * 2;
      const cap = sampleCapsuleArc(u, innerW, innerH, Math.min(radius, innerH * 0.5));
      const baseX = padX + cap.x;
      const baseY = padY + cap.y;

      let disp = 0;
      if (mode === 'ink_splash') {
        // 3 smooth merging organic lobes (left, center, right) settling smoothly.
        const merge = 1 - 0.55 * clamp01(phase);
        disp =
          deform *
          merge *
          (0.55 * Math.sin(3 * phi + phase * 2.2) +
            0.3 * Math.cos(2 * phi - phase * 1.6) +
            0.15 * Math.sin(4 * phi + 0.7));
      } else {
        // Morphing blob: asymmetric left vs right end fullness & gentle S-curve.
        const xNorm = (baseX - W * 0.5) / Math.max(1, W * 0.5);
        const endBias = xNorm < 0 ? Math.sin(phase * Math.PI * 1.2) : Math.cos(phase * Math.PI * 0.9);
        disp =
          deform *
          (0.55 * Math.sin(2 * phi + phase * 2.4) + 0.35 * endBias * Math.cos(phi));
      }

      const ox = cap.nx * padX * disp;
      const oy = cap.ny * padY * disp;
      pts.push([
        Math.max(0.5, Math.min(W - 0.5, baseX + ox)),
        Math.max(0.5, Math.min(H - 0.5, baseY + oy)),
      ]);
    }

    const path = catmullRomClosedPath(pts, 0.45);
    return {
      ...base,
      xStart: 0,
      xEnd: W,
      fillPath: path,
      edgePath: path,
      topEdgePath: 'M 0 0 L 0 0',
      topEdgeOpacity: 0,
    };
  }

  // Top-anchored or full-contour wave / multi-lobe drip modes
  const maxEar = Math.min(earPad, W * 0.34);
  const ear = maxEar * attach;
  const xL = ear;
  const xR = W - ear;
  const span = Math.max(4, xR - xL);
  const curveE =
    attach > 0.001 ? Math.min(maxEar, H * 0.5, Math.max(Math.min(8, maxEar), H * 0.42)) : 0;
  const islandR = Math.max(0.5, Math.min(radius, H * 0.5, W * 0.5));
  const topY = lerp(islandR, curveE, attach);
  const p0x = lerp(islandR, xL - curveE, attach);
  const p1x = lerp(islandR * 0.4477, xL - curveE * 0.44, attach);
  const p2x = lerp(0, xL, attach);
  const p2y = lerp(islandR * 0.4477, curveE * 0.44, attach);
  const p3x = p2x;
  const p3y = topY;
  const xStart = p0x;
  const xEnd = W - p0x;
  const xRightWall = W - p3x;

  if (mode === 'liquid_wave') {
    // Clean, broad center-out traveling wave (1.5 smooth crests, zero sawtooth).
    const samples = 21;
    const waveRoom = Math.max(2, (H - topY - 2) * 0.42);
    const front = phase * 1.15;
    const botPts: [number, number][] = [];
    for (let i = 0; i < samples; i++) {
      const u = i / (samples - 1);
      const x = lerp(p3x + 3, xRightWall - 3, u);
      const dist = Math.abs(u - 0.5) * 2;
      const env = Math.exp(-Math.pow((dist - front * 0.85) * 2.1, 2));
      const crest = Math.cos((dist * 2.2 - phase * 3.4) * Math.PI);
      const edgeTaper = smoothstep(0.0, 0.18, u) * smoothstep(1.0, 0.82, u);
      const dy = (0.5 - 0.5 * crest) * waveRoom * deform * (0.35 + 0.65 * env) * edgeTaper;
      botPts.push([x, Math.max(topY + 2, H - dy)]);
    }

    const parts: string[] = [
      `M ${fmt(xStart)} 0`,
      `C ${fmt(p1x)} 0 ${fmt(p2x)} ${fmt(p2y)} ${fmt(p3x)} ${fmt(p3y)}`,
    ];
    const k = (2 * 0.45) / 6;
    parts.push(`L ${fmt(botPts[0][0])} ${fmt(botPts[0][1])}`);
    for (let i = 0; i < botPts.length - 1; i++) {
      const p0 = botPts[Math.max(0, i - 1)];
      const p1 = botPts[i];
      const p2 = botPts[i + 1];
      const p3 = botPts[Math.min(botPts.length - 1, i + 2)];
      parts.push(
        `C ${fmt(p1[0] + (p2[0] - p0[0]) * k)} ${fmt(p1[1] + (p2[1] - p0[1]) * k)} ${fmt(
          p2[0] - (p3[0] - p1[0]) * k
        )} ${fmt(p2[1] - (p3[1] - p1[1]) * k)} ${fmt(p2[0])} ${fmt(p2[1])}`
      );
    }
    parts.push(
      `L ${fmt(xRightWall)} ${fmt(p3y)}`,
      `C ${fmt(xRightWall)} ${fmt(p2y)} ${fmt(W - p1x)} 0 ${fmt(xEnd)} 0`
    );
    const openContour = parts.join(' ');
    return {
      totalWidth: W,
      curveE,
      curveR: base.curveR,
      xStart,
      xEnd,
      fillPath: `${openContour} Z`,
      edgePath: openContour,
      topEdgePath: `M ${fmt(xEnd)} 0 L ${fmt(xStart)} 0`,
      topEdgeOpacity: 1 - attach,
    };
  }

  // mode === 'liquid_drip': Smooth viscous multi-lobe dripping curtain from the user's sketch.
  // Uses rounded meniscus fillets at cusps so lobes look like smooth molten/liquid glass.
  const shelfY = Math.min(H * 0.5, Math.max(p3y + 2.5, H * 0.34));
  const dripRange = Math.max(2, H - shelfY);
  const grow = smoothstep(0.0, 0.36, phase);
  const anchors: [number, number][] = [
    [0.0, 0.14],
    [0.11, 0.64], // Lobe 1 (left medium drip)
    [0.21, 0.2],  // Rounded cusp 1
    [0.30, 0.44], // Lobe 2 (inner-left drip)
    [0.39, 0.16], // Rounded cusp 2
    [0.52, 1.0],  // Lobe 3 (deep center drop)
    [0.64, 0.18], // Rounded cusp 3
    [0.71, 0.36], // Lobe 4 (inner-right drip)
    [0.78, 0.24], // Rounded cusp 4
    [0.89, 0.46], // Lobe 5 (outer-right drip)
    [1.0, 0.12],
  ];

  const resolvedPts = anchors.map(([u, d], idx) => {
    const x = p3x + u * span;
    const isPeak = idx % 2 === 1;
    const wobble = isPeak ? 0.03 * Math.sin(phase * 6.5 + u * 8.0) * deform : 0;
    const dripY = shelfY + Math.max(0, Math.min(1, d * (0.2 + 0.8 * grow) + wobble)) * dripRange;
    return { x, y: lerp(H, dripY, deform) };
  });

  const parts: string[] = [
    `M ${fmt(xStart)} 0`,
    `C ${fmt(p1x)} 0 ${fmt(p2x)} ${fmt(p2y)} ${fmt(p3x)} ${fmt(p3y)}`,
    `L ${fmt(resolvedPts[0].x)} ${fmt(resolvedPts[0].y)}`,
  ];

  // Smooth horizontal-tangent S-curves at every lobe & cusp prevent sharp stroke collisions.
  for (let i = 0; i < resolvedPts.length - 1; i++) {
    const a0 = resolvedPts[i];
    const a1 = resolvedPts[i + 1];
    const dx = a1.x - a0.x;
    parts.push(
      `C ${fmt(a0.x + dx * 0.46)} ${fmt(a0.y)} ${fmt(a1.x - dx * 0.46)} ${fmt(a1.y)} ${fmt(a1.x)} ${fmt(a1.y)}`
    );
  }

  parts.push(
    `L ${fmt(xRightWall)} ${fmt(p3y)}`,
    `C ${fmt(xRightWall)} ${fmt(p2y)} ${fmt(W - p1x)} 0 ${fmt(xEnd)} 0`
  );

  const openContour = parts.join(' ');
  return {
    totalWidth: W,
    curveE,
    curveR: base.curveR,
    xStart,
    xEnd,
    fillPath: `${openContour} Z`,
    edgePath: openContour,
    topEdgePath: `M ${fmt(xEnd)} 0 L ${fmt(xStart)} 0`,
    topEdgeOpacity: 1 - attach,
  };
}

/**
 * Generates the unified SVG fill & open edge-stroke path for an iMac / MacBook Notch
 * combining both top concave ears, vertical walls, and bottom squircle-like rounded corners
 * into ONE continuous shape (no separate side-ear boxes, no vertical seam).
 */
export function buildNotchPaths(
  innerWidth: number,
  height: number,
  radius: number,
  earPad = NOTCH_EAR_PX,
  bulge = 0
): SilhouettePathResult {
  const safeInnerW = Math.max(4, innerWidth);
  const safeH = Math.max(2, height);
  const totalWidth = safeInnerW + earPad * 2;
  return buildUnifiedSilhouettePaths(totalWidth, safeH, radius, {
    attach: 1,
    bulge,
    earPad,
  });
}

/**
 * Gravity Pull contour: the top boundary (ears or island cap) stays exactly where the resting
 * silhouette has it, and only the lower contour is deformed.
 *
 * - `pull` (0..1): how strongly the centre leads. The shoulders (where the lower contour meets
 *   the side walls) hang at a fraction of the depth and catch up as `pull` relaxes to 0.
 * - `ripple` (0..1) and `phase`: a damped surface-tension dimple travelling outward from the
 *   centre towards both shoulders. It only ever lifts the contour, so the deepest point is
 *   always the box height and nothing is clipped.
 *
 * Built from exact Hermite cubic segments on an analytic profile, so the lower contour is C1
 * continuous into both rounded shoulders. At pull = ripple = 0 it returns the resting
 * silhouette unchanged, so handing back to the standard contour never pops.
 */
export function buildGravityPullPaths(
  outerWidth: number,
  height: number,
  radius: number,
  opts: { attach?: number; pull?: number; ripple?: number; phase?: number; earPad?: number } = {}
): SilhouettePathResult {
  const W = Math.max(6, outerWidth);
  const H = Math.max(2, height);
  const attach = clamp01(opts.attach ?? 1);
  const pull = clamp01(opts.pull ?? 0);
  const ripple = clamp01(opts.ripple ?? 0);
  const phase = Number.isFinite(opts.phase) ? (opts.phase as number) : 0;
  const earPad = opts.earPad ?? NOTCH_EAR_PX;

  const rest = buildUnifiedSilhouettePaths(W, H, radius, { attach, bulge: 0, earPad });
  if (pull <= 0.002 && ripple <= 0.002) return rest;

  // Top boundary: identical construction to buildUnifiedSilhouettePaths.
  const maxEar = Math.min(earPad, W * 0.34);
  const xL = maxEar * attach;
  const curveE = rest.curveE;
  const islandR = Math.max(0.5, Math.min(radius, H * 0.5, W * 0.5));
  const wallTopY = lerp(islandR, curveE, attach);
  const p1x = lerp(islandR * 0.4477, xL - curveE * 0.44, attach);
  const p2x = lerp(0, xL, attach);
  const p2y = lerp(islandR * 0.4477, curveE * 0.44, attach);
  const wallX = p2x;
  const rightWallX = W - wallX;
  const bodyW = Math.max(2, rightWallX - wallX);

  // Shoulders hang shallow while the centre leads, then deepen to the full height.
  const shoulderY = Math.max(wallTopY + 1.2, lerp(H, H * 0.3, pull));
  const cr = Math.max(0.5, Math.min(rest.curveR, bodyW * 0.3, shoulderY - wallTopY - 0.3));
  const xa = wallX + cr;
  const xb = rightWallX - cr;
  const mid = (xa + xb) * 0.5;
  const half = Math.max(1, (xb - xa) * 0.5);
  // A strong pull narrows the hanging region to the centre; relaxing widens it to a flat floor.
  const plateau = (1 - pull) * 0.92;
  const rippleAmp = Math.min(H * 0.08, 3.5) * ripple;
  const yMin = wallTopY + 1;

  const profile = (x: number) => {
    const u = Math.min(1, Math.abs(x - mid) / half);
    const bell = 1 - smoothstep(plateau, 1, u);
    const base = shoulderY + (H - shoulderY) * bell;
    // One broad upward-only dimple per side (range -amp..0) travelling outward as `phase` grows;
    // a single long wavelength reads as surface tension, several short ones read as a cartoon.
    const front = phase * 0.9;
    const wave = Math.exp(-Math.pow((u - front) / 0.22, 2));
    const taper = 1 - smoothstep(0.72, 1, u);
    return Math.max(yMin, Math.min(H, base - rippleAmp * wave * taper));
  };
  const slope = (x: number) => (profile(x + 0.5) - profile(x - 0.5)) / 1;

  const yA = profile(xa);
  const yB = profile(xb);
  const c = cr * 0.5523;

  const parts: string[] = [
    `M ${fmt(rest.xStart)} 0`,
    `C ${fmt(p1x)} 0 ${fmt(p2x)} ${fmt(p2y)} ${fmt(wallX)} ${fmt(wallTopY)}`,
  ];
  if (yA - cr > wallTopY + 0.05) parts.push(`L ${fmt(wallX)} ${fmt(yA - cr)}`);
  parts.push(
    `C ${fmt(wallX)} ${fmt(yA - cr + c)} ${fmt(xa - c)} ${fmt(yA - slope(xa) * c)} ${fmt(xa)} ${fmt(yA)}`
  );

  // Lower contour: Hermite -> cubic Bézier on the analytic profile (exact tangents, C1).
  const N = 24;
  let px = xa;
  let py = yA;
  let pm = slope(xa);
  for (let i = 1; i <= N; i++) {
    const x = lerp(xa, xb, i / N);
    const y = i === N ? yB : profile(x);
    const m = slope(x);
    const d = (x - px) / 3;
    parts.push(
      `C ${fmt(px + d)} ${fmt(py + pm * d)} ${fmt(x - d)} ${fmt(y - m * d)} ${fmt(x)} ${fmt(y)}`
    );
    px = x;
    py = y;
    pm = m;
  }

  parts.push(
    `C ${fmt(xb + c)} ${fmt(yB + slope(xb) * c)} ${fmt(rightWallX)} ${fmt(yB - cr + c)} ${fmt(rightWallX)} ${fmt(yB - cr)}`
  );
  if (yB - cr > wallTopY + 0.05) parts.push(`L ${fmt(rightWallX)} ${fmt(wallTopY)}`);
  parts.push(`C ${fmt(rightWallX)} ${fmt(p2y)} ${fmt(W - p1x)} 0 ${fmt(rest.xEnd)} 0`);

  const openContour = parts.join(' ');
  return {
    ...rest,
    curveR: cr,
    fillPath: `${openContour} Z`,
    edgePath: openContour,
  };
}

const LOADING_DOT_COUNT = 5;

/** Overshooting ease used for each dot popping out from under the top edge. */
const easeOutBack = (x: number) => {
  const t = clamp01(x);
  const c1 = 1.4;
  return 1 + (c1 + 1) * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Closed cubic-Bézier circle subpath (clockwise in screen space). */
function circleSubpath(cx: number, cy: number, r: number): string {
  const k = r * 0.5523;
  return (
    `M ${fmt(cx + r)} ${fmt(cy)} ` +
    `C ${fmt(cx + r)} ${fmt(cy + k)} ${fmt(cx + k)} ${fmt(cy + r)} ${fmt(cx)} ${fmt(cy + r)} ` +
    `C ${fmt(cx - k)} ${fmt(cy + r)} ${fmt(cx - r)} ${fmt(cy + k)} ${fmt(cx - r)} ${fmt(cy)} ` +
    `C ${fmt(cx - r)} ${fmt(cy - k)} ${fmt(cx - k)} ${fmt(cy - r)} ${fmt(cx)} ${fmt(cy - r)} ` +
    `C ${fmt(cx + k)} ${fmt(cy - r)} ${fmt(cx + r)} ${fmt(cy - k)} ${fmt(cx + r)} ${fmt(cy)} Z`
  );
}

/**
 * Loading Dots contour (the user's "loading dot" sketch), in the box `[0..W] × [0..H]` of the
 * resting floating pill:
 *
 * - `emerge` (0..1): five small glass dots pop out from above the box top one after another,
 *   left to right, each with a small overshoot. Parts above y = 0 are off screen.
 * - `hop` (0..1): one loading-indicator hop travels along the row.
 * - `merge` (0..1): the dots grow, spread across the width and fuse like liquid (metaball field
 *   with a growing goo weight), ending exactly on the rounded pill of radius `radius`, so the
 *   standard contour can take over without a visible change.
 */
export function buildLoadingDotsPaths(
  outerWidth: number,
  height: number,
  radius: number,
  opts: { emerge?: number; hop?: number; merge?: number } = {}
): SilhouettePathResult {
  const W = Math.max(6, outerWidth);
  const H = Math.max(2, height);
  const emerge = Number.isFinite(opts.emerge) ? clamp01(opts.emerge as number) : 0;
  const hop = clamp01(opts.hop ?? 0);
  const merge = clamp01(opts.merge ?? 0);
  const n = LOADING_DOT_COUNT;
  const rd = Math.max(4, Math.min(7, H * 0.19));
  const R = Math.max(1, Math.min(radius, H * 0.5, W * 0.5));
  const yRow = rd + 3;
  const spacing = rd * 3.4;

  const dots = Array.from({ length: n }, (_, i) => {
    const e = smoothstep(i * 0.11, i * 0.11 + 0.56, emerge);
    const hopP = clamp01((hop * 1.7 - i * 0.17) / 0.5);
    const y = lerp(-rd * 1.2, yRow, easeOutBack(e)) + rd * 0.7 * Math.sin(Math.PI * hopP);
    const x0 = W * 0.5 + (i - (n - 1) / 2) * spacing;
    const xF = lerp(R, W - R, i / (n - 1));
    return { x: lerp(x0, xF, merge), y: lerp(y, H * 0.5, merge), r: lerp(rd, R, merge) };
  });

  const empty = {
    totalWidth: W,
    curveE: 0,
    curveR: R,
    xStart: 0,
    xEnd: W,
    topEdgePath: 'M 0 0 L 0 0',
    topEdgeOpacity: 0,
  };

  if (merge <= 0.001) {
    const path = dots.map((d) => circleSubpath(d.x, d.y, d.r)).join(' ');
    return { ...empty, fillPath: path, edgePath: path };
  }

  // Metaball merge on a common centre line (the row is aligned before merging starts).
  const cy = lerp(yRow, H * 0.5, merge);
  const goo = smoothstep(0.05, 0.6, merge);
  const capsule = smoothstep(0.4, 0.92, merge);
  const rr = Math.max(0.5, Math.min(radius, H * 0.5, W * 0.5));
  const maxR = Math.max(...dots.map((d) => d.r));
  const field = (x: number, dy: number) => {
    let mx = 0;
    let sum = 0;
    for (const d of dots) {
      const f = (d.r * d.r) / ((x - d.x) * (x - d.x) + dy * dy + 1e-6);
      sum += f;
      if (f > mx) mx = f;
    }
    return mx + goo * (sum - mx);
  };
  const gooHalf = (x: number) => {
    if (field(x, 0) < 1) return 0;
    let lo = 0;
    let hi = maxR * 2.5;
    for (let i = 0; i < 22; i++) {
      const mid = (lo + hi) * 0.5;
      if (field(x, mid) >= 1) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  const capHalf = (x: number) => {
    const dx = Math.min(x, W - x);
    if (dx < 0) return 0;
    if (dx >= rr) return H * 0.5;
    return H * 0.5 - rr + Math.sqrt(Math.max(0, rr * rr - (rr - dx) * (rr - dx)));
  };
  const half = (x: number) => lerp(gooHalf(x), capHalf(x), capsule);

  // Connected components along x, then a smooth closed loop around each.
  const x0 = Math.min(0, ...dots.map((d) => d.x - d.r)) - 1;
  const x1 = Math.max(W, ...dots.map((d) => d.x + d.r)) + 1;
  const step = 0.75;
  const runs: [number, number][] = [];
  let start: number | null = null;
  for (let x = x0; x <= x1 + step; x += step) {
    const inside = x <= x1 && half(x) > 0.01;
    if (inside && start === null) start = x;
    if (!inside && start !== null) {
      runs.push([start, x - step]);
      start = null;
    }
  }
  const refine = (a: number, b: number) => {
    // a outside, b inside (or vice versa): bisect to the edge.
    let lo = a;
    let hi = b;
    const loIn = half(lo) > 0.01;
    for (let i = 0; i < 18; i++) {
      const mid = (lo + hi) * 0.5;
      if ((half(mid) > 0.01) === loIn) lo = mid;
      else hi = mid;
    }
    return (lo + hi) * 0.5;
  };

  const subpaths: string[] = [];
  for (const [a0, b0] of runs) {
    const a = refine(a0 - step, a0);
    const b = refine(b0, b0 + step);
    if (b - a < 0.5) continue;
    const N = 36;
    const upper: [number, number][] = [];
    const lower: [number, number][] = [];
    for (let k = 0; k <= N; k++) {
      const x = a + (b - a) * (1 - Math.cos((Math.PI * k) / N)) * 0.5;
      const hh = k === 0 || k === N ? 0 : half(x);
      upper.push([x, cy - hh]);
      if (k > 0 && k < N) lower.push([x, cy + hh]);
    }
    subpaths.push(catmullRomClosedPath([...upper, ...lower.reverse()], 0.45));
  }
  const path = subpaths.join(' ');
  return { ...empty, fillPath: path, edgePath: path };
}
