import * as THREE from 'three';
import { FramePacer } from '../../animations/framePacing';
import type { AnimationQuality, AudioSpectrumFrame, LightingStudioConfig } from '../../types/liquidGlass';
import { isAudible } from '../dynamic-island/visualizer/AudioReactiveEngine';
import { QUALITY_PROFILES } from '../dynamic-island/visualizer/visualizer-presets';
import type { ArtworkPalette } from './artworkPalette';
import { buildScene, type SceneMode } from './fullscreenScenes';
import type { SilkStyle } from './fullscreenVisualizerPresets';
import { MusicMotion, WAVES } from './musicMotion';
import { ResolutionGovernor } from './resolutionGovernor';
import { SpectrumHistory, type SharedUniforms, type VizScene } from './sceneKit';
import { NEUTRAL_TUNING, type VizTuning } from './vizTuning';

/** Where the player is on screen, in clip space (-1..1, y up). */
export interface PlayerLayout {
  /** Cover centre and half height: planets, tunnels and halos are centred on it. */
  focus: [number, number, number];
  /** Where the black hole of the `hole` scene opens: centre and radius of its shadow. */
  hole: [number, number, number];
  /** Text and controls (centre x, centre y, half width, half height): light is lowered there. */
  quiet: Array<[number, number, number, number]>;
  /** The song's title and artist, same units. */
  title: [number, number, number, number] | null;
  /** The whole view is text (lyrics): lower the light there even more. */
  reading: boolean;
}

export const DEFAULT_LAYOUT: PlayerLayout = { focus: [0, 0.05, 0.42], hole: [0, 0.2, 0.4], quiet: [], title: null, reading: false };

const DETAIL: Record<AnimationQuality, number> = { low: 0.5, balanced: 0.75, high: 1, ultra: 1.35 };
const BLOOM_LEVELS = 5;
/** A new cover is decoded, enlarged and faded in for about this long: late frames are expected. */
const COVER_CHANGE_MS = 2500;

const PASS_VERT = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = position.xy * 0.5 + 0.5;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

/** Dual-filter blur (down, then up): wide, smooth bloom for a fraction of a Gaussian's cost. */
const DOWN_FRAG = /* glsl */ `
  uniform sampler2D uTex; uniform vec2 uTexel;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(uTex, vUv).rgb * 4.0;
    c += texture2D(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
    c += texture2D(uTex, vUv + uTexel * vec2(1.0, -1.0)).rgb;
    c += texture2D(uTex, vUv + uTexel * vec2(-1.0, 1.0)).rgb;
    c += texture2D(uTex, vUv + uTexel * vec2(1.0, 1.0)).rgb;
    // The cap keeps a single overlap of many lines from flickering through the whole glow.
    gl_FragColor = vec4(min(c / 8.0, vec3(6.0)), 1.0);
  }
`;
const UP_FRAG = /* glsl */ `
  uniform sampler2D uTex; uniform vec2 uTexel; uniform float uGain;
  varying vec2 vUv;
  void main() {
    vec3 c = texture2D(uTex, vUv + uTexel * vec2(-2.0, 0.0)).rgb + texture2D(uTex, vUv + uTexel * vec2(2.0, 0.0)).rgb;
    c += texture2D(uTex, vUv + uTexel * vec2(0.0, -2.0)).rgb + texture2D(uTex, vUv + uTexel * vec2(0.0, 2.0)).rgb;
    c += 2.0 * texture2D(uTex, vUv + uTexel * vec2(-1.0, 1.0)).rgb + 2.0 * texture2D(uTex, vUv + uTexel * vec2(1.0, 1.0)).rgb;
    c += 2.0 * texture2D(uTex, vUv + uTexel * vec2(-1.0, -1.0)).rgb + 2.0 * texture2D(uTex, vUv + uTexel * vec2(1.0, -1.0)).rgb;
    gl_FragColor = vec4(c / 12.0 * uGain, 1.0);
  }
`;
const FINAL_FRAG = /* glsl */ `
  uniform sampler2D uTex; uniform sampler2D uBloomTex;
  uniform float uBloom; uniform float uQuiet; uniform float uAspect; uniform float uTime;
  uniform vec4 uRects[3];
  varying vec2 vUv;

  float outside(vec2 p, vec4 r) {
    vec2 q = (abs(p - r.xy) - r.zw) * vec2(uAspect, 1.0);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
    return smoothstep(-0.10, 0.22, d);
  }

  void main() {
    vec3 c = texture2D(uTex, vUv).rgb + texture2D(uBloomTex, vUv).rgb * uBloom;
    vec2 p = vUv * 2.0 - 1.0;
    c *= mix(1.0 - uQuiet, 1.0, outside(p, uRects[0]) * outside(p, uRects[1]));
    // Behind the song's title once more: nothing in the picture may outshine it.
    c *= mix(1.0 - 0.9 * uQuiet, 1.0, outside(p, uRects[2]));
    // Soft shoulder: bright cores turn towards white instead of clipping to a flat colour.
    c = 1.0 - exp(-c * 1.35);
    c = mix(c * 12.92, 1.055 * pow(max(c, vec3(0.0031308)), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
    // Dither: long faint glows band badly in 8 bits.
    float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy + fract(uTime) * 61.0, vec2(0.06711056, 0.00583715))));
    gl_FragColor = vec4(c + (n - 0.5) / 255.0, 1.0);
  }
`;

const NO_RECT: [number, number, number, number] = [9, 9, 0, 0];

/**
 * Renders one scene of `fullscreenScenes.ts` in HDR, adds bloom and shapes the light around the
 * player. The canvas is opaque: black means "no light" in its `screen`-blended layer.
 */
export class FullscreenVisualizerEngine {
  private renderer: THREE.WebGLRenderer;
  private canvas: HTMLCanvasElement;
  private mode: SceneMode;
  private silk: SilkStyle;
  private config: LightingStudioConfig;
  private tuning: VizTuning;
  private viz: VizScene;
  private music = new MusicMotion();
  private history = new SpectrumHistory();
  private lastHeard = 0;
  private paused = false;
  private disposed = false;
  private pacer = new FramePacer();
  private lastRender = 0;
  private time = 0;
  private hasColors = false;
  private targetPalette = Array.from({ length: 4 }, () => new THREE.Color('#7dd3fc'));
  private layout: PlayerLayout = DEFAULT_LAYOUT;

  private width = 0;
  private height = 0;
  private pixelBudget = 0;
  private governor = new ResolutionGovernor();

  private uniforms: SharedUniforms;
  private rects = [0, 1, 2].map(() => new THREE.Vector4(...NO_RECT));
  private target: THREE.WebGLRenderTarget | null = null;
  private bloomTargets: THREE.WebGLRenderTarget[] = [];
  private passScene = new THREE.Scene();
  private passCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private passMesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private down: THREE.ShaderMaterial;
  private up: THREE.ShaderMaterial;
  private final: THREE.ShaderMaterial;
  private onContextLost: (e: Event) => void;

  constructor(
    canvas: HTMLCanvasElement,
    mode: SceneMode,
    silk: SilkStyle,
    config: LightingStudioConfig,
    onContextLost?: () => void,
    tuning: VizTuning = NEUTRAL_TUNING
  ) {
    this.canvas = canvas;
    this.mode = mode;
    this.silk = silk;
    this.config = config;
    this.tuning = tuning;
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.autoClear = false;
    this.renderer.setClearColor(0x000000, 1);
    this.renderer.setPixelRatio(1);

    this.uniforms = {
      uTime: { value: 0 },
      uTravel: { value: 0 },
      uAspect: { value: 16 / 9 },
      uBass: { value: 0 },
      uMid: { value: 0 },
      uTreble: { value: 0 },
      uLevel: { value: 0 },
      uDrive: { value: 0 },
      uBeat: { value: 0 },
      uSnare: { value: 0 },
      uHat: { value: 0 },
      uMelody: { value: 0.5 },
      uWaves: { value: Array.from({ length: WAVES }, () => new THREE.Vector2(60, 0)) },
      uMove: { value: 1 },
      uPal: { value: this.targetPalette.map((c) => c.clone()) },
      uFocus: { value: new THREE.Vector3(...DEFAULT_LAYOUT.focus) },
      uHole: { value: new THREE.Vector3(...DEFAULT_LAYOUT.hole) },
      uSpectrum: { value: this.music.bands },
      uHistory: { value: this.history.texture },
      uHead: { value: 0 },
      uScroll: { value: 0 },
      uPixels: { value: 1080 },
    };

    const pass = (fragmentShader: string, uniforms: Record<string, THREE.IUniform>, blending: THREE.Blending = THREE.NoBlending) =>
      new THREE.ShaderMaterial({ vertexShader: PASS_VERT, fragmentShader, uniforms, blending, depthTest: false, depthWrite: false });
    this.down = pass(DOWN_FRAG, { uTex: { value: null }, uTexel: { value: new THREE.Vector2() } });
    this.up = pass(
      UP_FRAG,
      { uTex: { value: null }, uTexel: { value: new THREE.Vector2() }, uGain: { value: 1 } },
      THREE.AdditiveBlending
    );
    this.final = pass(FINAL_FRAG, {
      uTex: { value: null },
      uBloomTex: { value: null },
      uBloom: { value: 1 },
      uQuiet: { value: 0 },
      uAspect: this.uniforms.uAspect,
      uTime: this.uniforms.uTime,
      uRects: { value: this.rects },
    });
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.passMesh = new THREE.Mesh(triangle, this.final);
    this.passMesh.frustumCulled = false;
    this.passScene.add(this.passMesh);

    this.viz = this.build();
    this.onContextLost = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
      if (!this.disposed) onContextLost?.();
    };
    canvas.addEventListener('webglcontextlost', this.onContextLost);
  }

  public setPixelBudget(pixels: number) {
    this.pixelBudget = Math.max(0, pixels);
    this.fit();
  }

  public resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.width = width;
    this.height = height;
    this.fit();
  }

  /** (Re)creates the render targets for the current size, scene and resolution step. */
  private fit() {
    if (this.width <= 0 || this.height <= 0) return;
    let ratio = Math.min(window.devicePixelRatio || 1, QUALITY_PROFILES[this.config.quality].maxPixelRatio);
    if (this.pixelBudget > 0) ratio = Math.min(ratio, Math.sqrt(this.pixelBudget / (this.width * this.height)));
    ratio *= this.viz.resolution * this.governor.scale;
    const w = Math.max(16, Math.round(this.width * ratio));
    const h = Math.max(16, Math.round(this.height * ratio));

    this.uniforms.uAspect.value = this.width / this.height;
    this.uniforms.uPixels.value = h;
    this.viz.camera.aspect = this.width / this.height;
    this.viz.camera.updateProjectionMatrix();
    const { target, viz } = this;
    if (target && target.width === w && target.height === h && target.samples === viz.samples && target.depthBuffer === viz.depth) {
      return;
    }

    this.freeTargets();
    this.renderer.setSize(w, h, false);
    const make = (tw: number, th: number, extra: THREE.RenderTargetOptions = {}) =>
      new THREE.WebGLRenderTarget(tw, th, {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        ...extra,
      });
    this.target = make(w, h, { samples: viz.samples, depthBuffer: viz.depth });
    for (let i = 1; i <= BLOOM_LEVELS; i++) {
      this.bloomTargets.push(make(Math.max(4, Math.round(w / 2 ** i)), Math.max(4, Math.round(h / 2 ** i))));
    }
  }

  private freeTargets() {
    this.target?.dispose();
    this.target = null;
    this.bloomTargets.forEach((t) => t.dispose());
    this.bloomTargets = [];
  }

  private build(): VizScene {
    const viz = buildScene(this.mode, this.silk, this.uniforms, DETAIL[this.config.quality], this.tuning.ribbons);
    this.music.tune(this.tuning);
    viz.tune?.(this.tuning);
    // A scene with a state of its own needs one before its first picture.
    viz.update?.(this.music, 0);
    return viz;
  }

  public update(mode: SceneMode, silk: SilkStyle, config: LightingStudioConfig, tuning: VizTuning = this.tuning) {
    const rebuild =
      mode !== this.mode || (mode === 'satin' && silk !== this.silk) || config.quality !== this.config.quality ||
      ((mode === 'satin' || mode === 'silk') && tuning.ribbons !== this.tuning.ribbons);
    this.mode = mode;
    this.silk = silk;
    this.config = config;
    this.tuning = tuning;
    if (!rebuild) {
      this.music.tune(tuning);
      this.viz.tune?.(tuning);
      // A still screen shows what was changed.
      if (!this.pacer.pending) {
        this.step(0);
        this.render();
      }
      return;
    }
    this.viz.dispose();
    this.viz = this.build();
    this.governor.reset();
    this.fit();
    // A paused screen still shows the new scene.
    if (!this.pacer.pending) this.render();
  }

  /** The cover's colours (linear light inside the shaders); changes fade in while running. */
  public setPalette(palette: ArtworkPalette) {
    palette.forEach((c, i) => this.targetPalette[i].setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace));
    this.governor.excuse(COVER_CHANGE_MS);
    if (this.hasColors && this.pacer.pending) return;
    this.hasColors = true;
    (this.uniforms.uPal.value as THREE.Color[]).forEach((c, i) => c.copy(this.targetPalette[i]));
    // A paused screen still takes the colours of the new song.
    if (!this.pacer.pending) this.render();
  }

  public setLayout(layout: PlayerLayout) {
    this.layout = layout;
  }

  /** `at`: when the frame was captured. */
  public setAudioFrame(frame: AudioSpectrumFrame | undefined, isPlaying: boolean, at = performance.now()) {
    const dt = Math.max(0, Math.min(0.1, (at - this.lastHeard) / 1000));
    this.lastHeard = at;
    this.music.setSensitivity(this.config.audio_sensitivity ?? 1);
    this.music.hear(frame, isAudible(frame, isPlaying, this.config), dt);
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) this.stopLoop();
    else this.startLoop();
  }

  public startLoop() {
    if (this.pacer.pending || this.paused || this.disposed) return;
    this.lastRender = performance.now();
    this.pacer.request(this.tick);
  }

  public stopLoop() {
    this.pacer.cancel();
  }

  private tick = (now: number) => {
    const frame = 1000 / Math.max(15, Math.min(240, this.config.fps_limit || 60));
    const gap = Math.max(0, now - this.lastRender);
    this.pacer.requestTick(this.tick, now, frame);
    this.lastRender = now;
    if (this.governor.watch(gap, frame)) this.fit();
    this.step(Math.min(0.05, gap / 1000));
    this.render();
  };

  private step(dt: number) {
    const { music, uniforms: u } = this;
    music.step(dt);
    this.time += dt;
    this.history.step(music.bands, dt, this.viz.rows * (this.viz.paced ? this.tuning.speed : 1));

    u.uTime.value = this.time;
    u.uTravel.value = music.travel;
    u.uBass.value = Math.min(1, music.low * 0.55 + music.kick * 0.6);
    u.uMid.value = music.mid;
    u.uTreble.value = music.high;
    u.uLevel.value = music.level;
    u.uDrive.value = music.drive;
    u.uBeat.value = music.kick;
    u.uSnare.value = music.snare;
    u.uHat.value = music.hat;
    u.uMelody.value = music.melody;
    (u.uWaves.value as THREE.Vector2[]).forEach((w, i) => w.set(music.waveAge[i], music.waveStrength[i]));
    u.uMove.value = (0.8 + this.config.distortion * 0.5) * this.tuning.amplitude;
    u.uHead.value = this.history.head;
    u.uScroll.value = this.history.scroll;

    const fade = Math.min(1, dt * 2.2);
    (u.uPal.value as THREE.Color[]).forEach((c, i) => c.lerp(this.targetPalette[i], fade));
    // Follow the cover when the player rearranges itself.
    const glide = Math.min(1, dt * 4);
    const focus = u.uFocus.value as THREE.Vector3;
    focus.lerp(new THREE.Vector3(...this.layout.focus), glide);
    (u.uHole.value as THREE.Vector3).lerp(new THREE.Vector3(...this.layout.hole), glide);
    this.rects.forEach((r, i) => {
      const [x, y, w, h] = (i < 2 ? this.layout.quiet[i] : this.layout.title) ?? NO_RECT;
      // A zone that appears or disappears switches at once: sliding it in would sweep the screen.
      if (r.x > 5 || x > 5) r.set(x, y, w, h);
      else r.lerp(new THREE.Vector4(x, y, w, h), glide);
    });
    this.viz.update?.(music, dt);
  }

  private pass(material: THREE.ShaderMaterial, to: THREE.WebGLRenderTarget | null) {
    this.passMesh.material = material;
    this.renderer.setRenderTarget(to);
    this.renderer.render(this.passScene, this.passCamera);
  }

  private render() {
    const { renderer, target, bloomTargets, viz } = this;
    if (!target) return;
    renderer.setRenderTarget(target);
    renderer.clear();
    renderer.render(viz.scene, viz.camera);

    let source: THREE.WebGLRenderTarget = target;
    for (const t of bloomTargets) {
      this.down.uniforms.uTex.value = source.texture;
      this.down.uniforms.uTexel.value.set(1 / source.width, 1 / source.height);
      this.pass(this.down, t);
      source = t;
    }
    for (let i = bloomTargets.length - 2; i >= 0; i--) {
      const from = bloomTargets[i + 1];
      this.up.uniforms.uTex.value = from.texture;
      this.up.uniforms.uTexel.value.set(0.5 / from.width, 0.5 / from.height);
      this.up.uniforms.uGain.value = 0.72;
      this.pass(this.up, bloomTargets[i]);
    }

    const f = this.final.uniforms;
    f.uTex.value = target.texture;
    f.uBloomTex.value = bloomTargets[0].texture;
    f.uBloom.value = viz.bloom * (0.35 + this.config.glow_intensity * 0.65) * 0.5 * this.tuning.glow;
    const quiet = Math.min(0.96, (this.layout.reading ? Math.max(viz.quiet, 0.84) : viz.quiet) * this.tuning.shield);
    f.uQuiet.value += (quiet - f.uQuiet.value) * 0.08;
    this.pass(this.final, null);
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLost);
    this.stopLoop();
    this.viz.dispose();
    this.freeTargets();
    this.history.texture.dispose();
    this.passMesh.geometry.dispose();
    [this.down, this.up, this.final].forEach((m) => m.dispose());
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
