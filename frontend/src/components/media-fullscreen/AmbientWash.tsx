import { useEffect, useRef } from 'react';
import { AMBIENT_WASH } from './fullscreenBackdrop';

/** The wash has no detail left after its blur: this many pixels across is plenty. */
const WASH_WIDTH = 256;

/**
 * The artwork as a soft wash of colour. The blur is rendered once per cover into a small canvas
 * that the browser enlarges; the same blur as a CSS filter sits under an animated scene, where it
 * is part of every frame's composition at full screen size.
 */
export function AmbientWash({ src, saturate = 1 }: { src: string; /** Factor on the wash's own saturation. */ saturate?: number }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    let alive = true;
    const image = new Image();
    const paint = () => {
      if (!alive || !image.naturalWidth) return;
      // The player's frame: the whole screen, or a screen of another shape in the Studio.
      const { clientWidth: width, clientHeight: height } = canvas;
      if (!width || !height) return;
      const k = WASH_WIDTH / width;
      canvas.width = WASH_WIDTH;
      canvas.height = Math.max(1, Math.round(height * k));
      // `object-fit: cover`
      const scale = Math.max(canvas.width / image.naturalWidth, canvas.height / image.naturalHeight);
      const w = image.naturalWidth * scale;
      const h = image.naturalHeight * scale;
      ctx.filter = `blur(${AMBIENT_WASH.blurPx * k}px) saturate(${AMBIENT_WASH.saturate * saturate})`;
      ctx.drawImage(image, (canvas.width - w) / 2, (canvas.height - h) / 2, w, h);
    };
    image.onload = paint;
    image.src = src;
    const ro = new ResizeObserver(paint);
    ro.observe(canvas);
    return () => {
      alive = false;
      ro.disconnect();
    };
  }, [src, saturate]);

  return <canvas ref={canvasRef} aria-hidden className="h-full w-full" />;
}
