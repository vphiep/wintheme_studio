import { memo, useEffect, useRef } from 'react';
import cosmicFluidArtworkUrl from '../../../assets/cosmic-fluid-artwork.jpg';
import type { GlassPerformanceQuality } from '../../../design-system/liquid-glass/LiquidGlassEngine';
import type { AudioSpectrumFrame, CosmicFluidAnimationMode } from '../../../types/liquidGlass';
import {
  COSMIC_BUBBLE_SPECS,
  computeCosmic3DCompositionTarget,
  computeCosmicFluidViewport,
  createCosmic3DCameraSpring,
  normalizeCosmicAnimationMode,
  resolveAspectLockedCosmicViewport,
  resolveCosmicFluidMotionProfile,
  stepCosmic3DCameraSpring,
  type CosmicIslandVisualState,
} from './cosmicFluidModel';
import {
  createCosmicFluid3D,
  disposeCosmicFluid3D,
  getOrExtractImageDerivedDepthMap,
  renderCosmicFluid3D,
  uploadDepthMapToCosmic3D,
  type CosmicFluid3DState,
  type ImageDerivedDepthMap,
} from './cosmicFluid3dRenderer';

export interface CosmicFluidArtworkLayerProps {
  /** Current target Island surface width in CSS px. */
  width: number;
  /** Current target Island surface height in CSS px. */
  height: number;
  /** Current corner radius in CSS px for squircle bezel refraction. */
  radius: number;
  /** Selected animation mode: existing `'2.5d'` parallax (default) or true `'3d-fluid'` 3D waves. */
  animationMode?: CosmicFluidAnimationMode;
  /** Semantic Island presentation state driving motion restraint & legibility scrim. */
  visualState: CosmicIslandVisualState;
  /** Hover engagement (0..1 smooth transition inside shader without restarting timeline). */
  hovered: boolean;
  /** Media playback state & optional spectrum for subtle audio-reactive warmth. */
  isPlaying: boolean;
  audioReactivityEnabled: boolean;
  spectrum?: AudioSpectrumFrame | null;
  /** LiquidGlass optical parameters forwarded from the shared material engine. */
  refraction: number;
  specular: number;
  edgeLighting: number;
  /** Performance & accessibility controls. */
  performanceQuality: GlassPerformanceQuality;
  reducedMotion: boolean;
  /** True when the Island overlay is hidden/parked so RAF pauses completely. */
  hidden?: boolean;
  /** Optional normalized pointer position (0..1) inside the Island for subtle depth parallax. */
  pointerRef?: React.RefObject<{ x: number; y: number }>;
}

const VERT_SRC = `#version 300 es
in vec2 aPos;
void main() {
  gl_Position = vec4(aPos, 0.0, 1.0);
}
`;

const FRAG_SRC = `#version 300 es
precision highp float;

uniform sampler2D uArt;
uniform vec2 uSize;        // CSS px
uniform float uDpr;
uniform float uRadius;     // CSS px
uniform float uTime;       // continuous monotonic seconds (never resets)
uniform vec4 uViewport;    // uMin, uSpan, vMin, vSpan
uniform float uExpand;     // 0 compact -> 1 expanded
uniform float uHover;      // 0..1 smooth hover
uniform float uFlowSpeed;  // continuous advection amplitude / vitality
uniform float uCorePulse;  // molten core breathing energy
uniform float uParticleMix;// dust + bubble visibility
uniform vec4 uOptics;      // refraction, specular, edgeLighting, scrimStrength
uniform vec2 uPointer;     // 0..1 pointer parallax
uniform vec3 uAudio;       // bass, amplitude, beat
uniform float uQuality;    // 0 low, 0.5 balanced, 1 high
uniform float uHasArt;     // 1 once artwork texture uploaded

// 14 curated spherical bubble descriptors: (x, y, radius, depth) and (r, g, b, speed_phase)
uniform vec4 uBubblePos[14];
uniform vec4 uBubbleCol[14];

out vec4 outColor;

float hash21(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hash21(i);
  float b = hash21(i + vec2(1.0, 0.0));
  float c = hash21(i + vec2(0.0, 1.0));
  float d = hash21(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float fbm(vec2 p) {
  float v = 0.0;
  float a = 0.52;
  mat2 rot = mat2(0.80, -0.60, 0.60, 0.80);
  v += a * vnoise(p); p = rot * p * 2.03 + vec2(17.1, 31.7); a *= 0.5;
  v += a * vnoise(p); p = rot * p * 2.01 + vec2(41.3, 11.9); a *= 0.5;
  if (uQuality > 0.25) {
    v += a * vnoise(p);
  }
  return v;
}

// Divergence-free 2D curl velocity from scalar fBm potential (organic, non-mechanical fluid eddies).
vec2 curlField(vec2 p, float t) {
  const float e = 0.06;
  vec2 q = p + vec2(-t * 0.18, t * 0.07);
  float n1 = fbm(q + vec2(0.0, e));
  float n2 = fbm(q - vec2(0.0, e));
  float n3 = fbm(q + vec2(e, 0.0));
  float n4 = fbm(q - vec2(e, 0.0));
  return vec2((n1 - n2) / (2.0 * e), -(n3 - n4) / (2.0 * e));
}

// Authentic tangent flow vector aligned to the reference artwork's exact S-valley cosmic river:
// left orange vortex plunges down-right -> center golden trough -> right cream-gold & teal sweep up-right.
vec2 artworkFlowDir(vec2 uv) {
  float dyLeft = 0.36;
  float dyRight = -0.52;
  float transition = smoothstep(0.32, 0.64, uv.x);
  float dy = mix(dyLeft, dyRight, transition);
  // Lower-right glacier-teal basin sweeps gently parallel up-right
  float tealZone = smoothstep(0.54, 0.84, uv.x) * smoothstep(0.48, 0.80, uv.y);
  dy = mix(dy, -0.46, tealZone * 0.55);
  return normalize(vec2(1.0, dy));
}

float roundedBoxSdf(vec2 p, vec2 center, vec2 halfExt, float r) {
  float rr = min(r, min(halfExt.x, halfExt.y));
  vec2 q = abs(p - center) - halfExt + rr;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - rr;
}

float luma(vec3 c) {
  return dot(c, vec3(0.2126, 0.7152, 0.0722));
}

vec3 sampleArt(vec2 uv, float lod) {
  vec2 clamped = clamp(uv, vec2(0.002), vec2(0.998));
  return textureLod(uArt, clamped, lod).rgb;
}

void main() {
  vec2 px = vec2(gl_FragCoord.x, uSize.y * uDpr - gl_FragCoord.y) / max(uDpr, 0.001);
  vec2 uv = px / max(uSize, vec2(1.0));

  // --- 1. Liquid Glass squircle bevel refraction around rounded Island rim ---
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

  float refractStrength = clamp(uOptics.x, 0.0, 1.0);
  vec2 bevelUvShift = (-n * (7.5 * refractStrength) * rimProf) / max(uSize, vec2(1.0));

  // --- 2. Focal-window mapping from Dynamic Island aspect onto the 16:9 artwork ---
  vec2 winUv = vec2(
    uViewport.x + uv.x * uViewport.y,
    uViewport.z + uv.y * uViewport.w
  ) + bevelUvShift;

  // Fallback gradient for the initial ~5ms before texture decode finishes (zero flash)
  if (uHasArt < 0.5) {
    float wave = exp(-pow((winUv.y - (0.50 + 0.08 * sin(winUv.x * 5.2))) * 4.4, 2.0));
    vec3 fallbackCol = mix(vec3(0.043, 0.071, 0.133), vec3(0.96, 0.52, 0.16), wave);
    outColor = vec4(fallbackCol, 1.0);
    return;
  }

  // Subtle pointer depth parallax (clamped so edges never detach)
  vec2 ptr = (uPointer - 0.5) * (0.008 + 0.006 * uHover);

  // Anchor sample classifies cool abyss vs warm marbled ribbons vs incandescent molten core vs teal veins
  vec3 anchor = sampleArt(winUv, 1.0);
  float warmth = smoothstep(0.08, 0.44, anchor.r - anchor.b);
  float coreHot = smoothstep(0.58, 0.94, dot(anchor, vec3(0.45, 0.44, 0.11))) * smoothstep(0.04, 0.36, anchor.r - anchor.b * 0.82);
  float tealCurrent = smoothstep(0.04, 0.28, anchor.b - anchor.r) * smoothstep(0.18, 0.68, anchor.g);
  float ribbonActivity = clamp(max(warmth, tealCurrent * 0.85), 0.0, 1.0);

  // --- 3. Multi-layer differential fluid-advected ribbon motion (seamless dual-phase flow) ---
  vec2 spineFlow = artworkFlowDir(winUv);
  float t = uTime;

  // Slow cosmic curl + finer marbled acrylic current at non-commensurate rates (zero visible loop)
  vec2 curlSlow = curlField(winUv * 2.4, t * 0.28);
  vec2 curlFine = uQuality > 0.25 ? curlField(winUv * 5.6 + vec2(3.7, -2.1), t * 0.46) : vec2(0.0);

  // Layer speeds: cool background drifts slowly (0.45x), ribbons glide smoothly (1.0x), molten core swirls (1.35x)
  float layerSpeed = mix(0.42, 1.0, ribbonActivity) + coreHot * 0.36;
  vec2 flowVec = (spineFlow * 0.62 + curlSlow * 0.42 + curlFine * 0.18) * layerSpeed;

  // Dual half-cycle phase blending anchors the exact painting while veins flow continuously along curves
  float cycleRate = 0.072 * max(0.35, uFlowSpeed);
  float phase0 = fract(t * cycleRate + fbm(winUv * 2.1) * 0.18);
  float phase1 = fract(phase0 + 0.5);
  float phaseBlend = abs(2.0 * phase0 - 1.0);
  // Smooth cubic ease on the triangle blend avoids mid-cycle contrast dip
  phaseBlend = phaseBlend * phaseBlend * (3.0 - 2.0 * phaseBlend);

  float dispAmp = (0.011 + 0.014 * ribbonActivity + 0.008 * coreHot) * (0.65 + 0.35 * uFlowSpeed);
  // Parallax offsets separate deep cool cosmic background from warm midground waves
  vec2 layerParallax = ptr * mix(-0.85, 0.65, ribbonActivity);

  vec2 uv0 = winUv - flowVec * (phase0 - 0.5) * dispAmp + layerParallax;
  vec2 uv1 = winUv - flowVec * (phase1 - 0.5) * dispAmp + layerParallax;

  // Subtle chromatic refraction split ONLY inside the curved Liquid Glass perimeter bevel
  float dispSplit = 0.0038 * refractStrength * pow(rimProf, 1.15);
  vec3 c0, c1;
  if (dispSplit > 0.0004) {
    vec2 sp = n * dispSplit;
    c0 = vec3(sampleArt(uv0 + sp, 0.0).r, sampleArt(uv0, 0.0).g, sampleArt(uv0 - sp, 0.0).b);
    c1 = vec3(sampleArt(uv1 + sp, 0.0).r, sampleArt(uv1, 0.0).g, sampleArt(uv1 - sp, 0.0).b);
  } else {
    c0 = sampleArt(uv0, 0.0);
    c1 = sampleArt(uv1, 0.0);
  }
  vec3 col = mix(c0, c1, phaseBlend);

  // Re-evaluate masks on advected pixels so lighting locks tightly to the moving fluid ribbons
  float wAdv = smoothstep(0.07, 0.42, col.r - col.b);
  float hotAdv = smoothstep(0.56, 0.94, dot(col, vec3(0.45, 0.44, 0.11))) * smoothstep(0.03, 0.34, col.r - col.b * 0.80);
  float tealAdv = smoothstep(0.04, 0.28, col.b - col.r) * smoothstep(0.20, 0.70, col.g);
  float darkSpace = 1.0 - smoothstep(0.14, 0.52, luma(col));

  // --- 4. Embedded molten core breathing & contour-following specular ridges ---
  // Organic traveling molten pulse along the left vortex -> center trough -> right cream-gold flare
  float moltenField = fbm(vec2(winUv.x * 3.6 - t * 0.24, winUv.y * 2.5 + t * 0.06));
  float moltenWave = 0.5 + 0.5 * sin(winUv.x * 5.2 - t * 0.62 + moltenField * 3.4);
  float breathe = (0.86 + 0.24 * moltenWave + uAudio.z * 0.12) * uCorePulse;

  // Warm embedded radiance inside the molten yellow-orange filament (no artificial neon wash)
  vec3 moltenGlow = vec3(1.0, 0.72, 0.28) * hotAdv * (0.14 * breathe)
                  + vec3(1.0, 0.44, 0.14) * wAdv * (1.0 - hotAdv) * (0.055 * breathe);
  col += moltenGlow;

  // Contour-hugging fluid edge highlights from local advected luminance gradient
  vec2 gradStep = vec2(1.4 / 1024.0, 1.4 / 576.0);
  float lC = luma(col);
  float lX = luma(mix(sampleArt(uv0 + vec2(gradStep.x, 0.0), 0.0), sampleArt(uv1 + vec2(gradStep.x, 0.0), 0.0), phaseBlend));
  float lY = luma(mix(sampleArt(uv0 + vec2(0.0, gradStep.y), 0.0), sampleArt(uv1 + vec2(0.0, gradStep.y), 0.0), phaseBlend));
  vec2 grad = vec2(lX - lC, lY - lC);
  float ridge = smoothstep(0.018, 0.095, length(grad));
  vec2 lightDir = normalize(vec2(0.55 * cos(t * 0.19) - 0.35, -0.78));
  float ridgeLit = max(dot(normalize(grad + vec2(1e-5)), lightDir), 0.0);
  vec3 ridgeTint = mix(vec3(0.74, 0.92, 1.0), vec3(1.0, 0.90, 0.66), wAdv);
  col += ridgeTint * ridge * ridgeLit * (0.14 + 0.08 * uHover + 0.06 * uAudio.x) * (0.35 + 0.65 * max(wAdv, tealAdv));

  // --- 5. Procedural multi-depth cosmic dust, twinkling stars & floating spheres/bubbles ---
  if (uParticleMix > 0.02) {
    float aspect = uSize.x / max(uSize.y, 1.0);
    // Isotropic coordinates so stars & spheres stay mathematically circular in every Island aspect!
    vec2 isoP = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);

    // 5A. Distant cosmic starlight & micro-dust concentrated in dark navy / indigo / teal depths
    float dustScale = mix(11.5, 19.0, uExpand);
    vec2 dustDrift = vec2(-t * 0.065, t * 0.022) + ptr * 1.4;
    vec2 gPos = (isoP + dustDrift) * dustScale;
    vec2 gCell = floor(gPos);
    vec2 gFrac = fract(gPos);
    vec2 rnd = hash22(gCell);
    float starPresent = step(0.48, rnd.x);
    vec2 starCenter = 0.18 + 0.64 * rnd;
    float starDist = length(gFrac - starCenter);
    float starRad = mix(0.038, 0.105, hash21(gCell + 19.3));
    float twinkle = 0.58 + 0.42 * sin(t * (1.1 + rnd.y * 2.3) + rnd.x * 47.0);
    float starCore = exp(-pow(starDist / max(starRad, 0.01), 2.2)) * starPresent * twinkle;
    vec3 starTint = mix(vec3(0.84, 0.93, 1.0), vec3(1.0, 0.88, 0.62), step(0.52, rnd.y));
    col += starTint * starCore * (0.42 * darkSpace + 0.18) * uParticleMix;

    // 5B. Luminous golden embers drifting slowly along the warm molten current
    if (uQuality > 0.25) {
      float emberScale = mix(8.5, 13.5, uExpand);
      vec2 eDrift = -spineFlow * (t * 0.16) + ptr * 2.2;
      vec2 ePos = (isoP + eDrift) * emberScale;
      vec2 eCell = floor(ePos);
      vec2 eFrac = fract(ePos);
      vec2 eRnd = hash22(eCell + 73.1);
      float ePresent = step(0.66, eRnd.x);
      vec2 eCenter = 0.20 + 0.60 * eRnd;
      float eDist = length(eFrac - eCenter);
      float eTwinkle = 0.65 + 0.35 * sin(t * (1.4 + eRnd.y * 1.9) + eRnd.x * 31.0);
      float ember = exp(-pow(eDist / 0.085, 2.0)) * ePresent * eTwinkle;
      col += vec3(1.0, 0.84, 0.46) * ember * (0.42 * wAdv + 0.14 * tealAdv) * uParticleMix;
    }

    // 5C. Curated floating translucent bubbles & cosmic orbs from the reference artwork
    int maxBubbles = uQuality < 0.25 ? 7 : 14;
    for (int i = 0; i < 14; i++) {
      if (i >= maxBubbles) break;
      vec4 bp = uBubblePos[i];
      vec4 bc = uBubbleCol[i];
      float speed = floor(bc.w) * 0.01;
      float phase = fract(bc.w) * 6.2831853;

      // Gentle orbital + stream drift around anchor so bubbles float alive without popping off-screen
      vec2 bDir = artworkFlowDir(bp.xy);
      float swayA = sin(t * (0.28 + speed * 4.0) + phase);
      float swayB = cos(t * (0.21 + speed * 3.1) + phase * 1.37);
      vec2 artB = bp.xy
        + bDir * (swayA * 0.014 * (0.4 + 0.6 * bp.w))
        + vec2(-bDir.y, bDir.x) * (swayB * 0.009)
        + ptr * (bp.w * 1.4 - 0.5);

      // Map bubble artwork coordinate into current Island normalized UV
      vec2 screenB = vec2(
        (artB.x - uViewport.x) / max(uViewport.y, 0.001),
        (artB.y - uViewport.z) / max(uViewport.w, 0.001)
      );
      if (screenB.x < -0.08 || screenB.x > 1.08 || screenB.y < -0.15 || screenB.y > 1.15) {
        continue;
      }

      // Compute isotropic pixel distance to keep every sphere perfectly round at any aspect ratio
      vec2 dPx = (uv - screenB) * uSize;
      float rPx = bp.z * mix(min(uSize.x, uSize.y) * 1.35, min(uSize.x, uSize.y) * 0.92, uExpand);
      rPx = clamp(rPx, 1.8, 7.5);
      float dist = length(dPx);
      if (dist > rPx * 1.9) continue;

      float mask = 1.0 - smoothstep(rPx - 0.85, rPx + 0.35, dist);
      vec2 localN = dPx / max(rPx, 0.001);
      float r2 = clamp(dot(localN, localN), 0.0, 1.0);
      float fresnel = pow(r2, 1.6);
      float specDot = exp(-dot(localN - vec2(-0.34, -0.36), localN - vec2(-0.34, -0.36)) * 12.0);
      float softHalo = exp(-pow(dist / (rPx * 1.45), 2.0)) * 0.16;

      vec3 sphereBody = mix(bc.rgb * 0.62, bc.rgb * 1.18 + vec3(0.18), fresnel * 0.72) + vec3(1.0) * specDot * 0.85;
      float alpha = mask * (0.34 + 0.42 * fresnel + 0.24 * specDot) * uParticleMix * (0.65 + 0.35 * bp.w);
      col = mix(col, sphereBody, clamp(alpha, 0.0, 0.88));
      col += bc.rgb * softHalo * uParticleMix * 0.45;
    }
  }

  // --- 6. Liquid Glass optical depth, rim reflection & selective content legibility scrim ---
  // Curved bevel inner shadow + luminous grazing rim so artwork sits INSIDE a glass enclosure
  float edgeGlow = clamp(uOptics.z, 0.0, 1.0);
  float specStr = clamp(uOptics.y, 0.0, 1.0);
  float topLight = max(dot(n, normalize(vec2(-0.38, -0.92))), 0.0);
  float bottomBounce = max(dot(n, normalize(vec2(0.45, 0.89))), 0.0);
  col *= 1.0 - rimProf * 0.10;
  col += vec3(1.0, 0.96, 0.90) * pow(rimProf, 1.8) * topLight * (0.28 * edgeGlow + 0.06 * uHover);
  col += mix(vec3(0.46, 0.86, 1.0), vec3(1.0, 0.78, 0.46), wAdv) * pow(rimProf, 2.1) * bottomBounce * (0.18 * edgeGlow);

  // Subtle top glass sheen following Island curvature (restrained so artwork stays crystal-clear)
  float topSheen = exp(-pow((uv.y - 0.08) * 5.2, 2.0)) * (1.0 - smoothstep(0.0, 0.55, abs(uv.x - 0.48))) * (0.09 * specStr);
  col += vec3(1.0, 0.98, 0.95) * topSheen;

  // Selective feather-soft legibility scrim across the central UI band so white text & controls
  // stay crisp (>= 4.5:1) even over the brightest cream-gold core without dulling the outer artwork.
  float hotTextRisk = smoothstep(0.52, 0.86, luma(col));
  float centerBand = (1.0 - smoothstep(0.32, 0.52, abs(uv.y - 0.50))) * (1.0 - smoothstep(0.42, 0.54, abs(uv.x - 0.50)));
  float scrim = uOptics.w * (0.45 + 0.55 * centerBand) + hotTextRisk * 0.24 * centerBand;
  col = mix(col, vec3(0.035, 0.055, 0.11), clamp(scrim, 0.0, 0.46));

  // Crisp subtle vignette anchoring dark cosmic corners cleanly
  float vig = smoothstep(0.55, 1.15, length((uv - 0.5) * vec2(1.15, 1.35)));
  col *= 1.0 - vig * 0.14;

  outColor = vec4(clamp(col, 0.0, 1.0), 1.0);
}
`;

interface GlState {
  gl: WebGL2RenderingContext;
  program: WebGLProgram;
  vao: WebGLVertexArrayObject;
  vbo: WebGLBuffer;
  tex: WebGLTexture;
  hasArt: boolean;
  uSize: WebGLUniformLocation | null;
  uDpr: WebGLUniformLocation | null;
  uRadius: WebGLUniformLocation | null;
  uTime: WebGLUniformLocation | null;
  uViewport: WebGLUniformLocation | null;
  uExpand: WebGLUniformLocation | null;
  uHover: WebGLUniformLocation | null;
  uFlowSpeed: WebGLUniformLocation | null;
  uCorePulse: WebGLUniformLocation | null;
  uParticleMix: WebGLUniformLocation | null;
  uOptics: WebGLUniformLocation | null;
  uPointer: WebGLUniformLocation | null;
  uAudio: WebGLUniformLocation | null;
  uQuality: WebGLUniformLocation | null;
  uHasArt: WebGLUniformLocation | null;
}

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

function isCosmicVerifySession(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.search.includes('cosmicNeutral=1') ||
    window.location.search.includes('cosmicVerify=1')
  );
}

function isCosmicNeutralSession(): boolean {
  if (typeof window === 'undefined') return false;
  return window.location.search.includes('cosmicNeutral=1');
}

function initWebGL2(canvas: HTMLCanvasElement): GlState | null {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: true,
    depth: true,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: isCosmicVerifySession(),
    powerPreference: 'default',
  });
  if (!gl) return null;

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
  if (!vs || !fs) {
    if (vs) gl.deleteShader(vs);
    if (fs) gl.deleteShader(fs);
    return null;
  }

  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    return null;
  }
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  gl.deleteShader(vs);
  gl.deleteShader(fs);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    gl.deleteProgram(program);
    return null;
  }

  const vao = gl.createVertexArray();
  const vbo = gl.createBuffer();
  const tex = gl.createTexture();
  if (!vao || !vbo || !tex) {
    if (vao) gl.deleteVertexArray(vao);
    if (vbo) gl.deleteBuffer(vbo);
    if (tex) gl.deleteTexture(tex);
    gl.deleteProgram(program);
    return null;
  }

  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(program, 'aPos');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  gl.bindVertexArray(null);

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  // 1x1 deep cosmic navy placeholder until static artwork finishes decoding
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([11, 18, 34, 255])
  );

  gl.useProgram(program);
  gl.uniform1i(gl.getUniformLocation(program, 'uArt'), 0);

  // Upload static curated bubble table ONCE
  const posArr = new Float32Array(14 * 4);
  const colArr = new Float32Array(14 * 4);
  for (let i = 0; i < 14; i++) {
    const b = COSMIC_BUBBLE_SPECS[i];
    posArr[i * 4] = b.x;
    posArr[i * 4 + 1] = b.y;
    posArr[i * 4 + 2] = b.radius;
    posArr[i * 4 + 3] = b.depth;
    const packedSpeedPhase = Math.floor(b.driftSpeed * 100) + (b.phase / (Math.PI * 2)) * 0.99;
    colArr[i * 4] = b.rgb[0];
    colArr[i * 4 + 1] = b.rgb[1];
    colArr[i * 4 + 2] = b.rgb[2];
    colArr[i * 4 + 3] = packedSpeedPhase;
  }
  gl.uniform4fv(gl.getUniformLocation(program, 'uBubblePos'), posArr);
  gl.uniform4fv(gl.getUniformLocation(program, 'uBubbleCol'), colArr);

  return {
    gl,
    program,
    vao,
    vbo,
    tex,
    hasArt: false,
    uSize: gl.getUniformLocation(program, 'uSize'),
    uDpr: gl.getUniformLocation(program, 'uDpr'),
    uRadius: gl.getUniformLocation(program, 'uRadius'),
    uTime: gl.getUniformLocation(program, 'uTime'),
    uViewport: gl.getUniformLocation(program, 'uViewport'),
    uExpand: gl.getUniformLocation(program, 'uExpand'),
    uHover: gl.getUniformLocation(program, 'uHover'),
    uFlowSpeed: gl.getUniformLocation(program, 'uFlowSpeed'),
    uCorePulse: gl.getUniformLocation(program, 'uCorePulse'),
    uParticleMix: gl.getUniformLocation(program, 'uParticleMix'),
    uOptics: gl.getUniformLocation(program, 'uOptics'),
    uPointer: gl.getUniformLocation(program, 'uPointer'),
    uAudio: gl.getUniformLocation(program, 'uAudio'),
    uQuality: gl.getUniformLocation(program, 'uQuality'),
    uHasArt: gl.getUniformLocation(program, 'uHasArt'),
  };
}

/**
 * Shared singleton HTMLImageElement cache for the predefined Cosmic Fluid reference artwork so
 * Studio previews & overlay surfaces reuse the exact decoded bitmap with zero repeated fetches.
 */
let sharedArtworkImage: HTMLImageElement | null = null;
let sharedArtworkReady = false;
const artworkListeners = new Set<(img: HTMLImageElement) => void>();

function loadSharedCosmicArtwork(onReady: (img: HTMLImageElement) => void): () => void {
  if (sharedArtworkReady && sharedArtworkImage) {
    onReady(sharedArtworkImage);
    return () => {};
  }
  artworkListeners.add(onReady);
  if (!sharedArtworkImage && typeof Image !== 'undefined') {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      sharedArtworkReady = true;
      for (const fn of artworkListeners) fn(img);
      artworkListeners.clear();
    };
    img.src = cosmicFluidArtworkUrl;
    sharedArtworkImage = img;
  }
  return () => {
    artworkListeners.delete(onReady);
  };
}

/**
 * Automatic Canvas 2D graceful fallback when WebGL2 is unavailable (e.g. headless software GPUs):
 * draws the focal-mapped artwork with subtle warm molten pulse, drifting cosmic bubbles, and
 * selective legibility scrim using zero WebGL contexts.
 */
function drawCanvas2DFallback(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  t: number,
  img: HTMLImageElement | null,
  expand: number,
  flowSpeed: number,
  corePulse: number,
  particleMix: number,
  scrimStrength: number
) {
  ctx.save();
  ctx.scale(dpr, dpr);
  const vp = computeCosmicFluidViewport(w, h);
  if (img && img.naturalWidth > 0) {
    const sx = vp.uMin * img.naturalWidth;
    const sw = vp.uSpan * img.naturalWidth;
    const sy = vp.vMin * img.naturalHeight;
    const sh = vp.vSpan * img.naturalHeight;
    // Gentle organic fluid breathing sway without linear panning
    const breatheX = Math.sin(t * 0.25 * Math.max(0.4, flowSpeed)) * 6;
    const breatheY = Math.cos(t * 0.19 * Math.max(0.4, flowSpeed)) * 4;
    ctx.drawImage(img, sx, sy, sw, sh, breatheX - 8, breatheY - 6, w + 16, h + 12);
  } else {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#0B1222');
    bg.addColorStop(0.5, '#C2410C');
    bg.addColorStop(1, '#0D4F6B');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  }

  // Embedded warm core breathing glow
  const glowA = 0.08 * corePulse * (0.7 + 0.3 * Math.sin(t * 0.8));
  const rg = ctx.createRadialGradient(w * 0.68, h * 0.44, 4, w * 0.68, h * 0.44, Math.max(w, h) * 0.45);
  rg.addColorStop(0, `rgba(255, 224, 150, ${glowA.toFixed(3)})`);
  rg.addColorStop(1, 'rgba(255, 160, 60, 0)');
  ctx.globalCompositeOperation = 'screen';
  ctx.fillStyle = rg;
  ctx.fillRect(0, 0, w, h);
  ctx.globalCompositeOperation = 'source-over';

  // Floating bubbles
  if (particleMix > 0.05) {
    for (let i = 0; i < COSMIC_BUBBLE_SPECS.length; i++) {
      const b = COSMIC_BUBBLE_SPECS[i];
      const bx = ((b.x - vp.uMin) / vp.uSpan + Math.sin(t * 0.35 + b.phase) * 0.012) * w;
      const by = ((b.y - vp.vMin) / vp.vSpan + Math.cos(t * 0.27 + b.phase) * 0.012) * h;
      if (bx < -8 || bx > w + 8 || by < -8 || by > h + 8) continue;
      const r = Math.max(1.6, Math.min(6.0, b.radius * Math.min(w, h) * (1.2 - 0.3 * expand)));
      const [cr, cg, cb] = b.rgb;
      ctx.beginPath();
      ctx.arc(bx, by, r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(${Math.round(cr * 255)}, ${Math.round(cg * 255)}, ${Math.round(cb * 255)}, ${(0.45 * particleMix).toFixed(3)})`;
      ctx.fill();
    }
  }

  // Soft selective center scrim for white text contrast
  const scrim = ctx.createRadialGradient(w * 0.5, h * 0.5, Math.min(w, h) * 0.08, w * 0.5, h * 0.5, Math.max(w, h) * 0.65);
  scrim.addColorStop(0, `rgba(9, 14, 28, ${(scrimStrength * 0.92).toFixed(3)})`);
  scrim.addColorStop(1, 'rgba(9, 14, 28, 0.08)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/**
 * Predefined Cosmic Fluid Living Artwork Layer rendered inside Dynamic Island's Liquid Glass clip.
 * - Uses ONE persistent WebGL2 context (with automatic Canvas 2D fallback) — never recreates
 *   contexts or resets `uTime` across Compact / Hover / Media / Expanded / Notification transitions.
 * - Zero React re-renders per animation frame; pauses cleanly when hidden, offscreen, or reduced-motion.
 */
export const CosmicFluidArtworkLayer = memo(function CosmicFluidArtworkLayer(
  props: CosmicFluidArtworkLayerProps
) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wakeRef = useRef<(() => void) | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;

    let disposed = false;
    let glState = initWebGL2(canvas);
    let gl3d: CosmicFluid3DState | null = null;
    let ctx2d: CanvasRenderingContext2D | null = glState ? null : canvas.getContext('2d');
    container.dataset.cosmicBackend = glState ? 'webgl2' : ctx2d ? 'canvas2d' : 'fallback';
    let artImg: HTMLImageElement | null = sharedArtworkReady ? sharedArtworkImage : null;
    let depthMap: ImageDerivedDepthMap | null = artImg ? getOrExtractImageDerivedDepthMap(artImg) : null;
    let offscreen = false;
    let docHidden = typeof document !== 'undefined' ? document.hidden : false;
    let rafId = 0;

    // Continuous monotonic animation state (survives every size/mode/hover transition smoothly)
    const initMode = normalizeCosmicAnimationMode(propsRef.current.animationMode);
    let modeBlend = initMode === '3d-fluid' ? 1 : 0;
    const cameraSpring = createCosmic3DCameraSpring();
    const initVp = computeCosmicFluidViewport(propsRef.current.width, propsRef.current.height);
    let smoothUMin = initVp.uMin;
    let smoothUSpan = initVp.uSpan;
    let smoothVMin = initVp.vMin;
    let smoothVSpan = initVp.vSpan;

    // Aspect-locked 3D Fluid composition state: focal center & motion scale smooth continuously
    // while (uSpan, vSpan) derive directly from live backing dimensions on every frame (zero stretch!).
    const init3DComp = computeCosmic3DCompositionTarget(
      propsRef.current.width,
      propsRef.current.height,
      propsRef.current.visualState
    );
    let smooth3DCenterU = init3DComp.centerU;
    let smooth3DCenterV = init3DComp.centerV;
    let smooth3DCoverage = init3DComp.coverage;
    let smooth3DMotionScale = init3DComp.motionScale;
    const verifySession = isCosmicVerifySession();

    let animTime = 0;
    let lastTickMs = performance.now();
    let lastDrawMs = 0;
    let smoothHover = propsRef.current.hovered ? 1 : 0;
    let smoothExpand = initVp.expandFactor;
    let smoothFlow = 0.7;
    let smoothCore = 0.65;
    let smoothParticles = 0.75;
    let smoothScrim = 0.22;
    let smoothBass = 0;
    let smoothAmp = 0;
    let smoothBeat = 0;
    let smoothPtrX = 0.5;
    let smoothPtrY = 0.5;
    let staticDrawn = false;
    let measuredW = Math.max(1, propsRef.current.width);
    let measuredH = Math.max(1, propsRef.current.height);

    const sync3DDiagnostics = () => {
      const activeMode = normalizeCosmicAnimationMode(propsRef.current.animationMode);
      container.setAttribute('data-cosmic-mode', activeMode);
      container.setAttribute('data-cosmic-3d-active', gl3d ? 'true' : 'false');
      container.setAttribute('data-cosmic-3d-tris', gl3d ? String(gl3d.triangleCount) : '0');
    };
    sync3DDiagnostics();

    const uploadArtworkToGl = (img: HTMLImageElement) => {
      artImg = img;
      depthMap = getOrExtractImageDerivedDepthMap(img);
      if (!glState) return;
      const { gl, tex } = glState;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      glState.hasArt = true;
      if (gl3d && depthMap) {
        uploadDepthMapToCosmic3D(gl, gl3d, depthMap);
      }
      staticDrawn = false;
    };

    const readLayoutSize = (): { w: number; h: number } => {
      // Prefer layout clientWidth/clientHeight so hover CSS scale(1.015) or entrance transforms
      // never churn WebGL2 backing buffer dimensions; fall back to bounding rect when unlaid-out.
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (cw > 4 && ch > 4) {
        return { w: cw, h: ch };
      }
      const rect = container.getBoundingClientRect();
      return {
        w: Math.max(1, rect.width > 4 ? rect.width : measuredW),
        h: Math.max(1, rect.height > 4 ? rect.height : measuredH),
      };
    };

    const syncBackingSize = (dprCap: number): { w: number; h: number; dpr: number } => {
      const { w: cssW, h: cssH } = readLayoutSize();
      measuredW = cssW;
      measuredH = cssH;
      const dpr = Math.min(window.devicePixelRatio || 1, dprCap);
      const targetW = Math.max(1, Math.round(cssW * dpr));
      const targetH = Math.max(1, Math.round(cssH * dpr));
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        staticDrawn = false;
      }
      return { w: cssW, h: cssH, dpr };
    };

    const drawFrame = (nowMs: number, forceStatic = false) => {
      const p = propsRef.current;
      const motion = resolveCosmicFluidMotionProfile({
        visualState: p.visualState,
        performanceQuality: p.performanceQuality,
        reducedMotion: p.reducedMotion,
        hidden: Boolean(p.hidden),
        documentHidden: docHidden,
        offscreen,
        isPlaying: p.isPlaying,
        audioReactivityEnabled: p.audioReactivityEnabled,
        audioBass: p.spectrum?.bass ?? 0,
        audioAmplitude: p.spectrum?.amplitude ?? 0,
        audioBeat: p.spectrum?.beat ?? 0,
      });

      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastTickMs) / 1000));
      lastTickMs = nowMs;

      const { w, h, dpr } = syncBackingSize(motion.dprCap);
      const vp = computeCosmicFluidViewport(w, h);

      // Exponential smoothing prevents any visual step when Island expands, collapses, or hovers
      const rate = 1 - Math.exp(-dt * 7.5);
      smoothHover += ((p.hovered ? 1 : 0) - smoothHover) * rate;
      smoothExpand += (vp.expandFactor - smoothExpand) * rate;
      smoothFlow += (motion.flowSpeed - smoothFlow) * rate;
      smoothCore += (motion.corePulse - smoothCore) * rate;
      smoothParticles += (motion.particleMix - smoothParticles) * rate;
      smoothScrim += (motion.scrimStrength - smoothScrim) * rate;

      const audioRate = 1 - Math.exp(-dt * 12);
      const audioOn = p.isPlaying && p.audioReactivityEnabled;
      smoothBass += ((audioOn ? p.spectrum?.bass ?? 0 : 0) - smoothBass) * audioRate;
      smoothAmp += ((audioOn ? p.spectrum?.amplitude ?? 0 : 0) - smoothAmp) * audioRate;
      smoothBeat += ((audioOn ? p.spectrum?.beat ?? 0 : 0) - smoothBeat) * audioRate;

      const ptr = p.pointerRef?.current;
      const ptrEngaged = Boolean(
        ptr && (p.hovered || Math.abs(ptr.x - 0.5) > 0.002 || Math.abs(ptr.y - 0.5) > 0.002)
      );
      const targetPtrX = ptrEngaged && ptr ? ptr.x : 0.5;
      const targetPtrY = ptrEngaged && ptr ? ptr.y : 0.5;
      smoothPtrX += (targetPtrX - smoothPtrX) * rate;
      smoothPtrY += (targetPtrY - smoothPtrY) * rate;

      smoothUMin += (vp.uMin - smoothUMin) * rate;
      smoothUSpan += (vp.uSpan - smoothUSpan) * rate;
      smoothVMin += (vp.vMin - smoothVMin) * rate;
      smoothVSpan += (vp.vSpan - smoothVSpan) * rate;

      const backingW = Math.max(1, canvas.width / Math.max(dpr, 0.001));
      const backingH = Math.max(1, canvas.height / Math.max(dpr, 0.001));
      const comp3d = computeCosmic3DCompositionTarget(backingW, backingH, p.visualState);
      smooth3DCenterU += (comp3d.centerU - smooth3DCenterU) * rate;
      smooth3DCenterV += (comp3d.centerV - smooth3DCenterV) * rate;
      smooth3DCoverage += (comp3d.coverage - smooth3DCoverage) * rate;
      smooth3DMotionScale += (comp3d.motionScale - smooth3DMotionScale) * rate;
      const vp3d = resolveAspectLockedCosmicViewport(
        backingW,
        backingH,
        smooth3DCenterU,
        smooth3DCenterV,
        smooth3DCoverage
      );

      const targetMode = normalizeCosmicAnimationMode(p.animationMode);
      const targetBlend = targetMode === '3d-fluid' ? 1 : 0;
      if (forceStatic || p.reducedMotion) {
        modeBlend = targetBlend;
      } else if (Math.abs(targetBlend - modeBlend) > 0.001) {
        const step = dt * 1.95; // ~510ms smooth physical emergence/recession
        modeBlend =
          targetBlend > modeBlend
            ? Math.min(1, modeBlend + step)
            : Math.max(0, modeBlend - step);
      } else {
        modeBlend = targetBlend;
      }

      if (modeBlend > 0.001) {
        stepCosmic3DCameraSpring(cameraSpring, targetPtrX, targetPtrY, ptrEngaged, dt);
      }

      if (!forceStatic) {
        animTime += dt * Math.max(0.25, smoothFlow);
      }

      if (glState) {
        const { gl } = glState;
        if (gl.isContextLost()) return;
        gl.viewport(0, 0, canvas.width, canvas.height);

        // Lazily construct 3D GPU meshes/shaders only when 3D mode is active or blending;
        // release all 3D GPU buffers immediately once settled back into pure 2.5D Parallax.
        const need3D = modeBlend > 0.001 || targetMode === '3d-fluid';
        if (need3D) {
          if (!gl3d || gl3d.quality !== p.performanceQuality) {
            if (gl3d) {
              disposeCosmicFluid3D(gl, gl3d);
              gl3d = null;
            }
            if (!depthMap && artImg) {
              depthMap = getOrExtractImageDerivedDepthMap(artImg);
            }
            gl3d = createCosmicFluid3D(gl, p.performanceQuality, depthMap);
            sync3DDiagnostics();
          } else if (!gl3d.hasDepthMap && depthMap) {
            uploadDepthMapToCosmic3D(gl, gl3d, depthMap);
          }
        } else if (gl3d) {
          disposeCosmicFluid3D(gl, gl3d);
          gl3d = null;
          sync3DDiagnostics();
        }

        const effective3D = Boolean(gl3d && modeBlend > 0.001);
        const neutralSession = isCosmicNeutralSession();
        const need25D = !effective3D || (!neutralSession && modeBlend < 0.999);

        // Pass A: Existing 2.5D Parallax pipeline (runs ONLY when 2.5D is active or crossfading)
        if (need25D) {
          gl.disable(gl.DEPTH_TEST);
          gl.disable(gl.BLEND);
          gl.depthMask(true);
          gl.useProgram(glState.program);
          gl.bindVertexArray(glState.vao);
          gl.activeTexture(gl.TEXTURE0);
          gl.bindTexture(gl.TEXTURE_2D, glState.tex);

          gl.uniform2f(glState.uSize, w, h);
          gl.uniform1f(glState.uDpr, dpr);
          gl.uniform1f(glState.uRadius, p.radius);
          gl.uniform1f(glState.uTime, animTime);
          gl.uniform4f(glState.uViewport, smoothUMin, smoothUSpan, smoothVMin, smoothVSpan);
          gl.uniform1f(glState.uExpand, smoothExpand);
          gl.uniform1f(glState.uHover, smoothHover);
          gl.uniform1f(glState.uFlowSpeed, smoothFlow);
          gl.uniform1f(glState.uCorePulse, smoothCore);
          gl.uniform1f(glState.uParticleMix, smoothParticles);
          gl.uniform4f(glState.uOptics, p.refraction, p.specular, p.edgeLighting, smoothScrim);
          gl.uniform2f(glState.uPointer, smoothPtrX, smoothPtrY);
          gl.uniform3f(glState.uAudio, smoothBass, smoothAmp, smoothBeat);
          gl.uniform1f(glState.uQuality, motion.shaderQuality);
          gl.uniform1f(glState.uHasArt, glState.hasArt ? 1.0 : 0.0);

          gl.drawArrays(gl.TRIANGLES, 0, 3);
          gl.bindVertexArray(null);
        }

        // Pass B: Image-preserving True 3D Fluid Wave sculpture (runs ONLY when 3D Fluid is active or crossfading)
        if (effective3D && gl3d) {
          const easedMorph = modeBlend * modeBlend * (3 - 2 * modeBlend);
          const activeViewport: readonly [number, number, number, number] = neutralSession
            ? [0, 1, 0, 1]
            : [vp3d.uMin, vp3d.uSpan, vp3d.vMin, vp3d.vSpan];
          renderCosmicFluid3D(
            gl,
            gl3d,
            {
              width: backingW,
              height: backingH,
              dpr,
              radius: p.radius,
              time: animTime,
              morph: neutralSession ? 1.0 : easedMorph,
              viewport: activeViewport,
              motionScale: smooth3DMotionScale,
              neutralBaseline: neutralSession,
              hover: Math.max(smoothHover, ptrEngaged ? 0.72 : 0),
              flowSpeed: smoothFlow,
              corePulse: smoothCore,
              particleMix: smoothParticles,
              refraction: p.refraction,
              specular: p.specular,
              edgeLighting: p.edgeLighting,
              scrimStrength: smoothScrim,
              pointerX: smoothPtrX,
              pointerY: smoothPtrY,
              cameraSpring,
              audioBass: smoothBass,
              audioAmp: smoothAmp,
              audioBeat: smoothBeat,
              performanceQuality: p.performanceQuality,
              hasArt: glState.hasArt,
              artworkTexture: glState.tex,
            },
            dt,
            !need25D
          );
          if (verifySession) {
            container.dataset.cosmicAnimTime = animTime.toFixed(4);
            container.dataset.cosmicViewport = `${activeViewport[0].toFixed(5)},${activeViewport[1].toFixed(5)},${activeViewport[2].toFixed(5)},${activeViewport[3].toFixed(5)}`;
            container.dataset.cosmicBacking = `${canvas.width}x${canvas.height}`;
          }
        }
      } else if (ctx2d) {
        drawCanvas2DFallback(
          ctx2d,
          w,
          h,
          dpr,
          animTime,
          artImg,
          smoothExpand,
          smoothFlow,
          smoothCore,
          smoothParticles,
          smoothScrim
        );
      }
      lastDrawMs = nowMs;
    };

    const tick = (nowMs: number) => {
      rafId = 0;
      if (disposed) return;

      const p = propsRef.current;
      const motion = resolveCosmicFluidMotionProfile({
        visualState: p.visualState,
        performanceQuality: p.performanceQuality,
        reducedMotion: p.reducedMotion,
        hidden: Boolean(p.hidden),
        documentHidden: docHidden,
        offscreen,
        isPlaying: p.isPlaying,
        audioReactivityEnabled: p.audioReactivityEnabled,
      });

      if (!motion.active) {
        if (motion.staticOnly && !staticDrawn) {
          drawFrame(nowMs, true);
          staticDrawn = true;
        }
        return;
      }

      const minIntervalMs = motion.targetFps > 0 ? 1000 / motion.targetFps : 33;
      const liveSize = readLayoutSize();
      const isResizing =
        Math.abs(liveSize.w - measuredW) > 0.5 || Math.abs(liveSize.h - measuredH) > 0.5;
      if (isResizing || nowMs - lastDrawMs >= minIntervalMs - 1.5) {
        drawFrame(nowMs, false);
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const scheduleLoop = () => {
      if (disposed || rafId) return;
      lastTickMs = performance.now();
      rafId = window.requestAnimationFrame(tick);
    };
    wakeRef.current = () => {
      staticDrawn = false;
      scheduleLoop();
    };

    // Subscribe AFTER `scheduleLoop` is initialized so synchronous cache hits on remount never hit TDZ.
    const cancelArtworkLoad = loadSharedCosmicArtwork((img) => {
      if (disposed) return;
      uploadArtworkToGl(img);
      scheduleLoop();
    });

    const onVisibilityChange = () => {
      docHidden = document.hidden;
      if (!docHidden) {
        lastTickMs = performance.now();
        scheduleLoop();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
    const onContextRestored = () => {
      gl3d = null;
      glState = initWebGL2(canvas);
      if (glState && artImg) uploadArtworkToGl(artImg);
      sync3DDiagnostics();
      scheduleLoop();
    };
    canvas.addEventListener('webglcontextlost', onContextLost);
    canvas.addEventListener('webglcontextrestored', onContextRestored);

    const ro =
      typeof ResizeObserver !== 'undefined'
        ? new ResizeObserver(() => {
            staticDrawn = false;
            scheduleLoop();
          })
        : null;
    ro?.observe(container);

    const io =
      typeof IntersectionObserver !== 'undefined'
        ? new IntersectionObserver(
            (entries) => {
              offscreen = entries.every((e) => !e.isIntersecting);
              if (!offscreen) scheduleLoop();
            },
            { threshold: 0 }
          )
        : null;
    io?.observe(container);

    scheduleLoop();

    return () => {
      disposed = true;
      wakeRef.current = null;
      if (rafId) window.cancelAnimationFrame(rafId);
      cancelArtworkLoad();
      document.removeEventListener('visibilitychange', onVisibilityChange);
      canvas.removeEventListener('webglcontextlost', onContextLost);
      canvas.removeEventListener('webglcontextrestored', onContextRestored);
      ro?.disconnect();
      io?.disconnect();
      if (glState) {
        const { gl, program, vao, vbo, tex } = glState;
        if (gl3d) {
          disposeCosmicFluid3D(gl, gl3d);
          gl3d = null;
        }
        if (!gl.isContextLost()) {
          gl.deleteTexture(tex);
          gl.deleteBuffer(vbo);
          gl.deleteVertexArray(vao);
          gl.deleteProgram(program);
        }
        glState = null;
      }
      ctx2d = null;
    };
  }, []);

  // Wake up static/paused loop cleanly if mode, hidden, or quality changes without unmounting
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.dataset.cosmicMode = normalizeCosmicAnimationMode(props.animationMode);
    }
    if (props.hidden) return;
    wakeRef.current?.();
  }, [
    props.animationMode,
    props.hidden,
    props.reducedMotion,
    props.visualState,
    props.performanceQuality,
  ]);

  return (
    <div
      ref={containerRef}
      aria-hidden
      data-cosmic-fluid-artwork
      data-cosmic-state={props.visualState}
      className="pointer-events-none absolute inset-0 z-[2] overflow-hidden"
      style={{
        borderRadius: 'inherit',
        background:
          'linear-gradient(118deg, #0B1222 0%, #3D1A46 28%, #D96B27 56%, #134E6F 100%)',
      }}
    >
      <canvas
        ref={canvasRef}
        className="block h-full w-full"
        style={{ display: 'block', width: '100%', height: '100%' }}
      />
    </div>
  );
});
