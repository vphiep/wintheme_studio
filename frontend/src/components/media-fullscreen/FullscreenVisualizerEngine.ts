import * as THREE from 'three';
import type { AudioSpectrumFrame, LightingStudioConfig } from '../../types/liquidGlass';
import {
  createAudioReactiveState,
  stepAudioReactiveState,
  type AudioReactiveData,
} from '../dynamic-island/visualizer/AudioReactiveEngine';
import { QUALITY_PROFILES } from '../dynamic-island/visualizer/visualizer-presets';
import type { FullscreenVisualizerMode } from './fullscreenVisualizerPresets';

/*
 * Output model: the canvas sits in a `mix-blend-mode: screen` layer, so black is "no light".
 * Every mode first draws a full-screen OPAQUE quad (alpha 1, black where nothing glows) and
 * then adds light on top. Leaving the canvas transparent made the browser compose
 * unpremultiplied colour × alpha² — that is what made the particles and bars look washed out.
 */

const SAMPLE_GLSL = /* glsl */ `
  uniform float uSpectrum[24];

  float sampleSpectrumSmooth(float t) {
    float x = clamp(t, 0.0, 1.0) * 23.0;
    int i0 = int(floor(x));
    int i1 = int(min(23.0, float(i0 + 1)));
    float f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(uSpectrum[i0], uSpectrum[i1], f);
  }
`;

const UNIFORMS_GLSL = /* glsl */ `
  #define TAU 6.2831853
  uniform float uTime;
  uniform float uTravel;
  uniform float uAspect;
  uniform float uSubBass;
  uniform float uBass;
  uniform float uMid;
  uniform float uTreble;
  uniform float uAmplitude;
  uniform float uBeat;
  uniform float uTransient;
  uniform float uGlow;
  uniform float uDistortion;
  uniform float uPulseAge;
  uniform float uPulseStrength;
  uniform vec3 uPrimary;
  uniform vec3 uSecondary;
  uniform vec3 uAccent;
  uniform vec3 uHighlight;

  // The sRGB output lifts tiny linear values into visible grey: snap faint light to black.
  vec3 blackFloor(vec3 c) {
    return max(c - vec3(0.012), vec3(0.0)) * 1.012;
  }
`;

const NOISE_GLSL = /* glsl */ `
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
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
    for (int i = 0; i < 4; i++) {
      v += a * noise(p);
      p = p * 2.03 + vec2(17.1, 9.2);
      a *= 0.5;
    }
    return v;
  }
`;

/**
 * Screen-frame coordinates shared by the edge modes. `q` is in screen-height units
 * (x in [0, aspect], y in [0, 1]); `d` = distance to the nearest edge; `s` = position along the
 * frame perimeter (0..1, clockwise from the top-left corner); `sym` = 0 at the middle of each
 * edge and 1 at its corners (bass sits mid-edge, treble in the corners).
 */
const FRAME_GLSL = /* glsl */ `
  struct Frame { vec2 q; float d; float s; float sym; vec2 corner; };

  Frame frameCoords(vec2 uv) {
    Frame f;
    f.q = vec2(uv.x * uAspect, uv.y);
    float dl = f.q.x;
    float dr = uAspect - f.q.x;
    float db = f.q.y;
    float dt = 1.0 - f.q.y;
    f.d = min(min(dl, dr), min(db, dt));
    float W = uAspect;
    float along;
    if (f.d == dt) { f.s = f.q.x; along = f.q.x / W; }
    else if (f.d == dr) { f.s = W + (1.0 - f.q.y); along = 1.0 - f.q.y; }
    else if (f.d == db) { f.s = 2.0 * W + 1.0 - f.q.x; along = 1.0 - f.q.x / W; }
    else { f.s = 2.0 * W + 1.0 + f.q.y; along = f.q.y; }
    f.s /= 2.0 * (W + 1.0);
    f.sym = abs(along * 2.0 - 1.0);
    f.corner = vec2(min(dl, dr), min(db, dt));
    return f;
  }

  // Beat shockwave rolling inward from the frame.
  float frameWave(float d) {
    float front = uPulseAge * 0.8;
    return exp(-pow((d - front) * 30.0, 2.0)) * uPulseStrength * exp(-uPulseAge * 3.0) * smoothstep(0.32, 0.0, front);
  }
`;

const FULLSCREEN_QUAD_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** 4-edge Plasma → aurora curtains + comets racing around the frame + beat shockwaves. */
const AURORA_FRAG = /* glsl */ `
  ${SAMPLE_GLSL}
  ${UNIFORMS_GLSL}
  ${NOISE_GLSL}
  ${FRAME_GLSL}
  varying vec2 vUv;

  void main() {
    Frame f = frameCoords(vUv);
    float d = f.d;
    float t = uTime;
    float energy = clamp(uAmplitude * 1.2 + uBeat * 0.5, 0.0, 1.5);
    float spec = sampleSpectrumSmooth(f.sym);
    float perimTau = f.s * 4.0;

    float warp = fbm(vec2(perimTau * 3.0 + t * 0.07, d * 4.0 - t * 0.12));
    float curtain = fbm(vec2(perimTau * 14.0 + warp * 3.0 + t * 0.2, d * 5.5 - t * (0.35 + uMid * 0.6)));
    float reach = 0.05 + spec * 0.2 + uBass * 0.06 + uBeat * 0.04
      + (warp - 0.5) * (0.05 + uDistortion * 0.08);
    float band = smoothstep(reach, reach * 0.1, d);
    float rays = pow(curtain, 2.6) * band * 2.4;
    float halo = exp(-d * (17.0 - energy * 5.0)) * 0.16;
    float rim = exp(-d * 140.0) * (0.22 + uTransient * 0.5 + uBeat * 0.45);

    float hueT = 0.5 + 0.5 * sin(perimTau * TAU * 0.5 + t * 0.35 + warp * 4.0);
    vec3 base = mix(uPrimary, uSecondary, hueT);
    vec3 tips = mix(base, uAccent, smoothstep(0.0, max(reach, 0.01), d));
    vec3 col = tips * rays + base * halo * (0.6 + spec) + mix(uAccent, uHighlight, 0.55) * rim;

    col += mix(uAccent, uHighlight, 0.35) * frameWave(d) * 0.95;

    // Comets: bright heads with long tails, two running each way around the frame.
    float P = 2.0 * (uAspect + 1.0);
    for (int i = 0; i < 4; i++) {
      float fi = float(i);
      float dir = mod(fi, 2.0) < 0.5 ? 1.0 : -1.0;
      float head = fract(fi * 0.27 + dir * (t * (0.03 + fi * 0.006) + uTravel * 0.035));
      float ds = fract(f.s - head + 0.5) - 0.5;
      float ahead = dir * ds * P;
      float shape = ahead > 0.0 ? exp(-ahead * 55.0) : exp(ahead * (5.0 - energy * 2.0));
      float across = exp(-d * (60.0 - shape * 25.0));
      vec3 cc = mix(uHighlight, mix(uAccent, uSecondary, fi * 0.33), clamp(-ahead * 3.0, 0.0, 1.0));
      col += cc * shape * across * (0.35 + energy * 0.55);
    }

    // Corner flares on beats.
    float corner = exp(-length(f.corner) * 8.0) * (0.2 + uBeat * 1.0 + uSubBass * 0.3);
    col += mix(uSecondary, uHighlight, 0.4) * corner;

    float centerFade = smoothstep(0.42, 0.04, d);
    col *= centerFade * (0.6 + energy * 0.45) * (0.6 + uGlow * 0.4);
    gl_FragColor = vec4(blackFloor(col), 1.0);
    #include <colorspace_fragment>
  }
`;

/** Soft spectrum glow hugging the frame: the base layer for the bars and particle modes. */
const EDGE_GLOW_FRAG = /* glsl */ `
  ${SAMPLE_GLSL}
  ${UNIFORMS_GLSL}
  ${FRAME_GLSL}
  varying vec2 vUv;

  void main() {
    Frame f = frameCoords(vUv);
    float spec = sampleSpectrumSmooth(f.sym);
    float glow = exp(-f.d * (24.0 - spec * 11.0)) * (0.1 + spec * 0.5 + uBeat * 0.15);
    vec3 col = mix(uPrimary, uSecondary, f.sym) * glow;
    col += mix(uAccent, uHighlight, 0.3) * frameWave(f.d) * 0.7;
    col += mix(uSecondary, uHighlight, 0.3) * exp(-length(f.corner) * 9.0) * uBeat * 0.6;
    col *= smoothstep(0.36, 0.03, f.d) * (0.6 + uGlow * 0.5);
    gl_FragColor = vec4(blackFloor(col), 1.0);
    #include <colorspace_fragment>
  }
`;

/** Stage vortex → hyperspace tunnel: rings and light streaks rushing at the viewer. */
const HYPERSPACE_FRAG = /* glsl */ `
  ${SAMPLE_GLSL}
  ${UNIFORMS_GLSL}
  ${NOISE_GLSL}
  varying vec2 vUv;

  void main() {
    vec2 p = (vUv - 0.5) * vec2(uAspect, 1.0);
    float r = length(p);
    float a = atan(p.y, p.x);
    float an = a / TAU + 0.5;
    float z = 0.3 / max(r, 0.015);
    float travel = uTravel;
    float symA = abs(fract(an * 2.0) * 2.0 - 1.0);
    float spec = sampleSpectrumSmooth(symA);

    // Tunnel walls: rings rushing forward, crossed by twisting lanes.
    float ringCoord = z - travel * 2.4;
    float rings = pow(0.5 + 0.5 * cos(ringCoord * TAU * 0.5), 9.0);
    float lanes = pow(0.5 + 0.5 * cos((an * 10.0 + z * 0.3 * (1.0 + uDistortion) - uTime * 0.06) * TAU), 5.0);
    float ringSpec = sampleSpectrumSmooth(fract(ringCoord * 0.11));
    float wall = (rings * (0.4 + ringSpec * 1.2) + lanes * 0.12 * (0.4 + uMid)) * smoothstep(0.06, 0.4, r);

    // Light streaks flying out of the core.
    float cell = an * 96.0;
    float id = floor(cell);
    float h = hash(vec2(id, 7.3));
    float sp = fract(h * 13.7 + travel * (0.35 + h * 0.55));
    float sr = 0.05 + sp * sp * 1.1;
    float len = 0.02 + 0.3 * sp * (0.35 + uAmplitude + uBeat * 0.7);
    float radial = smoothstep(sr - len, sr, r) * smoothstep(sr + 0.012, sr, r);
    float across = exp(-pow((fract(cell) - 0.5) * (9.0 + 10.0 * (1.0 - sp)), 2.0));
    float streak = radial * across * step(0.28, h) * (0.5 + spec);

    vec3 c1 = mix(uPrimary, uSecondary, 0.5 + 0.5 * sin(a * 2.0 + uTime * 0.3 + z * 0.12));
    vec3 col = c1 * wall * 0.5;
    col += mix(uAccent, uHighlight, 0.4) * rings * lanes * (0.6 + uTransient) * smoothstep(0.08, 0.3, r);
    col += mix(uHighlight, uAccent, 0.3 + 0.4 * h) * streak * 1.5;

    // Event horizon around the dark core, kicked by the bass.
    float horizon = 0.15 + uBass * 0.035 + uBeat * 0.025;
    col += mix(uAccent, uHighlight, 0.5) * exp(-pow((r - horizon) * 34.0, 2.0)) * (0.3 + uBeat * 1.0 + spec * 0.3);
    col += c1 * exp(-pow((r - (0.15 + uPulseAge * 1.1)) * 9.0, 2.0)) * uPulseStrength * exp(-uPulseAge * 2.0) * 0.8;

    // Darker core and dimmer middle ring: the title and controls sit on top of it.
    col *= mix(0.12, 1.0, smoothstep(0.1, 0.46, r)) * 0.72;
    col *= smoothstep(1.3, 0.5, r) * (0.7 + uAmplitude * 0.6 + uBeat * 0.3) * (0.65 + uGlow * 0.5);
    gl_FragColor = vec4(blackFloor(col), 1.0);
    #include <colorspace_fragment>
  }
`;

const PARTICLES_VERT = /* glsl */ `
  ${SAMPLE_GLSL}
  ${UNIFORMS_GLSL}
  attribute float aEdgeT;
  attribute float aLane;
  attribute float aTrail;
  attribute float aSeed;
  uniform float uEdgeX;
  uniform float uEdgeY;
  uniform float uPixelRatio;

  varying float vEnergy;
  varying float vT;
  varying float vFade;
  varying float vSeed;

  void main() {
    // Two counter-rotating streams; each head drags a short trail of fading points.
    float dir = aSeed > 0.5 ? 1.0 : -1.0;
    float speed = 0.028 + aLane * 0.026;
    float travel = uTime * speed + uTravel * (0.02 + aLane * 0.018);
    float perim = fract(aEdgeT + dir * (travel - aTrail * (0.009 + uAmplitude * 0.016)));
    vT = perim;

    float seg = perim * 4.0;
    float u = fract(seg);
    float band = sampleSpectrumSmooth(abs(u * 2.0 - 1.0));
    vEnergy = band;

    float burst = uPulseStrength * exp(-uPulseAge * 2.6) * (0.12 + aSeed * 0.42) * (1.0 - aTrail * 0.6);
    float inset = 0.03 + aLane * 0.12 + band * (0.12 + uDistortion * 0.14) + burst
      + sin(uTime * 0.9 + aSeed * 30.0) * 0.012;
    vec2 pos2;
    if (seg < 1.0) pos2 = vec2(mix(-uEdgeX, uEdgeX, u), uEdgeY - inset);
    else if (seg < 2.0) pos2 = vec2(uEdgeX - inset, mix(uEdgeY, -uEdgeY, u));
    else if (seg < 3.0) pos2 = vec2(mix(uEdgeX, -uEdgeX, u), -uEdgeY + inset);
    else pos2 = vec2(-uEdgeX + inset, mix(-uEdgeY, uEdgeY, u));

    float z = (aLane - 0.5) * 0.6 + sin(uTime * 1.3 + aSeed * 40.0) * 0.12;
    vec4 mv = modelViewMatrix * vec4(pos2, z, 1.0);
    gl_Position = projectionMatrix * mv;
    float twinkle = 0.72 + 0.28 * sin(uTime * (5.0 + aSeed * 9.0) + aSeed * 50.0);
    float size = (9.0 + band * 22.0 + uBeat * 10.0) * twinkle * (1.0 - aTrail * 0.6);
    gl_PointSize = size * uPixelRatio / max(1.0, -mv.z * 0.42);
    vFade = 1.0 - aTrail;
    vSeed = aSeed;
  }
`;

const PARTICLES_FRAG = /* glsl */ `
  ${UNIFORMS_GLSL}
  varying float vEnergy;
  varying float vT;
  varying float vFade;
  varying float vSeed;

  void main() {
    float d = length(gl_PointCoord - vec2(0.5));
    if (d > 0.5) discard;
    float core = exp(-d * d * 26.0);
    float hot = exp(-d * d * 120.0);
    vec3 col = mix(uPrimary, uSecondary, 0.5 + 0.5 * sin(vT * TAU * 2.0 + vSeed * 3.0));
    col = mix(col, uAccent, clamp(vEnergy, 0.0, 1.0));
    float k = (0.7 + vEnergy * 1.0) * (0.6 + uGlow * 0.6) * vFade * vFade;
    gl_FragColor = vec4((col * core + uHighlight * hot * 0.9) * k, 1.0);
    #include <colorspace_fragment>
  }
`;

const BARS_VERT = /* glsl */ `
  attribute float aEnergy;
  attribute float aSym;
  varying float vH;
  varying float vE;
  varying float vSym;
  varying vec3 vN;

  void main() {
    vH = position.y;
    vE = aEnergy;
    vSym = aSym;
    vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
    gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;

const BARS_FRAG = /* glsl */ `
  ${UNIFORMS_GLSL}
  varying float vH;
  varying float vE;
  varying float vSym;
  varying vec3 vN;

  void main() {
    vec3 base = mix(uPrimary, uSecondary, vSym);
    vec3 tip = mix(uAccent, uHighlight, clamp(vE * 0.35, 0.0, 1.0));
    float h = pow(clamp(vH, 0.0, 1.0), 1.4);
    vec3 col = mix(base * 0.16, tip * 1.15, h) * (0.5 + vE * 0.95) * (0.7 + uGlow * 0.4);
    col *= 0.62 + 0.38 * abs(vN.z);
    gl_FragColor = vec4(col, 1.0);
    #include <colorspace_fragment>
  }
`;

type Side = 'top' | 'bottom' | 'left' | 'right';

interface EdgeBars {
  bars: THREE.InstancedMesh;
  caps: THREE.InstancedMesh;
  capMat: THREE.MeshBasicMaterial;
  side: Side[];
  t: Float32Array;
  sym: Float32Array;
  len: Float32Array;
  peak: Float32Array;
  energy: THREE.InstancedBufferAttribute;
}

const PARTICLE_TRAIL = 5;
const BEAT_ON = 0.5;
const MIN_PULSE_GAP = 0.18;

/**
 * Three.js engine for the fullscreen player's own visualizers: three 4-edge frames
 * (`edge_plasma` aurora + comets, `edge_spectrum` neon bars with peak caps, `edge_particles`
 * trailing sparks) and the full-bleed `stage_vortex` hyperspace tunnel.
 */
export class FullscreenVisualizerEngine {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private mode: FullscreenVisualizerMode;
  private config: LightingStudioConfig;
  private audioData: AudioReactiveData = createAudioReactiveState();
  private latestFrame: AudioSpectrumFrame | undefined;
  private isPlaying = false;
  private paused = false;
  private rafId: number | null = null;
  private lastRenderTime = 0;
  private elapsedTime = 0;
  private travel = 0;
  private pulseAge = 10;
  private pulseStrength = 0;
  private prevBeat = 0;
  private pixelRatio = 1;
  private pixelBudget = 0;
  private cssWidth = 0;
  private cssHeight = 0;

  private colors = {
    primary: new THREE.Color('#38BDF8'),
    secondary: new THREE.Color('#14B8A6'),
    accent: new THREE.Color('#60A5FA'),
    highlight: new THREE.Color('#F8FAFC'),
  };
  private targetColors = {
    primary: new THREE.Color('#38BDF8'),
    secondary: new THREE.Color('#14B8A6'),
    accent: new THREE.Color('#60A5FA'),
    highlight: new THREE.Color('#F8FAFC'),
  };

  private group = new THREE.Group();
  /** All shader materials of the current mode; they share the audio/colour uniforms. */
  private materials: THREE.ShaderMaterial[] = [];
  private particleMat: THREE.ShaderMaterial | null = null;
  private edgeBars: EdgeBars | null = null;
  private disposables: Array<{ dispose: () => void }> = [];
  private canvas: HTMLCanvasElement;
  private onContextLost: (e: Event) => void;
  private disposed = false;
  private scratchMatrix = new THREE.Matrix4();
  private scratchQuat = new THREE.Quaternion();
  private scratchPos = new THREE.Vector3();
  private scratchScale = new THREE.Vector3();
  private zAxis = new THREE.Vector3(0, 0, 1);

  constructor(
    canvas: HTMLCanvasElement,
    mode: FullscreenVisualizerMode,
    config: LightingStudioConfig,
    onContextLost?: () => void
  ) {
    this.canvas = canvas;
    this.mode = mode;
    this.config = config;
    this.syncTargetPalette(config);
    this.colors.primary.copy(this.targetColors.primary);
    this.colors.secondary.copy(this.targetColors.secondary);
    this.colors.accent.copy(this.targetColors.accent);
    this.colors.highlight.copy(this.targetColors.highlight);

    const profile = QUALITY_PROFILES[config.quality];
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, profile.maxPixelRatio);

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      antialias: config.quality === 'high' || config.quality === 'ultra',
      powerPreference: 'low-power',
      premultipliedAlpha: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(this.pixelRatio);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 30);
    this.camera.position.set(0, 0, 4.4);
    this.scene.add(this.group);

    this.onContextLost = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
      if (!this.disposed) onContextLost?.();
    };
    canvas.addEventListener('webglcontextlost', this.onContextLost);
    this.rebuild();
  }

  private syncTargetPalette(cfg: LightingStudioConfig) {
    this.targetColors.primary.set(cfg.primary_color || '#38BDF8');
    this.targetColors.secondary.set(cfg.secondary_color || '#14B8A6');
    this.targetColors.accent.set(cfg.accent_color || '#60A5FA');
    this.targetColors.highlight.set('#F8FAFC');
  }

  private frustumHalfExtents() {
    const halfH = Math.tan(THREE.MathUtils.degToRad(this.camera.fov * 0.5)) * this.camera.position.z;
    const halfW = halfH * Math.max(0.5, this.camera.aspect);
    return { halfW, halfH };
  }

  private clearScene() {
    while (this.group.children.length > 0) {
      this.group.remove(this.group.children[0]);
    }
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.materials = [];
    this.particleMat = null;
    this.edgeBars = null;
  }

  private makeSharedUniforms() {
    return {
      uSpectrum: { value: this.audioData.frequencySpectrum },
      uTime: { value: this.elapsedTime },
      uTravel: { value: this.travel },
      uAspect: { value: Math.max(0.5, this.camera.aspect) },
      uSubBass: { value: 0 },
      uBass: { value: 0 },
      uMid: { value: 0 },
      uTreble: { value: 0 },
      uAmplitude: { value: 0 },
      uBeat: { value: 0 },
      uTransient: { value: 0 },
      uGlow: { value: this.config.glow_intensity },
      uDistortion: { value: this.config.distortion },
      uPulseAge: { value: this.pulseAge },
      uPulseStrength: { value: this.pulseStrength },
      uPrimary: { value: this.colors.primary.clone() },
      uSecondary: { value: this.colors.secondary.clone() },
      uAccent: { value: this.colors.accent.clone() },
      uHighlight: { value: this.colors.highlight.clone() },
    };
  }

  /** Full-screen opaque quad (see the output model at the top of the file). */
  private addQuad(fragmentShader: string) {
    const geo = new THREE.PlaneGeometry(2, 2);
    const mat = new THREE.ShaderMaterial({
      depthWrite: false,
      depthTest: false,
      uniforms: this.makeSharedUniforms(),
      vertexShader: FULLSCREEN_QUAD_VERT,
      fragmentShader,
    });
    const quad = new THREE.Mesh(geo, mat);
    quad.frustumCulled = false;
    quad.renderOrder = -1;
    this.group.add(quad);
    this.materials.push(mat);
    this.disposables.push(geo, mat);
  }

  private rebuild() {
    this.clearScene();

    if (this.mode === 'edge_plasma') {
      this.addQuad(AURORA_FRAG);
      return;
    }
    if (this.mode === 'stage_vortex') {
      this.addQuad(HYPERSPACE_FRAG);
      return;
    }
    if (this.mode === 'edge_particles') {
      this.addQuad(EDGE_GLOW_FRAG);
      this.buildParticles();
      return;
    }
    if (this.mode === 'edge_spectrum') {
      this.addQuad(EDGE_GLOW_FRAG);
      this.buildBars();
    }
  }

  private buildParticles() {
    const { halfW, halfH } = this.frustumHalfExtents();
    const profile = QUALITY_PROFILES[this.config.quality];
    const heads = Math.max(320, Math.round(profile.particleCount * 1.3));
    const count = heads * PARTICLE_TRAIL;
    const positions = new Float32Array(count * 3);
    const edgeT = new Float32Array(count);
    const lane = new Float32Array(count);
    const trail = new Float32Array(count);
    const seed = new Float32Array(count);
    for (let h = 0; h < heads; h++) {
      const t = Math.random();
      const l = Math.random();
      const s = Math.random();
      for (let k = 0; k < PARTICLE_TRAIL; k++) {
        const i = h * PARTICLE_TRAIL + k;
        edgeT[i] = t;
        lane[i] = l;
        seed[i] = s;
        trail[i] = k / PARTICLE_TRAIL;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('aEdgeT', new THREE.BufferAttribute(edgeT, 1));
    geo.setAttribute('aLane', new THREE.BufferAttribute(lane, 1));
    geo.setAttribute('aTrail', new THREE.BufferAttribute(trail, 1));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      uniforms: {
        ...this.makeSharedUniforms(),
        uEdgeX: { value: halfW * 0.985 },
        uEdgeY: { value: halfH * 0.985 },
        uPixelRatio: { value: this.pixelRatio },
      },
      vertexShader: PARTICLES_VERT,
      fragmentShader: PARTICLES_FRAG,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    this.group.add(pts);
    this.materials.push(mat);
    this.particleMat = mat;
    this.disposables.push(geo, mat);
  }

  private buildBars() {
    const perSide: Array<[Side, number]> = [
      ['top', 48],
      ['bottom', 48],
      ['left', 26],
      ['right', 26],
    ];
    const total = perSide.reduce((n, [, c]) => n + c, 0);

    // Unit box growing from its base (y 0..1) so scale.y is the bar length from the edge.
    const geo = new THREE.BoxGeometry(1, 1, 1);
    geo.translate(0, 0.5, 0);
    const energy = new THREE.InstancedBufferAttribute(new Float32Array(total), 1);
    energy.setUsage(THREE.DynamicDrawUsage);
    const symAttr = new Float32Array(total);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.makeSharedUniforms(),
      vertexShader: BARS_VERT,
      fragmentShader: BARS_FRAG,
    });
    const bars = new THREE.InstancedMesh(geo, mat, total);
    bars.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    bars.frustumCulled = false;

    const capGeo = new THREE.BoxGeometry(1, 1, 1);
    const capMat = new THREE.MeshBasicMaterial({ color: this.colors.highlight.clone() });
    const caps = new THREE.InstancedMesh(capGeo, capMat, total);
    caps.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    caps.frustumCulled = false;

    const side: Side[] = [];
    const t = new Float32Array(total);
    let i = 0;
    for (const [s, count] of perSide) {
      for (let k = 0; k < count; k++, i++) {
        const tt = count <= 1 ? 0.5 : k / (count - 1);
        side.push(s);
        t[i] = tt;
        symAttr[i] = Math.abs(tt * 2 - 1);
      }
    }
    geo.setAttribute('aEnergy', energy);
    geo.setAttribute('aSym', new THREE.InstancedBufferAttribute(symAttr, 1));

    this.group.add(bars, caps);
    this.materials.push(mat);
    this.disposables.push(geo, mat, capGeo, capMat);
    this.edgeBars = {
      bars,
      caps,
      capMat,
      side,
      t,
      sym: symAttr,
      len: new Float32Array(total).fill(0.02),
      peak: new Float32Array(total).fill(0.02),
      energy,
    };
    this.layoutBars();
  }

  /** Writes the bar and peak-cap instance matrices from the current lengths. */
  private layoutBars() {
    const eb = this.edgeBars;
    if (!eb) return;
    const { halfW, halfH } = this.frustumHalfExtents();
    const thickness = Math.max(0.04, halfH * 0.03);
    const padX = halfW * 0.95;
    const padY = halfH * 0.93;
    const capH = thickness * 0.45;
    const m = this.scratchMatrix;
    const q = this.scratchQuat;
    const pos = this.scratchPos;
    const scale = this.scratchScale;

    for (let i = 0; i < eb.side.length; i++) {
      const s = eb.side[i];
      const along = eb.t[i] * 2 - 1;
      let angle = 0;
      let ix = 0;
      let iy = 0;
      if (s === 'top') {
        pos.set(along * padX, halfH, 0);
        angle = Math.PI;
        iy = -1;
      } else if (s === 'bottom') {
        pos.set(along * padX, -halfH, 0);
        iy = 1;
      } else if (s === 'left') {
        pos.set(-halfW, along * padY, 0);
        angle = -Math.PI / 2;
        ix = 1;
      } else {
        pos.set(halfW, along * padY, 0);
        angle = Math.PI / 2;
        ix = -1;
      }
      q.setFromAxisAngle(this.zAxis, angle);
      scale.set(thickness, eb.len[i], thickness);
      m.compose(pos, q, scale);
      eb.bars.setMatrixAt(i, m);

      const peak = eb.peak[i] + capH * 1.6;
      pos.x += ix * peak;
      pos.y += iy * peak;
      scale.set(thickness * 1.15, capH, thickness * 1.15);
      m.compose(pos, q, scale);
      eb.caps.setMatrixAt(i, m);
    }
    eb.bars.instanceMatrix.needsUpdate = true;
    eb.caps.instanceMatrix.needsUpdate = true;
  }

  private stepBars(dt: number) {
    const eb = this.edgeBars;
    if (!eb) return;
    const a = this.audioData;
    const { halfH } = this.frustumHalfExtents();
    const maxReach = halfH * 0.46;
    const minReach = halfH * 0.02;
    const gain = 0.5 + this.config.distortion * 0.6;
    const energies = eb.energy.array as Float32Array;
    const spec = a.frequencySpectrum;
    for (let i = 0; i < eb.side.length; i++) {
      const x = eb.sym[i] * 23;
      const i0 = Math.floor(x);
      const i1 = Math.min(23, i0 + 1);
      const f = x - i0;
      const e = (spec[i0] ?? 0) * (1 - f) + (spec[i1] ?? 0) * f;
      const vertical = eb.side[i] === 'left' || eb.side[i] === 'right';
      const kick = vertical ? a.bass * 0.22 : a.beat * 0.18;
      const target = Math.min(maxReach, minReach + (e * 0.9 + kick) * gain * maxReach);
      const rate = target > eb.len[i] ? 22 : 9;
      eb.len[i] += (target - eb.len[i]) * Math.min(1, dt * rate);
      eb.peak[i] = Math.max(eb.len[i], eb.peak[i] - dt * maxReach * 0.42);
      energies[i] = Math.min(1.2, e + kick);
    }
    eb.energy.needsUpdate = true;
    eb.capMat.color.copy(this.colors.highlight).lerp(this.colors.accent, 0.35 + a.beat * 0.4);
    this.layoutBars();
  }

  public setPixelBudget(pixels: number) {
    this.pixelBudget = Math.max(0, pixels);
    this.applyPixelRatio();
  }

  private applyPixelRatio() {
    const profile = QUALITY_PROFILES[this.config.quality];
    let ratio = Math.min(window.devicePixelRatio || 1, profile.maxPixelRatio);
    const area = this.cssWidth * this.cssHeight;
    if (this.pixelBudget > 0 && area > 0) {
      ratio = Math.min(ratio, Math.sqrt(this.pixelBudget / area));
    }
    ratio = Math.max(0.5, ratio);
    if (Math.abs(ratio - this.pixelRatio) < 1e-3 && this.renderer.getPixelRatio() === ratio) return;
    this.pixelRatio = ratio;
    this.renderer.setPixelRatio(ratio);
    if (this.cssWidth > 0 && this.cssHeight > 0) {
      this.renderer.setSize(this.cssWidth, this.cssHeight, false);
    }
    if (this.particleMat) this.particleMat.uniforms.uPixelRatio.value = ratio;
  }

  public resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.cssWidth = width;
    this.cssHeight = height;
    this.applyPixelRatio();
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();

    for (const mat of this.materials) mat.uniforms.uAspect.value = this.camera.aspect;
    if (this.particleMat) {
      const { halfW, halfH } = this.frustumHalfExtents();
      this.particleMat.uniforms.uEdgeX.value = halfW * 0.985;
      this.particleMat.uniforms.uEdgeY.value = halfH * 0.985;
    }
    this.layoutBars();
  }

  public update(mode: FullscreenVisualizerMode, config: LightingStudioConfig) {
    const needsRebuild = mode !== this.mode || config.quality !== this.config.quality;
    this.mode = mode;
    this.config = config;
    this.syncTargetPalette(config);
    this.applyPixelRatio();
    if (needsRebuild) {
      this.rebuild();
    } else {
      for (const mat of this.materials) {
        mat.uniforms.uGlow.value = config.glow_intensity;
        mat.uniforms.uDistortion.value = config.distortion;
      }
    }
    if (this.cssWidth > 0 && this.cssHeight > 0) {
      this.renderer.render(this.scene, this.camera);
    }
  }

  public setAudioFrame(frame: AudioSpectrumFrame | undefined, isPlaying: boolean) {
    this.latestFrame = frame;
    this.isPlaying = isPlaying;
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.stopLoop();
    else if (this.rafId === null) this.startLoop();
  }

  public startLoop() {
    if (this.rafId !== null || this.paused) return;
    this.lastRenderTime = performance.now();

    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (this.paused || document.hidden) return;

      const targetFps = Math.max(15, Math.min(120, this.config.fps_limit || 60));
      const idle = !this.isPlaying && this.audioData.rms < 0.008;
      const minInterval = 1000 / (idle ? Math.min(targetFps, 24) : targetFps);
      const dtMs = now - this.lastRenderTime;
      if (dtMs < minInterval * 0.9) return;

      this.lastRenderTime = now;
      const dt = Math.min(0.05, dtMs / 1000);
      this.elapsedTime += dt;

      stepAudioReactiveState(this.audioData, this.latestFrame, this.isPlaying, this.config, dt);
      const a = this.audioData;
      // Travel speeds up with loudness and jumps forward on kicks (tunnel, comets, sparks).
      this.travel += dt * (0.25 + a.rms * 0.9 + a.beat * 1.8);
      this.pulseAge += dt;
      if (a.beat > BEAT_ON && this.prevBeat <= BEAT_ON && this.pulseAge > MIN_PULSE_GAP) {
        this.pulseAge = 0;
        this.pulseStrength = Math.min(1, 0.45 + a.beat * 0.6);
      }
      this.prevBeat = a.beat;

      const lerpAlpha = Math.min(1, dt * 4.5);
      this.colors.primary.lerp(this.targetColors.primary, lerpAlpha);
      this.colors.secondary.lerp(this.targetColors.secondary, lerpAlpha);
      this.colors.accent.lerp(this.targetColors.accent, lerpAlpha);
      this.colors.highlight.lerp(this.targetColors.highlight, lerpAlpha);

      for (const mat of this.materials) {
        const u = mat.uniforms;
        u.uTime.value = this.elapsedTime;
        u.uTravel.value = this.travel;
        u.uSubBass.value = a.subBass;
        u.uBass.value = a.bass;
        u.uMid.value = a.midrange;
        u.uTreble.value = a.treble;
        u.uAmplitude.value = a.rms;
        u.uBeat.value = a.beat;
        u.uTransient.value = a.transient;
        u.uPulseAge.value = this.pulseAge;
        u.uPulseStrength.value = this.pulseStrength;
        u.uPrimary.value.copy(this.colors.primary);
        u.uSecondary.value.copy(this.colors.secondary);
        u.uAccent.value.copy(this.colors.accent);
        u.uHighlight.value.copy(this.colors.highlight);
      }
      this.stepBars(dt);

      this.renderer.render(this.scene, this.camera);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  public stopLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.stopLoop();
    this.clearScene();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
