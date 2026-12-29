/**
 * Edge-directed upscaling for tiny cover thumbnails, used only when no sharper cover exists.
 *
 * Browsers enlarge a 100 px cover with a plain bilinear filter: soft everywhere, with stair-steps
 * on diagonals. This follows AMD's FSR 1 "EASU" filter: a Lanczos-like kernel stretched along the
 * local edge direction, clamped to its neighbours so it never rings, applied in 2x steps, then a
 * light contrast-adaptive sharpening. It cannot invent detail, it keeps contours crisp.
 */

/** Tightly packed RGB floats in 0..1. */
export interface RgbImage {
  width: number;
  height: number;
  data: Float32Array;
}

/** How long one slice of work may hold the main thread. */
const SLICE_MS = 6;

/** The twelve taps around the four nearest pixels (offsets from the top-left one). */
const TAPS: ReadonlyArray<readonly [number, number]> = [
  [0, -1], [1, -1],
  [-1, 0], [0, 0], [1, 0], [2, 0],
  [-1, 1], [0, 1], [1, 1], [2, 1],
  [0, 2], [1, 2],
];

function lumaPlane(img: RgbImage): Float32Array {
  const out = new Float32Array(img.width * img.height);
  for (let i = 0, p = 0; i < out.length; i++, p += 3) {
    out[i] = img.data[p] * 0.299 + img.data[p + 1] * 0.587 + img.data[p + 2] * 0.114;
  }
  return out;
}

/** Rows `y0..y1` of the enlarged image. */
function upscaleRows(src: RgbImage, luma: Float32Array, dst: RgbImage, y0: number, y1: number): void {
  const { width: sw, height: sh, data } = src;
  const cx = (x: number) => (x < 0 ? 0 : x >= sw ? sw - 1 : x);
  const cy = (y: number) => (y < 0 ? 0 : y >= sh ? sh - 1 : y);
  const L = (x: number, y: number) => luma[cy(y) * sw + cx(x)];
  const sx = sw / dst.width;
  const sy = sh / dst.height;

  for (let y = y0; y < y1; y++) {
    const py = (y + 0.5) * sy - 0.5;
    const fy = Math.floor(py);
    const ty = py - fy;
    for (let x = 0; x < dst.width; x++) {
      const px = (x + 0.5) * sx - 0.5;
      const fx = Math.floor(px);
      const tx = px - fx;

      // Edge direction and strength, blended over the four nearest pixels.
      let dirX = 0;
      let dirY = 0;
      let len = 0;
      for (let k = 0; k < 4; k++) {
        const ox = k & 1;
        const oy = k >> 1;
        const w = (ox ? tx : 1 - tx) * (oy ? ty : 1 - ty);
        const c = L(fx + ox, fy + oy);
        const l = L(fx + ox - 1, fy + oy);
        const r = L(fx + ox + 1, fy + oy);
        const u = L(fx + ox, fy + oy - 1);
        const d = L(fx + ox, fy + oy + 1);
        const gx = r - l;
        const gy = d - u;
        const ex = Math.min(1, Math.abs(gx) / Math.max(1e-5, Math.abs(r - c), Math.abs(c - l)));
        const ey = Math.min(1, Math.abs(gy) / Math.max(1e-5, Math.abs(d - c), Math.abs(c - u)));
        dirX += gx * w;
        dirY += gy * w;
        len += (ex * ex + ey * ey) * w;
      }
      const norm = dirX * dirX + dirY * dirY;
      if (norm < 1 / 32768) {
        dirX = 1;
        dirY = 0;
      } else {
        const inv = 1 / Math.sqrt(norm);
        dirX *= inv;
        dirY *= inv;
      }
      len *= 0.5;
      len *= len;
      const stretch = 1 / Math.max(Math.abs(dirX), Math.abs(dirY));
      const lenX = 1 + (stretch - 1) * len;
      const lenY = 1 - 0.5 * len;
      const lobe = 0.5 - 0.29 * len;
      const clip = 1 / lobe;

      let r = 0;
      let g = 0;
      let b = 0;
      let sum = 0;
      let r0 = 1, g0 = 1, b0 = 1, r1 = 0, g1 = 0, b1 = 0;
      for (const [ox, oy] of TAPS) {
        const dx = ox - tx;
        const dy = oy - ty;
        const vx = (dx * dirX + dy * dirY) * lenX;
        const vy = (dy * dirX - dx * dirY) * lenY;
        const d2 = Math.min(vx * vx + vy * vy, clip);
        const wb = 0.4 * d2 - 1;
        const wa = lobe * d2 - 1;
        const w = (1.5625 * wb * wb - 0.5625) * wa * wa;
        const p = (cy(fy + oy) * sw + cx(fx + ox)) * 3;
        const cr = data[p];
        const cg = data[p + 1];
        const cb = data[p + 2];
        r += cr * w;
        g += cg * w;
        b += cb * w;
        sum += w;
        if (ox >= 0 && ox <= 1 && oy >= 0 && oy <= 1) {
          r0 = Math.min(r0, cr); r1 = Math.max(r1, cr);
          g0 = Math.min(g0, cg); g1 = Math.max(g1, cg);
          b0 = Math.min(b0, cb); b1 = Math.max(b1, cb);
        }
      }
      const o = (y * dst.width + x) * 3;
      dst.data[o] = Math.min(r1, Math.max(r0, r / sum));
      dst.data[o + 1] = Math.min(g1, Math.max(g0, g / sum));
      dst.data[o + 2] = Math.min(b1, Math.max(b0, b / sum));
    }
  }
}

/** Contrast-adaptive sharpening: strong on soft areas, held back where there is contrast already. */
function sharpenRows(src: RgbImage, dst: RgbImage, y0: number, y1: number, amount: number): void {
  const { width: w, height: h, data } = src;
  for (let y = y0; y < y1; y++) {
    const up = Math.max(0, y - 1) * w;
    const mid = y * w;
    const down = Math.min(h - 1, y + 1) * w;
    for (let x = 0; x < w; x++) {
      const left = Math.max(0, x - 1);
      const right = Math.min(w - 1, x + 1);
      for (let c = 0; c < 3; c++) {
        const e = data[(mid + x) * 3 + c];
        const a = data[(up + x) * 3 + c];
        const b = data[(mid + left) * 3 + c];
        const d = data[(mid + right) * 3 + c];
        const f = data[(down + x) * 3 + c];
        const lo = Math.min(a, b, d, e, f);
        const hi = Math.max(a, b, d, e, f);
        const room = Math.sqrt(Math.max(0, Math.min(lo, 1 - hi) / Math.max(hi, 1e-4)));
        const k = -room * amount;
        const v = (e + (a + b + d + f) * k) / (1 + 4 * k);
        dst.data[(mid + x) * 3 + c] = Math.min(1, Math.max(0, v));
      }
    }
  }
}

const blank = (width: number, height: number): RgbImage => ({
  width,
  height,
  data: new Float32Array(width * height * 3),
});

/** Yields to the browser between slices, so playback animations never notice the work. */
async function sliced(rows: number, work: (y0: number, y1: number) => void): Promise<void> {
  let y = 0;
  while (y < rows) {
    const start = performance.now();
    do {
      const next = Math.min(rows, y + 4);
      work(y, next);
      y = next;
    } while (y < rows && performance.now() - start < SLICE_MS);
    if (y < rows) await new Promise((r) => setTimeout(r, 0));
  }
}

/** Enlarges in 2x steps until the short side reaches `target` px. */
export async function upscaleRgb(src: RgbImage, target: number): Promise<RgbImage> {
  let img = src;
  while (Math.min(img.width, img.height) < target) {
    const k = Math.min(2, target / Math.min(img.width, img.height));
    const from = img;
    const to = blank(Math.round(from.width * k), Math.round(from.height * k));
    const luma = lumaPlane(from);
    await sliced(to.height, (a, b) => upscaleRows(from, luma, to, a, b));
    const sharp = blank(to.width, to.height);
    await sliced(to.height, (a, b) => sharpenRows(to, sharp, a, b, 0.11));
    img = sharp;
  }
  return img;
}

/** Enlarged copy of an image element as a JPEG blob (null when the canvas is unavailable). */
export async function upscaleImage(source: HTMLImageElement, target: number): Promise<Blob | null> {
  const w = source.naturalWidth;
  const h = source.naturalHeight;
  if (!w || !h) return null;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(source, 0, 0);
  const px = ctx.getImageData(0, 0, w, h).data;
  const src = blank(w, h);
  for (let i = 0, p = 0; p < src.data.length; i += 4, p += 3) {
    src.data[p] = px[i] / 255;
    src.data[p + 1] = px[i + 1] / 255;
    src.data[p + 2] = px[i + 2] / 255;
  }
  const big = await upscaleRgb(src, target);
  canvas.width = big.width;
  canvas.height = big.height;
  const out = ctx.createImageData(big.width, big.height);
  for (let i = 0, p = 0; p < big.data.length; i += 4, p += 3) {
    out.data[i] = big.data[p] * 255 + 0.5;
    out.data[i + 1] = big.data[p + 1] * 255 + 0.5;
    out.data[i + 2] = big.data[p + 2] * 255 + 0.5;
    out.data[i + 3] = 255;
  }
  ctx.putImageData(out, 0, 0);
  // A share of the plain enlargement on top: fine texture (hair, fabric) keeps its softness instead
  // of turning into brush strokes, while edges stay crisp.
  ctx.globalAlpha = 0.3;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.93));
}
