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

  // Same bins with a smooth (C1) blend between them: for shapes whose lit normals follow the
  // spectrum, where linear interpolation shows a crease at every bin.
  float sampleSpectrumSmooth(float t) {
    float x = clamp(t, 0.0, 1.0) * 23.0;
    int i0 = int(floor(x));
    int i1 = int(min(23.0, float(i0 + 1)));
    float f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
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

  float detailAt(vec3 pos, float flow, float specEnergy) {
    vec3 p = pos * (1.7 + uDistortion * 1.45) + vec3(flow * 0.55, -flow * 0.38, flow * 0.32);
    float n1 = gyroid(p);
    float n2 = gyroid(p * (2.1 + uTreble * 0.9) + vec3(flow * 0.7)) * 0.45;
    return (n1 + n2) * (0.014 + (specEnergy * 0.15 + uMid * 0.10 + uTransient * 0.08) * uDistortion);
  }

  vec3 displaced(vec3 pos, float flow, float specEnergy, float kick) {
    return pos * (1.0 + kick * 0.32) + normalize(pos) * detailAt(pos, flow, specEnergy);
  }

  void main() {
    float latT = clamp(position.y * 0.8 + 0.5, 0.0, 1.0);
    float specEnergy = sampleSpectrum(latT);
    vBandEnergy = specEnergy;

    float flow = uTime * (0.28 + uMid * 0.95 + uAmplitude * 0.55);
    float radialKick = (uSubBass * 0.14 + uBass * 0.16 + uBeat * 0.12);

    // Normal of the displaced surface (not of the sphere): two neighbours along the tangents,
    // displaced the same way, so the lighting follows every ripple.
    vec3 n = normalize(position);
    float r = length(position);
    vec3 helper = abs(n.y) < 0.95 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
    vec3 t1 = normalize(cross(n, helper));
    vec3 t2 = cross(n, t1);
    float e = 0.012;
    vec3 p0 = displaced(position, flow, specEnergy, radialKick);
    vec3 p1 = displaced(normalize(position + t1 * e) * r, flow, specEnergy, radialKick);
    vec3 p2 = displaced(normalize(position + t2 * e) * r, flow, specEnergy, radialKick);
    vec3 dn = normalize(cross(p1 - p0, p2 - p0));
    if (dot(dn, n) < 0.0) dn = -dn;

    vDisplace = detailAt(position, flow, specEnergy) + radialKick * 0.25;
    vec4 mvPos = modelViewMatrix * vec4(p0, 1.0);
    vViewPos = -mvPos.xyz;
    vNormal = normalize(normalMatrix * dn);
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
    vec3 N = normalize(vNormal);
    vec3 V = normalize(vViewPos);
    float ndv = max(dot(N, V), 0.0);
    float fresnel = pow(1.0 - ndv, 2.4);
    float band = clamp(vDisplace * 4.2 + vBandEnergy * 0.55 + 0.3, 0.0, 1.0);

    // A lit glossy body: warm key light from the upper left, cool fill from the lower right,
    // a sharp specular hot spot and a fresnel rim (view space).
    vec3 L1 = normalize(vec3(-0.55, 0.75, 0.62));
    vec3 L2 = normalize(vec3(0.7, -0.45, 0.35));
    float wrap1 = clamp(dot(N, L1) * 0.6 + 0.4, 0.0, 1.0);
    float diff2 = max(dot(N, L2), 0.0);
    float spec1 = pow(max(dot(N, normalize(L1 + V)), 0.0), 72.0);
    float spec2 = pow(max(dot(N, normalize(L2 + V)), 0.0), 24.0) * 0.35;

    vec3 base = mix(uPrimary, uSecondary, band);
    vec3 col = base * (0.3 + 0.85 * wrap1 * wrap1) + uSecondary * diff2 * 0.4;
    col = mix(col, uAccent, fresnel * 0.7 + uBeat * 0.2);
    col += uHighlight * (spec1 * (0.7 + uHighlightIntensity * 0.9 + uTransient * 0.5) + spec2);
    col += uGlowColor * (uBeat * 0.22 + vBandEnergy * 0.16) * uGlow;

    float rimOutline = smoothstep(0.78, 0.97, fresnel) * (0.25 + uContrastStrength * 0.48);
    col = mix(col, uOutline, rimOutline * 0.4);

    float energy = 0.85 + uAmplitude * 0.4 + uBeat * 0.22;
    float alpha = clamp(0.8 + fresnel * 0.16 + uGlow * 0.06, 0.5, 0.98);
    gl_FragColor = vec4(col * energy, alpha);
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
  varying vec3 vNormalV;
  varying vec3 vViewPos;

  float heightAt(float px, float u) {
    // Actual audio waveform + layer-specific FFT band
    float pcm = sampleWaveform(u);
    float fftVal = sampleSpectrum(clamp(u * 0.72 + uLayerOffset * 0.11, 0.0, 1.0));
    float bassCarrier = sin(px * 2.1 + uTime * (0.9 + uBass * 1.6) + uLayerOffset) * (0.015 + uSubBass * 0.16 + uBass * 0.22 + uBeat * 0.12);
    float realWave = pcm * (0.14 + uAmplitude * 0.34 + uMid * 0.22);
    float fftEnvelope = (fftVal - 0.12) * (0.12 + uMid * 0.24 + uTreble * 0.14);
    float trebleShimmer = sin(px * 11.0 + uTime * (1.8 + uTreble * 4.5)) * (0.004 + uTreble * 0.07);
    return (realWave + bassCarrier * 0.6 + fftEnvelope + trebleShimmer) * (0.45 + uDistortion * 0.75);
  }

  float depthAt(float px) {
    return cos(px * 1.5 + uTime * 0.8 + uLayerOffset) * (0.06 + uMid * 0.12);
  }

  void main() {
    vUv = uv;
    vec3 pos = position;
    float h = heightAt(pos.x, uv.x);

    // Surface normal from the neighbouring point along the ribbon (plane is 5.2 wide).
    float du = 0.004;
    float dx = du * 5.2;
    float h1 = heightAt(pos.x + dx, uv.x + du);
    vec3 T = normalize(vec3(dx, h1 - h, depthAt(pos.x + dx) - depthAt(pos.x)));
    vec3 n = normalize(cross(T, vec3(0.0, 1.0, 0.0)));

    pos.z += depthAt(pos.x);
    pos.y += h;
    vHeight = h;
    float pcm = sampleWaveform(uv.x);
    float fftVal = sampleSpectrum(clamp(uv.x * 0.72 + uLayerOffset * 0.11, 0.0, 1.0));
    vEnergy = clamp(abs(pcm) * 0.55 + fftVal * 0.65, 0.0, 1.0);

    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    vViewPos = -mv.xyz;
    vNormalV = normalize(normalMatrix * n);
    gl_Position = projectionMatrix * mv;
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
  varying vec3 vNormalV;
  varying vec3 vViewPos;

  void main() {
    float edgeFade = smoothstep(0.0, 0.16, vUv.x) * smoothstep(1.0, 0.84, vUv.x);
    float distCenter = abs(vUv.y - 0.5);
    // A solid tube with an anti-aliased edge, plus a soft glow around it.
    float aa = max(fwidth(distCenter), 1e-4);
    float tube = 1.0 - smoothstep(0.075 - aa, 0.075 + aa, distCenter);
    float ribbonMask = tube + exp(-distCenter * 12.0) * 0.3;
    float crestCore = exp(-distCenter * 30.0);
    float edgeRim = (1.0 - smoothstep(0.0, aa * 2.0, abs(distCenter - 0.072))) * 0.8;

    // The ribbon's cross-section is rounded like a silk tube: tilt the normal across its width,
    // so light rolls over the crest and falls off towards both edges.
    vec3 N = normalize(vNormalV);
    if (!gl_FrontFacing) N = -N;
    N = normalize(N + vec3(0.0, clamp((vUv.y - 0.5) / 0.075, -1.0, 1.0) * 1.6, 0.0));
    vec3 V = normalize(vViewPos);
    vec3 L = normalize(vec3(-0.4, 0.8, 0.55));
    float wrap = clamp(dot(N, L) * 0.55 + 0.45, 0.0, 1.0);
    float spec = pow(max(dot(N, normalize(L + V)), 0.0), 48.0);
    float fres = pow(1.0 - max(dot(N, V), 0.0), 2.0);

    vec3 col = mix(uPrimary, uSecondary, vUv.x);
    col = mix(col, uAccent, clamp(vEnergy * 0.8 + uBeat * 0.35, 0.0, 1.0));
    col *= 0.3 + 0.75 * wrap;
    col = mix(col, uHighlight, crestCore * (0.1 + uHighlightIntensity * 0.15));
    col += uHighlight * spec * (0.3 + uHighlightIntensity * 0.4) * tube;
    col += uAccent * fres * 0.2;
    col = mix(col, uOutline, edgeRim * uContrastStrength * 0.36);
    col += uGlowColor * (0.12 * uGlow * (0.4 + uAmplitude));

    float intensity = (0.4 + uAmplitude * 0.5 + vEnergy * 0.2) * (0.5 + uGlow * 0.5);
    float alpha = clamp(ribbonMask * edgeFade * intensity, 0.0, 0.9);
    gl_FragColor = vec4(col * (0.8 + uAmplitude * 0.3), alpha);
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
  uniform float uViewHeight;

  attribute float aSeed;
  varying float vSeed;
  varying float vEnergy;
  varying float vNear;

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
    vNear = 1.0 - clamp((-mvPos.z - 3.2) / 1.9, 0.0, 1.0);
    vEnergy = clamp(0.28 + bandVal * 0.72 + uTreble * 0.35 + uTransient * 0.3, 0.2, 1.35);
    float grow = 8.5 + aSeed * 11.0 + bandVal * 8.0 + uTreble * 8.0 + uTransient * 5.0;
    // Perspective size in world units (~0.012..0.05), so a full-screen canvas gets real beads
    // instead of specks; never smaller than the original pixel size used on the island.
    float worldPx = (0.018 + grow * 0.0016) * (uViewHeight / 0.728) / max(1.2, -mvPos.z);
    gl_PointSize = max(grow * uPixelRatio / max(1.2, -mvPos.z), worldPx);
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
  varying float vNear;

  void main() {
    // Each point is drawn as a lit sphere (impostor): a normal from the sprite coordinate,
    // diffuse + specular from one key light, a crisp anti-aliased silhouette.
    vec2 c = gl_PointCoord * 2.0 - 1.0;
    c.y = -c.y;
    float r = length(c);
    float aa = max(fwidth(r), 0.02);
    float edge = 1.0 - smoothstep(1.0 - aa * 1.5, 1.0, r);
    if (edge <= 0.0) discard;
    vec3 n = vec3(c, sqrt(max(0.0, 1.0 - r * r)));
    vec3 L = normalize(vec3(-0.45, 0.6, 0.66));
    float diff = max(dot(n, L), 0.0);
    float spec = pow(max(dot(n, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 36.0);
    float rim = pow(1.0 - n.z, 2.2);

    vec3 base = mix(uPrimary, uSecondary, vSeed);
    vec3 col = base * (0.45 + 0.9 * diff);
    col += uAccent * rim * 0.45;
    col += uHighlight * spec * (0.6 + uHighlightIntensity * 0.8);
    col = mix(col, uOutline, smoothstep(0.82, 1.0, r) * uContrastStrength * 0.25);

    // Far particles are dimmer: depth reads even on a still frame.
    float depthFade = mix(0.55, 1.0, vNear);
    float alpha = edge * (0.7 + uGlow * 0.3) * clamp(vEnergy, 0.5, 1.0) * depthFade;
    gl_FragColor = vec4(col * clamp(vEnergy, 0.5, 1.25) * depthFade, alpha);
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

    // Relief: the noise field as a height map lit from the upper left, so the plume reads as
    // billowing volume instead of a flat gradient. Screen derivatives keep it per pixel.
    vec2 texel = max(abs(vec2(dFdx(uv.x), dFdy(uv.y))), vec2(1e-5));
    vec2 grad = vec2(dFdx(n), dFdy(n)) / texel;
    vec3 N = normalize(vec3(-grad * 0.06, 1.0));
    vec3 Lr = normalize(vec3(-0.5, 0.7, 0.5));
    float relief = clamp(dot(N, Lr), 0.0, 1.0);
    float sheen = pow(max(dot(N, normalize(Lr + vec3(0.0, 0.0, 1.0))), 0.0), 28.0);

    vec3 col = mix(uPrimary, uSecondary, clamp(q.x * 1.25 - 0.1, 0.0, 1.0));
    col = mix(col, uAccent, puffs * 0.35 + specX * 0.25);
    col = mix(col, uHighlight, smoothstep(0.55, 0.92, n) * (uTreble * 0.55 + uTransient * 0.45) * (0.4 + uHighlightIntensity * 0.6));
    col += uGlowColor * (uBeat * 0.24 + uAmplitude * 0.14);
    col = col * (0.5 + 0.62 * relief) + uHighlight * sheen * (0.25 + uHighlightIntensity * 0.3);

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

  // 1 while measuring normals: the spectrum ripple still shapes the outline, but lighting it
  // drew a radial streak per bin.
  float gFlatSpec = 0.0;

  float sdBlob(vec2 p, float r, float wobble, float phase) {
    float a = atan(p.y, p.x);
    // Mirrored around the horizontal axis: atan wraps at ±pi, and a 0..1 sweep left a seam there.
    float angNorm = abs(a) / 3.1415926;
    float specMod = (sampleSpectrumSmooth(angNorm) - 0.15) * 0.08 * (1.0 - uPause) * (1.0 - gFlatSpec);
    float rr = r
      + specMod
      + wobble * (0.55 * sin(3.0 * a + uTime * (0.9 + uMid * 1.1) + phase)
      + 0.45 * cos(5.0 * a - uTime * (1.2 + uTreble * 1.4) + phase * 1.7));
    return length(p) - rr;
  }

  // Per-frame layout, set once in main() and read by the shape functions.
  vec2 gCA;
  vec2 gCB;
  float gRA;
  float gRB;
  float gWob;
  float gPause;

  float shapeA(vec2 p) {
    float dBlob = sdBlob(p - gCA, gRA, gWob, 0.0);
    float dTri = sdTriangleRight(p - gCA - vec2(0.05, 0.0), 0.28);
    return mix(dBlob, dTri, gPause);
  }

  float shapeB(vec2 p) {
    return sdBlob(p - gCB, gRB, gWob, 2.1);
  }

  vec2 gradOf(float d, float dx, float dy) {
    vec2 g = vec2(dx - d, dy - d);
    float l = length(g);
    return l > 1e-6 ? g / l : vec2(0.0);
  }

  // A 2D shape lifted into a lit dome: the depth below the rim gives the height (round bevel),
  // the outward SDF gradient the tilt; key light from the upper left.
  vec3 shadeDome(float d, vec2 grad, float bevel, vec3 base) {
    float s = clamp(-d / bevel, 0.0, 1.0);
    float z = sqrt(max(0.0, 1.0 - (1.0 - s) * (1.0 - s)));
    vec3 N = normalize(vec3(grad * (1.0 - s), max(z, 0.04)));
    vec3 L = normalize(vec3(-0.5, 0.65, 0.58));
    float diff = clamp(dot(N, L), 0.0, 1.0);
    float spec = pow(max(dot(N, normalize(L + vec3(0.0, 0.0, 1.0))), 0.0), 60.0);
    float fres = pow(1.0 - N.z, 2.0);
    vec3 col = base * (0.3 + 0.8 * diff);
    col += uHighlight * spec * (0.55 + uHighlightIntensity * 0.65);
    col += uAccent * fres * 0.3;
    return col;
  }

  void main() {
    vec2 p = vec2((vUv.x - 0.7) * uAspect, vUv.y - 0.5);
    gPause = clamp(uPause, 0.0, 1.0);
    float play = 1.0 - gPause;
    float energy = play * (0.55 * uBass + 0.25 * uSubBass + 0.35 * uAmplitude);
    gWob = play * (0.012 + uDistortion * 0.032 + uBass * 0.055 + uTransient * 0.025);

    gCA = mix(vec2(-0.2 + sin(uTime * (0.6 + uMid * 0.7)) * 0.03, 0.0), vec2(-0.26, 0.0), gPause);
    gCB = mix(vec2(0.18 + cos(uTime * (0.5 + uMid * 0.6)) * 0.03, 0.0), vec2(0.17, 0.0), gPause);
    gRA = 0.29 + energy * 0.075 + uBeat * play * 0.045;
    gRB = mix(0.31 + play * (uMid * 0.6 + uTreble * 0.45) * 0.075, 0.36, gPause);

    float e = 0.0015;
    float dA = shapeA(p);
    float dB = shapeB(p);
    gFlatSpec = 1.0;
    float fA = shapeA(p);
    float fB = shapeB(p);
    vec2 gA = gradOf(fA, shapeA(p + vec2(e, 0.0)), shapeA(p + vec2(0.0, e)));
    vec2 gB = gradOf(fB, shapeB(p + vec2(e, 0.0)), shapeB(p + vec2(0.0, e)));
    gFlatSpec = 0.0;

    // Pixel-exact edges at any resolution.
    float aaA = max(fwidth(dA), 1e-4);
    float aaB = max(fwidth(dB), 1e-4);
    float inA = 1.0 - smoothstep(-aaA, aaA, dA);
    float inB = 1.0 - smoothstep(-aaB, aaB, dB);

    vec3 baseA = mix(uPrimary, uHighlight, 0.14 * uHighlightIntensity + uBeat * 0.2);
    vec3 baseB = mix(uSecondary, uAccent, 0.2 * uTreble + 0.15);
    vec3 colA = shadeDome(dA, gA, 0.17, baseA);
    vec3 colB = shadeDome(dB, gB, 0.17, baseB);

    // B floats in front of A and casts a soft shadow onto it (light from the upper left).
    float dShadow = shapeB(p - vec2(0.035, -0.04));
    float shadow = (1.0 - smoothstep(-0.03, 0.06, dShadow)) * 0.5;
    colA *= 1.0 - shadow;

    vec3 col = mix(colA, colB, inB * 0.9);
    float alpha = max(inA, inB);

    // Thin outline separation (contrast protection) and the beat halo.
    float minD = min(dA, dB);
    float aaM = max(fwidth(minD), 1e-4);
    float edgeStroke = (1.0 - smoothstep(0.0, aaM * 1.6, abs(minD))) * (0.2 + uContrastStrength * 0.4);
    col = mix(col, uOutline, edgeStroke * 0.4);

    float halo = exp(-max(minD, 0.0) * 26.0) * (0.1 + uBeat * play * 0.42 + uTransient * play * 0.2);
    col += mix(uGlowColor, uHighlight, 0.25) * halo * (1.0 - alpha);
    alpha = max(alpha, halo * 0.85);

    gl_FragColor = vec4(min(col, vec3(1.0)), clamp(alpha, 0.0, 0.98));
    #include <colorspace_fragment>
  }
`;

/**
 * Sóng lượn 3D / Silk Wave — five translucent rolling dunes anchored to the bottom edge.
 * Each dune is a smooth product of broad sines whose height follows one audio band
 * (SubBass → Treble) plus the local FFT bin under it. Single dunes keep a saturated hue
 * (blue, magenta, cyan, lime, yellow cycle, tinted by the adaptive palette), overlaps
 * and the bottom edge burn toward white, and every crest carries a thin coloured rim
 * with a soft halo above it. `uFlow` is a phase accumulated on the CPU, so the drift
 * speeds up with the music without jumping.
 */
export const SILK_WAVE_FRAGMENT_SHADER = /* glsl */ `
  ${SAMPLE_GLSL_HELPERS}
  uniform float uTime;
  uniform float uFlow;
  uniform float uSubBass;
  uniform float uBass;
  uniform float uMid;
  uniform float uHighMid;
  uniform float uTreble;
  uniform float uBeat;
  uniform float uTransient;
  uniform float uAmplitude;
  uniform float uEnergy;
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

  varying vec2 vUv;

  vec3 vividStop(float i) {
    if (i < 0.5) return vec3(0.12, 0.34, 1.00);   // blue
    if (i < 1.5) return vec3(0.80, 0.20, 1.00);   // magenta
    if (i < 2.5) return vec3(0.08, 0.86, 1.00);   // cyan
    if (i < 3.5) return vec3(0.32, 1.00, 0.16);   // lime
    return vec3(1.00, 0.88, 0.10);                // yellow
  }

  // Mostly-pure hue with a short crossfade, renormalised so mixes never turn grey.
  vec3 vividHue(float h) {
    float x = fract(h) * 5.0;
    float i = floor(x);
    vec3 a = vividStop(i);
    vec3 b = vividStop(mod(i + 1.0, 5.0));
    vec3 c = mix(a, b, smoothstep(0.62, 0.98, fract(x)));
    c /= max(max(c.r, c.g), max(c.b, 0.001));
    // Stops are authored in sRGB; the output pass re-encodes from linear.
    return pow(c, vec3(2.2));
  }

  vec3 paletteStop(float k) {
    if (k < 0.5) return uPrimary;
    if (k < 1.5) return uAccent;
    if (k < 2.5) return uSecondary;
    if (k < 3.5) return uGlowColor;
    return uPrimary;
  }

  float bandEnergy(float k) {
    if (k < 0.5) return uSubBass;
    if (k < 1.5) return uBass;
    if (k < 2.5) return uMid;
    if (k < 3.5) return uHighMid;
    return uTreble;
  }

  float smoothSpectrum(float t) {
    return (sampleSpectrum(t - 0.04) + sampleSpectrum(t) * 2.0 + sampleSpectrum(t + 0.04)) * 0.25;
  }

  float duneHeight(float x, float k, float drive) {
    float seed = k * 1.618;
    float flow = uFlow * (0.55 + k * 0.12);
    float a = 0.5 + 0.5 * sin(x * (4.2 + k * 0.9) + flow + seed * 2.3);
    float b = 0.55 + 0.45 * sin(x * (2.6 + k * 0.55) - flow * 0.71 + seed * 4.1);
    float shape = a * b;
    shape = shape * shape * (3.0 - 2.0 * shape);

    float band = bandEnergy(k);
    float spec = smoothSpectrum(0.08 + k * 0.17 + x * 0.22);
    float amp = (0.15 + drive * 0.10 + band * 0.14 + spec * 0.06) * (0.7 + uDistortion * 0.6);
    float base = 0.05 + mod(k * 3.0, 5.0) * 0.016;
    return base + amp * shape + uBeat * 0.025;
  }

  void main() {
    vec2 uv = vUv;
    float y = uv.y;
    // Keep roughly one broad hill per ~2.2 units of width, so wide islands get more hills.
    float x = uv.x * clamp(uAspect, 1.5, 6.0) * 0.42;
    float drive = clamp(uAmplitude * 0.7 + uEnergy * 0.35 + uBass * 0.25, 0.0, 1.2);

    // Pass 1: dune bodies. Light adds up like stacked gels, so overlaps brighten toward white.
    float hs[5];
    vec3 hues[5];
    vec3 light = vec3(0.0);
    float coverage = 0.0;
    vec3 haloSum = vec3(0.0);

    // Dune lighting: key light from the upper left, viewer straight on.
    vec3 Ls = normalize(vec3(-0.35, 0.85, 0.45));
    vec3 Hs = normalize(Ls + vec3(0.0, 0.0, 1.0));
    float aa = max(fwidth(y), 0.0006);

    for (int i = 0; i < 5; i++) {
      float k = float(i);
      float h = duneHeight(x, k, drive);
      float slope = (duneHeight(x + 0.01, k, drive) - h) / 0.01;
      vec3 hue = vividHue(k * 0.2 + uFlow * 0.018 + uv.x * 0.06);
      hue = mix(hue, paletteStop(k), 0.15);
      hs[i] = h;
      hues[i] = hue;

      // Crisp silhouettes at any resolution; back dunes (higher k) a touch softer for depth.
      float soft = aa * (1.0 + k * 0.6);
      float body = smoothstep(h + soft, h - soft, y);

      // A rounded hill seen from the front: the crest faces the light, the face below turns
      // to the viewer and the flanks lean with the slope.
      float dn = clamp((h - y) / 0.14, 0.0, 1.0);
      vec3 N = normalize(vec3(-slope * 0.45 * (1.0 - dn), (1.0 - dn) * 1.15, 0.35 + dn));
      float diff = clamp(dot(N, Ls), 0.0, 1.0);
      float spec = pow(max(dot(N, Hs), 0.0), 34.0);

      // Saturated just under the crest, paler toward the floor (volume shading).
      float depth = clamp((h - y) / max(h, 0.05), 0.0, 1.0);
      vec3 shaded = mix(hue, vec3(0.5), depth * 0.12) * (0.42 + 0.78 * diff)
        + vec3(spec) * (0.1 + uHighlightIntensity * 0.14);
      light += shaded * body * (1.0 - k * 0.06);
      coverage += body;

      float above = max(y - h, 0.0);
      haloSum += hue * exp(-above * 24.0) * (1.0 - body);
    }

    vec3 col = vec3(1.0) - exp(-light * (1.9 + uGlow * 0.6));
    float floorWhite = smoothstep(0.10, 0.0, y) * min(coverage, 1.0) * 0.55;
    col = mix(col, vec3(1.0), floorWhite);

    // Pass 2: thin coloured rims, hidden where a dune in front already covers the crest.
    vec3 rimCol = vec3(0.0);
    float rimAmt = 0.0;
    float rimWidth = max(0.0025 + uHighlightIntensity * 0.0025, aa * 1.2);
    for (int i = 0; i < 5; i++) {
      float d = (y - hs[i]) / rimWidth;
      float rim = exp(-d * d);
      float others = coverage - 0.5;
      rim *= 1.0 - smoothstep(0.15, 0.9, others);
      rimCol += hues[i] * rim;
      rimAmt += rim;
    }
    float rimMix = clamp(rimAmt, 0.0, 1.0) * (0.75 + uTreble * 0.15 + uTransient * 0.2);
    col = mix(col, (rimCol / max(rimAmt, 0.001)) * (1.1 + uBeat * 0.25), rimMix * 0.8);

    float haloStrength = 0.16 + uGlow * 0.22 + uBeat * 0.12;
    col += haloSum * haloStrength * (1.0 - min(coverage, 1.0));

    float alpha = min(coverage, 1.0) * (0.9 + uGlow * 0.08)
      + rimMix * 0.6
      + dot(haloSum, vec3(0.333)) * haloStrength * 0.9;
    alpha = clamp(alpha, 0.0, 0.97);

    gl_FragColor = vec4(min(col, vec3(1.0)), alpha);
    #include <colorspace_fragment>
  }
`;
