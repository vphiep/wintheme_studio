/**
 * GLSL helpers & mode shaders consuming shared AudioReactiveData uniforms:
 * - uWaveform[32] (real PCM time-domain samples [-1..1])
 * - uSpectrum[24] (24 logarithmic FFT bands [0..1])
 * - uSubBass, uBass, uMid, uHighMid, uTreble, uAmplitude (RMS), uPeak, uBeat, uTransient, uEnergy
 * And shared 6-layer AdaptiveVisualizerPalette uniforms:
 * - uPrimary, uSecondary, uAccent, uHighlight, uGlowColor, uOutline
 */

const SAMPLE_GLSL_HELPERS = /* glsl */ `
  uniform float uWaveform[32];
  uniform float uSpectrum[24];

  float sampleWaveform(float t) {
    float x = clamp(t, 0.0, 1.0) * 31.0;
    int i0 = int(floor(x));
    int i1 = int(min(31.0, float(i0 + 1)));
    float f = fract(x);
    return mix(uWaveform[i0], uWaveform[i1], f);
  }

  float sampleSpectrum(float t) {
    float x = clamp(t, 0.0, 1.0) * 23.0;
    int i0 = int(floor(x));
    int i1 = int(min(23.0, float(i0 + 1)));
    float f = fract(x);
    return mix(uSpectrum[i0], uSpectrum[i1], f);
  }
`;

export const ORB_VERTEX_SHADER = /* glsl */ `
  ${SAMPLE_GLSL_HELPERS}
  uniform float uTime;
  uniform float uSubBass;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreble;
  uniform float uBeat;
  uniform float uTransient;
  uniform float uAmplitude;
  uniform float uDistortion;

  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vDisplace;
  varying float vBandEnergy;

  float gyroid(vec3 p) {
    return dot(sin(p), cos(p.yzx));
  }

  void main() {
    float latT = clamp(position.y * 0.8 + 0.5, 0.0, 1.0);
    float specEnergy = sampleSpectrum(latT);
    vBandEnergy = specEnergy;

    float flow = uTime * (0.28 + uMid * 0.95 + uAmplitude * 0.55);
    vec3 p = position * (1.7 + uDistortion * 1.45) + vec3(flow * 0.55, -flow * 0.38, flow * 0.32);
    float n1 = gyroid(p);
    float n2 = gyroid(p * (2.1 + uTreble * 0.9) + vec3(flow * 0.7)) * 0.45;

    float radialKick = (uSubBass * 0.14 + uBass * 0.16 + uBeat * 0.12);
    float detailDisp = (n1 + n2) * (0.014 + (specEnergy * 0.15 + uMid * 0.10 + uTransient * 0.08) * uDistortion);
    float disp = detailDisp + radialKick * 0.25;

    vDisplace = disp;
    vec3 displaced = position * (1.0 + radialKick * 0.32) + normal * detailDisp;
    vec4 mvPos = modelViewMatrix * vec4(displaced, 1.0);
    vViewPos = -mvPos.xyz;
    vNormal = normalize(normalMatrix * normal);
    gl_Position = projectionMatrix * mvPos;
  }
`;

export const ORB_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uAccent;
  uniform vec3 uHighlight;
  uniform vec3 uGlowColor;
  uniform vec3 uOutline;
  uniform float uAmplitude;
  uniform float uTreble;
  uniform float uBeat;
  uniform float uTransient;
  uniform float uGlow;
  uniform float uHighlightIntensity;
  uniform float uContrastStrength;

  varying vec3 vNormal;
  varying vec3 vViewPos;
  varying float vDisplace;
  varying float vBandEnergy;

  void main() {
    vec3 viewDir = normalize(vViewPos);
    float ndv = max(dot(normalize(vNormal), viewDir), 0.0);
    float fresnel = pow(1.0 - ndv, 2.25);
    float band = clamp(vDisplace * 4.2 + vBandEnergy * 0.55 + 0.3, 0.0, 1.0);

    vec3 col = mix(uPrimary, uSecondary, band);
    col = mix(col, uAccent, fresnel * 0.65 + uBeat * 0.28);
    col = mix(col, uHighlight, pow(fresnel, 3.0) * (0.45 + uHighlightIntensity * 0.55 + uTransient * 0.4 + uTreble * 0.3));
    col += uGlowColor * (uBeat * 0.24 + vBandEnergy * 0.18) * uGlow;

    // Crisp rim outline contrast protection
    float rimOutline = smoothstep(0.76, 0.96, fresnel) * (0.25 + uContrastStrength * 0.48);
    col = mix(col, uOutline, rimOutline * 0.45);

    float coreGlow = 0.36 + uAmplitude * 0.52 + uBeat * 0.28;
    float alpha = clamp((0.24 + fresnel * 0.68) * (0.5 + uGlow * 0.55), 0.14, 0.95);
    gl_FragColor = vec4(col * coreGlow, alpha);
    #include <colorspace_fragment>
  }
`;

export const WAVE_VERTEX_SHADER = /* glsl */ `
  ${SAMPLE_GLSL_HELPERS}
  uniform float uTime;
  uniform float uSubBass;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreble;
  uniform float uBeat;
  uniform float uAmplitude;
  uniform float uDistortion;
  uniform float uLayerOffset;

  varying vec2 vUv;
  varying float vHeight;
  varying float vEnergy;

  void main() {
    vUv = uv;
    vec3 pos = position;
    float normX = uv.x;

    // Sample actual audio waveform + layer-specific FFT band
    float pcm = sampleWaveform(normX);
    float bandT = clamp(normX * 0.72 + uLayerOffset * 0.11, 0.0, 1.0);
    float fftVal = sampleSpectrum(bandT);

    float bassCarrier = sin(pos.x * 2.1 + uTime * (0.9 + uBass * 1.6) + uLayerOffset) * (0.015 + uSubBass * 0.16 + uBass * 0.22 + uBeat * 0.12);
    float realWave = pcm * (0.14 + uAmplitude * 0.34 + uMid * 0.22);
    float fftEnvelope = (fftVal - 0.12) * (0.12 + uMid * 0.24 + uTreble * 0.14);
    float trebleShimmer = sin(pos.x * 11.0 + uTime * (1.8 + uTreble * 4.5)) * (0.004 + uTreble * 0.07);

    float h = (realWave + bassCarrier * 0.6 + fftEnvelope + trebleShimmer) * (0.45 + uDistortion * 0.75);
    pos.y += h;
    pos.z += cos(pos.x * 1.5 + uTime * 0.8 + uLayerOffset) * (0.06 + uMid * 0.12);
    vHeight = h;
    vEnergy = clamp(abs(pcm) * 0.55 + fftVal * 0.65, 0.0, 1.0);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

export const WAVE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uAccent;
  uniform vec3 uHighlight;
  uniform vec3 uGlowColor;
  uniform vec3 uOutline;
  uniform float uAmplitude;
  uniform float uBeat;
  uniform float uGlow;
  uniform float uHighlightIntensity;
  uniform float uContrastStrength;

  varying vec2 vUv;
  varying float vHeight;
  varying float vEnergy;

  void main() {
    float edgeFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
    float distCenter = abs(vUv.y - 0.5);
    float ribbonMask = exp(-distCenter * 8.0);
    float crestCore = exp(-distCenter * 22.0);
    float edgeRim = smoothstep(0.07, 0.13, distCenter) * (1.0 - smoothstep(0.13, 0.20, distCenter));

    vec3 col = mix(uPrimary, uSecondary, vUv.x);
    col = mix(col, uAccent, clamp(vEnergy * 0.8 + uBeat * 0.35, 0.0, 1.0));
    col = mix(col, uHighlight, crestCore * (0.38 + uHighlightIntensity * 0.55));
    col = mix(col, uOutline, edgeRim * uContrastStrength * 0.36);
    col += uGlowColor * (0.16 * uGlow * (0.4 + uAmplitude));

    float intensity = (0.34 + uAmplitude * 0.72 + vEnergy * 0.28) * (0.48 + uGlow * 0.65);
    float alpha = clamp((ribbonMask + crestCore * 0.35) * edgeFade * intensity, 0.0, 0.92);
    gl_FragColor = vec4(col * (0.88 + uAmplitude * 0.45), alpha);
    #include <colorspace_fragment>
  }
`;

export const PARTICLE_VERTEX_SHADER = /* glsl */ `
  ${SAMPLE_GLSL_HELPERS}
  uniform float uTime;
  uniform float uAmplitude;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreble;
  uniform float uBeat;
  uniform float uTransient;
  uniform float uDepth;
  uniform float uPixelRatio;

  attribute float aSeed;
  varying float vSeed;
  varying float vEnergy;

  void main() {
    vSeed = aSeed;
    vec3 pos = position;
    float bandVal = sampleSpectrum(aSeed);
    float t = uTime * (0.28 + uMid * 0.85 + uAmplitude * 0.55);

    // Radial expansion driven by Bass & Beat
    float radial = 1.0 + uBass * 0.28 + uBeat * 0.18 + bandVal * 0.16;
    pos.xy *= radial;
    pos.x += sin(t + aSeed * 12.56) * (0.04 + uMid * 0.24 + bandVal * 0.14);
    pos.y += cos(t * 0.88 + aSeed * 9.42) * (0.04 + uAmplitude * 0.22 + bandVal * 0.16);
    pos.z += sin(t * 0.7 + aSeed * 6.28) * (0.08 + uTreble * 0.24) * uDepth;

    vec4 mvPos = modelViewMatrix * vec4(pos, 1.0);
    vEnergy = clamp(0.28 + bandVal * 0.72 + uTreble * 0.35 + uTransient * 0.3, 0.2, 1.35);
    gl_PointSize = (8.5 + aSeed * 11.0 + bandVal * 8.0 + uTreble * 8.0 + uTransient * 5.0)
      * uPixelRatio * (1.0 / max(1.2, -mvPos.z));
    gl_Position = projectionMatrix * mvPos;
  }
`;

export const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uAccent;
  uniform vec3 uHighlight;
  uniform vec3 uOutline;
  uniform float uGlow;
  uniform float uHighlightIntensity;
  uniform float uContrastStrength;

  varying float vSeed;
  varying float vEnergy;

  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    float alpha = smoothstep(0.5, 0.06, d) * (0.44 + uGlow * 0.52) * clamp(vEnergy, 0.24, 1.0);
    if (alpha < 0.01) discard;
    vec3 col = mix(uPrimary, uSecondary, vSeed);
    col = mix(col, uAccent, smoothstep(0.38, 0.0, d) * 0.45);
    col = mix(col, uHighlight, smoothstep(0.18, 0.0, d) * (0.4 + uHighlightIntensity * 0.5));
    float rim = smoothstep(0.32, 0.46, d) * (1.0 - smoothstep(0.46, 0.5, d));
    col = mix(col, uOutline, rim * uContrastStrength * 0.4);
    gl_FragColor = vec4(col * vEnergy, alpha);
    #include <colorspace_fragment>
  }
`;

export const AURORA_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

export const AURORA_FRAGMENT_SHADER = /* glsl */ `
  ${SAMPLE_GLSL_HELPERS}
  uniform float uTime;
  uniform float uSubBass;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreble;
  uniform float uBeat;
  uniform float uTransient;
  uniform float uAmplitude;
  uniform float uDistortion;
  uniform float uGlow;
  uniform float uHighlightIntensity;
  uniform float uAspect;
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uAccent;
  uniform vec3 uHighlight;
  uniform vec3 uGlowColor;

  varying vec2 vUv;

  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }

  float fbm(vec2 p) {
    float v = 0.0;
    float a = 0.5;
    for (int i = 0; i < 5; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(1.7, 9.2);
      a *= 0.5;
    }
    return v;
  }

  void main() {
    vec2 uv = vUv;
    vec2 p = vec2(uv.x * uAspect, uv.y);
    float specX = sampleSpectrum(uv.x);
    float waveX = sampleWaveform(uv.x);
    float t = uTime * (0.08 + uAmplitude * 0.25 + uMid * 0.2);

    vec2 q = vec2(
      fbm(p * 1.45 + vec2(waveX * 0.22, -t)),
      fbm(p * 1.45 + vec2(5.2, -t * 1.2))
    );
    float n = fbm(p * 2.0 + q * (0.95 + uDistortion * 0.85) + vec2(t * 0.35, -t * 1.65));

    // Plume lifts with real SubBass + Bass + spatial FFT spectrum bin
    float reach = 0.36 + uSubBass * 0.22 + uBass * 0.24 + specX * 0.24 + uBeat * 0.14;
    float h = uv.y + (n - 0.5) * 0.36 - waveX * 0.06;
    float plume = smoothstep(reach, 0.02, h);

    float puffs = smoothstep(0.32, 0.78, n);
    float density = plume * (0.58 + puffs * 0.72);

    vec3 col = mix(uPrimary, uSecondary, clamp(q.x * 1.25 - 0.1, 0.0, 1.0));
    col = mix(col, uAccent, puffs * 0.35 + specX * 0.25);
    col = mix(col, uHighlight, smoothstep(0.55, 0.92, n) * (uTreble * 0.55 + uTransient * 0.45) * (0.4 + uHighlightIntensity * 0.6));
    col += uGlowColor * (uBeat * 0.24 + uAmplitude * 0.14);

    float alpha = clamp(density * (0.65 + uAmplitude * 0.45 + uGlow * 0.45), 0.0, 0.96);
    gl_FragColor = vec4(min(col * (0.95 + uMid * 0.25 + uBeat * 0.28), vec3(1.0)), alpha);
    #include <colorspace_fragment>
  }
`;

/**
 * Duo Shapes — contrast-protected adaptive overlapping blobs driven by real Bass, Mid, Treble & FFT,
 * morphing cleanly into a Play glyph when paused. No hardcoded blob colors.
 */
export const DUO_FRAGMENT_SHADER = /* glsl */ `
  ${SAMPLE_GLSL_HELPERS}
  uniform float uTime;
  uniform float uSubBass;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreble;
  uniform float uBeat;
  uniform float uTransient;
  uniform float uAmplitude;
  uniform float uPause;
  uniform float uAspect;
  uniform float uDistortion;
  uniform float uHighlightIntensity;
  uniform float uContrastStrength;
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uAccent;
  uniform vec3 uHighlight;
  uniform vec3 uGlowColor;
  uniform vec3 uOutline;

  varying vec2 vUv;

  float sdTriangleRight(vec2 p, float r) {
    p = vec2(-p.y, p.x);
    const float k = 1.7320508;
    p.x = abs(p.x) - r;
    p.y = p.y + r / k;
    if (p.x + k * p.y > 0.0) p = vec2(p.x - k * p.y, -k * p.x - p.y) / 2.0;
    p.x -= clamp(p.x, -2.0 * r, 0.0);
    return -length(p) * sign(p.y);
  }

  float sdBlob(vec2 p, float r, float wobble, float phase) {
    float a = atan(p.y, p.x);
    float angNorm = (a + 3.1415926) / 6.2831853;
    float specMod = (sampleSpectrum(angNorm) - 0.15) * 0.08 * (1.0 - uPause);
    float rr = r
      + specMod
      + wobble * (0.55 * sin(3.0 * a + uTime * (0.9 + uMid * 1.1) + phase)
      + 0.45 * cos(5.0 * a - uTime * (1.2 + uTreble * 1.4) + phase * 1.7));
    return length(p) - rr;
  }

  void main() {
    vec2 p = vec2((vUv.x - 0.7) * uAspect, vUv.y - 0.5);
    float pause = clamp(uPause, 0.0, 1.0);
    float play = 1.0 - pause;
    float energy = play * (0.55 * uBass + 0.25 * uSubBass + 0.35 * uAmplitude);
    float wob = play * (0.012 + uDistortion * 0.032 + uBass * 0.055 + uTransient * 0.025);

    vec2 cA = mix(vec2(-0.2 + sin(uTime * (0.6 + uMid * 0.7)) * 0.03, 0.0), vec2(-0.26, 0.0), pause);
    vec2 cB = mix(vec2(0.18 + cos(uTime * (0.5 + uMid * 0.6)) * 0.03, 0.0), vec2(0.17, 0.0), pause);

    float rA = 0.29 + energy * 0.075 + uBeat * play * 0.045;
    float rB = mix(0.31 + play * (uMid * 0.6 + uTreble * 0.45) * 0.075, 0.36, pause);

    float dBlobA = sdBlob(p - cA, rA, wob, 0.0);
    float dTri = sdTriangleRight(p - cA - vec2(0.05, 0.0), 0.28);
    float dA = mix(dBlobA, dTri, pause);
    float dB = sdBlob(p - cB, rB, wob, 2.1);

    float aa = 0.006;
    float inA = 1.0 - smoothstep(-aa, aa, dA);
    float inB = 1.0 - smoothstep(-aa, aa, dB);

    vec3 colA = mix(uPrimary, uHighlight, 0.14 * uHighlightIntensity + uBeat * 0.2);
    vec3 colB = mix(uSecondary, uAccent, 0.2 * uTreble + 0.15);
    vec3 overlapCol = mix(uAccent, uHighlight, 0.35);

    vec3 col = colA * inA * (1.0 - inB)
      + colB * inB * (1.0 - inA)
      + overlapCol * inA * inB;
    float alpha = max(inA, inB);

    // Edge outline separation & beat pulse halo
    float minD = min(dA, dB);
    float edgeStroke = (1.0 - smoothstep(0.0, 0.014, abs(minD))) * (0.25 + uContrastStrength * 0.55);
    col = mix(col, uOutline, edgeStroke * 0.55);
    alpha = max(alpha, edgeStroke * 0.65);

    float halo = exp(-max(minD, 0.0) * 26.0) * (0.1 + uBeat * play * 0.42 + uTransient * play * 0.2);
    col += mix(uGlowColor, uHighlight, 0.25) * halo;
    alpha = max(alpha, halo * 0.85);

    gl_FragColor = vec4(min(col, vec3(1.0)), clamp(alpha, 0.0, 0.98));
    #include <colorspace_fragment>
  }
`;

/**
 * Flowing Silk Wave (Image 2 inspired) — multi-layer frosted-glass undulating ribbons
 * sculpted directly by real-time audio waveform & 24-band FFT spectrum, synchronized
 * dynamically to AdaptiveVisualizerPalette with specular highlights & contrast edge rim.
 */
export const SILK_WAVE_FRAGMENT_SHADER = /* glsl */ `
  ${SAMPLE_GLSL_HELPERS}
  uniform float uTime;
  uniform float uSubBass;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreble;
  uniform float uBeat;
  uniform float uTransient;
  uniform float uAmplitude;
  uniform float uAspect;
  uniform float uDistortion;
  uniform float uGlow;
  uniform float uHighlightIntensity;
  uniform float uContrastStrength;
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uAccent;
  uniform vec3 uHighlight;
  uniform vec3 uGlowColor;
  uniform vec3 uOutline;

  varying vec2 vUv;

  float silkHash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }

  void main() {
    vec2 uv = vUv;
    float audioDrive = clamp(uAmplitude * 0.65 + uBass * 0.4 + uBeat * 0.25, 0.0, 1.35);
    float t = uTime * (0.22 + audioDrive * 0.85);
    float ampScale = (0.28 + uDistortion * 0.72) * (0.22 + audioDrive * 1.15);

    // Real time-domain PCM & localized FFT energy along X
    float pcm = sampleWaveform(uv.x);
    float specLow = sampleSpectrum(uv.x * 0.45);
    float specMid = sampleSpectrum(0.25 + uv.x * 0.55);
    float specHigh = sampleSpectrum(0.45 + uv.x * 0.55);

    // Layered smooth silk hills driven by Bass, Mid, Treble & real PCM displacement
    float w1 = 0.14
      + (0.045 * ampScale + uSubBass * 0.10 + specLow * 0.11) * (0.65 + 0.35 * sin(uv.x * 4.8 - t * 1.05 + 0.3))
      + pcm * (0.045 + uBass * 0.075);

    float w2 = 0.18
      + (0.055 * ampScale + uMid * 0.11 + specMid * 0.12) * (0.65 + 0.35 * cos(uv.x * 4.2 + t * 0.88 + 1.8))
      + pcm * (0.035 + uMid * 0.06);

    float w3 = 0.11
      + (0.035 * ampScale + uTreble * 0.09 + specHigh * 0.10) * (0.6 + 0.4 * sin(uv.x * 7.6 - t * 1.35 + 1.1));

    float d1 = smoothstep(w1 + 0.048, w1 - 0.055, uv.y);
    float d2 = smoothstep(w2 + 0.068, w2 - 0.05, uv.y);
    float d3 = smoothstep(w3 + 0.04, w3 - 0.04, uv.y);

    float ridge1 = exp(-abs(uv.y - w1) * 34.0) * (0.38 + uBeat * 0.55 + uTreble * 0.35);
    float ridge2 = exp(-abs(uv.y - w2) * 28.0) * (0.28 + uTransient * 0.45);
    float outlineMask = exp(-abs(uv.y - max(w1, w2)) * 54.0) * (0.2 + uContrastStrength * 0.48);

    // Multi-layer adaptive palette sweep across wave ribbons
    vec3 grad = mix(uAccent, uPrimary, smoothstep(0.06, 0.54, uv.x));
    grad = mix(grad, uSecondary, smoothstep(0.50, 0.96, uv.x));

    vec3 waveCol = grad * (d2 * 0.68 + d1 * 0.85)
      + mix(uPrimary, uSecondary, uv.x) * d3 * 0.45;

    // Specular crest highlight & beat bloom in contrast-safe uHighlight / uGlowColor
    float crestBloom = exp(-pow((uv.x - (0.32 + uMid * 0.25)) * 2.8, 2.0)) * smoothstep(0.32, 0.0, uv.y);
    waveCol += uHighlight * (ridge1 * (0.55 + uHighlightIntensity * 0.65) + ridge2 * 0.42 + crestBloom * 0.55);
    waveCol += uGlowColor * (uBeat * 0.25 + specLow * 0.16) * d1;
    waveCol = mix(waveCol, uOutline, outlineMask * 0.35);

    // Subtle frosted grain near outer rim
    float grain = (silkHash(floor(uv * vec2(240.0, 128.0))) - 0.5) * 0.032;
    waveCol += grain * (d1 + d2 * 0.5);

    float visFloor = 0.26 + audioDrive * 0.74;
    float alpha = clamp((d1 * 0.78 + d2 * 0.60 + d3 * 0.42 + ridge1 * 0.55 + outlineMask * 0.3) * visFloor * (0.68 + uGlow * 0.45), 0.0, 0.96);
    alpha *= smoothstep(0.74, 0.12, uv.y);

    gl_FragColor = vec4(min(waveCol, vec3(1.0)), alpha);
    #include <colorspace_fragment>
  }
`;
