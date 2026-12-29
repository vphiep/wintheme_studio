/*
 * Light around a black hole that does not turn (Schwarzschild), in units of its horizon radius.
 *
 * A ray stays in one plane, so its whole path depends on a single number: how far off-centre it
 * is aimed (`b`). All paths are therefore worked out once, as a table over `b` and the angle
 * travelled around the hole, and the shader only has to look up where a ray crosses the disc.
 */

/** Rays aimed closer than this fall in: the edge of the shadow. */
export const SHADOW = (3 * Math.sqrt(3)) / 2;
/** Distance of the eye. */
export const EYE = 26;
/** Rays further out than this are not needed. */
export const REACH = 22;
/** Angle covered by the table: enough for a third pass through the disc. */
export const TURN = 9.6;

export interface LightPaths {
  width: number;
  height: number;
  /**
   * Pairs of floats, one row per angle: 1 / distance from the hole (above 1: swallowed, below 0:
   * gone), and how much the finished path is bent in all (radians, 0 if swallowed).
   */
  data: Float32Array;
}

/** Where on the table (0..1) rays aimed at `b` are: much finer around the shadow's edge. */
export function aimToColumn(b: number): number {
  const t = Math.cbrt(Math.abs(b - SHADOW) / (b > SHADOW ? REACH - SHADOW : SHADOW));
  return 0.5 + 0.5 * (b > SHADOW ? t : -t);
}

export function columnToAim(x: number): number {
  const t = x * 2 - 1;
  return t > 0 ? SHADOW + (REACH - SHADOW) * t ** 3 : SHADOW * (1 + t ** 3);
}

/** Angle between the line of sight to the hole and a ray aimed at `b`. */
export function aimToAngle(b: number): number {
  return Math.asin(Math.min(1, (b * Math.sqrt(1 - 1 / EYE)) / EYE));
}

export function lightPaths(width: number, height: number): LightPaths {
  const data = new Float32Array(width * height * 2);
  const pull = (u: number) => 1.5 * u * u - u;
  const row = TURN / height;
  for (let x = 0; x < width; x++) {
    const b = columnToAim((x + 0.5) / width);
    let u = 1 / EYE;
    let v = Math.sqrt(Math.max(0, 1 / (b * b) - u * u * (1 - u)));
    let angle = 0;
    let bend = 0;
    let state: 'flying' | 'swallowed' | 'gone' = 'flying';
    for (let y = 0; y < height; y++) {
      const until = (y + 0.5) * row;
      // Rays aimed near the middle dive in almost at once: smaller steps.
      const steps = b < 1.5 ? 6 : 2;
      const h = (until - angle) / steps;
      for (let i = 0; i < steps && state === 'flying'; i++) {
        const k1 = pull(u);
        const k2 = pull(u + (h / 2) * v);
        const k3 = pull(u + (h / 2) * v + (h * h * k1) / 4);
        const k4 = pull(u + h * v + (h * h * k2) / 2);
        const before = u;
        u += h * v + (h * h * (k1 + k2 + k3)) / 6;
        v += (h * (k1 + 2 * k2 + 2 * k3 + k4)) / 6;
        if (u >= 1) state = 'swallowed';
        else if (u <= 0) {
          state = 'gone';
          const end = angle + h * (i + before / (before - u));
          bend = end - (Math.PI - aimToAngle(b));
        }
      }
      angle = until;
      if (state === 'swallowed') u = 1.5;
      else if (state === 'gone') u = Math.min(u, -0.02);
      data[(y * width + x) * 2] = u;
    }
    if (state === 'gone') for (let y = 0; y < height; y++) data[(y * width + x) * 2 + 1] = bend;
  }
  return { width, height, data };
}

/**
 * Seamless noise for the disc and the sky, 8 bits per channel: long streaks, clouds, thin
 * filaments (all stretched along x, the direction the disc turns) and even fog.
 */
export function grainTexture(width: number, height: number, random: () => number): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  const layers: Array<{ cells: [number, number]; octaves: number; ridged?: boolean }> = [
    { cells: [4, 16], octaves: 5 },
    { cells: [3, 5], octaves: 5 },
    { cells: [3, 26], octaves: 4, ridged: true },
    { cells: [4, 8], octaves: 5 },
  ];
  const sum = new Float32Array(width * height);
  layers.forEach(({ cells, octaves, ridged }, channel) => {
    sum.fill(0);
    let weight = 1;
    let total = 0;
    for (let o = 0; o < octaves; o++) {
      const cx = cells[0] << o;
      const cy = cells[1] << o;
      if (cy > height / 2) break;
      const grid = Float32Array.from({ length: cx * cy }, random);
      const curve = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
      for (let y = 0; y < height; y++) {
        const fy = (y / height) * cy;
        const y0 = Math.floor(fy);
        const wy = curve(fy - y0);
        const r0 = y0 * cx;
        const r1 = ((y0 + 1) % cy) * cx;
        for (let x = 0; x < width; x++) {
          const fx = (x / width) * cx;
          const x0 = Math.floor(fx);
          const x1 = (x0 + 1) % cx;
          const wx = curve(fx - x0);
          const top = grid[r0 + x0] + (grid[r0 + x1] - grid[r0 + x0]) * wx;
          const low = grid[r1 + x0] + (grid[r1 + x1] - grid[r1 + x0]) * wx;
          const n = top + (low - top) * wy;
          sum[y * width + x] += (ridged ? 1 - Math.abs(n * 2 - 1) : n) * weight;
        }
      }
      total += weight;
      weight *= 0.55;
    }
    // Stretch to the full range: every layer uses all 256 steps.
    let min = Infinity;
    let max = -Infinity;
    for (const v of sum) {
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const scale = total > 0 && max > min ? 255 / (max - min) : 0;
    for (let i = 0; i < sum.length; i++) out[i * 4 + channel] = Math.round((sum[i] - min) * scale);
  });
  return out;
}
