import {
  STARRY_NIGHT_SWIRL_CENTERS,
  STARRY_NIGHT_VISUAL_CALIBRATION,
  computeStarryNight3DCamera,
  computeStarryNightTriangleCount,
  resolveStarryNightQualityConfig,
  type StarryNightCameraSpring,
  type StarryNightQualityConfig,
  type StarryNightRenderStage,
} from './starryNightModel.ts';
import type { GlassPerformanceQuality } from '../../../design-system/liquid-glass/LiquidGlassEngine';

/**
 * Per-frame input parameters for the image-preserving 3D Starry Night fluid surface renderer.
 * All animation state lives outside React so 60fps rendering triggers zero React commits.
 */
export interface StarryNight3DFrameParams {
  width: number;
  height: number;
  dpr: number;
  radius: number;
  time: number;
  /** Active focal viewport `(uMin, uSpan, vMin, vSpan)` inside the original painting. */
  viewport: readonly [number, number, number, number];
  /** State-aware 3D wave amplitude restraint multiplier (`0.46..1.0`). */
  motionScale?: number;
  /**
   * Verification & production render stage:
   * - `'neutral'` (Stage A): displacement=0, neutral camera, zero lighting/glow/scrim (1:1 source).
   * - `'static-3d'` (Stage B): image-derived 3D depth relief & impasto normal shading, wave=0, time=0.
   * - `'animated'` (Stage C, default): full brushstroke-guided 3D fluid motion & breathing starlight.
   */
  renderStage?: StarryNightRenderStage;
  hover: number;
  flowSpeed: number;
  celestialGlow: number;
  refraction: number;
  specular: number;
  edgeLighting: number;
  scrimStrength: number;
  pointerX: number;
  pointerY: number;
  cameraSpring: StarryNightCameraSpring;
  audioBass: number;
  audioAmp: number;
  audioBeat: number;
  performanceQuality: GlassPerformanceQuality;
  hasArt: boolean;
  artworkTexture: WebGLTexture;
}

export interface StarryNightSubdividedGrid {
  uvs: Float32Array;
  indices: Uint16Array;
  vertexCount: number;
  triangleCount: number;
}

/**
 * Watertight subdivided triangle mesh builder with alternating diagonal triangulation
 * to avoid directional shading bias on curved impasto ridges.
 */
export function buildStarryNightGrid(cols: number, rows: number): StarryNightSubdividedGrid {
  const c = Math.max(2, Math.floor(cols));
  const r = Math.max(2, Math.floor(rows));
  const vx = c + 1;
  const vy = r + 1;
  const vertexCount = vx * vy;
  const uvs = new Float32Array(vertexCount * 2);

  let p = 0;
  for (let iy = 0; iy < vy; iy++) {
    const v = iy / r;
    for (let ix = 0; ix < vx; ix++) {
      const u = ix / c;
      uvs[p++] = u;
      uvs[p++] = v;
    }
  }

  const triangleCount = c * r * 2;
  const indices = new Uint16Array(triangleCount * 3);
  let idx = 0;
  for (let iy = 0; iy < r; iy++) {
    for (let ix = 0; ix < c; ix++) {
      const a = iy * vx + ix;
      const b = a + 1;
      const d = (iy + 1) * vx + ix;
      const e = d + 1;
      if (((ix + iy) & 1) === 0) {
        indices[idx++] = a;
        indices[idx++] = b;
        indices[idx++] = e;
        indices[idx++] = a;
        indices[idx++] = e;
        indices[idx++] = d;
      } else {
        indices[idx++] = a;
        indices[idx++] = b;
        indices[idx++] = d;
        indices[idx++] = b;
        indices[idx++] = e;
        indices[idx++] = d;
      }
    }
  }

  return { uvs, indices, vertexCount, triangleCount };
}

// ---- Image-Derived Depth, Brushstroke Structure-Tensor Direction, Mobility & Celestial Maps -----

export interface StarryNightImageMaps {
  width: number;
  height: number;
  /**
   * Texture 1 (RGBA8):
   * - R: Full-surface 3D depth/elevation across sky, stars/moon, cypress, mountains, and village.
   * - G: Region-calibrated fluid mobility (sky swirls HIGH, stars MED, cypress LOW, village VERY LOW).
   * - B: Orientation-aware impasto brushstroke micro-relief.
   * - A: Image-derived celestial luminescence mask (crescent moon + 11 painted stars).
   */
  depthMobilityData: Uint8Array;
  /**
   * Texture 2 (RGBA8):
   * - R, G: Sign-aligned 2D structure-tensor brushstroke tangent `(tx, ty)` encoded as `0.5 + 0.5 * t`.
   * - B: Brushstroke directional coherence `(λ1 - λ2) / (λ1 + λ2)`.
   * - A: Continuous semantic region weight (`0` village → `0.28` cypress → `0.58` celestial → `1.0` sky).
   */
  flowDirectionData: Uint8Array;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep01(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-5, e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Separable 2D triangle/box smoother producing organic, seam-free regional transitions. */
function smoothField2D(
  src: Float32Array,
  w: number,
  h: number,
  radius: number,
  passes: number
): Float32Array {
  let cur = new Float32Array(src);
  let tmp = new Float32Array(w * h);
  const diam = radius * 2 + 1;

  for (let pass = 0; pass < passes; pass++) {
    for (let y = 0; y < h; y++) {
      const row = y * w;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        sum += cur[row + Math.max(0, Math.min(w - 1, k))];
      }
      for (let x = 0; x < w; x++) {
        tmp[row + x] = sum / diam;
        const removeIdx = Math.max(0, Math.min(w - 1, x - radius));
        const addIdx = Math.max(0, Math.min(w - 1, x + radius + 1));
        sum += cur[row + addIdx] - cur[row + removeIdx];
      }
    }
    for (let x = 0; x < w; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        sum += tmp[Math.max(0, Math.min(h - 1, k)) * w + x];
      }
      for (let y = 0; y < h; y++) {
        cur[y * w + x] = sum / diam;
        const removeY = Math.max(0, Math.min(h - 1, y - radius));
        const addY = Math.max(0, Math.min(h - 1, y + radius + 1));
        sum += tmp[addY * w + x] - tmp[removeY * w + x];
      }
    }
  }
  return cur;
}

/**
 * Smooth macro guide vector derived from Van Gogh's interlocking sky spiral topology,
 * used ONLY to disambiguate the 180-degree `±t` eigenvector sign of the image's own
 * 2D structure-tensor brushstroke direction field so adjacent vertices never flip phase.
 */
function macroBrushstrokeSignGuide(
  u: number,
  v: number,
  aspectInv: number,
  cypressWeight: number
): [number, number] {
  const c1 = STARRY_NIGHT_SWIRL_CENTERS.primary;
  const c2 = STARRY_NIGHT_SWIRL_CENTERS.secondary;

  // Primary clockwise central vortex (image coordinates: +u right, +v down)
  const dx1 = u - c1.u;
  const dy1 = (v - c1.v) * aspectInv;
  const r1 = Math.hypot(dx1, dy1) + 0.025;
  const w1 = Math.exp(-(r1 * r1) / (0.145 * 0.145));

  // Secondary interlocking counter-clockwise vortex
  const dx2 = u - c2.u;
  const dy2 = (v - c2.v) * aspectInv;
  const r2 = Math.hypot(dx2, dy2) + 0.025;
  const w2 = Math.exp(-(r2 * r2) / (0.125 * 0.125));

  // Crescent moon halo circulation (u ≈ 0.885, v ≈ 0.175)
  const dxM = u - 0.885;
  const dyM = (v - 0.175) * aspectInv;
  const rM = Math.hypot(dxM, dyM) + 0.025;
  const wM = Math.exp(-(rM * rM) / (0.115 * 0.115));

  const vortexDom = clamp01(Math.max(w1 * 1.15, w2 * 1.10, wM * 0.95));
  const riverW = 1 - 0.82 * vortexDom;

  let gx = 0.92 * riverW;
  let gy = -0.22 * Math.sin((u - 0.14) * 4.4) * riverW;

  gx += ((-dy1 / r1) * 1.35 - (dx1 / r1) * 0.22) * w1;
  gy += ((dx1 / r1) * 1.35 - (dy1 / r1) * 0.22) * w1;

  gx += ((dy2 / r2) * 1.25 - (dx2 / r2) * 0.18) * w2;
  gy += ((-dx2 / r2) * 1.25 - (dy2 / r2) * 0.18) * w2;

  gx += (-dyM / rM) * 0.95 * wM;
  gy += (dxM / rM) * 0.95 * wM;

  // Dark cypress rises vertically upward (-v in top-down UV coordinates)
  gx = gx * (1 - cypressWeight) + 0.06 * cypressWeight;
  gy = gy * (1 - cypressWeight) + -0.99 * cypressWeight;

  const len = Math.hypot(gx, gy) || 1;
  return [gx / len, gy / len];
}

/**
 * Pure pixel-level analyzer deriving cached GPU maps ONCE from *The Starry Night*'s actual pixels:
 * - Full-surface 3D elevation (swirling sky ridges/valleys, volumetric star/moon domes, foreground cypress, grounded village).
 * - Multi-scale 2D structure-tensor brushstroke direction field + coherence.
 * - Spatially calibrated fluid mobility map (Sky Swirls HIGH > Star Halos MED > Cypress LOW > Village VERY LOW).
 * - Orientation-aware impasto micro-relief + isolated celestial luminescence mask.
 */
export function computeStarryNightImageMaps(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): StarryNightImageMaps {
  const n = width * height;
  const luma = new Float32Array(n);
  const tensorScalar = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4] / 255;
    const g = rgba[i * 4 + 1] / 255;
    const b = rgba[i * 4 + 2] / 255;
    luma[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    // Weighted luminance+chroma scalar gives crisp structure tensors across cobalt, cyan, gold, and cypress strokes
    tensorScalar[i] = 0.28 * r + 0.52 * g + 0.20 * b;
  }

  // 1. Derive sky-to-Alpilles mountain/village horizon profile directly from image pixels
  const horizonCol = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const u = x / width;
    let hV = 0.68 - 0.15 * smoothstep01(0.68, 0.98, u) + 0.04 * smoothstep01(0.32, 0.55, u);
    if (u > 0.36) {
      const yStart = Math.round(height * 0.46);
      const yEnd = Math.round(height * 0.80);
      for (let y = yStart; y < yEnd; y++) {
        const idx = y * width + x;
        const b = rgba[idx * 4 + 2] / 255;
        if (luma[idx] < 0.23 && b < 0.36) {
          let darkBelow = 0;
          for (let k = 1; k <= 5; k++) {
            const yy = Math.min(height - 1, y + k);
            if (luma[yy * width + x] < 0.30) darkBelow++;
          }
          if (darkBelow >= 4) {
            hV = y / height;
            break;
          }
        }
      }
    }
    horizonCol[x] = hV;
  }
  const horizonSmooth = new Float32Array(width);
  const hRad = Math.max(2, Math.round(width * 0.04));
  for (let x = 0; x < width; x++) {
    let s = 0;
    let c = 0;
    for (let dx = -hRad; dx <= hRad; dx++) {
      s += horizonCol[Math.max(0, Math.min(width - 1, x + dx))];
      c++;
    }
    horizonSmooth[x] = s / c;
  }

  const minDim = Math.min(width, height);
  const macroR = Math.max(2, Math.round(minDim * 0.064));
  const fineR = Math.max(1, Math.round(minDim * 0.015));
  const lumaMacro = smoothField2D(luma, width, height, macroR, 2);
  const lumaFine = smoothField2D(luma, width, height, fineR, 2);

  const rawCypress = new Float32Array(n);
  const rawVillage = new Float32Array(n);
  const rawCelestial = new Float32Array(n);
  const rawDepth = new Float32Array(n);

  // 2. Semantic visual region extraction & full-surface depth inference strictly from painting pixels
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const i = y * width + x;
      const r = rgba[i * 4] / 255;
      const g = rgba[i * 4 + 1] / 255;
      const b = rgba[i * 4 + 2] / 255;
      const l = luma[i];
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);

      // Dark cypress flame on left foreground: dark olive/umber/charcoal-green distinct from cobalt sky
      const cypressRightEdge = 0.28 + 0.19 * smoothstep01(0.50, 0.92, v);
      const cypressZone =
        smoothstep01(0.05, 0.125, u) *
        (1 - smoothstep01(cypressRightEdge, cypressRightEdge + 0.08, u)) *
        smoothstep01(0.03, 0.10, v);
      const darkOliveCue = (1 - smoothstep01(0.14, 0.30, l)) * (1 - smoothstep01(0.04, 0.15, b - g));
      const cypress = clamp01(cypressZone * darkOliveCue * 1.35);
      rawCypress[i] = cypress;

      // Village, Saint-Rémy church steeple & Alpilles mountains below the image-derived horizon
      const hV = horizonSmooth[x];
      const belowMountains = smoothstep01(hV - 0.04, hV + 0.06, v);
      const deepVillage = smoothstep01(hV + 0.05, hV + 0.16, v);
      const steeple =
        Math.exp(-Math.pow((u - 0.568) / 0.022, 2)) *
        smoothstep01(0.58, 0.64, v) *
        (1 - smoothstep01(0.84, 0.92, v)) *
        (1 - smoothstep01(0.26, 0.46, l));
      const village = clamp01(Math.max(belowMountains * 0.68, deepVillage, steeple) * (1 - cypress * 0.7));
      rawVillage[i] = village;

      // Stars & crescent moon: capture all 11 painted stars + moon without catching horizon mist or canvas border
      const inSky = (1 - smoothstep01(hV - 0.09, hV + 0.02, v)) * (1 - cypress);
      const warmDiff = (r * 0.54 + g * 0.46) - b * 0.88;
      const yellowStarPaint = smoothstep01(0.015, 0.17, warmDiff) * smoothstep01(0.36, 0.72, l);
      const brightCreamCore =
        smoothstep01(0.62, 0.88, l) * smoothstep01(-0.035, 0.09, (r + g) * 0.5 - b * 0.92);
      const mistSuppress = 1 - smoothstep01(0.54, 0.70, u) * smoothstep01(0.31, 0.44, v);
      // Keep Venus (0.35, 0.53) untouched while suppressing yellowish twilight mist hugging rooftops
      const venusDist = Math.hypot(u - 0.35, (v - 0.53) * (height / Math.max(1, width)));
      const nearVenus = 1 - smoothstep01(0.065, 0.105, venusDist);
      const rooftopGlowSuppress =
        1 - smoothstep01(hV - 0.13, hV - 0.05, v) * (1 - nearVenus) * smoothstep01(0.28, 0.40, u);
      const insideCanvas = smoothstep01(0.010, 0.022, u) * (1 - smoothstep01(0.978, 0.990, u));
      const celestial = clamp01(
        Math.max(yellowStarPaint, brightCreamCore * 0.92) *
          inSky *
          mistSuppress *
          rooftopGlowSuppress *
          insideCanvas
      );
      rawCelestial[i] = celestial;

      // Full-surface 3D depth across ALL regions (dark cobalt troughs & dark cypress retain real sculptural relief!)
      const localDenom = Math.max(0.11, lumaMacro[i] * 1.02 + 0.065);
      const localContrast = clamp01(0.5 + ((l - lumaMacro[i]) / localDenom) * 0.62);
      const darkZoneWeight = 1 - smoothstep01(0.24, 0.60, lumaMacro[i]);
      const localRidge = (localContrast - 0.5) * (0.36 + 0.32 * darkZoneWeight);

      const swirlCoreBand =
        smoothstep01(0.12, 0.28, v) *
        (1 - smoothstep01(0.48, 0.62, v)) *
        smoothstep01(0.18, 0.34, u) *
        (1 - smoothstep01(0.76, 0.90, u));

      const skyBaseElev = 0.24 + l * 0.44 + chroma * 0.14 + swirlCoreBand * 0.09;
      const cypressElev = 0.62 + localContrast * 0.24 + (1 - v) * 0.05;
      const villageElev = 0.24 + l * 0.20 + steeple * 0.18 + (localContrast - 0.5) * 0.14;
      const celestialElev = 0.64 + celestial * 0.28;

      let elev = skyBaseElev * (1 - village) + villageElev * village;
      elev = elev * (1 - cypress) + cypressElev * cypress;
      elev = Math.max(elev, celestialElev * celestial);
      rawDepth[i] = clamp01(elev + localRidge * (1 - village * 0.60));
    }
  }

  const smoothMaskR = Math.max(1, Math.round(minDim * 0.015));
  const smoothVillageR = Math.max(2, Math.round(minDim * 0.025));
  const smoothHaloR = Math.max(2, Math.round(minDim * 0.025));
  const cypressSmooth = smoothField2D(rawCypress, width, height, smoothMaskR, 2);
  const villageSmooth = smoothField2D(rawVillage, width, height, smoothVillageR, 2);
  const celestialHalo = smoothField2D(rawCelestial, width, height, smoothHaloR, 2);
  const celestialCore = smoothField2D(rawCelestial, width, height, Math.max(1, Math.round(minDim * 0.01)), 1);
  const depthSmooth = smoothField2D(rawDepth, width, height, Math.max(1, Math.round(minDim * 0.012)), 2);

  // 3. Spatially calibrated fluid mobility & continuous semantic region weight
  const rawMobility = new Float32Array(n);
  const semanticRegion = new Float32Array(n);
  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const i = y * width + x;
      const cy = cypressSmooth[i];
      const vil = villageSmooth[i];
      const celH = clamp01(celestialHalo[i] * 1.55);
      const celC = clamp01(celestialCore[i] * 1.45);

      const majorSwirl =
        Math.exp(-(Math.pow((u - 0.485) / 0.27, 2) + Math.pow((v - 0.335) / 0.19, 2))) +
        0.85 * Math.exp(-(Math.pow((u - 0.685) / 0.20, 2) + Math.pow((v - 0.455) / 0.16, 2))) +
        0.72 * Math.exp(-(Math.pow((u - 0.24) / 0.22, 2) + Math.pow((v - 0.25) / 0.18, 2)));
      const skyMob = 0.72 + 0.28 * clamp01(majorSwirl);

      const hV = horizonSmooth[x];
      const deepVil = smoothstep01(hV + 0.04, hV + 0.15, v);
      const landMob = 0.095 * (1 - deepVil) + 0.025 * deepVil;
      const cypressMob = 0.19 * (0.65 + 0.35 * (1 - v));

      let mob = skyMob * (1 - vil) + landMob * vil;
      mob = mob * (1 - cy) + cypressMob * cy;
      mob = mob * (1 - celH * 0.48) + 0.46 * (celH * 0.48);
      mob = mob * (1 - celC * 0.45) + 0.25 * (celC * 0.45);
      rawMobility[i] = clamp01(mob);

      let reg = 1.0 * (1 - vil) + 0.05 * vil;
      reg = reg * (1 - cy) + 0.28 * cy;
      reg = reg * (1 - celH * 0.5) + 0.58 * (celH * 0.5);
      semanticRegion[i] = clamp01(reg);
    }
  }
  const mobilitySmooth = smoothField2D(rawMobility, width, height, Math.max(2, Math.round(minDim * 0.02)), 2);

  // 4. 2D Structure-Tensor Brushstroke Direction Field + Coherence
  const jxx = new Float32Array(n);
  const jxy = new Float32Array(n);
  const jyy = new Float32Array(n);
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const gx =
        -tensorScalar[(y - 1) * width + (x - 1)] +
        tensorScalar[(y - 1) * width + (x + 1)] -
        2 * tensorScalar[y * width + (x - 1)] +
        2 * tensorScalar[y * width + (x + 1)] -
        tensorScalar[(y + 1) * width + (x - 1)] +
        tensorScalar[(y + 1) * width + (x + 1)];
      const gy =
        -tensorScalar[(y - 1) * width + (x - 1)] -
        2 * tensorScalar[(y - 1) * width + x] -
        tensorScalar[(y - 1) * width + (x + 1)] +
        tensorScalar[(y + 1) * width + (x - 1)] +
        2 * tensorScalar[(y + 1) * width + x] +
        tensorScalar[(y + 1) * width + (x + 1)];
      const idx = y * width + x;
      jxx[idx] = gx * gx;
      jxy[idx] = gx * gy;
      jyy[idx] = gy * gy;
    }
  }
  const tensorR = Math.max(2, Math.round(minDim * 0.02));
  const sxx = smoothField2D(jxx, width, height, tensorR, 2);
  const sxy = smoothField2D(jxy, width, height, tensorR, 2);
  const syy = smoothField2D(jyy, width, height, tensorR, 2);

  const rawFlowX = new Float32Array(n);
  const rawFlowY = new Float32Array(n);
  const coherenceArr = new Float32Array(n);
  const aspectInv = height / Math.max(1, width);

  for (let y = 0; y < height; y++) {
    const v = y / height;
    for (let x = 0; x < width; x++) {
      const u = x / width;
      const i = y * width + x;
      const a = sxx[i];
      const b = sxy[i];
      const d = syy[i];
      const diff = a - d;
      const disc = Math.sqrt(diff * diff + 4 * b * b);
      const l1 = 0.5 * (a + d + disc);
      const l2 = 0.5 * (a + d - disc);
      const coh = l1 + l2 > 1e-6 ? (l1 - l2) / (l1 + l2) : 0;
      coherenceArr[i] = clamp01(coh);

      const theta = 0.5 * Math.atan2(2 * b, a - d) + Math.PI * 0.5;
      let tx = Math.cos(theta);
      let ty = Math.sin(theta);

      const [gx, gy] = macroBrushstrokeSignGuide(u, v, aspectInv, cypressSmooth[i]);
      if (tx * gx + ty * gy < 0) {
        tx = -tx;
        ty = -ty;
      }

      const trustTensor = smoothstep01(0.08, 0.50, coh) * 0.84;
      const fx = tx * trustTensor + gx * (1 - trustTensor);
      const fy = ty * trustTensor + gy * (1 - trustTensor);
      const fl = Math.hypot(fx, fy) || 1;
      rawFlowX[i] = fx / fl;
      rawFlowY[i] = fy / fl;
    }
  }

  const flowSmoothR = Math.max(1, Math.round(minDim * 0.015));
  const flowX = smoothField2D(rawFlowX, width, height, flowSmoothR, 2);
  const flowY = smoothField2D(rawFlowY, width, height, flowSmoothR, 2);

  const depthMobilityData = new Uint8Array(n * 4);
  const flowDirectionData = new Uint8Array(n * 4);

  for (let i = 0; i < n; i++) {
    const microGain = 1.0 / (0.16 + lumaFine[i] * 0.68);
    const micro = clamp01(0.5 + (luma[i] - lumaFine[i]) * microGain * 0.68);
    const celVal = clamp01(celestialHalo[i] * 1.45 + celestialCore[i] * 0.55);

    depthMobilityData[i * 4] = Math.round(clamp01(depthSmooth[i]) * 255);
    depthMobilityData[i * 4 + 1] = Math.round(clamp01(mobilitySmooth[i]) * 255);
    depthMobilityData[i * 4 + 2] = Math.round(micro * 255);
    depthMobilityData[i * 4 + 3] = Math.round(celVal * 255);

    const fl = Math.hypot(flowX[i], flowY[i]) || 1;
    const nx = flowX[i] / fl;
    const ny = flowY[i] / fl;
    flowDirectionData[i * 4] = Math.round(clamp01(nx * 0.5 + 0.5) * 255);
    flowDirectionData[i * 4 + 1] = Math.round(clamp01(ny * 0.5 + 0.5) * 255);
    flowDirectionData[i * 4 + 2] = Math.round(clamp01(coherenceArr[i]) * 255);
    flowDirectionData[i * 4 + 3] = Math.round(clamp01(semanticRegion[i]) * 255);
  }

  return {
    width,
    height,
    depthMobilityData,
    flowDirectionData,
  };
}

/** Singleton cached image-derived maps computed once per loaded painting bitmap. */
let cachedStarryMaps: StarryNightImageMaps | null = null;
let cachedStarryMapsImg: HTMLImageElement | null = null;

export function getOrExtractStarryNightMaps(img: HTMLImageElement): StarryNightImageMaps | null {
  if (cachedStarryMaps && cachedStarryMapsImg === img) {
    return cachedStarryMaps;
  }
  if (typeof document === 'undefined' || !img.naturalWidth || !img.naturalHeight) {
    return null;
  }
  const dw = 256;
  const dh = 203;
  const off = document.createElement('canvas');
  off.width = dw;
  off.height = dh;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, dw, dh);
  const imgData = ctx.getImageData(0, 0, dw, dh);
  cachedStarryMaps = computeStarryNightImageMaps(imgData.data, dw, dh);
  cachedStarryMapsImg = img;
  return cachedStarryMaps;
}

// ---- Zero-allocation column-major 4x4 matrix math -----------------------------------------------

function setPerspective(out: Float32Array, fovRad: number, aspect: number, near: number, far: number): void {
  const f = 1.0 / Math.tan(fovRad * 0.5);
  const nf = 1.0 / (near - far);
  out.fill(0);
  out[0] = f / Math.max(aspect, 0.05);
  out[5] = f;
  out[10] = (far + near) * nf;
  out[11] = -1;
  out[14] = 2 * far * near * nf;
}

function setLookAt(
  out: Float32Array,
  eyeX: number,
  eyeY: number,
  eyeZ: number,
  centerX: number,
  centerY: number,
  centerZ: number
): void {
  let zx = eyeX - centerX;
  let zy = eyeY - centerY;
  let zz = eyeZ - centerZ;
  let len = Math.hypot(zx, zy, zz) || 1;
  zx /= len;
  zy /= len;
  zz /= len;

  let xx = zz;
  let xy = 0;
  let xz = -zx;
  len = Math.hypot(xx, xy, xz) || 1;
  xx /= len;
  xz /= len;

  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;

  out[0] = xx;
  out[1] = yx;
  out[2] = zx;
  out[3] = 0;
  out[4] = xy;
  out[5] = yy;
  out[6] = zy;
  out[7] = 0;
  out[8] = xz;
  out[9] = yz;
  out[10] = zz;
  out[11] = 0;
  out[12] = -(xx * eyeX + xy * eyeY + xz * eyeZ);
  out[13] = -(yx * eyeX + yy * eyeY + yz * eyeZ);
  out[14] = -(zx * eyeX + zy * eyeY + zz * eyeZ);
  out[15] = 1;
}

function multiplyMat4(out: Float32Array, a: Float32Array, b: Float32Array): void {
  for (let col = 0; col < 4; col++) {
    const b0 = b[col * 4];
    const b1 = b[col * 4 + 1];
    const b2 = b[col * 4 + 2];
    const b3 = b[col * 4 + 3];
    out[col * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
    out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
    out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
    out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
  }
}

// ---- GLSL ES 3.00 Shaders: Image-Preserving 3D Fluid Starry Night -------------------------------

const STARRY_SURFACE_GLSL = `
float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float fbm2(vec2 p) {
  float v = 0.62 * vnoise(p);
  v += 0.38 * vnoise(p * 2.03 + vec2(13.7, 9.1));
  return v;
}

vec2 meshToArtUv(vec2 mUv) {
  vec2 uv = vec2(
    uViewport.x + mUv.x * uViewport.y,
    uViewport.z + mUv.y * uViewport.w
  );
  return clamp(uv, vec2(0.002), vec2(0.998));
}

float liquidCrest(float s) {
  return s + 0.22 * s * abs(s);
}

float computeZUnit() {
  float artWorldH = (2.0 * uHalfExtents.y) / max(uViewport.w, 0.08);
  float containerCap = max(min(uHalfExtents.x, uHalfExtents.y) * 1.48, artWorldH * 0.24);
  return min(artWorldH * 0.34, containerCap);
}

vec3 evalStarrySurface(
  vec2 mUv,
  out float elevOut,
  out float mobOut,
  out float celestialOut,
  out float regionOut,
  out float waveCrestOut,
  out float depthNormOut
) {
  vec2 artUv = meshToArtUv(mUv);
  vec4 dSample = textureLod(uDepthMap, artUv, 0.0);
  vec4 fSample = textureLod(uFlowMap, artUv, 0.0);

  float depthH = dSample.r;
  float mobility = dSample.g;
  float celestial = dSample.a;

  // Image-derived 2D structure-tensor brushstroke direction (uFlowMap.rg in image UV space)
  vec2 flowUv = fSample.rg * 2.0 - 1.0;
  float fLen = length(flowUv);
  flowUv = fLen > 0.05 ? flowUv / fLen : vec2(1.0, 0.0);
  float coherence = fSample.b;
  float regionW = fSample.a;

  elevOut = depthH;
  mobOut = mobility;
  celestialOut = celestial;
  regionOut = regionW;

  // Exact z = 0 perspective frustum coordinates (at Stage A neutral, maps 1:1 to source pixels!)
  vec2 baseXY = vec2(
    (mUv.x * 2.0 - 1.0) * uHalfExtents.x * uOverscan,
    (1.0 - mUv.y * 2.0) * uHalfExtents.y * uOverscan
  );

  if (uReliefStrength <= 0.0005 && uWaveStrength <= 0.0005) {
    waveCrestOut = 0.0;
    depthNormOut = 0.0;
    return vec3(baseXY, 0.0);
  }

  float relStr = uReliefStrength;
  float waveStr = uWaveStrength;
  float mScale = clamp(uMotionScale, 0.35, 1.0);
  float zUnit = computeZUnit();
  float t = uTime;

  float borderPin =
      smoothstep(0.0, 0.065, mUv.x) * smoothstep(1.0, 0.935, mUv.x)
    * smoothstep(0.0, 0.065, mUv.y) * smoothstep(1.0, 0.935, mUv.y);
  float edgeCushionZ = 0.44 + 0.56 * (
      smoothstep(0.0, 0.055, mUv.x) * smoothstep(1.0, 0.945, mUv.x)
    * smoothstep(0.0, 0.055, mUv.y) * smoothstep(1.0, 0.945, mUv.y)
  );

  // 1. Static Image-Derived 3D Depth Relief (active in Stage B Static 3D AND Stage C Animated!)
  float reliefZ = (depthH - 0.42) * (0.48 * zUnit) * (0.76 + 0.24 * mScale) * relStr;

  if (waveStr <= 0.0005) {
    float staticZ = reliefZ * edgeCushionZ;
    waveCrestOut = 0.0;
    depthNormOut = clamp(staticZ / max(0.45 * zUnit, 0.01), -1.0, 1.0);
    return vec3(baseXY, staticZ);
  }

  // 2. Brushstroke-Guided & Spiral-Coupled Continuous 3D Fluid Wave Deformation
  // Convert image-UV tangent (+x right, +y down) into 3D world XY (+X right, +Y up)
  vec2 worldFlow = normalize(vec2(flowUv.x, -flowUv.y));
  vec2 flowPerpUv = vec2(-flowUv.y, flowUv.x);

  // Shared low-frequency organic warp unifying upper sky, central spirals, cypress, and horizon
  vec2 pArt = vec2(artUv.x * 3.4, artUv.y * 2.7);
  float warp = (fbm2(pArt + vec2(-t * 0.14, t * 0.06)) - 0.5) * 1.28;
  float warp2 = (vnoise(pArt * 1.9 + vec2(t * 0.11, -t * 0.13)) - 0.5) * 0.65;

  // 2A. Seamless integer-harmonic spiral traveling waves locked to Van Gogh's two painted vortices:
  // Primary clockwise spiral at (0.495, 0.335)
  vec2 d1 = vec2(artUv.x - 0.495, (artUv.y - 0.335) * 0.792);
  float r1 = length(d1);
  float ang1 = atan(d1.y, d1.x);
  float wV1 = exp(-(r1 * r1) / (0.21 * 0.21)) * smoothstep(0.016, 0.075, r1);
  float phSp1A = 2.0 * ang1 + r1 * 24.0 - t * 1.18 + warp * 0.72;
  float phSp1B = 3.0 * ang1 - r1 * 18.0 - t * 1.54 + warp2 * 0.58 + 1.35;
  float waveV1 = liquidCrest(sin(phSp1A)) * 0.64 + sin(phSp1B) * 0.36;
  vec2 tangV1 = r1 > 0.005 ? normalize(vec2(-d1.y, -d1.x)) : vec2(1.0, 0.0); // clockwise in world XY
  vec2 xyV1 = tangV1 * (cos(phSp1A) * 0.66 + cos(phSp1B) * 0.34);

  // Secondary interlocking counter-clockwise spiral at (0.680, 0.460)
  vec2 d2 = vec2(artUv.x - 0.680, (artUv.y - 0.460) * 0.792);
  float r2 = length(d2);
  float ang2 = atan(d2.y, d2.x);
  float wV2 = exp(-(r2 * r2) / (0.17 * 0.17)) * smoothstep(0.014, 0.065, r2);
  float phSp2A = -2.0 * ang2 + r2 * 26.0 - t * 1.32 + warp * 0.68 + 2.15;
  float phSp2B = -3.0 * ang2 - r2 * 19.0 - t * 1.66 + warp2 * 0.52 + 4.10;
  float waveV2 = liquidCrest(sin(phSp2A)) * 0.62 + sin(phSp2B) * 0.38;
  vec2 tangV2 = r2 > 0.005 ? normalize(vec2(d2.y, d2.x)) : vec2(1.0, 0.0); // counter-clockwise in world XY
  vec2 xyV2 = tangV2 * (cos(phSp2A) * 0.64 + cos(phSp2B) * 0.36);

  // 2B. Structure-tensor brushstroke-aligned sky currents (upper sky, left stream, eastern sky bands)
  // Smooth coordinate projection along the image's own brushstroke orientation field
  vec2 pCentered = artUv - vec2(0.49, 0.34);
  float projAlong = dot(pCentered * vec2(9.2, 7.6), flowUv);
  float projAcross = dot(pCentered * vec2(10.8, 8.8), flowPerpUv);
  float phStroke1 = projAlong - t * 1.06 + warp * 0.92;
  float phStroke2 = projAlong * 1.55 + projAcross * 0.65 - t * 1.42 + warp2 * 0.78 + 1.92;
  float phUpperSwell = dot(artUv * vec2(6.4, 5.2), normalize(vec2(0.88, -0.47))) - t * 0.76 + warp * 0.75;
  float strokeWave =
      liquidCrest(sin(phStroke1)) * (0.48 + 0.14 * coherence)
    + sin(phStroke2) * 0.28
    + sin(phUpperSwell) * 0.24;
  vec2 xyStroke =
      worldFlow * (cos(phStroke1) * 0.66 + cos(phStroke2) * 0.34)
    + vec2(0.88, 0.47) * (cos(phUpperSwell) * 0.22);

  // 2C. Gentle vertical organic sway for the dark cypress silhouette (preserves silhouette cleanly!)
  float phCypress = artUv.y * 10.5 + t * 0.62 + warp * 0.45;
  float cypressWave = sin(phCypress) * 0.72 + sin(artUv.x * 14.0 - t * 0.48) * 0.28;
  vec2 xyCypress = vec2(cos(phCypress) * 0.78, sin(phCypress) * 0.22);

  // 2D. Restrained radial breathing dome on stars & moon halos
  float celBreathe = sin(t * 0.85 + artUv.x * 11.7 + artUv.y * 17.3) * 0.55;

  // Seamless continuous blend across vortices, directional sky strokes, cypress, and village
  float vortexBlend = clamp(wV1 + wV2, 0.0, 0.86);
  float vortexNorm = max(wV1 + wV2, 0.001);
  float combinedVortexW = (waveV1 * wV1 + waveV2 * wV2) / vortexNorm;
  vec2 combinedVortexXY = (xyV1 * wV1 + xyV2 * wV2) / vortexNorm;

  float skyWave = mix(strokeWave, combinedVortexW, vortexBlend * 0.74);
  vec2 skyXY = mix(xyStroke, combinedVortexXY, vortexBlend * 0.74);

  // Smooth cypress transition (regionW around 0.28 on cypress, ~1.0 on sky, ~0.05 on village)
  float isCypressLike = smoothstep(0.14, 0.28, regionW) * (1.0 - smoothstep(0.32, 0.52, regionW));
  float totalWaveShape = mix(skyWave, cypressWave, isCypressLike * 0.72) + celBreathe * celestial * 0.28;
  vec2 totalXYShape = mix(skyXY, xyCypress, isCypressLike * 0.75);

  // Mobility strictly governs physical amplitude:
  // Swirling sky (~0.85-0.95) -> unmistakable rich 3D fluid motion
  // Star halos (~0.45) -> graceful breathing depth, intact shapes
  // Cypress (~0.20) -> subtle sculptural sway
  // Village (~0.04-0.10) -> calm grounded stability!
  float depthResponse = 0.76 + 0.30 * depthH;
  float audioLift = 1.0 + uAudio.x * 0.12 + uHover * 0.07;
  float waveAmpZ = (0.37 * zUnit) * mobility * depthResponse * mScale * audioLift * waveStr;
  float waveZ = totalWaveShape * waveAmpZ;

  // Tangential Gerstner crest lean locks impasto strokes physically to moving 3D ridges (zero UV swimming)
  float curlAmpXY = (0.048 * zUnit) * mobility * (1.0 - celestial * 0.45) * mScale * borderPin * waveStr;
  vec2 waveXY = totalXYShape * curlAmpXY;

  // 3. Interactive 3D fluid elevation swell under cursor (scaled gently by local mobility so village stays calm)
  vec2 toPtr = baseXY - uPointerWorld;
  float artWorldH = (2.0 * uHalfExtents.y) / max(uViewport.w, 0.08);
  float ptrRadius2 = max(
    artWorldH * artWorldH * 0.15,
    min(uHalfExtents.x, uHalfExtents.y) * min(uHalfExtents.x, uHalfExtents.y) * 0.72
  );
  float ptrDist2 = dot(toPtr, toPtr) / max(ptrRadius2, 0.05);
  float ptrEnv = exp(-ptrDist2 * 1.45);
  float ptrRipple = 1.0 + 0.20 * cos(sqrt(ptrDist2) * 5.0 - t * 2.2);
  float ptrInfluence = ptrEnv * ptrRipple * uHover * (0.28 + 0.72 * mobility) * mScale * waveStr;
  float ptrZ = ptrInfluence * (0.19 * zUnit);
  vec2 ptrXY = (toPtr / max(sqrt(dot(toPtr, toPtr)) + 0.12, 0.12)) * ptrEnv * (0.020 * zUnit) * uHover * mobility * mScale * borderPin * waveStr;

  float totalZ = (reliefZ + waveZ + ptrZ) * edgeCushionZ;
  waveCrestOut = clamp((waveZ + ptrZ) / max(0.32 * zUnit, 0.01), -1.0, 1.0);
  depthNormOut = clamp(totalZ / max(0.46 * zUnit, 0.01), -1.0, 1.0);
  return vec3(baseXY + waveXY + ptrXY, totalZ);
}
`;

const STARRY_VERT_SRC = `#version 300 es
precision highp float;

in vec2 aUv;

uniform mat4 uViewProj;
uniform sampler2D uDepthMap;
uniform sampler2D uFlowMap;
uniform vec4 uViewport;
uniform vec2 uHalfExtents;
uniform float uOverscan;
uniform float uTime;
uniform float uReliefStrength;
uniform float uWaveStrength;
uniform float uMotionScale;
uniform float uHover;
uniform vec2 uPointerWorld;
uniform vec3 uAudio;

out vec2 vArtUv;
out vec2 vMeshUv;
out vec3 vWorldPos;
out vec3 vNormal;
out float vElevation;
out float vMobility;
out float vCelestial;
out float vRegion;
out float vWaveCrest;
out float vDepthNorm;
${STARRY_SURFACE_GLSL}
void main() {
  vMeshUv = aUv;
  vArtUv = meshToArtUv(aUv);

  float elev = 0.0;
  float mob = 0.0;
  float cel = 0.0;
  float reg = 0.0;
  float crest = 0.0;
  float depthNorm = 0.0;
  vec3 pos = evalStarrySurface(aUv, elev, mob, cel, reg, crest, depthNorm);

  // Recalculate true 3D surface normals via central differences over the deformed triangle mesh
  vec3 nrm = vec3(0.0, 0.0, 1.0);
  if (uReliefStrength > 0.0005 || uWaveStrength > 0.0005) {
    float du = 0.0065;
    float dv = 0.0095;
    float d1, d2, d3, d4, d5, d6;
    vec3 pR = evalStarrySurface(vec2(min(1.0, aUv.x + du), aUv.y), d1, d2, d3, d4, d5, d6);
    vec3 pL = evalStarrySurface(vec2(max(0.0, aUv.x - du), aUv.y), d1, d2, d3, d4, d5, d6);
    vec3 pD = evalStarrySurface(vec2(aUv.x, min(1.0, aUv.y + dv)), d1, d2, d3, d4, d5, d6);
    vec3 pU = evalStarrySurface(vec2(aUv.x, max(0.0, aUv.y - dv)), d1, d2, d3, d4, d5, d6);
    vec3 tangX = pR - pL;
    vec3 tangY = pU - pD;
    nrm = normalize(cross(tangX, tangY));
    if (nrm.z < 0.0) nrm = -nrm;
  }

  vWorldPos = pos;
  vNormal = nrm;
  vElevation = elev;
  vMobility = mob;
  vCelestial = cel;
  vRegion = reg;
  vWaveCrest = crest;
  vDepthNorm = depthNorm;

  gl_Position = uViewProj * vec4(pos, 1.0);
}
`;

const STARRY_FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D uArt;
uniform sampler2D uDepthMap;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uReliefStrength;
uniform float uWaveStrength;
uniform float uCelestialGlow;
uniform float uHover;
uniform float uDetail;
uniform float uHasArt;
uniform vec3 uAudio;
// Artwork-specific visual calibration uniforms (from STARRY_NIGHT_VISUAL_CALIBRATION):
// uCalTone: (artworkExposure, midtoneLift, localContrast, reliefLightingIntensity)
// uCalColor: (blueLuminanceResponse, blueSaturation, goldenHighlightIntensity, celestialGlowIntensity)
uniform vec4 uCalTone;
uniform vec4 uCalColor;

in vec2 vArtUv;
in vec2 vMeshUv;
in vec3 vWorldPos;
in vec3 vNormal;
in float vElevation;
in float vMobility;
in float vCelestial;
in float vRegion;
in float vWaveCrest;
in float vDepthNorm;

out vec4 outColor;

// Exact IEC 61966-2-1 sRGB <-> Linear transfer functions so ALL 3D lighting, relief contrast,
// color richness, specular, and celestial illumination compute in physical linear light.
vec3 srgbToLinear(vec3 c) {
  vec3 lo = c / 12.92;
  vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
  return mix(lo, hi, step(vec3(0.04045), c));
}

vec3 linearToSrgb(vec3 c) {
  vec3 cl = max(c, vec3(0.0));
  vec3 lo = cl * 12.92;
  vec3 hi = 1.055 * pow(cl, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), cl));
}

// Soft highlight shoulder above 0.80 linear preserves creamy golden brushwork without harsh white clipping.
vec3 softHighlightRollOff(vec3 c) {
  vec3 excess = max(c - vec3(0.80), vec3(0.0));
  return min(c, vec3(0.80)) + excess / (vec3(1.0) + excess * 2.6);
}

void main() {
  // Authoritative pixel color strictly from Van Gogh's original painting — NEVER repainted or replaced!
  // Hardware trilinear mipmapping (texture) prevents minification aliasing and shimmer at every scale.
  vec3 baseSrgb = uHasArt > 0.5
    ? texture(uArt, vArtUv).rgb
    : vec3(0.075, 0.125, 0.245);

  // Stage A Neutral shortcut: zero lighting or calibration modification -> reproduces source painting 1:1!
  if (uReliefStrength <= 0.0005 && uWaveStrength <= 0.0005) {
    outColor = vec4(baseSrgb, 1.0);
    return;
  }

  float relStr = uReliefStrength;
  float waveStr = uWaveStrength;
  vec3 N = normalize(vNormal);

  // Sample image-derived impasto micro-relief once for BOTH micro-normals and local brushstroke clarity
  float mC = 0.5;
  if (uHasArt > 0.5) {
    mC = textureLod(uDepthMap, vArtUv, 0.0).b;
  }
  if (uDetail > 0.25 && uHasArt > 0.5) {
    vec2 stepUv = vec2(1.0 / 256.0, 1.0 / 203.0);
    float mX = textureLod(uDepthMap, clamp(vArtUv + vec2(stepUv.x, 0.0), vec2(0.002), vec2(0.998)), 0.0).b;
    float mY = textureLod(uDepthMap, clamp(vArtUv + vec2(0.0, stepUv.y), vec2(0.002), vec2(0.998)), 0.0).b;
    vec3 microN = vec3((mC - mX) * 0.96, (mY - mC) * 0.96, 0.0);
    float microWeight = (0.22 + 0.18 * vMobility) * relStr;
    N = normalize(N + microN * microWeight);
  }

  // --- 1. Decode to Linear Light & Apply Region-Aware / Luminance-Aware Artwork Calibration ---
  vec3 baseLin = srgbToLinear(baseSrgb);
  float baseLumaSrgb = dot(baseSrgb, vec3(0.2126, 0.7152, 0.0722));

  // Region weights from cached semantic/celestial maps + authoritative pixel hues:
  // skyWeight ~1.0 in upper & central swirling sky, ~0.25 on cypress, ~0.05 on calm village!
  float skyWeight = smoothstep(0.28, 0.76, vRegion);
  float darkProtect = smoothstep(0.10, 0.34, baseLumaSrgb);

  // Ultramarine, cobalt & cerulean sky mask derived purely from painting's own blue chromaticity
  float blueHue = smoothstep(0.015, 0.18, baseSrgb.b - baseSrgb.r * 0.86)
                * smoothstep(0.14, 0.42, baseSrgb.b);
  float blueSkyMask = blueHue * (0.28 + 0.72 * skyWeight);

  // Golden celestial mask: crescent moon, 11 stars & warm yellow-cream brushstroke halos
  float celSample = uHasArt > 0.5 ? textureLod(uDepthMap, vArtUv, 0.0).a : vCelestial;
  float warmYellowHue = smoothstep(0.025, 0.20, (baseSrgb.r * 0.54 + baseSrgb.g * 0.46) - baseSrgb.b * 0.88)
                      * smoothstep(0.36, 0.78, baseLumaSrgb);
  float goldMask = clamp(max(celSample * 1.15, warmYellowHue * skyWeight * 0.95), 0.0, 1.0);

  // Stage C applies full calibrated luminosity & gallery vibrancy; Stage B stays lightly balanced
  float calMix = mix(0.45, 1.0, waveStr);
  vec3 colLin = baseLin;

  // 1A. Exposure & bell-shaped midtone lift (protects dark cypress/village shadows & bright highlight ceiling)
  float expGain = mix(1.0, uCalTone.x, calMix * (0.38 + 0.62 * max(skyWeight, goldMask)) * (0.35 + 0.65 * darkProtect));
  float midBell = 4.0 * baseLumaSrgb * (1.0 - baseLumaSrgb);
  float midLiftGain = 1.0 + uCalTone.y * midBell * (0.24 + 0.76 * skyWeight) * calMix;
  colLin *= expGain * midLiftGain;

  // 1B. Blue sky luminance & ultramarine/cobalt/cerulean separation (rich, luminous, never neon)
  float blueLumGain = mix(1.0, uCalColor.x, blueSkyMask * calMix);
  colLin *= blueLumGain;
  float lumaAfterBlue = dot(colLin, vec3(0.2126, 0.7152, 0.0722));
  float satFactor = mix(1.0, uCalColor.y, blueSkyMask * calMix);
  colLin = mix(vec3(lumaAfterBlue), colLin, satFactor);
  // Subtle cerulean lift on lighter swirling brushstroke highlights without shifting deep ultramarine hues
  float brightSwirl = smoothstep(0.30, 0.68, baseLumaSrgb) * blueSkyMask * calMix;
  colLin += vec3(0.004, 0.011, 0.025) * brightSwirl;

  // 1C. Golden moon & stars prominence (preserves original painted brushwork & warm ivory-gold tone)
  float goldLumGain = mix(1.0, uCalColor.z, goldMask * calMix);
  colLin *= goldLumGain;
  float lumaAfterGold = dot(colLin, vec3(0.2126, 0.7152, 0.0722));
  colLin = mix(vec3(lumaAfterGold), colLin, mix(1.0, 1.18, goldMask * calMix));

  // 1D. Local brushstroke tonal separation along Van Gogh's swirling impasto ridges
  float ridgeLocal = (mC - 0.5) * uCalTone.z * (0.28 + 0.72 * skyWeight) * calMix;
  colLin *= clamp(1.0 + ridgeLocal, 0.86, 1.18);

  // --- 2. Energy-Neutral 3D Relief Lighting in Linear Space (ZERO N.z < 1 darkening bias!) ---
  vec3 V = normalize(uCamPos - vWorldPos);
  float lTime = uTime * waveStr;
  vec3 moonKeyDir = normalize(vec3(0.56 + 0.14 * sin(lTime * 0.24), 0.52 + 0.12 * cos(lTime * 0.19), 0.65));
  vec3 skyFillDir = normalize(vec3(-0.58 + 0.14 * cos(lTime * 0.21), 0.26 + 0.16 * sin(lTime * 0.17), 0.74));

  // Pure lateral slope dot(N.xy, L.xy) has exact ZERO mean across undulating ridges/valleys,
  // eliminating the systematic -11% darkening bias of (dot(N, L) - L.z) on bumpy impasto surfaces!
  float lateralKey = dot(N.xy, moonKeyDir.xy);
  float lateralFill = dot(N.xy, skyFillDir.xy);
  float directionalSlope = lateralKey * 0.86 + lateralFill * 0.30;
  float depthLift = (vWaveCrest * 0.18 + vDepthNorm * 0.07) * (0.28 + 0.72 * vMobility);
  float reliefFactor = 1.0 + (directionalSlope * uCalTone.w + depthLift) * relStr;
  // Asymmetric valley protection: valleys keep visible blue/cobalt detail while crests catch clear light
  float reliefProtected = reliefFactor < 1.0 ? mix(1.0, reliefFactor, 0.68) : reliefFactor;
  colLin *= clamp(reliefProtected, 0.72, 1.52);

  // --- 3. Palette-Faithful Curvature Specular & Fresnel Sheen in Linear Light ---
  float darkZone = 1.0 - smoothstep(0.18, 0.54, baseLumaSrgb);
  float slopeMask = smoothstep(0.0012, 0.080, 1.0 - N.z);

  vec3 Hkey = normalize(moonKeyDir + V);
  vec3 Hfill = normalize(skyFillDir + V);
  float specKeySharp = pow(max(dot(N, Hkey), 0.0), 34.0);
  float specKeyBroad = pow(max(dot(N, Hkey), 0.0), 8.5);
  float specFillSharp = pow(max(dot(N, Hfill), 0.0), 22.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.75);

  vec3 skySheenLin = srgbToLinear(mix(vec3(0.56, 0.78, 1.0), vec3(0.84, 0.93, 1.0), smoothstep(0.30, 0.68, baseLumaSrgb)));
  vec3 goldSheenLin = srgbToLinear(vec3(1.0, 0.90, 0.58));
  vec3 specTintLin = mix(skySheenLin, goldSheenLin, clamp(goldMask * 1.1, 0.0, 1.0));

  float regionSheen = 0.14 + 0.86 * clamp(vMobility * 1.08, 0.0, 1.0);
  float crestBoost = 0.66 + 0.34 * smoothstep(-0.35, 0.75, vWaveCrest);
  float hoverBoost = 1.0 + 0.22 * uHover;
  float keySpecGain = (0.36 * (1.0 - darkZone) + 0.20 * darkZone) * regionSheen * crestBoost * hoverBoost * slopeMask * relStr;
  float fillSpecGain = (0.16 * (1.0 - darkZone) + 0.18 * darkZone) * regionSheen * crestBoost * slopeMask * relStr;

  colLin += specTintLin * (specKeySharp * 0.74 + specKeyBroad * 0.26) * keySpecGain;
  colLin += skySheenLin * specFillSharp * 0.46 * fillSpecGain;
  colLin += specTintLin * fresnel * (0.11 + 0.06 * darkZone) * regionSheen * slopeMask * relStr;

  // --- 4. Restrained Volumetric Breathing Illumination Strictly on Painted Stars & Crescent Moon ---
  if (celSample > 0.02 && waveStr > 0.001) {
    float localPhase = vArtUv.x * 13.7 + vArtUv.y * 19.3;
    float breatheA = 0.5 + 0.5 * sin(uTime * 0.78 + localPhase);
    float breatheB = 0.5 + 0.5 * cos(uTime * 0.51 - localPhase * 0.73 + vElevation * 3.1);
    float breathe = 0.36 + 0.64 * (breatheA * 0.62 + breatheB * 0.38);

    float warmCore = smoothstep(0.42, 0.86, baseLumaSrgb);
    vec3 starTintLin = srgbToLinear(mix(vec3(1.0, 0.84, 0.36), vec3(1.0, 0.95, 0.74), warmCore));
    float glowAmt = celSample * (0.055 + 0.115 * breathe + uAudio.z * 0.035) * uCelestialGlow * uCalColor.w * waveStr;
    colLin += starTintLin * glowAmt * (0.58 + 0.42 * warmCore);
  }

  // Soft highlight protection + exact linear -> display sRGB conversion
  vec3 finalSrgb = linearToSrgb(softHighlightRollOff(max(colLin, vec3(0.0))));
  outColor = vec4(clamp(finalSrgb, 0.0, 1.0), 1.0);
}
`;

const STARRY_GLASS_OVERLAY_VERT_SRC = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const STARRY_GLASS_OVERLAY_FRAG_SRC = `#version 300 es
precision highp float;

uniform vec2 uSize;
uniform float uDpr;
uniform float uRadius;
uniform float uHover;
uniform vec4 uOptics; // refraction, specular, edgeLighting, scrimStrength
uniform float uOverlayAlpha;

out vec4 outColor;

float roundedBoxSdf(vec2 p, vec2 center, vec2 halfExt, float r) {
  float rr = min(r, min(halfExt.x, halfExt.y));
  vec2 q = abs(p - center) - halfExt + rr;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / max(uDpr, 0.001);
  vec2 uv = px / max(uSize, vec2(1.0));

  vec2 halfExt = uSize * 0.5;
  float sd = roundedBoxSdf(px, halfExt, halfExt, uRadius);
  float d = min(sd, 0.0);
  vec2 eps = vec2(0.75, 0.0);
  vec2 n = vec2(
    roundedBoxSdf(px + eps.xy, halfExt, halfExt, uRadius) - roundedBoxSdf(px - eps.xy, halfExt, halfExt, uRadius),
    roundedBoxSdf(px + eps.yx, halfExt, halfExt, uRadius) - roundedBoxSdf(px - eps.yx, halfExt, halfExt, uRadius)
  );
  n = length(n) > 1e-4 ? normalize(n) : vec2(0.0, -1.0);

  float bevelPx = clamp(min(uSize.x, uSize.y) * 0.24, 9.0, 26.0);
  float bu = 1.0 - clamp(-d / bevelPx, 0.0, 1.0);
  float sqSlope = (bu * bu * bu) / pow(max(1.0 - 0.55 * bu * bu * bu * bu, 0.2), 0.75);
  float rimProf = clamp(sqSlope / 1.81986, 0.0, 1.0);

  float specStr = clamp(uOptics.y, 0.0, 1.0);
  float edgeGlow = clamp(uOptics.z, 0.0, 1.0);

  // Feather-light selective legibility scrim calibrated via glassScrimScale so the painting stays
  // bright, vivid, and unobstructed while preserving crisp Island typography contrast.
  float centerBand = (1.0 - smoothstep(0.28, 0.52, abs(uv.y - 0.50))) * (1.0 - smoothstep(0.40, 0.54, abs(uv.x - 0.50)));
  float scrimA = clamp(uOptics.w * (0.12 + 0.65 * centerBand), 0.0, 0.16);
  float vig = smoothstep(0.76, 1.32, length((uv - 0.5) * vec2(1.06, 1.20))) * 0.025;
  float darkA = clamp(scrimA + vig, 0.0, 0.17);

  float topLight = max(dot(n, normalize(vec2(0.32, -0.94))), 0.0);
  float bottomBounce = max(dot(n, normalize(vec2(-0.42, 0.90))), 0.0);
  // Crisp glass bevel reflections ONLY along the curved perimeter rim (no interior milky haze)
  vec3 highlight =
      vec3(1.0, 0.96, 0.86) * pow(rimProf, 2.2) * topLight * (0.20 * edgeGlow + 0.05 * uHover)
    + vec3(0.56, 0.78, 1.0) * pow(rimProf, 2.4) * bottomBounce * (0.12 * edgeGlow);

  float hiMax = max(highlight.r, max(highlight.g, highlight.b));
  float outA = clamp(darkA + hiMax, 0.0, 0.48) * uOverlayAlpha;
  vec3 darkBase = vec3(0.036, 0.068, 0.165);
  vec3 outCol = outA > 1e-4 ? (darkBase * darkA + highlight) / max(darkA + hiMax, 1e-4) : darkBase;
  outColor = vec4(clamp(outCol, 0.0, 1.0), outA);
}
`;

// ---- Program compilation & GPU resource management ----------------------------------------------

function compileShader(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

function linkProgram(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
  const vs = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }
  const prog = gl.createProgram();
  if (!prog) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.linkProgram(prog);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
    gl.deleteProgram(prog);
    return null;
  }
  return prog;
}

export interface StarryNight3DState {
  quality: GlassPerformanceQuality;
  qualityCfg: StarryNightQualityConfig;
  triangleCount: number;
  depthTex: WebGLTexture;
  flowTex: WebGLTexture;
  hasMaps: boolean;

  surfaceProg: WebGLProgram;
  surfaceVao: WebGLVertexArrayObject;
  surfaceVbo: WebGLBuffer;
  surfaceIbo: WebGLBuffer;
  surfaceIndexCount: number;
  surfaceU: {
    viewProj: WebGLUniformLocation | null;
    camPos: WebGLUniformLocation | null;
    art: WebGLUniformLocation | null;
    depthMap: WebGLUniformLocation | null;
    flowMap: WebGLUniformLocation | null;
    viewport: WebGLUniformLocation | null;
    halfExtents: WebGLUniformLocation | null;
    overscan: WebGLUniformLocation | null;
    time: WebGLUniformLocation | null;
    reliefStrength: WebGLUniformLocation | null;
    waveStrength: WebGLUniformLocation | null;
    motionScale: WebGLUniformLocation | null;
    celestialGlow: WebGLUniformLocation | null;
    hover: WebGLUniformLocation | null;
    detail: WebGLUniformLocation | null;
    hasArt: WebGLUniformLocation | null;
    pointerWorld: WebGLUniformLocation | null;
    audio: WebGLUniformLocation | null;
    calTone: WebGLUniformLocation | null;
    calColor: WebGLUniformLocation | null;
  };

  overlayProg: WebGLProgram;
  overlayVao: WebGLVertexArrayObject;
  overlayVbo: WebGLBuffer;
  overlayU: {
    size: WebGLUniformLocation | null;
    dpr: WebGLUniformLocation | null;
    radius: WebGLUniformLocation | null;
    hover: WebGLUniformLocation | null;
    optics: WebGLUniformLocation | null;
    overlayAlpha: WebGLUniformLocation | null;
  };

  projMat: Float32Array;
  viewMat: Float32Array;
  viewProjMat: Float32Array;
  camInitialized: boolean;
  smoothFovDeg: number;
  smoothCamZ: number;
}

/** Uploads cached image-derived depth/mobility/microRelief/celestial (TEXTURE1) and flow/coherence (TEXTURE2) maps. */
export function uploadStarryNightMaps(
  gl: WebGL2RenderingContext,
  state: StarryNight3DState,
  maps: StarryNightImageMaps
): void {
  if (gl.isContextLost()) return;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);

  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.depthTex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    maps.width,
    maps.height,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    maps.depthMobilityData
  );

  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, state.flowTex);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    maps.width,
    maps.height,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    maps.flowDirectionData
  );

  state.hasMaps = true;
}

export function createStarryNight3D(
  gl: WebGL2RenderingContext,
  quality: GlassPerformanceQuality,
  maps?: StarryNightImageMaps | null
): StarryNight3DState | null {
  const qualityCfg = resolveStarryNightQualityConfig(quality);
  const surfaceProg = linkProgram(gl, STARRY_VERT_SRC, STARRY_FRAG_SRC);
  const overlayProg = linkProgram(gl, STARRY_GLASS_OVERLAY_VERT_SRC, STARRY_GLASS_OVERLAY_FRAG_SRC);
  if (!surfaceProg || !overlayProg) {
    if (surfaceProg) gl.deleteProgram(surfaceProg);
    if (overlayProg) gl.deleteProgram(overlayProg);
    return null;
  }

  const depthTex = gl.createTexture();
  const flowTex = gl.createTexture();
  const grid = buildStarryNightGrid(qualityCfg.meshCols, qualityCfg.meshRows);
  const surfaceVao = gl.createVertexArray();
  const surfaceVbo = gl.createBuffer();
  const surfaceIbo = gl.createBuffer();
  const overlayVao = gl.createVertexArray();
  const overlayVbo = gl.createBuffer();

  if (
    !depthTex ||
    !flowTex ||
    !surfaceVao ||
    !surfaceVbo ||
    !surfaceIbo ||
    !overlayVao ||
    !overlayVbo
  ) {
    const clean = (fn: () => void) => {
      try {
        fn();
      } catch {
        /* noop */
      }
    };
    if (depthTex) clean(() => gl.deleteTexture(depthTex));
    if (flowTex) clean(() => gl.deleteTexture(flowTex));
    if (surfaceVao) clean(() => gl.deleteVertexArray(surfaceVao));
    if (surfaceVbo) clean(() => gl.deleteBuffer(surfaceVbo));
    if (surfaceIbo) clean(() => gl.deleteBuffer(surfaceIbo));
    if (overlayVao) clean(() => gl.deleteVertexArray(overlayVao));
    if (overlayVbo) clean(() => gl.deleteBuffer(overlayVbo));
    gl.deleteProgram(surfaceProg);
    gl.deleteProgram(overlayProg);
    return null;
  }

  // Neutral 1x1 placeholders until painting finishes decoding
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, depthTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([108, 128, 128, 0]));

  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, flowTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 128, 128, 255]));

  // Upload subdivided relief mesh
  gl.bindVertexArray(surfaceVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, surfaceVbo);
  gl.bufferData(gl.ARRAY_BUFFER, grid.uvs, gl.STATIC_DRAW);
  const uvLoc = gl.getAttribLocation(surfaceProg, 'aUv');
  gl.enableVertexAttribArray(uvLoc);
  gl.vertexAttribPointer(uvLoc, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, surfaceIbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, grid.indices, gl.STATIC_DRAW);

  // Upload full-screen overlay triangle
  gl.bindVertexArray(overlayVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, overlayVbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const oPosLoc = gl.getAttribLocation(overlayProg, 'aPos');
  gl.enableVertexAttribArray(oPosLoc);
  gl.vertexAttribPointer(oPosLoc, 2, gl.FLOAT, false, 0, 0);

  gl.bindVertexArray(null);

  const state: StarryNight3DState = {
    quality,
    qualityCfg,
    triangleCount: computeStarryNightTriangleCount(qualityCfg),
    depthTex,
    flowTex,
    hasMaps: false,

    surfaceProg,
    surfaceVao,
    surfaceVbo,
    surfaceIbo,
    surfaceIndexCount: grid.indices.length,
    surfaceU: {
      viewProj: gl.getUniformLocation(surfaceProg, 'uViewProj'),
      camPos: gl.getUniformLocation(surfaceProg, 'uCamPos'),
      art: gl.getUniformLocation(surfaceProg, 'uArt'),
      depthMap: gl.getUniformLocation(surfaceProg, 'uDepthMap'),
      flowMap: gl.getUniformLocation(surfaceProg, 'uFlowMap'),
      viewport: gl.getUniformLocation(surfaceProg, 'uViewport'),
      halfExtents: gl.getUniformLocation(surfaceProg, 'uHalfExtents'),
      overscan: gl.getUniformLocation(surfaceProg, 'uOverscan'),
      time: gl.getUniformLocation(surfaceProg, 'uTime'),
      reliefStrength: gl.getUniformLocation(surfaceProg, 'uReliefStrength'),
      waveStrength: gl.getUniformLocation(surfaceProg, 'uWaveStrength'),
      motionScale: gl.getUniformLocation(surfaceProg, 'uMotionScale'),
      celestialGlow: gl.getUniformLocation(surfaceProg, 'uCelestialGlow'),
      hover: gl.getUniformLocation(surfaceProg, 'uHover'),
      detail: gl.getUniformLocation(surfaceProg, 'uDetail'),
      hasArt: gl.getUniformLocation(surfaceProg, 'uHasArt'),
      pointerWorld: gl.getUniformLocation(surfaceProg, 'uPointerWorld'),
      audio: gl.getUniformLocation(surfaceProg, 'uAudio'),
      calTone: gl.getUniformLocation(surfaceProg, 'uCalTone'),
      calColor: gl.getUniformLocation(surfaceProg, 'uCalColor'),
    },

    overlayProg,
    overlayVao,
    overlayVbo,
    overlayU: {
      size: gl.getUniformLocation(overlayProg, 'uSize'),
      dpr: gl.getUniformLocation(overlayProg, 'uDpr'),
      radius: gl.getUniformLocation(overlayProg, 'uRadius'),
      hover: gl.getUniformLocation(overlayProg, 'uHover'),
      optics: gl.getUniformLocation(overlayProg, 'uOptics'),
      overlayAlpha: gl.getUniformLocation(overlayProg, 'uOverlayAlpha'),
    },

    projMat: new Float32Array(16),
    viewMat: new Float32Array(16),
    viewProjMat: new Float32Array(16),
    camInitialized: false,
    smoothFovDeg: 34,
    smoothCamZ: 2.45,
  };

  if (maps) {
    uploadStarryNightMaps(gl, state, maps);
  }
  return state;
}

export function disposeStarryNight3D(gl: WebGL2RenderingContext, state: StarryNight3DState): void {
  if (gl.isContextLost()) return;
  gl.bindVertexArray(null);
  gl.deleteTexture(state.depthTex);
  gl.deleteTexture(state.flowTex);
  gl.deleteVertexArray(state.surfaceVao);
  gl.deleteBuffer(state.surfaceVbo);
  gl.deleteBuffer(state.surfaceIbo);
  gl.deleteProgram(state.surfaceProg);
  gl.deleteVertexArray(state.overlayVao);
  gl.deleteBuffer(state.overlayVbo);
  gl.deleteProgram(state.overlayProg);
}

/**
 * Renders one frame of the image-preserving 3D Starry Night surface inside the single WebGL2 context.
 * Zero per-frame allocations.
 */
export function renderStarryNight3D(
  gl: WebGL2RenderingContext,
  state: StarryNight3DState,
  p: StarryNight3DFrameParams,
  dt: number
): void {
  const aspect = p.width / Math.max(1, p.height);
  const stage: StarryNightRenderStage = p.renderStage ?? 'animated';
  const isNeutral = stage === 'neutral';
  const isStatic3d = stage === 'static-3d';

  const targetCam = computeStarryNight3DCamera(p.width, p.height);
  if (!state.camInitialized || isNeutral) {
    state.smoothFovDeg = targetCam.fovDeg;
    state.smoothCamZ = targetCam.cameraZ;
    state.camInitialized = true;
  } else {
    const camRate = 1 - Math.exp(-Math.min(0.05, Math.max(0.001, dt)) * 13.5);
    state.smoothFovDeg += (targetCam.fovDeg - state.smoothFovDeg) * camRate;
    state.smoothCamZ += (targetCam.cameraZ - state.smoothCamZ) * camRate;
  }

  const reliefStrength = isNeutral ? 0.0 : 1.0;
  const waveStrength = isNeutral || isStatic3d ? 0.0 : 1.0;
  const motionScale = isNeutral ? 0.0 : Math.max(0.35, Math.min(1.0, p.motionScale ?? 1.0));
  const fovRad = (state.smoothFovDeg * Math.PI) / 180;
  const halfH = Math.tan(fovRad * 0.5) * state.smoothCamZ;
  const halfW = halfH * aspect;

  const sp = p.cameraSpring;
  const yaw = isNeutral || isStatic3d ? 0 : sp.yaw;
  const pitch = isNeutral || isStatic3d ? 0 : sp.pitch;
  const shiftX = isNeutral || isStatic3d ? 0 : sp.shiftX;
  const shiftY = isNeutral || isStatic3d ? 0 : sp.shiftY;

  const eyeX = Math.sin(yaw) * state.smoothCamZ + shiftX * 0.4;
  const eyeY = Math.sin(pitch) * state.smoothCamZ + shiftY * 0.4;
  const eyeZ = Math.cos(yaw) * Math.cos(pitch) * state.smoothCamZ;

  setPerspective(state.projMat, fovRad, aspect, 0.2, 12.0);
  setLookAt(state.viewMat, eyeX, eyeY, eyeZ, 0.0, 0.0, 0.0);
  multiplyMat4(state.viewProjMat, state.projMat, state.viewMat);

  const tiltMag = Math.min(1, Math.hypot(yaw, pitch) * 4.2);
  const overscan =
    isNeutral || isStatic3d ? 1.0 : 1.0 + (0.036 + 0.036 * tiltMag);

  const ptrWorldX = (p.pointerX * 2 - 1) * halfW;
  const ptrWorldY = (1 - p.pointerY * 2) * halfH;
  const hoverAmt = isNeutral || isStatic3d ? 0.0 : p.hover;

  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.depthMask(true);
  gl.disable(gl.BLEND);
  gl.clearColor(0.055, 0.095, 0.205, 1.0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, p.artworkTexture);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.depthTex);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, state.flowTex);

  // Pass 1: Continuous Watertight Image-Preserving 3D Fluid Starry Night Surface
  gl.useProgram(state.surfaceProg);
  gl.bindVertexArray(state.surfaceVao);
  gl.uniformMatrix4fv(state.surfaceU.viewProj, false, state.viewProjMat);
  gl.uniform3f(state.surfaceU.camPos, eyeX, eyeY, eyeZ);
  gl.uniform1i(state.surfaceU.art, 0);
  gl.uniform1i(state.surfaceU.depthMap, 1);
  gl.uniform1i(state.surfaceU.flowMap, 2);
  gl.uniform4f(
    state.surfaceU.viewport,
    p.viewport[0],
    p.viewport[1],
    p.viewport[2],
    p.viewport[3]
  );
  gl.uniform2f(state.surfaceU.halfExtents, halfW, halfH);
  gl.uniform1f(state.surfaceU.overscan, overscan);
  gl.uniform1f(state.surfaceU.time, isNeutral || isStatic3d ? 0.0 : p.time);
  gl.uniform1f(state.surfaceU.reliefStrength, reliefStrength);
  gl.uniform1f(state.surfaceU.waveStrength, waveStrength);
  gl.uniform1f(state.surfaceU.motionScale, motionScale);
  gl.uniform1f(state.surfaceU.celestialGlow, p.celestialGlow);
  gl.uniform1f(state.surfaceU.hover, hoverAmt);
  gl.uniform1f(state.surfaceU.detail, state.qualityCfg.detailLevel);
  gl.uniform1f(state.surfaceU.hasArt, p.hasArt ? 1.0 : 0.0);
  const cal = STARRY_NIGHT_VISUAL_CALIBRATION;
  gl.uniform2f(state.surfaceU.pointerWorld, ptrWorldX, ptrWorldY);
  gl.uniform3f(state.surfaceU.audio, p.audioBass, p.audioAmp, p.audioBeat);
  gl.uniform4f(
    state.surfaceU.calTone,
    cal.artworkExposure,
    cal.midtoneLift,
    cal.localContrast,
    cal.reliefLightingIntensity
  );
  gl.uniform4f(
    state.surfaceU.calColor,
    cal.blueLuminanceResponse,
    cal.blueSaturation,
    cal.goldenHighlightIntensity,
    cal.celestialGlowIntensity
  );
  gl.drawElements(gl.TRIANGLES, state.surfaceIndexCount, gl.UNSIGNED_SHORT, 0);

  // Pass 2: Liquid Glass Bevel Rim & Feather-Light Legibility Scrim (omitted at Stage A neutral & Stage B pure geometry)
  if (!isNeutral && !isStatic3d) {
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(state.overlayProg);
    gl.bindVertexArray(state.overlayVao);
    gl.uniform2f(state.overlayU.size, p.width, p.height);
    gl.uniform1f(state.overlayU.dpr, p.dpr);
    gl.uniform1f(state.overlayU.radius, p.radius);
    gl.uniform1f(state.overlayU.hover, hoverAmt);
    gl.uniform4f(
      state.overlayU.optics,
      p.refraction,
      p.specular,
      p.edgeLighting,
      p.scrimStrength * cal.glassScrimScale
    );
    gl.uniform1f(state.overlayU.overlayAlpha, 1.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  gl.bindVertexArray(null);
  gl.disable(gl.BLEND);
  gl.depthMask(true);
}
