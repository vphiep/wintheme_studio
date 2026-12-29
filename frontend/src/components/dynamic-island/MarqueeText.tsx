import {
  createElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { alignSteppedMotion, glideTiming } from '../../animations/framePacing';
import { useMotionEngine } from '../../animations/motion-provider';

const GAP_PX = 40;
const HOLD_MS = 2200;
/** Comfortable reading speed; long titles take proportionally longer. */
const DEFAULT_SPEED_PX_S = 30;
const FADE_PX = 14;

interface MarqueeTextProps {
  children: ReactNode;
  className?: string;
  style?: CSSProperties;
  as?: 'p' | 'span' | 'div';
  title?: string;
  /** Pixels per second while scrolling. */
  speed?: number;
}

/**
 * Single-line text that stays still when it fits and, when it overflows, rests for a moment
 * then glides left until the whole text has passed, looping seamlessly (a second copy follows
 * the first with a gap). The motion is a compositor-only transform (Web Animations API), so it
 * costs no React renders, and it advances one pixel at a time: at this speed that is ~30 redraws
 * a second instead of one per display refresh. Falls back to an ellipsis when reduced motion is on.
 */
export function MarqueeText({
  children,
  className = '',
  style,
  as = 'p',
  title,
  speed = DEFAULT_SPEED_PX_S,
}: MarqueeTextProps) {
  const { reducedMotion } = useMotionEngine();
  const outerRef = useRef<HTMLElement | null>(null);
  const copyRef = useRef<HTMLSpanElement | null>(null);
  const trackRef = useRef<HTMLSpanElement | null>(null);
  /** Distance of one loop (text width + gap); 0 when the text fits. */
  const [distance, setDistance] = useState(0);
  const textKey =
    typeof children === 'string' || typeof children === 'number'
      ? String(children)
      : title ?? null;

  useLayoutEffect(() => {
    const outer = outerRef.current;
    const copy = copyRef.current;
    if (!outer || !copy) return;
    const measure = () => {
      const clientW = outer.clientWidth;
      if (clientW <= 0) {
        setDistance(0);
        return;
      }
      const textWidth = copy.scrollWidth;
      const overflow = textWidth - clientW;
      setDistance(overflow > 1 ? Math.ceil(textWidth + GAP_PX) : 0);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    ro.observe(copy);
    return () => ro.disconnect();
  }, [reducedMotion, textKey]);

  const scrolling = distance > 0 && !reducedMotion;

  useEffect(() => {
    const track = trackRef.current;
    if (!scrolling || !track || typeof track.animate !== 'function') return;
    const glide = glideTiming(distance, speed);
    const total = HOLD_MS + glide.durationMs;
    const animation = track.animate(
      [
        { transform: 'translate3d(0,0,0)', offset: 0 },
        { transform: 'translate3d(0,0,0)', offset: HOLD_MS / total, easing: glide.easing },
        { transform: `translate3d(${-distance}px,0,0)`, offset: 1 },
      ],
      { duration: total, iterations: Infinity }
    );
    alignSteppedMotion(track);
    return () => animation.cancel();
    // Restart from the resting position whenever the text itself changes.
  }, [scrolling, distance, speed, textKey]);

  const baseClass = className.replace(/(^|\s)truncate(?=\s|$)/g, ' ').trim();

  if (reducedMotion) {
    return createElement(as, { className: `${baseClass} truncate`, style, title }, children);
  }

  const mask = scrolling
    ? `linear-gradient(to right, transparent 0, #000 ${FADE_PX * 0.4}px, #000 calc(100% - ${FADE_PX}px), transparent 100%)`
    : undefined;

  return createElement(
    as,
    {
      ref: outerRef,
      className: `${baseClass} block w-full max-w-full min-w-0 overflow-hidden whitespace-nowrap`,
      style: {
        ...style,
        ...(scrolling ? { textAlign: 'left' as const, maskImage: mask, WebkitMaskImage: mask } : null),
      },
      title: title ?? textKey ?? undefined,
    },
    <span ref={trackRef} className={`inline-flex max-w-none ${scrolling ? 'will-change-transform' : ''}`} style={{ gap: GAP_PX }}>
      <span ref={copyRef} className="inline-block whitespace-nowrap">
        {children}
      </span>
      {scrolling && (
        <span aria-hidden className="inline-block whitespace-nowrap">
          {children}
        </span>
      )}
    </span>
  );
}
