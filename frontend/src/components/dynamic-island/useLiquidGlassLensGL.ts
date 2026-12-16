import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { MotionValue } from 'framer-motion';
import { LiquidGlassLensRenderer } from '../../design-system/liquid-glass/LiquidGlassLensRenderer.ts';
import {
  backdropSampleFromFrame,
  LENS_MARGIN_PX,
  lensShapeFor,
  type FrameBackdropSample,
  type GlassRenderDiagnostics,
  type LensParams,
} from '../../design-system/liquid-glass/liquidGlassLens.ts';

/** Minimum time between behind-glass typography samples so video frames never drive React renders. */
const BACKDROP_SAMPLE_MIN_MS = 100;
const BACKDROP_LIGHTNESS_DELTA = 0.03;
const BACKDROP_CHANNEL_DELTA = 12;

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
  /** Pass to useLiveBackdropLens: takes each captured frame into the lens texture. */
  onFrame: (pixels: Uint8Array, width: number, height: number) => boolean;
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
 * Runs the island's WebGL Liquid Glass lens on `canvasRef`. Draws only when something changes:
 * a captured frame, a geometry spring, the reveal or the parameters.
 */
export function useLiquidGlassLensGL(
  enabled: boolean,
  canvasRef: RefObject<HTMLCanvasElement | null>,
  options: LiquidGlassLensGLOptions = {}
): LiquidGlassLensGL {
  const [supported, setSupported] = useState(false);
  const [contextLost, setContextLost] = useState(false);
  const rendererRef = useRef<LiquidGlassLensRenderer | null>(null);
  const paramsRef = useRef<LensParams | null>(null);
  const geometryRef = useRef<LensGeometrySources | null>(null);
  const rafRef = useRef(0);
  const unsubRef = useRef<(() => void)[]>([]);
  const freshRef = useRef(false);
  const sampleRef = useRef<FrameBackdropSample | null>(null);
  const lastPublishedRef = useRef<{ at: number; sample: FrameBackdropSample } | null>(null);
  const onBackdropSampleRef = useRef(options.onBackdropSample);
  onBackdropSampleRef.current = options.onBackdropSample;
  const webglStatusRef = useRef<GlassRenderDiagnostics['webglStatus']>('disabled');

  const draw = useCallback(() => {
    rafRef.current = 0;
    const r = rendererRef.current;
    const g = geometryRef.current;
    const p = paramsRef.current;
    const canvas = canvasRef.current;
    // Never resize or draw the WebGL2 canvas while no live backdrop texture exists (CSS fallback
    // is active and the canvas is opacity: 0 — drawing here would stall D3D11/ANGLE on every frame).
    if (!r || !r.usable || !r.hasBackdrop || !g || !p || !canvas) return;
    const w = g.width.get();
    const h = g.height.get();
    if (!(w > 1 && h > 1)) return;
    const dpr = Math.min(2.5, window.devicePixelRatio || 1);
    const bw = Math.max(1, Math.round(w * dpr));
    const bh = Math.max(1, Math.round(h * dpr));
    // Quantize the WebGL2 backing buffer in 128px device-pixel buckets so continuous spring
    // morphing never reallocates the ANGLE/D3D11 drawing buffer on every animation frame.
    const BUCKET = 128;
    const needsGrow = canvas.width < bw || canvas.height < bh;
    const needsShrink =
      (canvas.width > 256 && bw * 2 < canvas.width) ||
      (canvas.height > 128 && bh * 2 < canvas.height);
    if (needsGrow || needsShrink || !canvas.style.width) {
      const capW = Math.max(BUCKET, Math.ceil(bw / BUCKET) * BUCKET);
      const capH = Math.max(BUCKET, Math.ceil(bh / BUCKET) * BUCKET);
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
      pointer: {
        x: g.pointerX?.get() ?? 0.5,
        y: g.pointerY?.get() ?? 0.3,
        mix: g.pointerMix?.get() ?? 0,
      },
    });
  }, [canvasRef]);

  const requestDraw = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => {
    if (!enabled) {
      webglStatusRef.current = 'disabled';
      setSupported(false);
      setContextLost(false);
      sampleRef.current = null;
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
    // Context lost: immediately expose fallback layers instead of leaving a blank canvas.
    renderer.onContextLost = () => {
      webglStatusRef.current = 'context-lost';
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
      rendererRef.current = null;
      renderer.dispose();
      webglStatusRef.current = 'disabled';
      setSupported(false);
      setContextLost(false);
    };
  }, [enabled, canvasRef, requestDraw]);

  const onFrame = useCallback(
    (pixels: Uint8Array, width: number, height: number) => {
      const r = rendererRef.current;
      if (!r || !r.usable) return false;
      r.upload(pixels, width, height);
      const sample = backdropSampleFromFrame(pixels, width, height);
      sampleRef.current = sample;
      const cb = onBackdropSampleRef.current;
      if (cb) {
        const now = performance.now();
        const prev = lastPublishedRef.current;
        const elapsedOk = !prev || now - prev.at >= BACKDROP_SAMPLE_MIN_MS;
        const moved =
          !prev ||
          Math.abs(sample.lightness - prev.sample.lightness) > BACKDROP_LIGHTNESS_DELTA ||
          Math.abs(sample.r - prev.sample.r) > BACKDROP_CHANNEL_DELTA ||
          Math.abs(sample.g - prev.sample.g) > BACKDROP_CHANNEL_DELTA ||
          Math.abs(sample.b - prev.sample.b) > BACKDROP_CHANNEL_DELTA;
        if (elapsedOk && moved) {
          lastPublishedRef.current = { at: now, sample };
          cb({ luminance: sample.lightness, color: sample.color });
        }
      }
      requestDraw();
      return true;
    },
    [requestDraw]
  );

  const setParams = useCallback(
    (params: LensParams) => {
      paramsRef.current = params;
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

