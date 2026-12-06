export const NOTCH_EAR_PX = 18;

/**
 * Generates the unified SVG fill & open edge-stroke path for an iMac / MacBook Notch
 * combining both top concave ears, vertical walls, and bottom squircle-like rounded corners
 * into ONE continuous shape (no separate side-ear boxes, no vertical seam).
 */
export function buildNotchPaths(
  innerWidth: number,
  height: number,
  radius: number,
  earPad = NOTCH_EAR_PX
): {
  totalWidth: number;
  curveE: number;
  curveR: number;
  xStart: number;
  xEnd: number;
  fillPath: string;
  edgePath: string;
} {
  const safeInnerW = Math.max(40, innerWidth);
  const safeH = Math.max(24, height);
  const totalWidth = safeInnerW + earPad * 2;
  const xL = earPad;
  const xR = earPad + safeInnerW;

  const curveE = Math.min(earPad, Math.max(8, safeH * 0.42));
  const curveR = Math.max(4, Math.min(radius, safeH - curveE - 0.5));
  const xStart = xL - curveE;
  const xEnd = xR + curveE;

  const openContour = [
    `M ${xStart.toFixed(2)} 0`,
    `C ${(xStart + curveE * 0.56).toFixed(2)} 0 ${xL.toFixed(2)} ${(curveE * 0.44).toFixed(2)} ${xL.toFixed(2)} ${curveE.toFixed(2)}`,
    `L ${xL.toFixed(2)} ${(safeH - curveR).toFixed(2)}`,
    `Q ${xL.toFixed(2)} ${safeH.toFixed(2)} ${(xL + curveR).toFixed(2)} ${safeH.toFixed(2)}`,
    `L ${(xR - curveR).toFixed(2)} ${safeH.toFixed(2)}`,
    `Q ${xR.toFixed(2)} ${safeH.toFixed(2)} ${xR.toFixed(2)} ${(safeH - curveR).toFixed(2)}`,
    `L ${xR.toFixed(2)} ${curveE.toFixed(2)}`,
    `C ${xR.toFixed(2)} ${(curveE * 0.44).toFixed(2)} ${(xR + curveE * 0.44).toFixed(2)} 0 ${xEnd.toFixed(2)} 0`,
  ].join(' ');

  return {
    totalWidth,
    curveE,
    curveR,
    xStart,
    xEnd,
    fillPath: `${openContour} Z`,
    edgePath: openContour,
  };
}
