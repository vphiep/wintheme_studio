import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { MotionValue } from 'framer-motion';
import { LiquidGlassLensRenderer } from '../../design-system/liquid-glass/LiquidGlassLensRenderer.ts';
import {
  backdropSampleFromFrame,
  cloneLensParams,
  LENS_MARGIN_PX,
  lensShapeFor,
  stepLensParams,
  type FrameBackdropSample,
  type GlassRenderDiagnostics,
  type LensParams,
} from '../../design-system/liquid-glass/liquidGlassLens.ts';
import {
  adjustCapturedRectForViewportResize,
  BACKDROP_SAMPLE_MIN_MS,
  computeBackdropTexRect,
  LatestFrameQueue,
  shouldPublishBackdropSample,
  type BackdropRect,
  type PublishedBackdropSample,
} from './backdropScheduler.ts';

/** The island's live geometry: the same springs that drive its SVG silhouette. */
export interface LensGeometrySources {
  width: MotionValue<number>;
  height: MotionValue<number>;
  radius: MotionValue<number>;
  attach: MotionValue<number>;
  /** Material reveal of the entrance (0 → 1). */
  reveal: MotionValue<number>;
  /** Interactive normalized pointer glare coordinates (0..1) and hover blend (0..1). */
  pointerX?: MotionValue<number>;
  pointerY?: MotionValue<number>;
  pointerMix?: MotionValue<number>;
}

export interface LiquidGlassLensGLOptions {
  /** Throttled behind-glass luminance/colour sample for adaptive typography (not every frame). */
  onBackdropSample?: (sample: { luminance: number; color: string }) => void;
  /** Respect reduced motion by snapping optical transitions immediately without extra rAF frames. */
  reducedMotion?: boolean;
  /** Companion lens-margin element used to compute exact UV `texRect` sub-crops during springs. */
  lensCanvasRef?: RefObject<HTMLCanvasElement | null>;
  /**
   * Destination glass surface size (CSS px, excluding lens margin) of the active spring animation.
   * Used to size up the WebGL2 backing buffer in ONE allocation instead of 3+ incremental ANGLE
   * drawing-buffer reallocations mid-spring.
   */
  targetSize?: { width: number; height: number } | null;
}

export interface LiquidGlassLensGL {
  /** WebGL2 initialized on this canvas (stays true across transient context loss so capture scale is stable). */
  supported: boolean;
  /** WebGL2 lens is up and context is alive; while frames flow, it replaces the CSS/SVG glass layers. */
  ready: boolean;
  /** True while the WebGL2 context is temporarily lost and waiting for restoration. */
  contextLost: boolean;
  /** Current WebGL lifecycle status for runtime diagnostics. */
  webglStatus: () => GlassRenderDiagnostics['webglStatus'];
  /** Pass to useLiveBackdropLens: stages the newest frame for rAF-aligned upload + draw. */
  onFrame: (
    pixels: Uint8Array,
    width: number,
    height: number,
    capturedRect?: BackdropRect,
    viewportWidth?: number
  ) => boolean;
  /** Pass to useLiveBackdropLens: true once after the GPU context was restored (texture gone). */
  wantsFreshFrame: () => boolean;
  /** Perceptual lightness (0..1) of the last captured backdrop, for diagnostics. */
  frameLightness: () => number | null;
  /** Mean hex colour of the last captured backdrop, for diagnostics. */
  frameColor: () => string | null;
  setParams: (params: LensParams) => void;
  setGeometry: (sources: LensGeometrySources | null) => void;
}

/**
 * Runs the island's single WebGL2 Liquid Glass lens on `canvasRef`.
 *
 * Frame synchronization:
 * - Incoming backdrop frames are staged in a bounded single-slot `LatestFrameQueue` (depth <= 1).
 * - If multiple frames arrive before the next display vsync, obsolete frames are dropped without
 *   invoking `gl.texSubImage2D` or `gl.generateMipmap`.
 * - Texture upload and shader draw run back-to-back inside ONE `requestAnimationFrame` callback,
 *   aligned to the compositor deadline. Draws on demand only; nothing runs at rest.
 */
export function useLiquidGlassLensGL(
  enabled: boolean,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  options: LiquidGlassLensGLOptions = {}
): LiquidGlassLensGL {
  const [supported, setSupported] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const rendererRef = useRef<LiquidGlassLensRenderer | null>(null);
  const currentParamsRef = useRef<LensParams | null>(null);
  const targetParamsRef = useRef<LensParams | null>(null);
  const paramsSettledRef = useRef(true);
  const lastParamsMsRef = useRef(0);
  const reducedMotionRef = useRef(Boolean(options.reducedMotion));
  reducedMotionRef.current = Boolean(options.reducedMotion);
  const geometryRef = useRef<LensGeometrySources | null>(null);
  const pendingQueueRef = useRef(new LatestFrameQueue());
  const rafRef = useRef(0);
  const unsubRef = useRef<(() => void)[]>([]);
  const freshRef = useRef(false);
  const sampleRef = useRef<FrameBackdropSample | null>(null);
  const lastSampleScanAtRef = useRef(0);
  const lastPublishedRef = useRef<PublishedBackdropSample | null>(null);
  const onBackdropSampleRef = useRef(options.onBackdropSample);
  onBackdropSampleRef.current = options.onBackdropSample;
  const lensCanvasRef = options.lensCanvasRef;
  const targetSizeRef = useRef(options.targetSize ?? null);
  targetSizeRef.current = options.targetSize ?? null;
  const uploadedRectRef = useRef<{ rect: BackdropRect; viewportWidth: number } | null>(null);
  const webglStatusRef = useRef<GlassRenderDiagnostics['webglStatus']>('disabled');

  const draw = useCallback(() => {
    rafRef.current = 0;
    const r = rendererRef.current;
    const g = geometryRef.current;
    const target = targetParamsRef.current;
    const canvas = canvasRef.current;
    if (!r || !r.usable || !g || !target || !canvas) {
      pendingQueueRef.current.clear();
      return;
    }

    let p = currentParamsRef.current;
    if (!p || reducedMotionRef.current) {
      p = cloneLensParams(target);
      currentParamsRef.current = p;
      paramsSettledRef.current = true;
    } else if (!paramsSettledRef.current) {
      const nowMs = performance.now();
      const dtSec = lastParamsMsRef.current > 0 ? Math.min(0.05, Math.max(0.001, (nowMs - lastParamsMsRef.current) / 1000)) : 1 / 60;
      lastParamsMsRef.current = nowMs;
      const step = stepLensParams(p, target, dtSec, p);
      paramsSettledRef.current = step.settled;
    }

    // Consume at most ONE latest backdrop frame inside rAF so texture upload + mipmap + draw
    // execute back-to-back in a single compositor frame and superseded frames never hit the GPU.
    const pending = pendingQueueRef.current.take();
    if (pending) {
      r.upload(pending.pixels, pending.width, pending.height);
      if (pending.capturedRect) {
        uploadedRectRef.current = {
          rect: pending.capturedRect,
          viewportWidth: pending.viewportWidth ?? window.innerWidth,
        };
      } else {
        uploadedRectRef.current = null;
      }
      const now = performance.now();
      if (!sampleRef.current || now - lastSampleScanAtRef.current >= BACKDROP_SAMPLE_MIN_MS) {
        lastSampleScanAtRef.current = now;
        const sample = backdropSampleFromFrame(pending.pixels, pending.width, pending.height);
        sampleRef.current = sample;
        const cb = onBackdropSampleRef.current;
        if (cb && shouldPublishBackdropSample(lastPublishedRef.current, sample.lightness, now)) {
          lastPublishedRef.current = {
            luminance: sample.lightness,
            color: sample.color,
            atMs: now,
          };
          cb({ luminance: sample.lightness, color: sample.color });
        }
      }
    }

    // Never resize or draw the WebGL2 canvas while no live backdrop texture exists (CSS fallback
    // is active and the canvas is opacity: 0 — drawing here would stall D3D11/ANGLE on every frame).
    if (!r.hasBackdrop) {
      paramsSettledRef.current = true;
      currentParamsRef.current = cloneLensParams(target);
      return;
    }
    const w = g.width.get();
    const h = g.height.get();
    if (!(w > 1 && h > 1)) return;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);

    // READ layout BEFORE mutating `canvas.width/height` or `canvas.style.*` so the browser never
    // triggers a forced synchronous Layout reflow inside `requestAnimationFrame`!
    let texRect: { x: number; y: number; w: number; h: number } | undefined;
    const uploaded = uploadedRectRef.current;
    const lensEl = lensCanvasRef?.current;
    if (uploaded && lensEl) {
      const lr = lensEl.getBoundingClientRect();
      if (lr.width >= 4 && lr.height >= 4) {
        const adjusted = adjustCapturedRectForViewportResize(
          uploaded.rect,
          uploaded.viewportWidth,
          window.innerWidth
        );
        texRect = computeBackdropTexRect(
          { x: lr.left, y: lr.top, width: lr.width, height: lr.height },
          adjusted
        );
      }
    }

    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    // Jump directly to the spring's destination backing-buffer bucket on growth so ANGLE/D3D11
    // reallocates the WebGL2 drawing buffer ONCE per expansion instead of 3-4 times mid-spring,
    // and keep normal expanded buffers (~768x384, ~1.18 MB) warm across hover/collapse cycles.
    const BUCKET = 128;
    const ts = targetSizeRef.current;
    const targetBw = ts ? Math.max(bw, Math.round(ts.width * dpr)) : bw;
    const targetBh = ts ? Math.max(bh, Math.round(ts.height * dpr)) : bh;
    const needsGrow = canvas.width < bw || canvas.height < bh;
    const needsShrink =
      (canvas.width > 1024 && bw * 2 < canvas.width) ||
      (canvas.height > 640 && bh * 2 < canvas.height);
    if (needsGrow || needsShrink || !canvas.style.width) {
      const desiredW = needsGrow ? targetBw : bw;
      const desiredH = needsGrow ? targetBh : bh;
      const capW = Math.max(BUCKET, Math.ceil(desiredW / BUCKET) * BUCKET);
      const capH = Math.max(BUCKET, Math.ceil(desiredH / BUCKET) * BUCKET);
      r.beginFrame(capW, capH);
      canvas.style.width = `${(capW / dpr).toFixed(2)}px`;
      canvas.style.height = `${(capH / dpr).toFixed(2)}px`;
    }
    r.draw({
      width: w,
      height: h,
      dpr,
      margin: LENS_MARGIN_PX,
      shape: lensShapeFor(w, h, g.radius.get(), g.attach.get()),
      params: p,
      reveal: g.reveal.get(),
      viewport: { x: 0, y: 0 },
      texRect,
      pointer: {
        x: g.pointerX?.get() ?? 0.5,
        y: g.pointerY?.get() ?? 0.3,
        mix: g.pointerMix?.get() ?? 0,
      },
    });
    if (!paramsSettledRef.current) {
      rafRef.current = requestAnimationFrame(draw);
    }
  }, [canvasRef, lensCanvasRef]);

  const requestDraw = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => {
    if (!enabled) {
      webglStatusRef.current = 'disabled';
      pendingQueueRef.current.clear();
      setSupported(false);
      setContextLost(false);
      sampleRef.current = null;
      lastSampleScanAtRef.current = 0;
      lastPublishedRef.current = null;
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new LiquidGlassLensRenderer(canvas);
    if (!renderer.ok) {
      webglStatusRef.current = 'unavailable';
      renderer.dispose();
      setSupported(false);
      setContextLost(false);
      return;
    }
    rendererRef.current = renderer;
    webglStatusRef.current = 'active';
    // Context lost: immediately expose fallback layers and discard queued pixel buffers.
    renderer.onContextLost = () => {
      webglStatusRef.current = 'context-lost';
      pendingQueueRef.current.clear();
      setContextLost(true);
    };
    // Context lost and rebuilt (driver reset, GPU switch): ask the capture for a full frame.
    renderer.onRestored = () => {
      webglStatusRef.current = 'active';
      freshRef.current = true;
      setContextLost(false);
      requestDraw();
    };
    // Moving to a monitor with another scale: redraw at the new device pixel ratio.
    let mq: MediaQueryList | null = null;
    const onDpr = () => {
      mq?.removeEventListener('change', onDpr);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      mq.addEventListener('change', onDpr);
      requestDraw();
    };
    onDpr();
    setSupported(true);
    setContextLost(false);
    requestDraw();
    return () => {
      mq?.removeEventListener('change', onDpr);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      pendingQueueRef.current.clear();
      rendererRef.current = null;
      renderer.dispose();
      webglStatusRef.current = 'disabled';
      setSupported(false);
      setContextLost(false);
    };
  }, [enabled, canvasRef, requestDraw]);

  const onFrame = useCallback(
    (
      pixels: Uint8Array,
      width: number,
      height: number,
      capturedRect?: BackdropRect,
      viewportWidth?: number
    ) => {
      const r = rendererRef.current;
      if (!r || !r.usable) return false;
      pendingQueueRef.current.push({ pixels, width, height, capturedRect, viewportWidth });
      requestDraw();
      return true;
    },
    [requestDraw]
  );

  const setParams = useCallback(
    (params: LensParams) => {
      targetParamsRef.current = params;
      if (!currentParamsRef.current || reducedMotionRef.current) {
        currentParamsRef.current = cloneLensParams(params);
        paramsSettledRef.current = true;
      } else {
        paramsSettledRef.current = false;
        lastParamsMsRef.current = performance.now();
      }
      requestDraw();
    },
    [requestDraw]
  );

  const setGeometry = useCallback(
    (sources: LensGeometrySources | null) => {
      for (const off of unsubRef.current) off();
      unsubRef.current = [];
      geometryRef.current = sources;
      if (sources) {
        unsubRef.current = [
          sources.width.on('change', requestDraw),
          sources.height.on('change', requestDraw),
          sources.radius.on('change', requestDraw),
          sources.attach.on('change', requestDraw),
          sources.reveal.on('change', requestDraw),
          ...(sources.pointerX ? [sources.pointerX.on('change', requestDraw)] : []),
          ...(sources.pointerY ? [sources.pointerY.on('change', requestDraw)] : []),
          ...(sources.pointerMix ? [sources.pointerMix.on('change', requestDraw)] : []),
        ];
      }
      requestDraw();
    },
    [requestDraw]
  );

  useEffect(
    () => () => {
      for (const off of unsubRef.current) off();
      unsubRef.current = [];
    },
    []
  );

  const wantsFreshFrame = useCallback(() => {
    const v = freshRef.current;
    freshRef.current = false;
    return v;
  }, []);

  const frameLightness = useCallback(() => sampleRef.current?.lightness ?? null, []);
  const frameColor = useCallback(() => sampleRef.current?.color ?? null, []);
  const webglStatus = useCallback(() => webglStatusRef.current, []);

  return {
    supported,
    ready: supported && !contextLost,
    contextLost,
    webglStatus,
    onFrame,
    wantsFreshFrame,
    frameLightness,
    frameColor,
    setParams,
    setGeometry,
  };
}
