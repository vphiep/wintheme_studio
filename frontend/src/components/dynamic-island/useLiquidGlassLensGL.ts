import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { MotionValue } from 'framer-motion';
import { LiquidGlassLensRenderer } from '../../design-system/liquid-glass/LiquidGlassLensRenderer.ts';
import {
  backdropLightness,
  LENS_MARGIN_PX,
  lensShapeFor,
  type LensParams,
} from '../../design-system/liquid-glass/liquidGlassLens.ts';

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

export interface LiquidGlassLensGL {
  /** WebGL2 lens is up; while frames flow, it replaces the CSS/SVG glass layers. */
  ready: boolean;
  /** Pass to useLiveBackdropLens: takes each captured frame into the lens texture. */
  onFrame: (pixels: Uint8Array, width: number, height: number) => boolean;
  /** Pass to useLiveBackdropLens: true once after the GPU context was restored (texture gone). */
  wantsFreshFrame: () => boolean;
  /** Perceptual lightness (0..1) of the last captured backdrop, for diagnostics. */
  frameLightness: () => number | null;
  setParams: (params: LensParams) => void;
  setGeometry: (sources: LensGeometrySources | null) => void;
}

/**
 * Runs the island's WebGL Liquid Glass lens on `canvasRef`. Draws only when something changes:
 * a captured frame, a geometry spring, the reveal or the parameters.
 */
export function useLiquidGlassLensGL(
  enabled: boolean,
  canvasRef: RefObject<HTMLCanvasElement | null>
): LiquidGlassLensGL {
  const [ready, setReady] = useState(false);
  const rendererRef = useRef<LiquidGlassLensRenderer | null>(null);
  const paramsRef = useRef<LensParams | null>(null);
  const geometryRef = useRef<LensGeometrySources | null>(null);
  const rafRef = useRef(0);
  const unsubRef = useRef<(() => void)[]>([]);
  const freshRef = useRef(false);
  const lightnessRef = useRef<number | null>(null);

  const draw = useCallback(() => {
    rafRef.current = 0;
    const r = rendererRef.current;
    const g = geometryRef.current;
    const p = paramsRef.current;
    if (!r || !r.usable || !g || !p) return;
    const w = g.width.get();
    const h = g.height.get();
    if (!(w > 1 && h > 1)) return;
    r.draw({
      width: w,
      height: h,
      dpr: Math.min(2.5, window.devicePixelRatio || 1),
      margin: LENS_MARGIN_PX,
      shape: lensShapeFor(w, h, g.radius.get(), g.attach.get()),
      params: p,
      reveal: g.reveal.get(),
      pointer: {
        x: g.pointerX?.get() ?? 0.5,
        y: g.pointerY?.get() ?? 0.3,
        mix: g.pointerMix?.get() ?? 0,
      },
    });
  }, []);

  const requestDraw = useCallback(() => {
    if (!rafRef.current) rafRef.current = requestAnimationFrame(draw);
  }, [draw]);

  useEffect(() => {
    if (!enabled) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new LiquidGlassLensRenderer(canvas);
    if (!renderer.ok) {
      renderer.dispose();
      return;
    }
    rendererRef.current = renderer;
    // Context lost and rebuilt (driver reset, GPU switch): ask the capture for a full frame.
    renderer.onRestored = () => {
      freshRef.current = true;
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
    setReady(true);
    requestDraw();
    return () => {
      mq?.removeEventListener('change', onDpr);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
      rendererRef.current = null;
      renderer.dispose();
      setReady(false);
    };
  }, [enabled, canvasRef, requestDraw]);

  const onFrame = useCallback(
    (pixels: Uint8Array, width: number, height: number) => {
      const r = rendererRef.current;
      if (!r || !r.usable) return false;
      r.upload(pixels, width, height);
      lightnessRef.current = backdropLightness(pixels, width, height);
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

  const frameLightness = useCallback(() => lightnessRef.current, []);

  return { ready, onFrame, wantsFreshFrame, frameLightness, setParams, setGeometry };
}

