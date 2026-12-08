import * as THREE from 'three';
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
  type PaletteColorSlots,
} from './visualizer-materials';
import { QUALITY_PROFILES } from './visualizer-presets';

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
  private orbMat?: THREE.ShaderMaterial;
  private wireMat?: THREE.MeshBasicMaterial;
  private waveMats: THREE.ShaderMaterial[] = [];
  private spectrumBars: THREE.Mesh[] = [];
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

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      alpha: true,
      // MSAA buffers cost GPU memory; the shaders are soft glows, so only high/ultra keep them.
      antialias: initialConfig.quality === 'high' || initialConfig.quality === 'ultra',
      powerPreference: 'low-power',
      premultipliedAlpha: false,
    });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.setPixelRatio(this.pixelRatio);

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

  public resize(width: number, height: number) {
    if (width <= 0 || height <= 0) return;
    this.renderer.setSize(width, height, false);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    if (this.auroraMat) this.auroraMat.uniforms.uAspect.value = width / height;
    if (this.duoMat) this.duoMat.uniforms.uAspect.value = width / height;
    if (this.silkWaveMat) this.silkWaveMat.uniforms.uAspect.value = width / height;
  }

  public setAudioFrame(frame: AudioSpectrumFrame | undefined, isPlaying: boolean) {
    this.latestFrame = frame;
    this.isPlaying = isPlaying;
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

    this.config = next;
    const profile = QUALITY_PROFILES[next.quality];
    this.pixelRatio = Math.min(window.devicePixelRatio || 1, profile.maxPixelRatio);
    this.renderer.setPixelRatio(this.pixelRatio);

    if (needsRebuild) {
      this.rebuildModeGeometry();
    } else {
      this.syncScalarUniforms();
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
      mesh.position.set(0.68, 0.04, 0);

      const wireGeo = new THREE.IcosahedronGeometry(0.64, 2);
      const wireMat = new THREE.MeshBasicMaterial({
        color: this.currentColors.outline.clone(),
        wireframe: true,
        transparent: true,
        opacity: 0.14,
      });
      const wire = new THREE.Mesh(wireGeo, wireMat);
      wire.position.set(0.68, 0.04, 0);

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
      const group = new THREE.Group();
      const count = 24;
      const barGeo = new THREE.BoxGeometry(0.11, 1.0, 0.11);
      this.disposables.push(barGeo);

      for (let i = 0; i < count; i++) {
        const t = i / (count - 1);
        const angle = (t - 0.5) * 1.15 * this.config.depth_3d;
        const barCol = this.currentColors.primary.clone().lerp(this.currentColors.secondary, t);
        const mat = new THREE.MeshBasicMaterial({
          color: barCol,
          transparent: true,
          opacity: 0.85,
        });
        const bar = new THREE.Mesh(barGeo, mat);
        bar.position.x = (t - 0.5) * 4.2;
        bar.position.z = -Math.cos(angle) * 0.5 + 0.35;
        bar.position.y = -0.42;
        bar.scale.y = 0.14;
        group.add(bar);
        this.spectrumBars.push(bar);
        this.disposables.push(mat);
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

  public startLoop() {
    if (this.rafId !== null || this.paused) return;
    this.lastRenderTime = performance.now();

    const tick = (now: number) => {
      this.rafId = requestAnimationFrame(tick);
      if (this.paused || document.hidden) return;

      const targetFps = Math.max(15, Math.min(120, this.config.fps_limit));
      const idle = !this.isPlaying && this.audioData.rms < 0.008;
      const minInterval = 1000 / (idle ? Math.min(targetFps, 24) : targetFps);
      const dtMs = now - this.lastRenderTime;
      if (dtMs < minInterval * 0.9) return;

      this.lastRenderTime = now;
      const dt = Math.min(0.05, dtMs / 1000);
      this.elapsedTime += dt;

      stepAudioReactiveState(
        this.audioData,
        this.latestFrame,
        this.isPlaying,
        this.config,
        dt
      );

      this.stepPaletteTransition(dt);
      this.pushAudioUniforms(dt);
      this.renderer.render(this.scene, this.camera);
    };

    this.rafId = requestAnimationFrame(tick);
  }

  private pushAudioUniforms(dt: number) {
    const a = this.audioData;
    const playingTarget = this.isPlaying ? 0 : 1;
    this.duoPause += (playingTarget - this.duoPause) * Math.min(1, dt * 7);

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
      for (let i = 0; i < this.spectrumBars.length; i++) {
        const bar = this.spectrumBars[i];
        const energy = a.frequencySpectrum[i] ?? 0;
        const targetHeight = Math.max(
          0.1,
          0.1 + (energy * 1.5 + a.beat * (i < 7 ? 0.35 : 0.1)) * (0.5 + this.config.distortion)
        );
        bar.scale.y += (targetHeight - bar.scale.y) * Math.min(1, dt * 18);
        bar.position.y = -0.55 + bar.scale.y * 0.5;
        const mat = bar.material as THREE.MeshBasicMaterial;
        const t = i / Math.max(1, this.spectrumBars.length - 1);
        if (t < 0.5) {
          this.scratchColor.copy(c.primary).lerp(c.secondary, t * 2);
        } else {
          this.scratchColor.copy(c.secondary).lerp(c.accent, (t - 0.5) * 2);
        }
        if (energy > 0.65 || a.beat > 0.45) {
          this.scratchColor.lerp(c.highlight, Math.min(0.75, energy * 0.5 + a.beat * 0.4));
        }
        mat.color.copy(this.scratchColor);
        mat.opacity = 0.42 + energy * 0.52 * Math.max(0.5, this.config.glow_intensity);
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
