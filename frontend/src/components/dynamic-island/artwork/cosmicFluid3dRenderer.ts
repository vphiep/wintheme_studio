import {
  COSMIC_BUBBLE_SPECS,
  computeCosmic3DCamera,
  resolveCosmic3DQualityConfig,
  type Cosmic3DCameraSpring,
  type Cosmic3DQualityConfig,
} from './cosmicFluidModel.ts';
import type { GlassPerformanceQuality } from '../../../design-system/liquid-glass/LiquidGlassEngine';

/**
 * Parameters passed into the image-preserving true 3D Fluid Wave renderer each frame.
 * All animation state lives outside React so 60fps animation causes zero React commits.
 */
export interface CosmicFluid3DFrameParams {
  width: number;
  height: number;
  dpr: number;
  radius: number;
  time: number;
  /** `0..1` smooth cross-blend & physical 3D relief emergence during 2.5D <-> 3D transitions. */
  morph: number;
  /** Active focal viewport `(uMin, uSpan, vMin, vSpan)` inside the 16:9 supplied reference artwork. */
  viewport: readonly [number, number, number, number];
  /**
   * State-aware 3D wave amplitude & particle restraint multiplier (`0.48..1.0`):
   * `1.0` in Expanded, gently moderated in Compact, restrained in Minimal/ultra-short pills.
   */
  motionScale?: number;
  /**
   * When `true` (Stage A neutral fidelity baseline), sets displacement = 0, neutral camera,
   * zero extra lighting/particles/scrim so the output reproduces the exact supplied artwork 1:1.
   */
  neutralBaseline?: boolean;
  hover: number;
  flowSpeed: number;
  corePulse: number;
  particleMix: number;
  refraction: number;
  specular: number;
  edgeLighting: number;
  scrimStrength: number;
  pointerX: number;
  pointerY: number;
  cameraSpring: Cosmic3DCameraSpring;
  audioBass: number;
  audioAmp: number;
  audioBeat: number;
  performanceQuality: GlassPerformanceQuality;
  hasArt: boolean;
  artworkTexture: WebGLTexture;
}

export interface SubdividedGridGeometry {
  /** Interleaved `(u, v)` floats in `[0, 1]`. */
  uvs: Float32Array;
  /** Triangle index buffer (`Uint16Array`). */
  indices: Uint16Array;
  vertexCount: number;
  triangleCount: number;
}

/**
 * Pure parametric subdivided triangle mesh builder used for the continuous, watertight 3D
 * relief surface. Alternating diagonal triangulation prevents directional shading bias.
 */
export function buildSubdividedGrid(cols: number, rows: number): SubdividedGridGeometry {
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

/** Computes live 3D triangle count for a given quality tier. */
export function computeCosmic3DTriangleCount(cfg: Cosmic3DQualityConfig): number {
  return cfg.meshCols * cfg.meshRows * 2;
}

// ---- Image-Derived Depth & Fluid Mobility Extraction (from exact reference pixels) --------------

export interface ImageDerivedDepthMap {
  width: number;
  height: number;
  /** RGBA8 buffer: R = elevation, G = fluidMobility, B = microRelief, A = warmSpecularMask. */
  data: Uint8Array;
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep01(e0: number, e1: number, x: number): number {
  const t = clamp01((x - e0) / Math.max(1e-5, e1 - e0));
  return t * t * (3 - 2 * t);
}

/** Separable box/triangle smoothing pass yielding silky, step-free 3D elevation contours. */
function smoothField2D(src: Float32Array, w: number, h: number, radius: number, passes: number): Float32Array {
  let cur = new Float32Array(src);
  let tmp = new Float32Array(w * h);
  const diam = radius * 2 + 1;

  for (let pass = 0; pass < passes; pass++) {
    // Horizontal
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
    // Vertical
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
 * Pure pixel-level extractor that derives full-surface 3D elevation, fluid mobility,
 * luminance-normalized fine marbling micro-relief, and warm/cool specular tint directly from
 * the supplied reference artwork's actual RGBA pixels — never inventing replacement silhouettes
 * or recoloring regions.
 *
 * Crucially, darkness affects lighting/albedo rather than disabling geometry or motion:
 * upper and lower dark navy/indigo/blue/teal regions receive both meaningful local ridge
 * elevation variation (derived from local luminance contrast within dark zones) and active
 * fluid mobility so the entire artwork animates as one continuous 3D liquid surface.
 */
export function computeImageDerivedDepthBuffer(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number
): ImageDerivedDepthMap {
  const n = width * height;
  const rawElev = new Float32Array(n);
  const rawMob = new Float32Array(n);
  const rawLuma = new Float32Array(n);
  const rawWarm = new Float32Array(n);

  // Pass 1: extract authoritative pixel luminance & warm/cool balance
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4] / 255;
    const g = rgba[i * 4 + 1] / 255;
    const b = rgba[i * 4 + 2] / 255;
    rawLuma[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    rawWarm[i] = clamp01(smoothstep01(-0.08, 0.32, r - b));
  }

  // Multi-scale local luminance fields expose genuine painted fluid strata inside dark navy/blue/teal zones
  const minDim = Math.min(width, height);
  const macroR = Math.max(2, Math.round(minDim * 0.065));
  const fineR = Math.max(1, Math.round(minDim * 0.018));
  const lumaMacro = smoothField2D(rawLuma, width, height, macroR, 2);
  const lumaFine = smoothField2D(rawLuma, width, height, fineR, 2);

  // Pass 2: derive continuous full-surface elevation & fluid mobility across Regions A, B, and C
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4] / 255;
    const g = rgba[i * 4 + 1] / 255;
    const b = rgba[i * 4 + 2] / 255;

    const luma = rawLuma[i];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    const chroma = maxC - minC;

    // Region cues derived strictly from the painting's own actual pixel hues & luminances
    const warmMolten = smoothstep01(0.06, 0.44, r - b) * smoothstep01(0.18, 0.72, r);
    const incandescent = smoothstep01(0.56, 0.94, luma) * smoothstep01(0.02, 0.34, r - b * 0.85);
    const glacialCyan =
      smoothstep01(0.02, 0.26, b - r) * smoothstep01(0.16, 0.66, g) * smoothstep01(0.18, 0.72, b);
    const magentaNebula =
      smoothstep01(0.06, 0.32, (r + b) * 0.5 - g) * smoothstep01(0.16, 0.56, r);
    // Cool dark navy/indigo/slate-blue & dark teal fluid waves in upper & lower regions
    const coolNavyBlue =
      smoothstep01(0.01, 0.20, b - r * 0.88) * smoothstep01(0.06, 0.38, b);
    const darkTeal =
      smoothstep01(0.01, 0.18, b - r) * smoothstep01(0.06, 0.34, g) * smoothstep01(0.08, 0.42, b);

    // Local relative ridge contrast: detects brighter blue/indigo/teal painted fluid folds
    // against neighboring deep midnight troughs (0.50 on flat uniform regions).
    const localDenom = Math.max(0.13, lumaMacro[i] * 1.15 + 0.07);
    const localContrast = clamp01(0.5 + ((luma - lumaMacro[i]) / localDenom) * 0.46);
    const darkZoneWeight = 1 - smoothstep01(0.24, 0.62, lumaMacro[i]);
    const localRidgeElev = (localContrast - 0.5) * (0.20 + 0.32 * darkZoneWeight);

    // Full-surface elevation hierarchy preserving spatial depth while giving dark regions real relief:
    // midnight troughs (0.10-0.22) < dark blue/teal fluid ridges (0.28-0.48) < magenta (0.42-0.58)
    // < glacial cyan swells (0.56-0.72) < molten amber river (0.72-0.88) < incandescent crest (0.90-0.98)
    const baseElev =
      0.14 + luma * 0.16 + chroma * 0.08 + coolNavyBlue * 0.05 + darkTeal * 0.06;
    let elev = baseElev;
    elev = Math.max(elev, baseElev + magentaNebula * (0.20 + luma * 0.14));
    elev = Math.max(elev, baseElev + glacialCyan * (0.22 + luma * 0.14));
    elev = Math.max(elev, baseElev + warmMolten * (0.42 + luma * 0.20));
    elev = Math.max(elev, baseElev * (1 - incandescent) + incandescent * 0.96);

    // Full-surface fluid mobility: dark navy/blue/teal regions remain active living liquid (0.52-0.82),
    // smoothly rising into glacial cyan (0.82-0.90) and molten warm currents (0.88-1.00).
    const localStructure = clamp01(Math.abs(localContrast - 0.5) * 2.5);
    const coolFluid = Math.max(coolNavyBlue * 0.56, darkTeal * 0.68, glacialCyan * 0.88);
    const fluidRegion = Math.max(
      warmMolten,
      glacialCyan * 0.88,
      magentaNebula * 0.78,
      coolFluid,
      localStructure * 0.52
    );
    const mob = clamp01(0.52 + fluidRegion * 0.38 + incandescent * 0.10);

    rawElev[i] = clamp01(elev + localRidgeElev);
    rawMob[i] = mob;
  }

  // Smooth elevation & mobility across region transitions so neighboring zones curve like silky liquid
  const smoothR = Math.max(1, Math.round(minDim * 0.028));
  const elevSmooth = smoothField2D(rawElev, width, height, smoothR, 3);
  const mobSmooth = smoothField2D(rawMob, width, height, smoothR, 2);
  const warmSmooth = smoothField2D(rawWarm, width, height, Math.max(1, Math.round(smoothR * 0.75)), 2);

  const data = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    // Luminance-normalized high-pass micro-relief preserves fine painted marbling ridges across
    // BOTH dark navy/blue/teal regions AND bright warm regions for coherent specular tilt.
    const microGain = 1.0 / (0.15 + lumaFine[i] * 0.65);
    const micro = clamp01(0.5 + (rawLuma[i] - lumaFine[i]) * microGain * 0.78);
    data[i * 4] = Math.round(clamp01(elevSmooth[i]) * 255);
    data[i * 4 + 1] = Math.round(clamp01(mobSmooth[i]) * 255);
    data[i * 4 + 2] = Math.round(micro * 255);
    data[i * 4 + 3] = Math.round(clamp01(warmSmooth[i]) * 255);
  }

  return { width, height, data };
}

/** Shared cached image-derived depth map extracted once from the bundled reference image. */
let cachedDepthMap: ImageDerivedDepthMap | null = null;
let cachedDepthSourceImg: HTMLImageElement | null = null;

export function getOrExtractImageDerivedDepthMap(img: HTMLImageElement): ImageDerivedDepthMap | null {
  if (cachedDepthMap && cachedDepthSourceImg === img) {
    return cachedDepthMap;
  }
  if (typeof document === 'undefined' || !img.naturalWidth || !img.naturalHeight) {
    return null;
  }
  const dw = 256;
  const dh = 144;
  const off = document.createElement('canvas');
  off.width = dw;
  off.height = dh;
  const ctx = off.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, dw, dh);
  const imgData = ctx.getImageData(0, 0, dw, dh);
  cachedDepthMap = computeImageDerivedDepthBuffer(imgData.data, dw, dh);
  cachedDepthSourceImg = img;
  return cachedDepthMap;
}

// ---- Minimal zero-allocation column-major 4x4 matrix math ---------------------------------------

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

// ---- GLSL ES 3.00 Shaders: Full-Surface Image-Preserving 3D Fluid Wave Mesh ---------------------

const SURFACE_DISPLACEMENT_GLSL = `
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
  v += 0.38 * vnoise(p * 2.04 + vec2(11.3, 7.9));
  return v;
}

// Diagonal flow tangent matching the supplied artwork's exact left-to-right S-valley river:
// left orange vortex plunges down-right -> center golden valley -> right champagne & teal surge up-right.
vec2 artworkFlowDir(vec2 artUv) {
  float dyLeft = -0.34;   // +Y is up in 3D world space, so downward-right in image = -Y
  float dyRight = 0.48;   // upward-right surge in image = +Y
  float blend = smoothstep(0.32, 0.64, artUv.x);
  float dy = mix(dyLeft, dyRight, blend);
  float tealZone = smoothstep(0.54, 0.86, artUv.x) * smoothstep(0.48, 0.82, artUv.y);
  dy = mix(dy, 0.44, tealZone * 0.55);
  return normalize(vec2(1.0, dy));
}

vec2 meshToArtUv(vec2 mUv) {
  vec2 uv = vec2(
    uViewport.x + mUv.x * uViewport.y,
    uViewport.z + mUv.y * uViewport.w
  );
  return clamp(uv, vec2(0.002), vec2(0.998));
}

// Smoothly sculpts rounded liquid troughs and fuller organic crests (non-rigid wave profile)
float liquidCrest(float s) {
  return s + 0.24 * s * abs(s);
}

float computeZUnit() {
  // Physical world-space height of the full 16:9 artwork stays consistent across Expanded, Compact,
  // and Portrait states, while containerCap keeps a safe minimum so ultra-wide Compact / Notch /
  // Music Compact pills preserve visible 3D curvature without collapsing to a flat plane.
  float artWorldH = (2.0 * uHalfExtents.y) / max(uViewport.w, 0.10);
  float containerCap = max(min(uHalfExtents.x, uHalfExtents.y) * 1.48, artWorldH * 0.24);
  return min(artWorldH * 0.34, containerCap);
}

vec3 evalSurfacePos(
  vec2 mUv,
  out float elevOut,
  out float mobOut,
  out float warmOut,
  out float waveCrestOut,
  out float depthNormOut
) {
  vec2 artUv = meshToArtUv(mUv);
  vec4 dSample = textureLod(uDepthMap, artUv, 0.0);
  float depthH = dSample.r;
  float mobility = dSample.g;
  float warm = dSample.a;
  elevOut = depthH;
  mobOut = mobility;
  warmOut = warm;

  // Exact z=0 perspective frustum coordinates (at uOverscan = 1.0 & uAnimStrength = 0.0,
  // projects 1:1 onto viewport pixels with ZERO geometric distortion!)
  vec2 baseXY = vec2(
    (mUv.x * 2.0 - 1.0) * uHalfExtents.x * uOverscan,
    (1.0 - mUv.y * 2.0) * uHalfExtents.y * uOverscan
  );

  if (uAnimStrength <= 0.0005) {
    waveCrestOut = 0.0;
    depthNormOut = 0.0;
    return vec3(baseXY, 0.0);
  }

  float a = uAnimStrength;
  // uTime is already flow-speed integrated per frame in CosmicFluidArtworkLayer (never re-multiply
  // by uFlowSpeed, which would square slowdowns and jump phase backward across state transitions).
  float t = uTime;
  float mScale = clamp(uMotionScale, 0.35, 1.0);
  float zUnit = computeZUnit();

  // Taper lateral XY motion cleanly near viewport border and gently cushion the hidden overscan
  // perimeter in Z so recessed corner troughs never pull inside the perspective frustum.
  float borderPin =
      smoothstep(0.0, 0.065, mUv.x) * smoothstep(1.0, 0.935, mUv.x)
    * smoothstep(0.0, 0.065, mUv.y) * smoothstep(1.0, 0.935, mUv.y);
  float edgeCushionZ = 0.42 + 0.58 * (
      smoothstep(0.0, 0.055, mUv.x) * smoothstep(1.0, 0.945, mUv.x)
    * smoothstep(0.0, 0.055, mUv.y) * smoothstep(1.0, 0.945, mUv.y)
  );

  // 1. Image-derived 3D depth relief across ALL regions (upper dark ridges, warm core, lower ocean)
  float reliefZ = (depthH - 0.34) * (0.50 * zUnit) * (0.72 + 0.28 * mScale) * a;

  // 2. Smooth, seam-free regional blend weights following the painting's natural S-valley spine:
  //    Region A (upper dark navy/blue/teal), Region B (central warm river), Region C (lower dark ocean)
  float spineV = 0.48 + 0.09 * sin(artUv.x * 4.5 - 0.55) - 0.17 * smoothstep(0.56, 1.0, artUv.x);
  float coolFactor = 1.0 - smoothstep(0.28, 0.78, warm);
  float upperW = (1.0 - smoothstep(spineV - 0.14, spineV + 0.08, artUv.y)) * coolFactor;
  float lowerW = smoothstep(spineV - 0.04, spineV + 0.18, artUv.y) * coolFactor;
  float centerW = max(0.0, 1.0 - upperW - lowerW);

  // Continuous low-frequency organic domain warp shared across the entire fluid surface
  vec2 pArt = vec2(artUv.x * 3.1, artUv.y * 2.3);
  float warp = (fbm2(pArt + vec2(-t * 0.15, t * 0.06)) - 0.5) * 1.40;
  float warp2 = (vnoise(pArt * 1.95 + vec2(t * 0.12, -t * 0.14)) - 0.5) * 0.70;

  // Shared global swell coupling Regions A, B, and C into ONE continuous fluid surface
  vec2 fDir = artworkFlowDir(artUv);
  vec2 fPerp = vec2(-fDir.y, fDir.x);
  vec2 globalDir = normalize(vec2(0.84, 0.54));
  float gPh = dot(artUv * vec2(6.2, 4.2), globalDir) - t * 0.74 + warp * 0.85;
  float gS = sin(gPh);
  float gC = cos(gPh);

  // Region A (Upper dark fluid): slow sweeping cosmic-navy billows flowing down-right + cross-curl
  vec2 dirA1 = normalize(vec2(0.76, -0.65));
  vec2 dirA2 = normalize(vec2(-0.48, -0.88));
  float tA = t * 0.78;
  float phA1 = dot(artUv * vec2(8.2, 6.2), dirA1) - tA * 0.92 + warp * 0.95 + 0.83;
  float phA2 = dot(artUv * vec2(12.6, 9.4), dirA2) - tA * 1.28 + warp2 * 0.85 + 2.41;
  float wA = liquidCrest(sin(phA1)) * 0.56 + sin(phA2) * 0.34 + sin(phA1 * 1.65 - phA2 * 0.55) * 0.10;
  vec2 xyA = dirA1 * (cos(phA1) * 0.62) + dirA2 * (cos(phA2) * 0.38);

  // Region B (Central warm molten river): dynamic flowing S-valley ridges & organic cross-billows
  vec2 dirB2 = normalize(fDir * 0.78 + fPerp * 0.62);
  vec2 dirB3 = normalize(fDir * 0.80 - fPerp * 0.60);
  float tB = t * 1.04;
  float phB1 = dot(artUv * vec2(7.6, 4.8), fDir) - tB * 1.06 + warp;
  float phB2 = dot(artUv * vec2(11.8, 7.6), dirB2) - tB * 1.44 + warp * 0.72 + 1.71;
  float phB3 = dot(artUv * vec2(16.4, 10.6), dirB3) - tB * 1.82 + warp2 + 3.47;
  float wB = liquidCrest(sin(phB1)) * 0.52 + sin(phB2) * 0.31 + sin(phB3) * 0.17;
  vec2 xyB = fDir * (cos(phB1) * 0.64) + dirB2 * (cos(phB2) * 0.36);

  // Region C (Lower dark ocean): independent (non-mirrored!) sweeping up-right indigo/teal swells
  vec2 dirC1 = normalize(vec2(0.80, 0.60));
  vec2 dirC2 = normalize(vec2(0.32, -0.95));
  float tC = t * 0.88;
  float phC1 = dot(artUv * vec2(8.8, 6.8), dirC1) - tC * 1.02 + warp * 0.90 + 2.93;
  float phC2 = dot(artUv * vec2(13.8, 10.2), dirC2) - tC * 1.38 - warp2 * 0.80 + 4.87;
  float wC = liquidCrest(sin(phC1)) * 0.54 + sin(phC2) * 0.33 + sin(phC1 * 1.50 + phC2 * 0.60) * 0.13;
  vec2 xyC = dirC1 * (cos(phC1) * 0.60) + dirC2 * (cos(phC2) * 0.40);

  // Combine into ONE continuous fluid surface
  float regionalWave = upperW * wA + centerW * wB + lowerW * wC;
  vec2 regionalXY = upperW * xyA + centerW * xyB + lowerW * xyC;

  // Depth-coupled amplitude preserves natural parallax between brighter ridges & darker troughs everywhere
  float depthResponse = 0.74 + 0.32 * depthH;
  float audioLift = 1.0 + uAudio.x * 0.14 + uHover * 0.08;
  float waveAmpZ = (0.33 * zUnit) * (0.60 + 0.40 * mobility) * depthResponse * mScale * audioLift * a;
  float waveZ = (regionalWave * 0.74 + liquidCrest(gS) * 0.26) * waveAmpZ;

  // Controlled Gerstner tangential lean keeps painted details physically locked to rolling wave crests
  float curlAmpXY = (0.052 * zUnit) * (0.56 + 0.44 * mobility) * mScale * borderPin * a;
  vec2 waveXY = (regionalXY * 0.76 + globalDir * (gC * 0.24)) * curlAmpXY;

  // 3. Full-surface interactive 3D fluid elevation swell under cursor (responds across A, B, and C!)
  vec2 toPtr = baseXY - uPointerWorld;
  float artWorldH = (2.0 * uHalfExtents.y) / max(uViewport.w, 0.10);
  float ptrRadius2 = max(
    artWorldH * artWorldH * 0.16,
    min(uHalfExtents.x, uHalfExtents.y) * min(uHalfExtents.x, uHalfExtents.y) * 0.75
  );
  float ptrDist2 = dot(toPtr, toPtr) / max(ptrRadius2, 0.05);
  float ptrEnv = exp(-ptrDist2 * 1.45);
  float ptrRipple = 1.0 + 0.22 * cos(sqrt(ptrDist2) * 5.2 - t * 2.4);
  float ptrInfluence = ptrEnv * ptrRipple * uHover * (0.62 + 0.38 * mobility) * mScale * a;
  float ptrZ = ptrInfluence * (0.21 * zUnit);
  vec2 ptrXY = (toPtr / max(sqrt(dot(toPtr, toPtr)) + 0.12, 0.12)) * ptrEnv * (0.024 * zUnit) * uHover * mScale * borderPin * a;

  float totalZ = (reliefZ + waveZ + ptrZ) * edgeCushionZ;
  waveCrestOut = clamp((waveZ + ptrZ) / max(0.30 * zUnit, 0.01), -1.0, 1.0);
  depthNormOut = clamp(totalZ / max(0.46 * zUnit, 0.01), -1.0, 1.0);
  return vec3(baseXY + waveXY + ptrXY, totalZ);
}
`;

const RELIEF_VERT_SRC = `#version 300 es
precision highp float;

in vec2 aUv;

uniform mat4 uViewProj;
uniform sampler2D uDepthMap;
uniform vec4 uViewport;      // uMin, uSpan, vMin, vSpan
uniform vec2 uHalfExtents;   // exact z=0 frustum halfW, halfH
uniform float uOverscan;     // 1.0 at Stage A neutral; ~1.05 when animated so camera tilt reveals zero border
uniform float uTime;
uniform float uAnimStrength; // 0.0 = exact Stage A neutral reproduction; 1.0 = full 3D Fluid relief & wave motion
uniform float uFlowSpeed;
uniform float uMotionScale;
uniform float uHover;
uniform vec2 uPointerWorld;
uniform vec3 uAudio;         // bass, amp, beat

out vec2 vArtUv;
out vec2 vMeshUv;
out vec3 vWorldPos;
out vec3 vNormal;
out float vElevation;
out float vMobility;
out float vWarm;
out float vWaveCrest;
out float vDepthNorm;
${SURFACE_DISPLACEMENT_GLSL}
void main() {
  vMeshUv = aUv;
  vArtUv = meshToArtUv(aUv);

  float elev = 0.0;
  float mob = 0.0;
  float warm = 0.0;
  float crest = 0.0;
  float depthNorm = 0.0;
  vec3 pos = evalSurfacePos(aUv, elev, mob, warm, crest, depthNorm);

  // Tight finite-difference 3D surface normal recalculated over the live deformed triangle mesh
  vec3 nrm = vec3(0.0, 0.0, 1.0);
  if (uAnimStrength > 0.0005) {
    float du = 0.007;
    float dv = 0.010;
    float d1, d2, d3, d4, d5;
    vec3 pR = evalSurfacePos(vec2(min(1.0, aUv.x + du), aUv.y), d1, d2, d3, d4, d5);
    vec3 pL = evalSurfacePos(vec2(max(0.0, aUv.x - du), aUv.y), d1, d2, d3, d4, d5);
    vec3 pD = evalSurfacePos(vec2(aUv.x, min(1.0, aUv.y + dv)), d1, d2, d3, d4, d5);
    vec3 pU = evalSurfacePos(vec2(aUv.x, max(0.0, aUv.y - dv)), d1, d2, d3, d4, d5);
    // Note: +aUv.y goes downward (-Y world), so tangY = pU - pD points +Y!
    vec3 tangX = pR - pL;
    vec3 tangY = pU - pD;
    nrm = normalize(cross(tangX, tangY));
    if (nrm.z < 0.0) nrm = -nrm;
  }

  vWorldPos = pos;
  vNormal = nrm;
  vElevation = elev;
  vMobility = mob;
  vWarm = warm;
  vWaveCrest = crest;
  vDepthNorm = depthNorm;

  gl_Position = uViewProj * vec4(pos, 1.0);
}
`;

const RELIEF_FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D uArt;
uniform sampler2D uDepthMap;
uniform vec3 uCamPos;
uniform float uTime;
uniform float uAnimStrength; // 0 = exact unaltered original image pixels; 1 = full curvature lighting
uniform float uCorePulse;
uniform float uHover;
uniform float uDetail;       // 0 low, 0.5 balanced, 1 high
uniform float uHasArt;
uniform float uSceneAlpha;
uniform vec3 uAudio;

in vec2 vArtUv;
in vec2 vMeshUv;
in vec3 vWorldPos;
in vec3 vNormal;
in float vElevation;
in float vMobility;
in float vWarm;
in float vWaveCrest;
in float vDepthNorm;

out vec4 outColor;

void main() {
  // Authoritative pixel color strictly from the supplied reference artwork — NEVER repainted or replaced!
  vec3 baseCol = uHasArt > 0.5
    ? textureLod(uArt, vArtUv, 0.0).rgb
    : vec3(0.043, 0.071, 0.133);

  // Stage A Neutral shortcut: zero lighting/color alteration -> reproduces source artwork 1:1!
  if (uAnimStrength <= 0.0005) {
    outColor = vec4(baseCol, uSceneAlpha);
    return;
  }

  float a = uAnimStrength;
  vec3 N = normalize(vNormal);

  // Full-surface contour-following micro-normal tilt from the painting's OWN fine marbling ridges
  if (uDetail > 0.25 && uHasArt > 0.5) {
    vec2 stepUv = vec2(1.0 / 256.0, 1.0 / 144.0);
    float mC = textureLod(uDepthMap, vArtUv, 0.0).b;
    float mX = textureLod(uDepthMap, clamp(vArtUv + vec2(stepUv.x, 0.0), vec2(0.002), vec2(0.998)), 0.0).b;
    float mY = textureLod(uDepthMap, clamp(vArtUv + vec2(0.0, stepUv.y), vec2(0.002), vec2(0.998)), 0.0).b;
    vec3 microN = vec3((mC - mX) * 1.45, (mY - mC) * 1.45, 0.0);
    N = normalize(N + microN * (0.44 * (0.62 + 0.38 * vMobility) * a));
  }

  vec3 V = normalize(uCamPos - vWorldPos);
  // Coordinated sweeping upper-right key light + lower-left cool counter-fill illuminate
  // sculpted 3D ridges and valleys across both the warm center AND upper/lower dark regions.
  vec3 keyDir = normalize(vec3(0.46 + 0.18 * sin(uTime * 0.28), 0.54 + 0.14 * cos(uTime * 0.22), 0.70));
  vec3 coolDir = normalize(vec3(-0.62 + 0.16 * cos(uTime * 0.23), -0.36 + 0.18 * sin(uTime * 0.19), 0.70));

  // Energy-centered 3D slope & depth-dependent shading:
  // equals 1.000 on a flat plane; deepens curved wave valleys & lifts light-facing liquid crests.
  float keyDelta = dot(N, keyDir) - keyDir.z;
  float coolDelta = dot(N, coolDir) - coolDir.z;
  float depthShade = vWaveCrest * 0.13 + vDepthNorm * 0.065;
  float reliefShade = 1.0 + keyDelta * (0.95 * a) + coolDelta * (0.28 * a) + depthShade * a;
  vec3 col = baseCol * clamp(reliefShade, 0.66, 1.36);

  // Spatially coherent moving specular reflections & liquid sheen on tilted 3D wave slopes
  float baseLuma = dot(baseCol, vec3(0.2126, 0.7152, 0.0722));
  float darkZone = 1.0 - smoothstep(0.18, 0.54, baseLuma);
  float slopeMask = smoothstep(0.0012, 0.085, 1.0 - N.z);

  vec3 Hkey = normalize(keyDir + V);
  vec3 Hcool = normalize(coolDir + V);
  float specKeySharp = pow(max(dot(N, Hkey), 0.0), 44.0);
  float specKeyBroad = pow(max(dot(N, Hkey), 0.0), 10.0);
  float specCoolSharp = pow(max(dot(N, Hcool), 0.0), 28.0);
  float specCoolBroad = pow(max(dot(N, Hcool), 0.0), 8.0);
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.75);

  // Hue-faithful reflection tinting derived from the pixel's own palette:
  // dark navy/indigo/teal waves reveal moving cool sapphire-slate liquid reflections
  // without artificially brightening or recoloring flat dark areas.
  vec3 localHue = normalize(baseCol + vec3(0.05, 0.08, 0.14));
  vec3 coolReflTint = mix(localHue * 1.05, vec3(0.56, 0.76, 0.98), 0.42);
  vec3 warmReflTint = mix(vec3(1.0, 0.88, 0.62), vec3(1.0, 0.96, 0.86), smoothstep(0.55, 0.90, baseLuma));
  vec3 specTint = mix(coolReflTint, warmReflTint, vWarm);

  float crestBoost = 0.65 + 0.35 * smoothstep(-0.35, 0.75, vWaveCrest);
  float hoverBoost = 1.0 + 0.24 * uHover;
  float keySpecGain = (0.48 * (1.0 - darkZone) + 0.30 * darkZone) * hoverBoost * crestBoost * slopeMask * a;
  float coolSpecGain = (0.18 * (1.0 - darkZone) + 0.26 * darkZone) * hoverBoost * crestBoost * slopeMask * a;

  col += specTint * (specKeySharp * 0.72 + specKeyBroad * 0.24) * keySpecGain;
  col += coolReflTint * (specCoolSharp * 0.48 + specCoolBroad * 0.24) * coolSpecGain;
  col += specTint * fresnel * (0.14 + 0.10 * darkZone) * slopeMask * a;

  // Restrained molten core breathing strictly on the painting's own brightest golden-orange filament
  float hotCore = smoothstep(0.58, 0.94, baseLuma) * smoothstep(0.06, 0.38, baseCol.r - baseCol.b * 0.85);
  float pulse = 0.5 + 0.5 * sin(vArtUv.x * 5.2 - uTime * 0.62 + vElevation * 3.0);
  col += vec3(1.0, 0.82, 0.42) * hotCore * (0.06 * pulse + uAudio.z * 0.04) * uCorePulse * a;

  outColor = vec4(clamp(col, 0.0, 1.0), uSceneAlpha);
}
`;

const DUST_VERT_SRC = `#version 300 es
precision highp float;

// aSeed: (artU, artV, zOffset, sizeAndKind)
in vec4 aSeed;
in vec4 aMeta; // (speed, phase, tintRand, 1.0)

uniform mat4 uViewProj;
uniform sampler2D uDepthMap;
uniform vec4 uViewport;
uniform vec2 uHalfExtents;
uniform float uOverscan;
uniform float uTime;
uniform float uAnimStrength;
uniform float uFlowSpeed;
uniform float uMotionScale;
uniform float uHover;
uniform vec2 uPointerWorld;
uniform vec3 uAudio;
uniform float uDpr;
uniform float uViewportHeight;
uniform float uParticleMix;

out vec3 vColor;
out float vAlpha;
${SURFACE_DISPLACEMENT_GLSL}
void main() {
  float kind = step(0.5, fract(aSeed.w));
  float baseSize = floor(aSeed.w);
  float t = uTime;
  float speed = aMeta.x;
  float phase = aMeta.y;

  // Subtle ambient drift anchored tightly to the live deformed 3D wave surface (zero detached floating)
  vec2 artUv = aSeed.xy + vec2(
    sin(t * (0.18 + speed * 0.14) + phase) * 0.006,
    cos(t * (0.14 + speed * 0.11) + phase * 1.3) * 0.005
  );

  vec2 mUv = vec2(
    (artUv.x - uViewport.x) / max(uViewport.y, 0.001),
    (artUv.y - uViewport.z) / max(uViewport.w, 0.001)
  );

  float d1, d2, d3, d4, d5;
  vec3 surfPos = evalSurfacePos(mUv, d1, d2, d3, d4, d5);
  float zUnit = computeZUnit();
  vec3 pos = vec3(surfPos.xy, surfPos.z + (0.03 + aSeed.z * 0.16) * zUnit * uAnimStrength);

  vec4 clip = uViewProj * vec4(pos, 1.0);
  gl_Position = clip;
  float persp = clamp(2.45 / max(clip.w, 0.5), 0.65, 1.65);
  gl_PointSize = clamp(baseSize * persp * uDpr, 1.4, 5.5 * uDpr);

  vColor = kind > 0.5
    ? mix(vec3(1.0, 0.84, 0.44), vec3(1.0, 0.96, 0.82), aMeta.z)
    : mix(vec3(0.76, 0.88, 1.0), vec3(1.0, 0.90, 0.68), aMeta.z);
  float inBounds = step(-0.02, mUv.x) * step(mUv.x, 1.02) * step(-0.02, mUv.y) * step(mUv.y, 1.02);
  float twinkle = 0.42 + 0.58 * sin(t * (1.0 + speed * 2.1) + phase);
  float stateFade = clamp(uMotionScale * uMotionScale, 0.20, 1.0);
  vAlpha = twinkle * inBounds * uParticleMix * uAnimStrength * stateFade * (kind > 0.5 ? 0.34 : 0.28);
}
`;

const DUST_FRAG_SRC = `#version 300 es
precision highp float;

in vec3 vColor;
in float vAlpha;
out vec4 outColor;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;
  float core = exp(-r2 * 5.2);
  outColor = vec4(vColor, clamp(core * vAlpha, 0.0, 0.72));
}
`;

const SPHERE_GLINT_VERT_SRC = `#version 300 es
precision highp float;

// Anchored STRICTLY to the painting's own 14 sphere coordinates on the LIVE deformed 3D wave mesh!
// Evaluates the exact same evalSurfacePos displacement so glints never detach from painted orbs.
in vec4 aSphereArt; // (artU, artV, radiusNorm, depthHint)
in vec4 aSphereCol; // (r, g, b, packedSpeedPhase)

uniform mat4 uViewProj;
uniform sampler2D uDepthMap;
uniform vec4 uViewport;
uniform vec2 uHalfExtents;
uniform float uOverscan;
uniform float uTime;
uniform float uAnimStrength;
uniform float uFlowSpeed;
uniform float uMotionScale;
uniform float uHover;
uniform vec2 uPointerWorld;
uniform vec3 uAudio;
uniform float uDpr;
uniform float uViewportHeight;
uniform float uParticleMix;

out vec3 vRgb;
out float vAlpha;
${SURFACE_DISPLACEMENT_GLSL}
void main() {
  float t = uTime;
  float phase = fract(aSphereCol.w) * 6.2831853;

  vec2 artUv = aSphereArt.xy;
  vec2 mUv = vec2(
    (artUv.x - uViewport.x) / max(uViewport.y, 0.001),
    (artUv.y - uViewport.z) / max(uViewport.w, 0.001)
  );

  float d1, d2, d3, d4, d5;
  vec3 surfPos = evalSurfacePos(mUv, d1, d2, d3, d4, d5);
  float zUnit = computeZUnit();
  vec3 pos = vec3(surfPos.xy, surfPos.z + 0.018 * zUnit * uAnimStrength);

  vec4 clip = uViewProj * vec4(pos, 1.0);
  gl_Position = clip;

  // Scale sphere glint radius strictly with artwork-to-screen scale (vSpan) so orbs match painted size in every state
  float pxRad = (aSphereArt.z / max(uViewport.w, 0.12)) * uViewportHeight * 0.90;
  gl_PointSize = clamp(pxRad * 2.0 * uDpr, 3.5 * uDpr, 14.0 * uDpr);

  float inBounds = step(0.0, mUv.x) * step(mUv.x, 1.0) * step(0.0, mUv.y) * step(mUv.y, 1.0);
  vRgb = aSphereCol.rgb;
  float stateFade = clamp(uMotionScale, 0.35, 1.0);
  vAlpha = inBounds * uParticleMix * uAnimStrength * stateFade * (0.42 + 0.24 * sin(t * 0.8 + phase));
}
`;

const SPHERE_GLINT_FRAG_SRC = `#version 300 es
precision highp float;

in vec3 vRgb;
in float vAlpha;
out vec4 outColor;

void main() {
  if (vAlpha <= 0.005) discard;
  vec2 p = gl_PointCoord * 2.0 - 1.0;
  p.y = -p.y;
  float r2 = dot(p, p);
  if (r2 > 1.0) discard;

  float edgeAA = 1.0 - smoothstep(0.82, 1.0, sqrt(r2));
  vec3 N = vec3(p, sqrt(max(0.0, 1.0 - r2)));
  vec3 V = vec3(0.0, 0.0, 1.0);
  vec3 L = normalize(vec3(-0.38, 0.54, 0.75));
  float fresnel = pow(1.0 - max(dot(N, V), 0.0), 2.5);
  float spec = pow(max(dot(N, normalize(L + V)), 0.0), 52.0);

  vec3 col = vRgb * 0.85 + vec3(1.0, 0.98, 0.94) * spec * 1.1 + vRgb * fresnel * 0.55;
  float alpha = edgeAA * (0.14 + 0.42 * fresnel + 0.68 * spec) * vAlpha;
  outColor = vec4(clamp(col, 0.0, 1.0), clamp(alpha, 0.0, 0.78));
}
`;

const GLASS_OVERLAY_VERT_SRC = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const GLASS_OVERLAY_FRAG_SRC = `#version 300 es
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

  // Subtle central legibility scrim & gentle corner anchor keeping upper/lower dark regions crisp
  float centerBand = (1.0 - smoothstep(0.32, 0.54, abs(uv.y - 0.50))) * (1.0 - smoothstep(0.42, 0.55, abs(uv.x - 0.50)));
  float scrimA = clamp(uOptics.w * (0.32 + 0.58 * centerBand), 0.0, 0.38);
  float vig = smoothstep(0.62, 1.22, length((uv - 0.5) * vec2(1.10, 1.26))) * 0.08;
  float darkA = clamp(scrimA + vig, 0.0, 0.40);

  float topLight = max(dot(n, normalize(vec2(-0.38, -0.92))), 0.0);
  float bottomBounce = max(dot(n, normalize(vec2(0.45, 0.89))), 0.0);
  float topSheen = exp(-pow((uv.y - 0.08) * 5.2, 2.0)) * (1.0 - smoothstep(0.0, 0.55, abs(uv.x - 0.48))) * (0.085 * specStr);

  vec3 highlight =
      vec3(1.0, 0.96, 0.90) * pow(rimProf, 1.8) * topLight * (0.28 * edgeGlow + 0.06 * uHover)
    + vec3(0.76, 0.88, 0.96) * pow(rimProf, 2.1) * bottomBounce * (0.16 * edgeGlow)
    + vec3(1.0, 0.98, 0.95) * topSheen;

  float hiMax = max(highlight.r, max(highlight.g, highlight.b));
  float outA = clamp(darkA + hiMax, 0.0, 0.82) * uOverlayAlpha;
  vec3 darkBase = vec3(0.032, 0.052, 0.105);
  vec3 outCol = outA > 1e-4 ? (darkBase * darkA + highlight) / max(darkA + hiMax, 1e-4) : darkBase;
  outColor = vec4(clamp(outCol, 0.0, 1.0), outA);
}
`;

// ---- Program compilation & GPU resource management ----------------------------------------------

function compileShader3D(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader | null {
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

function linkProgram3D(gl: WebGL2RenderingContext, vertSrc: string, fragSrc: string): WebGLProgram | null {
  const vs = compileShader3D(gl, gl.VERTEX_SHADER, vertSrc);
  const fs = compileShader3D(gl, gl.FRAGMENT_SHADER, fragSrc);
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

function seededRand(i: number): number {
  const x = Math.sin(i * 127.1 + 311.7) * 43758.5453123;
  return x - Math.floor(x);
}

function buildRestrainedDustArrays(count: number): { seeds: Float32Array; meta: Float32Array } {
  const seeds = new Float32Array(count * 4);
  const meta = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const r0 = seededRand(i * 7 + 1);
    const r1 = seededRand(i * 7 + 2);
    const r2 = seededRand(i * 7 + 3);
    const r3 = seededRand(i * 7 + 4);
    const r4 = seededRand(i * 7 + 5);
    const r5 = seededRand(i * 7 + 6);

    const isEmber = i % 3 === 0;
    const sizeInt = isEmber ? 2 + Math.round(r3 * 2) : 2 + Math.round(r3);
    const artU = 0.04 + r0 * 0.92;
    const artV = isEmber ? 0.34 + (r1 - 0.5) * 0.36 : 0.06 + r1 * 0.88;
    const zOffset = isEmber ? 0.14 + r2 * 0.22 : 0.08 + r2 * 0.16;

    seeds[i * 4] = artU;
    seeds[i * 4 + 1] = artV;
    seeds[i * 4 + 2] = zOffset;
    seeds[i * 4 + 3] = sizeInt + (isEmber ? 0.75 : 0.25);

    meta[i * 4] = 0.25 + r4 * 0.65;
    meta[i * 4 + 1] = r5 * Math.PI * 2;
    meta[i * 4 + 2] = r3;
    meta[i * 4 + 3] = 1.0;
  }
  return { seeds, meta };
}

function buildReferenceSphereGlints(): { pos: Float32Array; col: Float32Array; count: number } {
  const count = COSMIC_BUBBLE_SPECS.length;
  const pos = new Float32Array(count * 4);
  const col = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const b = COSMIC_BUBBLE_SPECS[i];
    pos[i * 4] = b.x;
    pos[i * 4 + 1] = b.y;
    pos[i * 4 + 2] = b.radius;
    pos[i * 4 + 3] = b.depth;

    col[i * 4] = b.rgb[0];
    col[i * 4 + 1] = b.rgb[1];
    col[i * 4 + 2] = b.rgb[2];
    col[i * 4 + 3] = Math.floor(b.driftSpeed * 100) + (b.phase / (Math.PI * 2)) * 0.99;
  }
  return { pos, col, count };
}

export interface CosmicFluid3DState {
  quality: GlassPerformanceQuality;
  qualityCfg: Cosmic3DQualityConfig;
  triangleCount: number;
  depthTex: WebGLTexture;
  hasDepthMap: boolean;

  reliefProg: WebGLProgram;
  reliefVao: WebGLVertexArrayObject;
  reliefVbo: WebGLBuffer;
  reliefIbo: WebGLBuffer;
  reliefIndexCount: number;
  reliefU: {
    viewProj: WebGLUniformLocation | null;
    camPos: WebGLUniformLocation | null;
    art: WebGLUniformLocation | null;
    depthMap: WebGLUniformLocation | null;
    viewport: WebGLUniformLocation | null;
    halfExtents: WebGLUniformLocation | null;
    overscan: WebGLUniformLocation | null;
    time: WebGLUniformLocation | null;
    animStrength: WebGLUniformLocation | null;
    flowSpeed: WebGLUniformLocation | null;
    motionScale: WebGLUniformLocation | null;
    corePulse: WebGLUniformLocation | null;
    hover: WebGLUniformLocation | null;
    detail: WebGLUniformLocation | null;
    hasArt: WebGLUniformLocation | null;
    sceneAlpha: WebGLUniformLocation | null;
    pointerWorld: WebGLUniformLocation | null;
    audio: WebGLUniformLocation | null;
  };

  dustProg: WebGLProgram;
  dustVao: WebGLVertexArrayObject;
  dustSeedVbo: WebGLBuffer;
  dustMetaVbo: WebGLBuffer;
  dustCount: number;
  dustU: {
    viewProj: WebGLUniformLocation | null;
    depthMap: WebGLUniformLocation | null;
    viewport: WebGLUniformLocation | null;
    halfExtents: WebGLUniformLocation | null;
    overscan: WebGLUniformLocation | null;
    time: WebGLUniformLocation | null;
    animStrength: WebGLUniformLocation | null;
    flowSpeed: WebGLUniformLocation | null;
    motionScale: WebGLUniformLocation | null;
    hover: WebGLUniformLocation | null;
    pointerWorld: WebGLUniformLocation | null;
    audio: WebGLUniformLocation | null;
    dpr: WebGLUniformLocation | null;
    viewportHeight: WebGLUniformLocation | null;
    particleMix: WebGLUniformLocation | null;
  };

  sphereProg: WebGLProgram;
  sphereVao: WebGLVertexArrayObject;
  spherePosVbo: WebGLBuffer;
  sphereColVbo: WebGLBuffer;
  sphereCount: number;
  sphereU: {
    viewProj: WebGLUniformLocation | null;
    depthMap: WebGLUniformLocation | null;
    viewport: WebGLUniformLocation | null;
    halfExtents: WebGLUniformLocation | null;
    overscan: WebGLUniformLocation | null;
    time: WebGLUniformLocation | null;
    animStrength: WebGLUniformLocation | null;
    flowSpeed: WebGLUniformLocation | null;
    motionScale: WebGLUniformLocation | null;
    hover: WebGLUniformLocation | null;
    pointerWorld: WebGLUniformLocation | null;
    audio: WebGLUniformLocation | null;
    dpr: WebGLUniformLocation | null;
    viewportHeight: WebGLUniformLocation | null;
    particleMix: WebGLUniformLocation | null;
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

/** Uploads the image-derived 4-channel depth/mobility/microRelief texture onto TEXTURE1. */
export function uploadDepthMapToCosmic3D(
  gl: WebGL2RenderingContext,
  state: CosmicFluid3DState,
  depthMap: ImageDerivedDepthMap
): void {
  if (gl.isContextLost()) return;
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.depthTex);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    depthMap.width,
    depthMap.height,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    depthMap.data
  );
  state.hasDepthMap = true;
}

/**
 * Lazily builds the image-preserving 3D relief mesh, image-derived depth texture, and restrained
 * depth-integrated particle/glint layers inside the shared `WebGL2RenderingContext`.
 */
export function createCosmicFluid3D(
  gl: WebGL2RenderingContext,
  quality: GlassPerformanceQuality,
  depthMap?: ImageDerivedDepthMap | null
): CosmicFluid3DState | null {
  const qualityCfg = resolveCosmic3DQualityConfig(quality);
  const reliefProg = linkProgram3D(gl, RELIEF_VERT_SRC, RELIEF_FRAG_SRC);
  const dustProg = linkProgram3D(gl, DUST_VERT_SRC, DUST_FRAG_SRC);
  const sphereProg = linkProgram3D(gl, SPHERE_GLINT_VERT_SRC, SPHERE_GLINT_FRAG_SRC);
  const overlayProg = linkProgram3D(gl, GLASS_OVERLAY_VERT_SRC, GLASS_OVERLAY_FRAG_SRC);

  if (!reliefProg || !dustProg || !sphereProg || !overlayProg) {
    if (reliefProg) gl.deleteProgram(reliefProg);
    if (dustProg) gl.deleteProgram(dustProg);
    if (sphereProg) gl.deleteProgram(sphereProg);
    if (overlayProg) gl.deleteProgram(overlayProg);
    return null;
  }

  const depthTex = gl.createTexture();
  const reliefGeo = buildSubdividedGrid(qualityCfg.meshCols, qualityCfg.meshRows);
  const reliefVao = gl.createVertexArray();
  const reliefVbo = gl.createBuffer();
  const reliefIbo = gl.createBuffer();

  const dust = buildRestrainedDustArrays(qualityCfg.dustCount);
  const dustVao = gl.createVertexArray();
  const dustSeedVbo = gl.createBuffer();
  const dustMetaVbo = gl.createBuffer();

  const spheres = buildReferenceSphereGlints();
  const sphereVao = gl.createVertexArray();
  const spherePosVbo = gl.createBuffer();
  const sphereColVbo = gl.createBuffer();

  const overlayVao = gl.createVertexArray();
  const overlayVbo = gl.createBuffer();

  if (
    !depthTex ||
    !reliefVao || !reliefVbo || !reliefIbo ||
    !dustVao || !dustSeedVbo || !dustMetaVbo ||
    !sphereVao || !spherePosVbo || !sphereColVbo ||
    !overlayVao || !overlayVbo
  ) {
    const clean = (fn: () => void) => { try { fn(); } catch { /* noop */ } };
    if (depthTex) clean(() => gl.deleteTexture(depthTex));
    if (reliefVao) clean(() => gl.deleteVertexArray(reliefVao));
    if (reliefVbo) clean(() => gl.deleteBuffer(reliefVbo));
    if (reliefIbo) clean(() => gl.deleteBuffer(reliefIbo));
    if (dustVao) clean(() => gl.deleteVertexArray(dustVao));
    if (dustSeedVbo) clean(() => gl.deleteBuffer(dustSeedVbo));
    if (dustMetaVbo) clean(() => gl.deleteBuffer(dustMetaVbo));
    if (sphereVao) clean(() => gl.deleteVertexArray(sphereVao));
    if (spherePosVbo) clean(() => gl.deleteBuffer(spherePosVbo));
    if (sphereColVbo) clean(() => gl.deleteBuffer(sphereColVbo));
    if (overlayVao) clean(() => gl.deleteVertexArray(overlayVao));
    if (overlayVbo) clean(() => gl.deleteBuffer(overlayVbo));
    gl.deleteProgram(reliefProg);
    gl.deleteProgram(dustProg);
    gl.deleteProgram(sphereProg);
    gl.deleteProgram(overlayProg);
    return null;
  }

  // Configure image-derived depth texture on TEXTURE1 (neutral flat placeholder until image decodes)
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, depthTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([92, 140, 128, 128])
  );

  // Upload subdivided relief mesh
  gl.bindVertexArray(reliefVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, reliefVbo);
  gl.bufferData(gl.ARRAY_BUFFER, reliefGeo.uvs, gl.STATIC_DRAW);
  const rUvLoc = gl.getAttribLocation(reliefProg, 'aUv');
  gl.enableVertexAttribArray(rUvLoc);
  gl.vertexAttribPointer(rUvLoc, 2, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, reliefIbo);
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, reliefGeo.indices, gl.STATIC_DRAW);

  // Upload restrained dust
  gl.bindVertexArray(dustVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, dustSeedVbo);
  gl.bufferData(gl.ARRAY_BUFFER, dust.seeds, gl.STATIC_DRAW);
  const dSeedLoc = gl.getAttribLocation(dustProg, 'aSeed');
  gl.enableVertexAttribArray(dSeedLoc);
  gl.vertexAttribPointer(dSeedLoc, 4, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, dustMetaVbo);
  gl.bufferData(gl.ARRAY_BUFFER, dust.meta, gl.STATIC_DRAW);
  const dMetaLoc = gl.getAttribLocation(dustProg, 'aMeta');
  gl.enableVertexAttribArray(dMetaLoc);
  gl.vertexAttribPointer(dMetaLoc, 4, gl.FLOAT, false, 0, 0);

  // Upload reference-anchored sphere glints
  gl.bindVertexArray(sphereVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, spherePosVbo);
  gl.bufferData(gl.ARRAY_BUFFER, spheres.pos, gl.STATIC_DRAW);
  const sPosLoc = gl.getAttribLocation(sphereProg, 'aSphereArt');
  gl.enableVertexAttribArray(sPosLoc);
  gl.vertexAttribPointer(sPosLoc, 4, gl.FLOAT, false, 0, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, sphereColVbo);
  gl.bufferData(gl.ARRAY_BUFFER, spheres.col, gl.STATIC_DRAW);
  const sColLoc = gl.getAttribLocation(sphereProg, 'aSphereCol');
  gl.enableVertexAttribArray(sColLoc);
  gl.vertexAttribPointer(sColLoc, 4, gl.FLOAT, false, 0, 0);

  // Upload glass overlay triangle
  gl.bindVertexArray(overlayVao);
  gl.bindBuffer(gl.ARRAY_BUFFER, overlayVbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const oPosLoc = gl.getAttribLocation(overlayProg, 'aPos');
  gl.enableVertexAttribArray(oPosLoc);
  gl.vertexAttribPointer(oPosLoc, 2, gl.FLOAT, false, 0, 0);

  gl.bindVertexArray(null);

  const state: CosmicFluid3DState = {
    quality,
    qualityCfg,
    triangleCount: computeCosmic3DTriangleCount(qualityCfg),
    depthTex,
    hasDepthMap: false,

    reliefProg,
    reliefVao,
    reliefVbo,
    reliefIbo,
    reliefIndexCount: reliefGeo.indices.length,
    reliefU: {
      viewProj: gl.getUniformLocation(reliefProg, 'uViewProj'),
      camPos: gl.getUniformLocation(reliefProg, 'uCamPos'),
      art: gl.getUniformLocation(reliefProg, 'uArt'),
      depthMap: gl.getUniformLocation(reliefProg, 'uDepthMap'),
      viewport: gl.getUniformLocation(reliefProg, 'uViewport'),
      halfExtents: gl.getUniformLocation(reliefProg, 'uHalfExtents'),
      overscan: gl.getUniformLocation(reliefProg, 'uOverscan'),
      time: gl.getUniformLocation(reliefProg, 'uTime'),
      animStrength: gl.getUniformLocation(reliefProg, 'uAnimStrength'),
      flowSpeed: gl.getUniformLocation(reliefProg, 'uFlowSpeed'),
      motionScale: gl.getUniformLocation(reliefProg, 'uMotionScale'),
      corePulse: gl.getUniformLocation(reliefProg, 'uCorePulse'),
      hover: gl.getUniformLocation(reliefProg, 'uHover'),
      detail: gl.getUniformLocation(reliefProg, 'uDetail'),
      hasArt: gl.getUniformLocation(reliefProg, 'uHasArt'),
      sceneAlpha: gl.getUniformLocation(reliefProg, 'uSceneAlpha'),
      pointerWorld: gl.getUniformLocation(reliefProg, 'uPointerWorld'),
      audio: gl.getUniformLocation(reliefProg, 'uAudio'),
    },

    dustProg,
    dustVao,
    dustSeedVbo,
    dustMetaVbo,
    dustCount: qualityCfg.dustCount,
    dustU: {
      viewProj: gl.getUniformLocation(dustProg, 'uViewProj'),
      depthMap: gl.getUniformLocation(dustProg, 'uDepthMap'),
      viewport: gl.getUniformLocation(dustProg, 'uViewport'),
      halfExtents: gl.getUniformLocation(dustProg, 'uHalfExtents'),
      overscan: gl.getUniformLocation(dustProg, 'uOverscan'),
      time: gl.getUniformLocation(dustProg, 'uTime'),
      animStrength: gl.getUniformLocation(dustProg, 'uAnimStrength'),
      flowSpeed: gl.getUniformLocation(dustProg, 'uFlowSpeed'),
      motionScale: gl.getUniformLocation(dustProg, 'uMotionScale'),
      hover: gl.getUniformLocation(dustProg, 'uHover'),
      pointerWorld: gl.getUniformLocation(dustProg, 'uPointerWorld'),
      audio: gl.getUniformLocation(dustProg, 'uAudio'),
      dpr: gl.getUniformLocation(dustProg, 'uDpr'),
      viewportHeight: gl.getUniformLocation(dustProg, 'uViewportHeight'),
      particleMix: gl.getUniformLocation(dustProg, 'uParticleMix'),
    },

    sphereProg,
    sphereVao,
    spherePosVbo,
    sphereColVbo,
    sphereCount: Math.min(qualityCfg.sphereCount, spheres.count),
    sphereU: {
      viewProj: gl.getUniformLocation(sphereProg, 'uViewProj'),
      depthMap: gl.getUniformLocation(sphereProg, 'uDepthMap'),
      viewport: gl.getUniformLocation(sphereProg, 'uViewport'),
      halfExtents: gl.getUniformLocation(sphereProg, 'uHalfExtents'),
      overscan: gl.getUniformLocation(sphereProg, 'uOverscan'),
      time: gl.getUniformLocation(sphereProg, 'uTime'),
      animStrength: gl.getUniformLocation(sphereProg, 'uAnimStrength'),
      flowSpeed: gl.getUniformLocation(sphereProg, 'uFlowSpeed'),
      motionScale: gl.getUniformLocation(sphereProg, 'uMotionScale'),
      hover: gl.getUniformLocation(sphereProg, 'uHover'),
      pointerWorld: gl.getUniformLocation(sphereProg, 'uPointerWorld'),
      audio: gl.getUniformLocation(sphereProg, 'uAudio'),
      dpr: gl.getUniformLocation(sphereProg, 'uDpr'),
      viewportHeight: gl.getUniformLocation(sphereProg, 'uViewportHeight'),
      particleMix: gl.getUniformLocation(sphereProg, 'uParticleMix'),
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

  if (depthMap) {
    uploadDepthMapToCosmic3D(gl, state, depthMap);
  }
  return state;
}

/** Releases every GPU buffer, texture, VAO, and program owned by the 3D Fluid renderer. */
export function disposeCosmicFluid3D(gl: WebGL2RenderingContext, state: CosmicFluid3DState): void {
  if (gl.isContextLost()) return;
  gl.bindVertexArray(null);
  gl.deleteTexture(state.depthTex);

  gl.deleteVertexArray(state.reliefVao);
  gl.deleteBuffer(state.reliefVbo);
  gl.deleteBuffer(state.reliefIbo);
  gl.deleteProgram(state.reliefProg);

  gl.deleteVertexArray(state.dustVao);
  gl.deleteBuffer(state.dustSeedVbo);
  gl.deleteBuffer(state.dustMetaVbo);
  gl.deleteProgram(state.dustProg);

  gl.deleteVertexArray(state.sphereVao);
  gl.deleteBuffer(state.spherePosVbo);
  gl.deleteBuffer(state.sphereColVbo);
  gl.deleteProgram(state.sphereProg);

  gl.deleteVertexArray(state.overlayVao);
  gl.deleteBuffer(state.overlayVbo);
  gl.deleteProgram(state.overlayProg);
}

/**
 * Renders one frame of the image-preserving 3D Fluid Wave surface inside the shared WebGL2 context.
 * When `neutralBaseline` is true, renders Stage A (exact 1:1 supplied artwork reproduction);
 * otherwise renders full image-derived 3D depth relief, diagonal liquid waves, curvature-following
 * specular lighting, subtle 3D mouse perspective, and Liquid Glass rim integration.
 */
export function renderCosmicFluid3D(
  gl: WebGL2RenderingContext,
  state: CosmicFluid3DState,
  p: CosmicFluid3DFrameParams,
  dt: number,
  clearColorBuffer: boolean
): void {
  const aspect = p.width / Math.max(1, p.height);
  const neutral = Boolean(p.neutralBaseline);
  const targetCam = computeCosmic3DCamera(p.width, p.height);

  if (!state.camInitialized || neutral) {
    state.smoothFovDeg = targetCam.fovDeg;
    state.smoothCamZ = targetCam.cameraZ;
    state.camInitialized = true;
  } else {
    const camRate = 1 - Math.exp(-Math.min(0.05, Math.max(0.001, dt)) * 13.5);
    state.smoothFovDeg += (targetCam.fovDeg - state.smoothFovDeg) * camRate;
    state.smoothCamZ += (targetCam.cameraZ - state.smoothCamZ) * camRate;
  }

  const animStrength = neutral ? 0.0 : Math.max(0, Math.min(1, p.morph));
  const motionScale = neutral ? 0.0 : Math.max(0.35, Math.min(1.0, p.motionScale ?? 1.0));
  const fovRad = (state.smoothFovDeg * Math.PI) / 180;
  // Exact z=0 frustum half-extents guarantee 1:1 pixel match at neutral camera & zero displacement!
  const halfH = Math.tan(fovRad * 0.5) * state.smoothCamZ;
  const halfW = halfH * aspect;

  // Subtle perspective orbit & lateral eye-shift (0 at Stage A neutral)
  const sp = p.cameraSpring;
  const yaw = neutral ? 0 : sp.yaw * animStrength;
  const pitch = neutral ? 0 : sp.pitch * animStrength;
  const shiftX = neutral ? 0 : sp.shiftX * animStrength;
  const shiftY = neutral ? 0 : sp.shiftY * animStrength;

  const eyeX = Math.sin(yaw) * state.smoothCamZ + shiftX * 0.4;
  const eyeY = Math.sin(pitch) * state.smoothCamZ + shiftY * 0.4;
  const eyeZ = Math.cos(yaw) * Math.cos(pitch) * state.smoothCamZ;

  setPerspective(state.projMat, fovRad, aspect, 0.2, 12.0);
  setLookAt(state.viewMat, eyeX, eyeY, eyeZ, 0.0, 0.0, 0.0);
  multiplyMat4(state.viewProjMat, state.projMat, state.viewMat);

  // Overscan stays strictly 1.0 at neutral and expands subtly (~1.08-1.12) under animated relief/tilt
  // so recessed troughs and perspective shift never expose empty corner margins inside the rounded clip.
  const tiltMag = Math.min(1, Math.hypot(yaw, pitch) * 4.2);
  const overscan = neutral ? 1.0 : 1.0 + (0.082 + 0.038 * tiltMag) * animStrength;

  const ptrWorldX = (p.pointerX * 2 - 1) * halfW;
  const ptrWorldY = (1 - p.pointerY * 2) * halfH;
  const hoverAmt = neutral ? 0.0 : p.hover;

  gl.enable(gl.DEPTH_TEST);
  gl.depthFunc(gl.LEQUAL);
  gl.depthMask(true);

  if (clearColorBuffer) {
    gl.disable(gl.BLEND);
    gl.clearColor(0.028, 0.052, 0.115, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  } else {
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clear(gl.DEPTH_BUFFER_BIT);
  }

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, p.artworkTexture);
  gl.activeTexture(gl.TEXTURE1);
  gl.bindTexture(gl.TEXTURE_2D, state.depthTex);

  const sceneAlpha = neutral ? 1.0 : Math.max(0, Math.min(1, p.morph));

  // --- Pass 1: Continuous Watertight Image-Preserving 3D Relief Wave Surface ---
  gl.useProgram(state.reliefProg);
  gl.bindVertexArray(state.reliefVao);
  gl.uniformMatrix4fv(state.reliefU.viewProj, false, state.viewProjMat);
  gl.uniform3f(state.reliefU.camPos, eyeX, eyeY, eyeZ);
  gl.uniform1i(state.reliefU.art, 0);
  gl.uniform1i(state.reliefU.depthMap, 1);
  gl.uniform4f(
    state.reliefU.viewport,
    p.viewport[0],
    p.viewport[1],
    p.viewport[2],
    p.viewport[3]
  );
  gl.uniform2f(state.reliefU.halfExtents, halfW, halfH);
  gl.uniform1f(state.reliefU.overscan, overscan);
  gl.uniform1f(state.reliefU.time, neutral ? 0.0 : p.time);
  gl.uniform1f(state.reliefU.animStrength, animStrength);
  gl.uniform1f(state.reliefU.flowSpeed, p.flowSpeed);
  gl.uniform1f(state.reliefU.motionScale, motionScale);
  gl.uniform1f(state.reliefU.corePulse, p.corePulse);
  gl.uniform1f(state.reliefU.hover, hoverAmt);
  gl.uniform1f(state.reliefU.detail, state.qualityCfg.detailLevel);
  gl.uniform1f(state.reliefU.hasArt, p.hasArt ? 1.0 : 0.0);
  gl.uniform1f(state.reliefU.sceneAlpha, sceneAlpha);
  gl.uniform2f(state.reliefU.pointerWorld, ptrWorldX, ptrWorldY);
  gl.uniform3f(state.reliefU.audio, p.audioBass, p.audioAmp, p.audioBeat);
  gl.drawElements(gl.TRIANGLES, state.reliefIndexCount, gl.UNSIGNED_SHORT, 0);

  // --- Pass 2: Restrained Surface-Locked Cosmic Dust & Reference Sphere Glints (0 at neutral) ---
  if (!neutral && animStrength > 0.02 && p.particleMix > 0.02) {
    gl.enable(gl.BLEND);
    gl.depthMask(false);

    gl.blendFunc(gl.SRC_ALPHA, gl.ONE);
    gl.useProgram(state.dustProg);
    gl.bindVertexArray(state.dustVao);
    gl.uniformMatrix4fv(state.dustU.viewProj, false, state.viewProjMat);
    gl.uniform1i(state.dustU.depthMap, 1);
    gl.uniform4f(state.dustU.viewport, p.viewport[0], p.viewport[1], p.viewport[2], p.viewport[3]);
    gl.uniform2f(state.dustU.halfExtents, halfW, halfH);
    gl.uniform1f(state.dustU.overscan, overscan);
    gl.uniform1f(state.dustU.time, p.time);
    gl.uniform1f(state.dustU.animStrength, animStrength);
    gl.uniform1f(state.dustU.flowSpeed, p.flowSpeed);
    gl.uniform1f(state.dustU.motionScale, motionScale);
    gl.uniform1f(state.dustU.hover, hoverAmt);
    gl.uniform2f(state.dustU.pointerWorld, ptrWorldX, ptrWorldY);
    gl.uniform3f(state.dustU.audio, p.audioBass, p.audioAmp, p.audioBeat);
    gl.uniform1f(state.dustU.dpr, p.dpr);
    gl.uniform1f(state.dustU.viewportHeight, p.height);
    gl.uniform1f(state.dustU.particleMix, p.particleMix);
    gl.drawArrays(gl.POINTS, 0, state.dustCount);

    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(state.sphereProg);
    gl.bindVertexArray(state.sphereVao);
    gl.uniformMatrix4fv(state.sphereU.viewProj, false, state.viewProjMat);
    gl.uniform1i(state.sphereU.depthMap, 1);
    gl.uniform4f(state.sphereU.viewport, p.viewport[0], p.viewport[1], p.viewport[2], p.viewport[3]);
    gl.uniform2f(state.sphereU.halfExtents, halfW, halfH);
    gl.uniform1f(state.sphereU.overscan, overscan);
    gl.uniform1f(state.sphereU.time, p.time);
    gl.uniform1f(state.sphereU.animStrength, animStrength);
    gl.uniform1f(state.sphereU.flowSpeed, p.flowSpeed);
    gl.uniform1f(state.sphereU.motionScale, motionScale);
    gl.uniform1f(state.sphereU.hover, hoverAmt);
    gl.uniform2f(state.sphereU.pointerWorld, ptrWorldX, ptrWorldY);
    gl.uniform3f(state.sphereU.audio, p.audioBass, p.audioAmp, p.audioBeat);
    gl.uniform1f(state.sphereU.dpr, p.dpr);
    gl.uniform1f(state.sphereU.viewportHeight, p.height);
    gl.uniform1f(state.sphereU.particleMix, p.particleMix);
    gl.drawArrays(gl.POINTS, 0, state.sphereCount);
  }

  // --- Pass 3: Liquid Glass Rim Reflection, Top Specular Sheen & Selective Scrim (skipped in raw Stage A) ---
  if (!neutral) {
    gl.disable(gl.DEPTH_TEST);
    gl.depthMask(true);
    gl.enable(gl.BLEND);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.useProgram(state.overlayProg);
    gl.bindVertexArray(state.overlayVao);
    gl.uniform2f(state.overlayU.size, p.width, p.height);
    gl.uniform1f(state.overlayU.dpr, p.dpr);
    gl.uniform1f(state.overlayU.radius, p.radius);
    gl.uniform1f(state.overlayU.hover, p.hover);
    gl.uniform4f(state.overlayU.optics, p.refraction, p.specular, p.edgeLighting, p.scrimStrength);
    gl.uniform1f(state.overlayU.overlayAlpha, sceneAlpha);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  gl.bindVertexArray(null);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.BLEND);
  gl.depthMask(true);
}
