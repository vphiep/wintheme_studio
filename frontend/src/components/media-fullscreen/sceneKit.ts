import * as THREE from 'three';
import type { MusicMotion } from './musicMotion';
import type { VizTuning } from './vizTuning';

/* What every scene of `fullscreenScenes.ts` is built from. */

export const HISTORY_BANDS = 48;
export const HISTORY_ROWS = 96;

/** Uniform objects shared by reference between every material of a scene. */
export type SharedUniforms = Record<string, THREE.IUniform>;

export interface VizScene {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  /** Bloom amount, and how much the light is lowered behind text (0..1). */
  bloom: number;
  quiet: number;
  /** Multisampling of thin lines; 0 for scenes without geometry edges. */
  samples: number;
  /** Render resolution relative to the screen (soft scenes need less). */
  resolution: number;
  depth: boolean;
  /** Rows of the spectrum history written per second: how finely past sounds are drawn. */
  rows: number;
  /** The history is what travels: it runs at the pace the user picked. */
  paced?: boolean;
  /** Per-frame work of scenes with a state of their own (the shaders of the others are enough). */
  update?: (music: MusicMotion, dt: number) => void;
  /** Takes over the user's settings that belong to this scene; the shaders stay as they are. */
  tune?: (tuning: VizTuning) => void;
  dispose: () => void;
}

export const COMMON = /* glsl */ `
  #define PI 3.14159265
  #define TAU 6.2831853
  uniform float uTime;
  uniform float uTravel;
  uniform float uAspect;
  // The music, from 'MusicMotion': everything is 0..1 and relative to the last seconds of the song.
  uniform float uBass;      // low bands with the kick on top
  uniform float uMid;
  uniform float uTreble;
  uniform float uLevel;     // loudness
  uniform float uDrive;     // verse (0) or chorus (1)
  uniform float uBeat;      // drum hits: kick, snare, hat
  uniform float uSnare;
  uniform float uHat;
  uniform float uMelody;    // height of the tune
  uniform vec2 uWaves[4];   // the last kicks: age in seconds, strength
  uniform float uMove;
  uniform vec3 uPal[4];
  uniform vec3 uFocus;      // cover centre (clip space) and its half height
  uniform vec3 uHole;       // the black hole's shadow: centre and radius
  uniform float uSpectrum[24];

  float spec(float t) {
    float x = clamp(t, 0.0, 1.0) * 23.0;
    int i = int(x);
    float f = fract(x);
    f = f * f * (3.0 - 2.0 * f);
    return mix(uSpectrum[i], uSpectrum[min(i + 1, 23)], f);
  }
  // The same without the steps between neighbouring bands, for shapes that must stay smooth.
  float specSoft(float t) {
    return 0.30 * spec(t) + 0.22 * (spec(t - 0.055) + spec(t + 0.055)) + 0.13 * (spec(t - 0.115) + spec(t + 0.115));
  }
  // Kicks as ridges running away from their source, at distance d from it.
  float waves(float d, float speed, float width, float life) {
    float s = 0.0;
    for (int i = 0; i < 4; i++) {
      float q = (d - uWaves[i].x * speed) / width;
      s += uWaves[i].y * exp(-q * q - uWaves[i].x / life);
    }
    return s;
  }
  // The cover's four colours as an endless loop.
  vec3 pal(float v) {
    v = fract(v) * 4.0;
    int i = int(v);
    float f = smoothstep(0.0, 1.0, fract(v));
    return mix(uPal[i], uPal[(i + 1) & 3], f);
  }
  float hash1(float n) { return fract(sin(n * 127.1) * 43758.5453); }
  float hash2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
  float noise(vec2 p) {
    vec2 i = floor(p), f = fract(p);
    vec2 u = f * f * f * (f * (f * 6.0 - 15.0) + 10.0);
    return mix(mix(hash2(i), hash2(i + vec2(1, 0)), u.x), mix(hash2(i + vec2(0, 1)), hash2(i + vec2(1, 1)), u.x), u.y);
  }
`;

export const HISTORY = /* glsl */ `
  uniform sampler2D uHistory;
  uniform float uHead;
  uniform float uScroll;   // how far the next row has come (0..1)
  // Loudness of band t (0..1), n rows ago.
  float past(float t, float n) {
    float row = mod(uHead - n, ${HISTORY_ROWS}.0);
    float x = (clamp(t, 0.0, 1.0) * ${HISTORY_BANDS - 1}.0 + 0.5) / ${HISTORY_BANDS}.0;
    return texture(uHistory, vec2(x, (row + 0.5) / ${HISTORY_ROWS}.0)).r;
  }
  float pastSoft(float t, float n) {
    return 0.30 * past(t, n) + 0.22 * (past(t - 0.055, n) + past(t + 0.055, n)) + 0.13 * (past(t - 0.115, n) + past(t + 0.115, n));
  }
`;

const SCREEN_VERT = /* glsl */ `
  varying vec2 vP;
  uniform float uAspect;
  void main() {
    vP = position.xy * vec2(uAspect, 1.0);
    gl_Position = vec4(position.xy, 1.0, 1.0);
  }
`;

export class Builder {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;
  private owned: Array<{ dispose: () => void }> = [];
  private shared: SharedUniforms;

  constructor(shared: SharedUniforms, fov: number) {
    this.shared = shared;
    this.camera = new THREE.PerspectiveCamera(fov, 16 / 9, 0.05, 80);
  }

  material(vertexShader: string, fragmentShader: string, extra: Partial<THREE.ShaderMaterialParameters> = {}) {
    const m = new THREE.ShaderMaterial({
      vertexShader,
      fragmentShader,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      ...extra,
      uniforms: { ...this.shared, ...extra.uniforms },
    });
    this.owned.push(m);
    return m;
  }

  add(object: THREE.Mesh | THREE.LineSegments | THREE.Points, order = 0) {
    object.frustumCulled = false;
    object.renderOrder = order;
    this.owned.push(object.geometry);
    this.scene.add(object);
  }

  own(resource: { dispose: () => void }) {
    this.owned.push(resource);
  }

  /** Full-screen layer behind the geometry. */
  backdrop(fragmentShader: string, uniforms: SharedUniforms = {}) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.add(new THREE.Mesh(geo, this.material(SCREEN_VERT, fragmentShader, { uniforms })), -1);
  }

  dispose = () => {
    this.owned.forEach((o) => o.dispose());
    this.scene.clear();
  };
}

/** `count` polylines of `segments` pieces: `position.x` = 0..1 along, `position.y` = line index. */
export function polylines(count: number, segments: number): THREE.BufferGeometry {
  const verts = segments + 1;
  const position = new Float32Array(count * verts * 3);
  const index = new Uint32Array(count * segments * 2);
  let v = 0;
  let n = 0;
  for (let line = 0; line < count; line++) {
    for (let i = 0; i < verts; i++) {
      position[v * 3] = i / segments;
      position[v * 3 + 1] = line;
      if (i < segments) {
        index[n++] = v;
        index[n++] = v + 1;
      }
      v++;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  return geo;
}

/** Flat closed bands: like `polylines`, with `position.z` = -1 / 1 for the two rims. */
export function bands(count: number, segments: number): THREE.BufferGeometry {
  const verts = (segments + 1) * 2;
  const position = new Float32Array(count * verts * 3);
  const index = new Uint32Array(count * segments * 6);
  let n = 0;
  for (let band = 0; band < count; band++) {
    for (let i = 0; i <= segments; i++) {
      const v = band * verts + i * 2;
      position.set([i / segments, band, -1, i / segments, band, 1], v * 3);
      if (i < segments) {
        index.set([v, v + 1, v + 2, v + 1, v + 3, v + 2], n);
        n += 6;
      }
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(position, 3));
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  return geo;
}

/** Repeatable random numbers: a scene looks the same every time it is built. */
export function random(seed: number) {
  let s = seed;
  return () => {
    s = (s * 16807) % 2147483647;
    return s / 2147483647;
  };
}

/** The last seconds of the spectrum as a texture, one row per step (loudest value of the step). */
export class SpectrumHistory {
  readonly texture: THREE.DataTexture;
  /** Newest complete row, and how far the next one has come (0..1). */
  head = 0;
  scroll = 0;
  private data = new Uint16Array(HISTORY_BANDS * HISTORY_ROWS);
  private peak = new Float32Array(24);

  constructor() {
    this.texture = new THREE.DataTexture(this.data, HISTORY_BANDS, HISTORY_ROWS, THREE.RedFormat, THREE.HalfFloatType);
    this.texture.minFilter = this.texture.magFilter = THREE.LinearFilter;
    this.texture.wrapT = THREE.RepeatWrapping;
    this.texture.needsUpdate = true;
  }

  step(bands: Float32Array, dt: number, rowsPerSecond: number) {
    for (let i = 0; i < 24; i++) this.peak[i] = Math.max(this.peak[i], bands[i]);
    this.scroll += dt * rowsPerSecond;
    if (this.scroll < 1) return;
    // More than one row when frames come slowly or the pace is high.
    for (; this.scroll >= 1; this.scroll -= 1) this.addRow();
    this.peak.fill(0);
    this.texture.needsUpdate = true;
  }

  private addRow() {
    // Counts up without wrapping for a long time: the shaders also use it as a row's identity.
    this.head = (this.head + 1) % (HISTORY_ROWS * 1000);
    const row = (this.head % HISTORY_ROWS) * HISTORY_BANDS;
    for (let i = 0; i < HISTORY_BANDS; i++) {
      const x = (i / (HISTORY_BANDS - 1)) * 23;
      const i0 = Math.floor(x);
      const f = x - i0;
      const s = f * f * (3 - 2 * f);
      const v = this.peak[i0] * (1 - s) + this.peak[Math.min(23, i0 + 1)] * s;
      this.data[row + i] = THREE.DataUtils.toHalfFloat(v);
    }
  }
}
