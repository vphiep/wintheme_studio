import { memo, useEffect, useRef } from 'react';
import starryNightArtworkUrl from '../../../assets/starry-night-artwork.jpg';
import type { GlassPerformanceQuality } from '../../../design-system/liquid-glass/LiquidGlassEngine';
import type { AudioSpectrumFrame } from '../../../types/liquidGlass';
import {
  computeStarryNight3DCompositionTarget,
  createStarryNightCameraSpring,
  resolveAspectLockedStarryNightViewport,
  resolveStarryNightMotionProfile,
  stepStarryNightCameraSpring,
  type StarryNightRenderStage,
  type StarryNightVisualState,
} from './starryNightModel';
import {
  createStarryNight3D,
  disposeStarryNight3D,
  getOrExtractStarryNightMaps,
  renderStarryNight3D,
  uploadStarryNightMaps,
  type StarryNight3DState,
  type StarryNightImageMaps,
} from './starryNight3dRenderer';

export interface StarryNightArtworkLayerProps {
  /** Current target Island surface width in CSS px. */
  width: number;
  /** Current target Island surface height in CSS px. */
  height: number;
  /** Current corner radius in CSS px for squircle bezel refraction. */
  radius: number;
  /** Semantic Island presentation state driving motion restraint & legibility scrim. */
  visualState: StarryNightVisualState;
  /** Hover engagement (0..1 smooth transition inside shader without restarting timeline). */
  hovered: boolean;
  /** Media playback state & optional spectrum for restrained audio-reactive starlight. */
  isPlaying: boolean;
  audioReactivityEnabled: boolean;
  spectrum?: AudioSpectrumFrame | null;
  /** Shared LiquidGlass optical parameters forwarded from the material engine. */
  refraction: number;
  specular: number;
  edgeLighting: number;
  /** Performance & accessibility controls. */
  performanceQuality: GlassPerformanceQuality;
  reducedMotion: boolean;
  /** True when the Island overlay is hidden/parked so RAF pauses completely. */
  hidden?: boolean;
  /** Optional normalized pointer position (0..1) inside the Island for subtle 3D depth parallax. */
  pointerRef?: React.RefObject<{ x: number; y: number }>;
}

interface DisjointTimerQueryExt {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface StarryGlContext {
  gl: WebGL2RenderingContext;
  artTex: WebGLTexture;
  hasArt: boolean;
  timerExt: DisjointTimerQueryExt | null;
  pendingQueries: WebGLQuery[];
}

function getStarryRenderStageFromUrl(): StarryNightRenderStage {
  if (typeof window === 'undefined') return 'animated';
  if (window.location.search.includes('starryNeutral=1')) return 'neutral';
  if (window.location.search.includes('starryStatic3d=1')) return 'static-3d';
  return 'animated';
}

function isStarryVerifySession(): boolean {
  if (typeof window === 'undefined') return false;
  const s = window.location.search;
  return (
    s.includes('starryNeutral=1') ||
    s.includes('starryStatic3d=1') ||
    s.includes('starryVerify=1')
  );
}

function initStarryWebGL2(canvas: HTMLCanvasElement, verify: boolean): StarryGlContext | null {
  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: true,
    depth: true,
    stencil: false,
    premultipliedAlpha: false,
    preserveDrawingBuffer: verify,
    powerPreference: 'default',
  });
  if (!gl) return null;

  const artTex = gl.createTexture();
  if (!artTex) return null;

  gl.activeTexture(gl.TEXTURE0);
  gl.bindTexture(gl.TEXTURE_2D, artTex);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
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
    new Uint8Array([19, 32, 62, 255])
  );

  const timerExt = verify
    ? (gl.getExtension('EXT_disjoint_timer_query_webgl2') as DisjointTimerQueryExt | null)
    : null;

  return {
    gl,
    artTex,
    hasArt: false,
    timerExt,
    pendingQueries: [],
  };
}

/**
 * Shared singleton HTMLImageElement cache for *The Starry Night* painting so Studio previews
 * and live overlay surfaces reuse the exact decoded bitmap with zero repeated fetches.
 */
let sharedStarryImage: HTMLImageElement | null = null;
let sharedStarryReady = false;
const starryListeners = new Set<(img: HTMLImageElement) => void>();

function loadSharedStarryArtwork(onReady: (img: HTMLImageElement) => void): () => void {
  if (sharedStarryReady && sharedStarryImage) {
    onReady(sharedStarryImage);
    return () => {};
  }
  starryListeners.add(onReady);
  if (!sharedStarryImage && typeof Image !== 'undefined') {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => {
      sharedStarryReady = true;
      for (const fn of starryListeners) fn(img);
      starryListeners.clear();
    };
    img.src = starryNightArtworkUrl;
    sharedStarryImage = img;
  }
  return () => {
    starryListeners.delete(onReady);
  };
}

/**
 * Aspect-preserving Canvas 2D graceful fallback when WebGL2 is unavailable:
 * draws the exact focal-mapped Starry Night composition without stretching.
 */
function drawStarryCanvas2DFallback(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  vp: { uMin: number; uSpan: number; vMin: number; vSpan: number },
  img: HTMLImageElement | null,
  scrimStrength: number
) {
  ctx.save();
  ctx.scale(dpr, dpr);
  if (img && img.naturalWidth > 0) {
    const sx = vp.uMin * img.naturalWidth;
    const sw = vp.uSpan * img.naturalWidth;
    const sy = vp.vMin * img.naturalHeight;
    const sh = vp.vSpan * img.naturalHeight;
    ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  } else {
    const bg = ctx.createLinearGradient(0, 0, w, h);
    bg.addColorStop(0, '#13203E');
    bg.addColorStop(0.5, '#254C82');
    bg.addColorStop(1, '#101A30');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
  }

  const scrim = ctx.createRadialGradient(
    w * 0.5,
    h * 0.5,
    Math.min(w, h) * 0.08,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.65
  );
  scrim.addColorStop(0, `rgba(9, 16, 35, ${(scrimStrength * 0.88).toFixed(3)})`);
  scrim.addColorStop(1, 'rgba(9, 16, 35, 0.08)');
  ctx.fillStyle = scrim;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();
}

/**
 * Faithful Image-Preserving 3D Fluid *The Starry Night* Layer enclosed inside Dynamic Island's
 * Liquid Glass silhouette.
 * - Uses ONE persistent WebGL2 context (with automatic Canvas 2D fallback) — never recreates
 *   contexts or resets `animTime` across Compact / Hover / Media / Expanded / Notification /
 *   Lyrics / Portrait transitions.
 * - Zero React re-renders per animation frame; pauses cleanly when hidden, offscreen, or reduced-motion.
 */
export const StarryNightArtworkLayer = memo(function StarryNightArtworkLayer(
  props: StarryNightArtworkLayerProps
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
    const verifySession = isStarryVerifySession();
    let glCtx = initStarryWebGL2(canvas, verifySession);
    let gl3d: StarryNight3DState | null = null;
    let ctx2d: CanvasRenderingContext2D | null = glCtx ? null : canvas.getContext('2d');
    container.dataset.starryBackend = glCtx ? 'webgl2' : ctx2d ? 'canvas2d' : 'fallback';

    let artImg: HTMLImageElement | null = sharedStarryReady ? sharedStarryImage : null;
    let imageMaps: StarryNightImageMaps | null = artImg ? getOrExtractStarryNightMaps(artImg) : null;
    let offscreen = false;
    let docHidden = typeof document !== 'undefined' ? document.hidden : false;
    let rafId = 0;

    // Continuous monotonic animation state surviving every presentation transition smoothly
    const cameraSpring = createStarryNightCameraSpring();
    const initComp = computeStarryNight3DCompositionTarget(
      propsRef.current.width,
      propsRef.current.height,
      propsRef.current.visualState
    );
    let smoothCenterU = initComp.centerU;
    let smoothCenterV = initComp.centerV;
    let smoothCoverage = initComp.coverage;
    let smoothMotionScale = initComp.motionScale;

    let animTime = 0;
    let lastTickMs = performance.now();
    let lastDrawMs = 0;
    let smoothHover = propsRef.current.hovered ? 1 : 0;
    let smoothFlow = 0.72;
    let smoothCelestialGlow = 0.78;
    let smoothScrim = 0.20;
    let smoothBass = 0;
    let smoothAmp = 0;
    let smoothBeat = 0;
    let smoothPtrX = 0.5;
    let smoothPtrY = 0.5;
    let staticDrawn = false;
    let measuredW = Math.max(1, propsRef.current.width);
    let measuredH = Math.max(1, propsRef.current.height);
    let glErrorCount = 0;
    let lastGpuMs = -1;

    const syncDiagnostics = (stage: StarryNightRenderStage) => {
      container.setAttribute('data-starry-3d-active', gl3d ? 'true' : 'false');
      container.setAttribute('data-starry-3d-tris', gl3d ? String(gl3d.triangleCount) : '0');
      container.setAttribute('data-starry-stage', stage);
    };
    syncDiagnostics(getStarryRenderStageFromUrl());

    const uploadArtworkToGl = (img: HTMLImageElement) => {
      artImg = img;
      imageMaps = getOrExtractStarryNightMaps(img);
      if (!glCtx) return;
      const { gl, artTex } = glCtx;
      if (gl.isContextLost()) return;
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, artTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
      gl.generateMipmap(gl.TEXTURE_2D);
      glCtx.hasArt = true;
      if (gl3d && imageMaps) {
        uploadStarryNightMaps(gl, gl3d, imageMaps);
      }
      staticDrawn = false;
    };

    const readLayoutSize = (): { w: number; h: number } => {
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

    const pollGpuTimerQueries = () => {
      if (!glCtx || !glCtx.timerExt || glCtx.pendingQueries.length === 0) return;
      const { gl, timerExt, pendingQueries } = glCtx;
      if (gl.isContextLost()) return;
      const disjoint = Boolean(gl.getParameter(timerExt.GPU_DISJOINT_EXT));
      while (pendingQueries.length > 0) {
        const q = pendingQueries[0];
        const available = Boolean(gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE));
        if (!available) break;
        pendingQueries.shift();
        if (!disjoint) {
          const ns = Number(gl.getQueryParameter(q, gl.QUERY_RESULT));
          if (Number.isFinite(ns) && ns >= 0) {
            lastGpuMs = ns / 1e6;
          }
        }
        gl.deleteQuery(q);
      }
    };

    const drawFrame = (nowMs: number, forceStatic = false) => {
      const p = propsRef.current;
      const stage = getStarryRenderStageFromUrl();
      const motion = resolveStarryNightMotionProfile({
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
      const rate = 1 - Math.exp(-dt * 7.5);
      smoothHover += ((p.hovered ? 1 : 0) - smoothHover) * rate;
      smoothFlow += (motion.flowSpeed - smoothFlow) * rate;
      smoothCelestialGlow += (motion.celestialGlow - smoothCelestialGlow) * rate;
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

      const backingW = Math.max(1, canvas.width / Math.max(dpr, 0.001));
      const backingH = Math.max(1, canvas.height / Math.max(dpr, 0.001));
      const comp = computeStarryNight3DCompositionTarget(backingW, backingH, p.visualState);
      smoothCenterU += (comp.centerU - smoothCenterU) * rate;
      smoothCenterV += (comp.centerV - smoothCenterV) * rate;
      smoothCoverage += (comp.coverage - smoothCoverage) * rate;
      smoothMotionScale += (comp.motionScale - smoothMotionScale) * rate;

      const vp = resolveAspectLockedStarryNightViewport(
        backingW,
        backingH,
        smoothCenterU,
        smoothCenterV,
        smoothCoverage
      );

      if (stage === 'animated') {
        stepStarryNightCameraSpring(cameraSpring, targetPtrX, targetPtrY, ptrEngaged, dt);
        if (!forceStatic) {
          animTime += dt * Math.max(0.25, smoothFlow);
        }
      }

      if (glCtx) {
        const { gl, artTex, timerExt, pendingQueries } = glCtx;
        if (gl.isContextLost()) return;
        gl.viewport(0, 0, canvas.width, canvas.height);

        if (!gl3d || gl3d.quality !== p.performanceQuality) {
          if (gl3d) {
            disposeStarryNight3D(gl, gl3d);
            gl3d = null;
          }
          if (!imageMaps && artImg) {
            imageMaps = getOrExtractStarryNightMaps(artImg);
          }
          gl3d = createStarryNight3D(gl, p.performanceQuality, imageMaps);
          syncDiagnostics(stage);
        } else if (!gl3d.hasMaps && imageMaps) {
          uploadStarryNightMaps(gl, gl3d, imageMaps);
        }

        if (gl3d) {
          const activeViewport: readonly [number, number, number, number] =
            stage === 'neutral' || stage === 'static-3d'
              ? [vp.uMin, vp.uSpan, vp.vMin, vp.vSpan]
              : [vp.uMin, vp.uSpan, vp.vMin, vp.vSpan];

          let activeQuery: WebGLQuery | null = null;
          if (verifySession && timerExt && pendingQueries.length < 6) {
            pollGpuTimerQueries();
            activeQuery = gl.createQuery();
            if (activeQuery) {
              gl.beginQuery(timerExt.TIME_ELAPSED_EXT, activeQuery);
            }
          }

          const jsStart = verifySession ? performance.now() : 0;
          renderStarryNight3D(
            gl,
            gl3d,
            {
              width: backingW,
              height: backingH,
              dpr,
              radius: p.radius,
              time: animTime,
              viewport: activeViewport,
              motionScale: smoothMotionScale,
              renderStage: stage,
              hover: Math.max(smoothHover, ptrEngaged ? 0.72 : 0),
              flowSpeed: smoothFlow,
              celestialGlow: smoothCelestialGlow,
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
              hasArt: glCtx.hasArt,
              artworkTexture: artTex,
            },
            dt
          );
          const jsDrawMs = verifySession ? performance.now() - jsStart : 0;

          if (activeQuery && timerExt) {
            gl.endQuery(timerExt.TIME_ELAPSED_EXT);
            pendingQueries.push(activeQuery);
          }

          if (verifySession) {
            const err = gl.getError();
            if (err !== gl.NO_ERROR) glErrorCount++;
            container.dataset.starryAnimTime = animTime.toFixed(4);
            container.dataset.starryViewport = `${activeViewport[0].toFixed(5)},${activeViewport[1].toFixed(5)},${activeViewport[2].toFixed(5)},${activeViewport[3].toFixed(5)}`;
            container.dataset.starryBacking = `${canvas.width}x${canvas.height}`;
            container.dataset.starryStage = stage;
            container.dataset.starryJsMs = jsDrawMs.toFixed(3);
            container.dataset.starryGpuMs = lastGpuMs >= 0 ? lastGpuMs.toFixed(3) : 'pending';
            container.dataset.starryTimerSupported = timerExt ? 'true' : 'false';
            container.dataset.starryGlErrors = String(glErrorCount);
          }
        }
      } else if (ctx2d) {
        drawStarryCanvas2DFallback(ctx2d, w, h, dpr, vp, artImg, smoothScrim);
      }

      lastDrawMs = nowMs;
    };

    const tick = (nowMs: number) => {
      rafId = 0;
      if (disposed) return;

      const p = propsRef.current;
      const motion = resolveStarryNightMotionProfile({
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

    const cancelArtworkLoad = loadSharedStarryArtwork((img) => {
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
      glCtx = initStarryWebGL2(canvas, verifySession);
      if (glCtx && artImg) uploadArtworkToGl(artImg);
      syncDiagnostics(getStarryRenderStageFromUrl());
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
      if (glCtx) {
        const { gl, artTex, pendingQueries } = glCtx;
        if (gl3d) {
          disposeStarryNight3D(gl, gl3d);
          gl3d = null;
        }
        if (!gl.isContextLost()) {
          for (const q of pendingQueries) gl.deleteQuery(q);
          gl.deleteTexture(artTex);
        }
        glCtx = null;
      }
      ctx2d = null;
    };
  }, []);

  useEffect(() => {
    if (props.hidden) return;
    wakeRef.current?.();
  }, [props.hidden, props.reducedMotion, props.visualState, props.performanceQuality]);

  return (
    <div
      ref={containerRef}
      aria-hidden
      data-starry-night-artwork
      data-starry-state={props.visualState}
      className="pointer-events-none absolute inset-0 z-[2] overflow-hidden"
      style={{
        borderRadius: 'inherit',
        background:
          'linear-gradient(120deg, #0D1935 0%, #1F3F73 48%, #3B699E 76%, #D7B44A 100%)',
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
