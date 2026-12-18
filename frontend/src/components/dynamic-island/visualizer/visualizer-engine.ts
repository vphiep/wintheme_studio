import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { AudioSpectrumFrame, LightingStudioConfig } from '../../../types/liquidGlass';
import {
  createAudioReactiveState,
  stepAudioReactiveState,
  type AudioReactiveData,
} from './AudioReactiveEngine';
import type { AdaptiveVisualizerPalette } from './AdaptiveVisualizerColorEngine';
import {
  createAuroraMaterial,
  createDefaultAdaptivePalette,
  createDuoMaterial,
  createOrbMaterial,
  createParticleMaterial,
  createSilkWaveMaterial,
  createWaveMaterial,
  resolveSilkWavePaletteMix,
  type PaletteColorSlots,
} from './visualizer-materials';
import { QUALITY_PROFILES } from './visualizer-presets';
import {
  computeBackingBucket,
  createVisualizerMetrics,
  expSmoothAlpha,
  shouldApplyViewportResize,
  type VisualizerLifecycleMetrics,
} from './visualizerResize';

function toColorSlots(p: AdaptiveVisualizerPalette): PaletteColorSlots {
  return {
    primary: new THREE.Color(p.primary),
    secondary: new THREE.Color(p.secondary),
    accent: new THREE.Color(p.accent),
    highlight: new THREE.Color(p.highlight),
    glow: new THREE.Color(p.glow),
    outline: new THREE.Color(p.outline),
  };
}

/** Orb offset to the right in the island, where the content sits on its left. */
const ORB_SIDE_X = 0.68;

export class AudioVisualizerEngine {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private config: LightingStudioConfig;
  private audioData: AudioReactiveData = createAudioReactiveState();
  private latestFrame: AudioSpectrumFrame | undefined;
  private isPlaying = false;
  private paused = false;
  private rafId: number | null = null;
  private lastRenderTime = 0;
  private elapsedTime = 0;
  private pixelRatio = 1;
  /** Upper bound on drawn pixels (0 = none): a fullscreen surface stays at native sharpness on
   *  1080p/1440p and only steps down on very large or HiDPI screens. */
  private pixelBudget = 0;
  private cssWidth = 0;
  private cssHeight = 0;
  /** Physical device-pixel size currently allocated on `canvas.width` / `canvas.height`. */
  private backingWidthPx = 0;
  private backingHeightPx = 0;
  private viewportHeightPx = 0;
  private metrics: VisualizerLifecycleMetrics;

  // Smooth palette interpolation without rebuilding materials or scene
  private paletteSpec: AdaptiveVisualizerPalette;
  private currentColors: PaletteColorSlots;
  private targetColors: PaletteColorSlots;
  private isLightBackdrop = false;
  private scratchColor = new THREE.Color();

  // Mode groups & disposables
  private modeGroup = new THREE.Group();
  private activeMaterials: THREE.ShaderMaterial[] = [];
  private disposables: Array<{ dispose: () => void }> = [];
  private canvas: HTMLCanvasElement;
  private onContextLostEvent: (e: Event) => void = () => {};
  private disposed = false;

  // Mode handles
  private orbMesh?: THREE.Mesh;
  private orbWire?: THREE.Mesh;
  /** Fullscreen stages centre the orb; in the island it sits beside the content (x = ORB_SIDE_X). */
  private orbCentred = false;
  private orbMat?: THREE.ShaderMaterial;
  private wireMat?: THREE.MeshBasicMaterial;
  private waveMats: THREE.ShaderMaterial[] = [];
  private spectrumBars: THREE.Mesh[] = [];
  private spectrumReflections: THREE.Mesh[] = [];
  private spectrumGroup?: THREE.Group;
  private particlePoints?: THREE.Points;
  private particleMat?: THREE.ShaderMaterial;
  private auroraMat?: THREE.ShaderMaterial;
  private duoMat?: THREE.ShaderMaterial;
  private duoPause = 1;
  private silkWaveMat?: THREE.ShaderMaterial;
  /** Drift phase for Silk Wave; integrated so speed changes never make the dunes jump. */
  private silkFlow = 0;

  constructor(
    canvas: HTMLCanvasElement,
    initialConfig: LightingStudioConfig,
    onContextLost?: () => void,
    initialPalette?: AdaptiveVisualizerPalette
  ) {
    this.config = initialConfig;
    this.paletteSpec = initialPalette ?? createDefaultAdaptivePalette(initialConfig);
    this.currentColors = toColorSlots(this.paletteSpec);
    this.targetColors = toColorSlots(this.paletteSpec);
    this.isLightBackdrop = this.paletteSpec.backgroundLuminance >= 0.48;

    const profile = QUALITY_PROFILES[initialConfig.quality];
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, profile.maxPixelRatio);
    this.metrics = createVisualizerMetrics(initialConfig.mode);
    this.metrics.pixelRatio = this.pixelRatio;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      // MSAA buffers cost GPU memory; the shaders are soft glows, so only high/ultra keep them.
      antialias: initialConfig.quality === 'high' || initialConfig.quality === 'ultra',
      powerPreference: 'low-power',
      premultipliedAlpha: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    // Keep Three.js internal pixelRatio fixed at 1 and manage physical backing buckets & viewports
    // explicitly: Three.js setPixelRatio/setSize unconditionally re-assign canvas.width/height,
    // which wipes the WebGL drawing buffer to transparent on every ResizeObserver callback.
    this.renderer.setPixelRatio(1);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(40, 2.2, 0.1, 30);
    this.camera.position.set(0, 0.08, 4.15);
    this.scene.add(this.modeGroup);

    this.canvas = canvas;
    this.onContextLostEvent = (e: Event) => {
      e.preventDefault();
      this.stopLoop();
      if (!this.disposed) onContextLost?.();
    };
    canvas.addEventListener('webglcontextlost', this.onContextLostEvent);

    this.rebuildModeGeometry();
  }

  /** Caps the drawing buffer at about this many pixels (0 lifts the cap). */
  public setOrbCentred(on: boolean) {
    this.orbCentred = on;
    const x = on ? 0 : ORB_SIDE_X;
    this.orbMesh?.position.setX(x);
    this.orbWire?.position.setX(x);
  }

  public setPixelBudget(pixels: number) {
    const next = Math.max(0, pixels);
    if (Math.abs(next - this.pixelBudget) < 1) return;
    this.pixelBudget = next;
    if (this.cssWidth > 0 && this.cssHeight > 0) {
      this.applyLayout(this.cssWidth, this.cssHeight, true);
    }
  }

  private computeTargetPixelRatio(cssWidth: number, cssHeight: number): number {
    const profile = QUALITY_PROFILES[this.config.quality];
    let ratio = Math.min(window.devicePixelRatio || 1, profile.maxPixelRatio);
    const area = cssWidth * cssHeight;
    if (this.pixelBudget > 0 && area > 0) {
      ratio = Math.min(ratio, Math.sqrt(this.pixelBudget / area));
    }
    return Math.max(0.5, ratio);
  }

  private syncViewUniforms() {
    if (this.particleMat) {
      this.particleMat.uniforms.uPixelRatio.value = this.pixelRatio;
      this.particleMat.uniforms.uViewHeight.value = Math.max(1, this.viewportHeightPx);
    }
  }

  private applyLayout(width: number, height: number, force = false) {
    if (this.disposed) return;
    const nextPr = this.computeTargetPixelRatio(width, height);
    const initialized = this.backingWidthPx > 0 && this.backingHeightPx > 0;
    if (
      !force &&
      !shouldApplyViewportResize(
        this.cssWidth,
        this.cssHeight,
        width,
        height,
        this.pixelRatio,
        nextPr,
        initialized
      )
    ) {
      return;
    }

    const prChanged = Math.abs(nextPr - this.pixelRatio) >= 1e-3;
    this.cssWidth = width;
    this.cssHeight = height;
    this.pixelRatio = nextPr;

    const plan = computeBackingBucket(
      width,
      height,
      nextPr,
      this.backingWidthPx,
      this.backingHeightPx
    );

    if (plan.reallocate) {
      this.renderer.setSize(plan.capWidthPx, plan.capHeightPx, false);
      this.backingWidthPx = plan.capWidthPx;
      this.backingHeightPx = plan.capHeightPx;
      this.metrics.backingResizes += 1;
    }

    if (plan.reallocate || prChanged || !this.canvas.style.width) {
      this.canvas.style.width = `${(plan.capWidthPx / nextPr).toFixed(2)}px`;
      this.canvas.style.height = `${(plan.capHeightPx / nextPr).toFixed(2)}px`;
    }

    this.viewportHeightPx = plan.viewportHeightPx;
    this.renderer.setViewport(0, 0, plan.viewportWidthPx, plan.viewportHeightPx);
    this.renderer.setScissor(0, 0, plan.viewportWidthPx, plan.viewportHeightPx);
    this.renderer.setScissorTest(true);

    const aspect = width / height;
    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    if (this.auroraMat) this.auroraMat.uniforms.uAspect.value = aspect;
    if (this.duoMat) this.duoMat.uniforms.uAspect.value = aspect;
    if (this.silkWaveMat) this.silkWaveMat.uniforms.uAspect.value = aspect;
    this.syncViewUniforms();

    this.metrics.viewportUpdates += 1;
    this.metrics.cssWidth = width;
    this.metrics.cssHeight = height;
    this.metrics.backingWidthPx = this.backingWidthPx;
    this.metrics.backingHeightPx = this.backingHeightPx;
    this.metrics.pixelRatio = this.pixelRatio;

    // Synchronously re-render the current scene state into the updated viewport inside the
    // same Chromium frame (ResizeObserver runs right before Paint): eliminates blank-canvas
    // flashes and keeps visualizer coordinates 1:1 locked to the Island spring at all refresh rates.
    this.renderCurrentFrame(true);
  }

  public resize(width: number, height: number) {
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) return;
    this.applyLayout(width, height, false);
  }

  public setAudioFrame(frame: AudioSpectrumFrame | undefined, isPlaying: boolean) {
    this.latestFrame = frame;
    this.setPlaying(isPlaying);
  }

  public setPlaying(isPlaying: boolean) {
    this.isPlaying = isPlaying;
    if (this.metrics.framesRendered === 0) {
      this.duoPause = isPlaying ? 0 : 1;
      if (this.duoMat) {
        this.duoMat.uniforms.uPause.value = this.duoPause;
      }
    }
  }

  public getMetrics(): VisualizerLifecycleMetrics {
    return { ...this.metrics };
  }

  public setAdaptivePalette(next: AdaptiveVisualizerPalette) {
    this.paletteSpec = next;
    this.targetColors.primary.set(next.primary);
    this.targetColors.secondary.set(next.secondary);
    this.targetColors.accent.set(next.accent);
    this.targetColors.highlight.set(next.highlight);
    this.targetColors.glow.set(next.glow);
    this.targetColors.outline.set(next.outline);

    const nextLight = next.backgroundLuminance >= 0.48;
    if (this.silkWaveMat) {
      this.silkWaveMat.uniforms.uPaletteMix.value = resolveSilkWavePaletteMix(next.themeProfile);
      this.silkWaveMat.uniforms.uIsLight.value = nextLight ? 1.0 : 0.0;
    }
    if (nextLight !== this.isLightBackdrop) {
      this.isLightBackdrop = nextLight;
      const blend = nextLight ? THREE.NormalBlending : THREE.AdditiveBlending;
      for (const mat of [this.orbMat, ...this.waveMats, this.particleMat]) {
        if (mat && mat.blending !== blend) {
          mat.blending = blend;
          mat.needsUpdate = true;
        }
      }
    }
  }

  public setPaused(paused: boolean) {
    this.paused = paused;
    if (paused) {
      this.stopLoop();
    } else if (this.rafId === null) {
      this.startLoop();
    }
  }

  public updateConfig(next: LightingStudioConfig) {
    const needsRebuild =
      next.mode !== this.config.mode ||
      next.quality !== this.config.quality ||
      Math.abs(next.particle_density - this.config.particle_density) > 0.05;
    const qualityChanged = next.quality !== this.config.quality;

    this.config = next;
    this.metrics.mode = next.mode;

    if (needsRebuild) {
      this.rebuildModeGeometry();
    } else {
      this.syncScalarUniforms();
    }

    if (qualityChanged && this.cssWidth > 0 && this.cssHeight > 0) {
      this.applyLayout(this.cssWidth, this.cssHeight, true);
    } else if (needsRebuild) {
      this.renderCurrentFrame(false);
    }
  }

  private clearMode() {
    while (this.modeGroup.children.length > 0) {
      this.modeGroup.remove(this.modeGroup.children[0]);
    }
    for (const d of this.disposables) {
      d.dispose();
    }
    this.disposables = [];
    this.activeMaterials = [];
    this.orbMesh = undefined;
    this.orbWire = undefined;
    this.orbMat = undefined;
    this.wireMat = undefined;
    this.waveMats = [];
    this.spectrumBars = [];
    this.spectrumReflections = [];
    this.spectrumGroup = undefined;
    this.particlePoints = undefined;
    this.particleMat = undefined;
    this.auroraMat = undefined;
    this.duoMat = undefined;
    this.silkWaveMat = undefined;
  }

  private rebuildModeGeometry() {
    this.clearMode();
    const profile = QUALITY_PROFILES[this.config.quality];
    const wf = this.audioData.waveform;
    const sp = this.audioData.frequencySpectrum;

    if (this.config.mode === 'orb') {
      const geo = new THREE.IcosahedronGeometry(0.56, profile.orbDetail);
      const mat = createOrbMaterial(this.config, this.paletteSpec, wf, sp);
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(this.orbCentred ? 0 : ORB_SIDE_X, 0.04, 0);

      const wireGeo = new THREE.IcosahedronGeometry(0.64, 2);
      const wireMat = new THREE.MeshBasicMaterial({
        color: this.currentColors.outline.clone(),
        wireframe: true,
        transparent: true,
        opacity: 0.14,
      });
      const wire = new THREE.Mesh(wireGeo, wireMat);
      wire.position.set(this.orbCentred ? 0 : ORB_SIDE_X, 0.04, 0);

      this.modeGroup.add(mesh, wire);
      this.orbMesh = mesh;
      this.orbWire = wire;
      this.orbMat = mat;
      this.wireMat = wireMat;
      this.activeMaterials.push(mat);
      this.disposables.push(geo, mat, wireGeo, wireMat);
    } else if (this.config.mode === 'wave') {
      const seg = profile.waveSegments;
      for (let i = 0; i < 3; i++) {
        const geo = new THREE.PlaneGeometry(5.2, 1.35, seg, 16);
        const mat = createWaveMaterial(this.config, this.paletteSpec, i * 1.35, wf, sp);
        const mesh = new THREE.Mesh(geo, mat);
        mesh.position.z = -i * 0.25 * this.config.depth_3d;
        mesh.position.y = (i - 1) * 0.14;
        this.modeGroup.add(mesh);
        this.waveMats.push(mat);
        this.activeMaterials.push(mat);
        this.disposables.push(geo, mat);
      }
    } else if (this.config.mode === 'spectrum') {
      // Lit, rounded glass-like bars with a faded mirror image below: real depth, not flat quads.
      const group = new THREE.Group();
      const count = 24;
      const barGeo = new RoundedBoxGeometry(0.12, 1.0, 0.12, 3, 0.035);
      this.disposables.push(barGeo);

      const hemi = new THREE.HemisphereLight(0xffffff, 0x2a2a38, 1.6);
      const key = new THREE.DirectionalLight(0xffffff, 2.8);
      key.position.set(-2.2, 3.0, 3.2);
      const rim = new THREE.DirectionalLight(0xffffff, 1.1);
      rim.position.set(2.5, 0.6, -2.0);
      group.add(hemi, key, rim);

      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const angle = (t - 0.5) * 1.15 * this.config.depth_3d;
        const barCol = this.currentColors.primary.clone().lerp(this.currentColors.secondary, t);
        const mat = new THREE.MeshStandardMaterial({
          color: barCol,
          emissive: barCol.clone().multiplyScalar(0.35),
          roughness: 0.3,
          metalness: 0.15,
          transparent: true,
          opacity: 0.92,
        });
        const bar = new THREE.Mesh(barGeo, mat);
        bar.position.x = (t - 0.5) * 4.2;
        bar.position.z = -Math.cos(angle) * 0.5 + 0.35;
        bar.position.y = -0.42;
        bar.scale.y = 0.14;
        group.add(bar);
        this.spectrumBars.push(bar);

        const reflMat = new THREE.MeshBasicMaterial({
          color: barCol.clone(),
          transparent: true,
          opacity: 0.16,
          depthWrite: false,
        });
        const refl = new THREE.Mesh(barGeo, reflMat);
        refl.position.copy(bar.position);
        group.add(refl);
        this.spectrumReflections.push(refl);
        this.disposables.push(mat, reflMat);
      }
      group.rotation.x = 0.16 * this.config.depth_3d;
      this.modeGroup.add(group);
      this.spectrumGroup = group;
    } else if (this.config.mode === 'particles') {
      const count = Math.max(40, Math.round(profile.particleCount * this.config.particle_density));
      const positions = new Float32Array(count * 3);
      const seeds = new Float32Array(count);
      for (let i = 0; i < count; i++) {
        positions[i * 3] = (Math.random() - 0.5) * 5.0;
        positions[i * 3 + 1] = (Math.random() - 0.5) * 2.1;
        positions[i * 3 + 2] = (Math.random() - 0.5) * 1.8;
        seeds[i] = Math.random();
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
      const mat = createParticleMaterial(
        this.config,
        this.paletteSpec,
        this.pixelRatio,
        wf,
        sp
      );
      const pts = new THREE.Points(geo, mat);
      this.modeGroup.add(pts);
      this.particlePoints = pts;
      this.particleMat = mat;
      this.activeMaterials.push(mat);
      this.disposables.push(geo, mat);
    } else if (this.config.mode === 'aurora') {
      const geo = new THREE.PlaneGeometry(2, 2);
      const mat = createAuroraMaterial(this.config, this.paletteSpec, wf, sp);
      mat.uniforms.uAspect.value = this.camera.aspect;
      const quad = new THREE.Mesh(geo, mat);
      quad.frustumCulled = false;
      this.modeGroup.add(quad);
      this.auroraMat = mat;
      this.activeMaterials.push(mat);
      this.disposables.push(geo, mat);
    } else if (this.config.mode === 'duo') {
      const geo = new THREE.PlaneGeometry(2, 2);
      const mat = createDuoMaterial(this.config, this.paletteSpec, wf, sp);
      mat.uniforms.uAspect.value = this.camera.aspect;
      this.duoPause = this.isPlaying ? 0 : 1;
      mat.uniforms.uPause.value = this.duoPause;
      const quad = new THREE.Mesh(geo, mat);
      quad.frustumCulled = false;
      this.modeGroup.add(quad);
      this.duoMat = mat;
      this.activeMaterials.push(mat);
      this.disposables.push(geo, mat);
    } else if (this.config.mode === 'silk_wave') {
      const geo = new THREE.PlaneGeometry(2, 2);
      const mat = createSilkWaveMaterial(this.config, this.paletteSpec, wf, sp);
      mat.uniforms.uAspect.value = this.camera.aspect;
      const quad = new THREE.Mesh(geo, mat);
      quad.frustumCulled = false;
      this.modeGroup.add(quad);
      this.silkWaveMat = mat;
      this.activeMaterials.push(mat);
      this.disposables.push(geo, mat);
    }

    this.syncScalarUniforms();
    this.syncViewUniforms();
    this.pushPaletteUniforms();
  }

  private syncScalarUniforms() {
    for (const mat of this.activeMaterials) {
      const u = mat.uniforms;
      u.uDistortion.value = this.config.distortion;
      u.uGlow.value = this.config.glow_intensity;
      u.uHighlightIntensity.value = this.config.highlight_intensity ?? 0.75;
      u.uContrastStrength.value = this.config.contrast_strength ?? 0.78;
    }
    if (this.particleMat) {
      this.particleMat.uniforms.uDepth.value = this.config.depth_3d;
    }
  }

  private pushPaletteUniforms() {
    const c = this.currentColors;
    for (const mat of this.activeMaterials) {
      const u = mat.uniforms;
      u.uPrimary.value.copy(c.primary);
      u.uSecondary.value.copy(c.secondary);
      u.uAccent.value.copy(c.accent);
      u.uHighlight.value.copy(c.highlight);
      u.uGlowColor.value.copy(c.glow);
      u.uOutline.value.copy(c.outline);
    }
    if (this.wireMat) {
      this.wireMat.color.copy(c.outline);
    }
  }

  private stepPaletteTransition(dt: number) {
    const durationSec = Math.max(0.15, (this.config.color_transition_ms ?? 900) / 1000);
    const alpha = Math.min(1, 1 - Math.exp((-4.2 / durationSec) * dt));
    const cur = this.currentColors;
    const tgt = this.targetColors;
    cur.primary.lerp(tgt.primary, alpha);
    cur.secondary.lerp(tgt.secondary, alpha);
    cur.accent.lerp(tgt.accent, alpha);
    cur.highlight.lerp(tgt.highlight, alpha);
    cur.glow.lerp(tgt.glow, alpha);
    cur.outline.lerp(tgt.outline, alpha);
    this.pushPaletteUniforms();
  }

  private renderCurrentFrame(fromResize: boolean) {
    if (
      this.disposed ||
      this.paused ||
      this.backingWidthPx <= 0 ||
      this.backingHeightPx <= 0 ||
      this.cssWidth <= 0 ||
      this.cssHeight <= 0 ||
      (typeof document !== 'undefined' && document.hidden)
    ) {
      return;
    }
    const r0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.metrics.lastRenderDurationMs = performance.now() - r0;
    this.metrics.framesRendered += 1;
    if (fromResize) {
      this.metrics.resizeRenders += 1;
    }
  }

  public startLoop() {
    if (this.disposed || this.rafId !== null || this.paused) return;
    this.lastRenderTime = performance.now();
    this.metrics.rafLoopsActive = 1;

    const tick = (now: number) => {
      if (this.disposed || this.paused) {
        this.rafId = null;
        this.metrics.rafLoopsActive = 0;
        return;
      }
      this.rafId = requestAnimationFrame(tick);
      if (document.hidden) return;

      const targetFps = Math.max(15, Math.min(120, this.config.fps_limit));
      const idle = !this.isPlaying && this.audioData.rms < 0.008;
      const minInterval = 1000 / (idle ? Math.min(targetFps, 24) : targetFps);
      const dtMs = now - this.lastRenderTime;
      if (dtMs < minInterval * 0.9) return;

      const rafStart = performance.now();
      this.lastRenderTime = now;
      this.metrics.lastFrameIntervalMs = dtMs;
      this.metrics.avgFrameIntervalMs =
        this.metrics.avgFrameIntervalMs === 0
          ? dtMs
          : this.metrics.avgFrameIntervalMs * 0.85 + dtMs * 0.15;

      const dt = Math.min(0.05, Math.max(0.001, dtMs / 1000));
      this.elapsedTime += dt;

      const a0 = performance.now();
      stepAudioReactiveState(
        this.audioData,
        this.latestFrame,
        this.isPlaying,
        this.config,
        dt
      );
      this.metrics.lastAudioStepMs = performance.now() - a0;

      this.stepPaletteTransition(dt);
      this.pushAudioUniforms(dt);
      this.renderCurrentFrame(false);
      this.metrics.lastRafDurationMs = performance.now() - rafStart;
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private pushAudioUniforms(dt: number) {
    const a = this.audioData;
    const playingTarget = this.isPlaying ? 0 : 1;
    this.duoPause += (playingTarget - this.duoPause) * expSmoothAlpha(7, dt);

    for (const mat of this.activeMaterials) {
      const u = mat.uniforms;
      u.uTime.value = this.elapsedTime;
      u.uSubBass.value = a.subBass;
      u.uBass.value = a.bass;
      u.uMid.value = a.midrange;
      u.uHighMid.value = a.highMid;
      u.uTreble.value = a.treble;
      u.uAmplitude.value = a.rms;
      u.uPeak.value = a.peak;
      u.uBeat.value = a.beat;
      u.uTransient.value = a.transient;
      u.uEnergy.value = a.energy;
    }

    if (this.duoMat) {
      this.duoMat.uniforms.uPause.value = this.duoPause;
    }

    if (this.silkWaveMat) {
      this.silkFlow += dt * (0.42 + a.energy * 0.9 + a.beat * 0.5);
      this.silkWaveMat.uniforms.uFlow.value = this.silkFlow;
    }

    if (this.orbMesh && this.orbWire) {
      this.orbMesh.rotation.y += dt * (0.12 + a.midrange * 0.95 + a.rms * 0.55);
      this.orbMesh.rotation.x += dt * (0.06 + a.bass * 0.25);
      this.orbWire.rotation.y -= dt * (0.1 + a.treble * 0.72);
      const s = 1 + (a.bass * 0.08 + a.beat * 0.12) * this.config.depth_3d;
      this.orbMesh.scale.set(s, s, s);
      if (this.wireMat) {
        this.wireMat.opacity = 0.12 + a.treble * 0.25 + a.beat * 0.32;
      }
    }

    if (this.spectrumGroup && this.spectrumBars.length > 0) {
      const c = this.currentColors;
      const barAlpha = expSmoothAlpha(18, dt);
      for (let i = 0; i < this.spectrumBars.length; i++) {
        const bar = this.spectrumBars[i];
        const energy = a.frequencySpectrum[i] ?? 0;
        const targetHeight = Math.max(
          0.1,
          0.1 + (energy * 1.5 + a.beat * (i < 7 ? 0.35 : 0.1)) * (0.5 + this.config.distortion)
        );
        bar.scale.y += (targetHeight - bar.scale.y) * barAlpha;
        bar.position.y = -0.55 + bar.scale.y * 0.5;
        const t = i / Math.max(1, this.spectrumBars.length - 1);
        if (t < 0.5) {
          this.scratchColor.copy(c.primary).lerp(c.secondary, t * 2);
        } else {
          this.scratchColor.copy(c.secondary).lerp(c.accent, (t - 0.5) * 2);
        }
        if (energy > 0.65 || a.beat > 0.45) {
          this.scratchColor.lerp(c.highlight, Math.min(0.75, energy * 0.5 + a.beat * 0.4));
        }
        const mat3 = bar.material as THREE.MeshStandardMaterial;
        mat3.color.copy(this.scratchColor);
        mat3.emissive.copy(this.scratchColor).multiplyScalar(0.55 + energy * 0.5 * this.config.glow_intensity);
        mat3.opacity = 0.62 + energy * 0.36 * Math.max(0.5, this.config.glow_intensity);

        // Mirror image under the floor line, fading with height.
        const refl = this.spectrumReflections[i];
        if (refl) {
          refl.scale.y = bar.scale.y;
          refl.position.y = -0.55 - bar.scale.y * 0.5 - 0.02;
          const rm = refl.material as THREE.MeshBasicMaterial;
          rm.color.copy(this.scratchColor);
          rm.opacity = 0.16 + energy * 0.16;
        }
      }
      this.spectrumGroup.rotation.y =
        Math.sin(this.elapsedTime * (0.25 + a.midrange * 0.5)) * 0.12 * this.config.depth_3d;
    }

    if (this.particlePoints) {
      this.particlePoints.rotation.y =
        Math.sin(this.elapsedTime * (0.14 + a.midrange * 0.35)) * 0.2 * this.config.depth_3d;
    }
  }

  public stopLoop() {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.metrics.rafLoopsActive = 0;
  }

  public dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.canvas.removeEventListener('webglcontextlost', this.onContextLostEvent);
    this.stopLoop();
    this.clearMode();
    this.renderer.dispose();
    // dispose() alone keeps the WebGL context alive until GC, so every open/close of the player
    // stacked another context (and its GPU buffers) in the GPU process. Release it now.
    this.renderer.forceContextLoss();
  }
}
