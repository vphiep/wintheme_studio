import { useEffect, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { animate, useMotionValue, type ValueAnimationTransition } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import {
  AmbientLighting as DynamicAmbientLighting,
  useAmbientColor,
} from '../../design-system/ambient-color';
import {
  useResolvedGlassMaterial,
  type GlassMaterialInput,
} from '../../design-system/liquid-glass';
import type {
  AudioSpectrumFrame,
  GlassMaterialVariant,
  LightingStudioConfig,
} from '../../types/liquidGlass';
import { AudioReactiveGlow } from './lighting/AudioReactiveGlow';
import { GlassReflection } from './lighting/GlassReflection';
import { AudioVisualizer } from './visualizer/AudioVisualizer';
import {
  resolveAdaptiveVisualizerPalette,
  type VisualizerBackgroundSample,
} from './visualizer/AdaptiveVisualizerColorEngine';
import { buildNotchPaths, NOTCH_EAR_PX } from './notch/notchGeometry';

export { buildNotchPaths, NOTCH_EAR_PX };

interface DynamicIslandGlassProps {
  children: ReactNode;
  variant?: GlassMaterialVariant;
  tone?: 'dark' | 'light' | 'adaptive';
  silhouette?: 'notch' | 'dynamic_island';
  animationSpeed?: number;
  isDesktopOverlay?: boolean;
  hasMediaSession?: boolean;
  artworkUrl?: string;
  width: number;
  height: number;
  radius: number;
  hovered: boolean;
  pressed: boolean;
  isPlaying: boolean;
  visualizerActive: boolean;
  lighting: LightingStudioConfig;
  spectrum?: AudioSpectrumFrame;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onMouseMove: () => void;
  onClick: () => void;
}

/**
 * Single-authority clipping Liquid Glass Dynamic Island & MacBook Notch container.
 * Consumes ONE shared LiquidGlassMaterial Engine + Dynamic Ambient Color Engine across
 * the main body AND both left/right curved edges simultaneously.
 */
export function DynamicIslandGlass({
  children,
  variant = 'regular',
  tone = 'adaptive',
  silhouette = 'dynamic_island',
  animationSpeed = 1.0,
  isDesktopOverlay = false,
  hasMediaSession = false,
  artworkUrl,
  width,
  height,
  radius,
  hovered,
  pressed,
  isPlaying,
  visualizerActive,
  lighting,
  spectrum,
  onMouseEnter,
  onMouseLeave,
  onMouseMove,
  onClick,
}: DynamicIslandGlassProps) {
  const { getSpring, reducedMotion } = useMotionEngine();
  const rawSpring = getSpring('bouncy');
  const clampedSpeed = Math.max(0.5, Math.min(2.0, animationSpeed));
  const spring: ValueAnimationTransition<number> = reducedMotion
    ? { duration: 0.08, ease: 'linear' }
    : {
        type: 'spring',
        stiffness: Math.round(rawSpring.stiffness * clampedSpeed),
        damping: Math.round(rawSpring.damping * Math.sqrt(clampedSpeed)),
        mass: rawSpring.mass,
      };
  void accessibleSpring;
  const isNotchSilhouette = silhouette === 'notch';
  const targetOuterW = isNotchSilhouette ? width + NOTCH_EAR_PX * 2 : width;

  // First resolve base surface polarity from the shared LiquidGlassMaterial Engine
  const baseGlass = useResolvedGlassMaterial({
    preset: variant,
    borderRadius: radius,
    appearance: tone,
    opacity: isDesktopOverlay ? 0.56 : undefined,
  });

  // Resolve Dynamic Ambient Color Engine synced with playback, WASAPI spectrum & palette cache
  const ambient = useAmbientColor({
    scopeId: 'dynamic-island',
    isLightSurface: baseGlass.isLightSurface,
    audio: {
      bass: spectrum?.bass ?? 0,
      rms: spectrum?.amplitude ?? 0,
      treble: spectrum?.treble ?? 0,
      beat: spectrum?.beat ?? 0,
      playing: isPlaying,
    },
  });

  useEffect(() => {
    ambient.setSource(hasMediaSession ? (artworkUrl ?? null) : null);
  }, [hasMediaSession, artworkUrl, ambient.setSource]);

  const ambientActiveForMedia =
    ambient.enabled &&
    (hasMediaSession ||
      ambient.preset === 'youtube-ambient' ||
      ambient.preset === 'apple-music-ambient');

  // Re-resolve ONE shared LiquidGlassMaterial optical surface across the whole container & edges
  const integratedGlassInput: GlassMaterialInput = useMemo(
    () => ({
      preset: variant,
      borderRadius: radius,
      appearance: tone,
      tint: ambientActiveForMedia ? ambient.palette.primary : lighting.primary_color,
      brightness: ambient.enabled
        ? Math.max(
            0.75,
            Math.min(1.4, baseGlass.config.brightness * ambient.visuals.brightnessFactor)
          )
        : undefined,
      opacity: isDesktopOverlay ? 0.62 : undefined,
    }),
    [
      variant,
      radius,
      tone,
      ambientActiveForMedia,
      ambient.palette.primary,
      ambient.enabled,
      ambient.visuals.brightnessFactor,
      lighting.primary_color,
      baseGlass.config.brightness,
      isDesktopOverlay,
    ]
  );

  const resolved = useResolvedGlassMaterial(integratedGlassInput);
  const isLight = resolved.isLightSurface;

  const backgroundSample: VisualizerBackgroundSample = useMemo(
    () => ({
      baseBgHex: ambientActiveForMedia
        ? isLight
          ? '#DCE5F2'
          : ambient.palette.background
        : isLight
        ? '#DCE5F2'
        : '#0B1220',
      gradientStops: ambientActiveForMedia
        ? [
            ambient.palette.dominant,
            ambient.palette.primary,
            ambient.palette.secondary,
            ambient.palette.background,
          ]
        : [lighting.primary_color, lighting.secondary_color],
      isLightSurface: isLight,
      isNotchSilhouette,
    }),
    [
      isNotchSilhouette,
      isLight,
      ambientActiveForMedia,
      ambient.palette.dominant,
      ambient.palette.primary,
      ambient.palette.secondary,
      ambient.palette.background,
      lighting.primary_color,
      lighting.secondary_color,
    ]
  );

  const adaptivePalette = useMemo(
    () =>
      resolveAdaptiveVisualizerPalette({
        config: lighting,
        ambientPalette: ambient.palette,
        ambientEnabled: ambient.enabled,
        background: backgroundSample,
      }),
    [lighting, ambient.palette, ambient.enabled, backgroundSample]
  );

  // Harmonize 3D visualizer colors smoothly without recreating the WebGL renderer
  const harmonizedLighting: LightingStudioConfig = useMemo(() => {
    if (!ambient.enabled && lighting.color_mode === 'custom') return lighting;
    return {
      ...lighting,
      primary_color: adaptivePalette.primary,
      secondary_color: adaptivePalette.secondary,
      accent_color: adaptivePalette.accent,
    };
  }, [
    ambient.enabled,
    lighting,
    adaptivePalette.primary,
    adaptivePalette.secondary,
    adaptivePalette.accent,
  ]);

  // Imperative Motion spring driving size & continuous Notch clip-path in exact lockstep (0 React re-renders)
  const wMv = useMotionValue(targetOuterW);
  const hMv = useMotionValue(height);
  const rMv = useMotionValue(radius);
  const scaleMv = useMotionValue(1);

  const motionOuterRef = useRef<HTMLDivElement | null>(null);
  const clipContainerRef = useRef<HTMLDivElement | null>(null);
  const edgeSvgRef = useRef<SVGSVGElement | null>(null);
  const edgePathRef = useRef<SVGPathElement | null>(null);
  const shadowSvgRef = useRef<SVGSVGElement | null>(null);
  const shadowPathRef = useRef<SVGPathElement | null>(null);
  const isNotchRef = useRef(isNotchSilhouette);
  isNotchRef.current = isNotchSilhouette;

  const syncGeometryToDom = () => {
    const outerEl = motionOuterRef.current;
    const clipEl = clipContainerRef.current;
    if (!outerEl || !clipEl) return;

    const w = Math.max(40, wMv.get());
    const h = Math.max(24, hMv.get());
    const r = Math.max(4, rMv.get());

    outerEl.style.width = `${w}px`;
    outerEl.style.height = `${h}px`;

    if (isNotchRef.current) {
      const innerW = Math.max(40, w - NOTCH_EAR_PX * 2);
      const { fillPath, edgePath } = buildNotchPaths(innerW, h, r, NOTCH_EAR_PX);
      const pathFn = `path("${fillPath}")`;
      clipEl.style.clipPath = pathFn;
      clipEl.style.setProperty('-webkit-clip-path', pathFn);
      clipEl.style.borderRadius = '0px';
      if (edgeSvgRef.current && edgePathRef.current) {
        edgeSvgRef.current.setAttribute('viewBox', `0 0 ${w.toFixed(2)} ${h.toFixed(2)}`);
        edgePathRef.current.setAttribute('d', edgePath);
      }
      if (shadowSvgRef.current && shadowPathRef.current) {
        shadowSvgRef.current.setAttribute('viewBox', `0 0 ${w.toFixed(2)} ${h.toFixed(2)}`);
        shadowPathRef.current.setAttribute('d', fillPath);
      }
    } else {
      clipEl.style.clipPath = '';
      clipEl.style.setProperty('-webkit-clip-path', '');
      clipEl.style.borderRadius = `${r}px`;
    }
  };

  useLayoutEffect(() => {
    syncGeometryToDom();
    const u1 = wMv.on('change', syncGeometryToDom);
    const u2 = hMv.on('change', syncGeometryToDom);
    const u3 = rMv.on('change', syncGeometryToDom);
    return () => {
      u1();
      u2();
      u3();
    };
  }, [isNotchSilhouette]);

  useEffect(() => {
    const c1 = animate(wMv, targetOuterW, spring);
    const c2 = animate(hMv, height, spring);
    const c3 = animate(rMv, radius, spring);
    return () => {
      c1.stop();
      c2.stop();
      c3.stop();
    };
  }, [targetOuterW, height, radius, animationSpeed, reducedMotion]);

  useEffect(() => {
    const targetScale =
      pressed && !reducedMotion
        ? 0.975
        : hovered && !reducedMotion && !isNotchSilhouette
        ? 1.012
        : 1;
    const c = animate(scaleMv, targetScale, spring);
    const u = scaleMv.on('change', (v) => {
      if (motionOuterRef.current) {
        motionOuterRef.current.style.transform = v === 1 ? '' : `scale(${v})`;
      }
    });
    return () => {
      c.stop();
      u();
    };
  }, [pressed, hovered, isNotchSilhouette, reducedMotion, animationSpeed]);

  // LAYER 1: Single authoritative outer hairline edge
  const outerEdgeBorderColor = isLight
    ? hovered
      ? 'rgba(255, 255, 255, 0.70)'
      : 'rgba(255, 255, 255, 0.52)'
    : hovered
    ? 'rgba(255, 255, 255, 0.22)'
    : 'rgba(255, 255, 255, 0.14)';

  const outerEdgeBorder = `1px solid ${outerEdgeBorderColor}`;

  // LAYER 2 & 3: Top specular rim + subtle inner depth reflection
  const topAndInnerHighlight = isLight
    ? 'inset 0 1px 0 rgba(255, 255, 255, 0.78), inset 0 -1px 0 rgba(15, 23, 42, 0.05)'
    : 'inset 0 1px 0 rgba(255, 255, 255, 0.20), inset 0 -1px 0 rgba(255, 255, 255, 0.04)';

  // LAYER 4: Soft unclipped ambient shadow matching full silhouette.
  // Notch: a separate, *static* blurred copy of the notch path sits under the glass. A CSS
  // `filter: drop-shadow()` on the container would have to re-render the whole subtree
  // (including the animating WebGL visualizer) into an offscreen surface and re-blur it every
  // frame, which drove the GPU process to 600-800 MB.
  const notchShadow = isLight
    ? { color: 'rgba(15, 23, 42, 0.16)', dy: 12, blur: 12 }
    : { color: 'rgba(0, 0, 0, 0.44)', dy: 14, blur: 13 };
  const boxShadowCss = isLight
    ? '0 14px 32px -8px rgba(15, 23, 42, 0.18), 0 4px 12px -2px rgba(15, 23, 42, 0.08)'
    : '0 16px 36px -8px rgba(0, 0, 0, 0.42), 0 4px 12px -2px rgba(0, 0, 0, 0.22)';

  const colorTransitionMs = Math.max(
    180,
    ambient.config.transitionDurationMs ?? lighting.color_transition_ms ?? 900
  );

  return (
    <div
      ref={motionOuterRef}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onMouseMove={onMouseMove}
      onClick={onClick}
      style={{
        width: targetOuterW,
        height,
        ...(isNotchSilhouette ? null : { boxShadow: boxShadowCss }),
        borderRadius: isNotchSilhouette ? 0 : radius,
        willChange: 'width, height, transform',
      }}
      className="relative select-none"
    >
      {isNotchSilhouette && (
        <svg
          ref={shadowSvgRef}
          aria-hidden
          viewBox={`0 0 ${targetOuterW} ${height}`}
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          style={{
            transform: `translateY(${notchShadow.dy}px)`,
            filter: `blur(${notchShadow.blur}px)`,
          }}
        >
          <path
            ref={shadowPathRef}
            d={buildNotchPaths(width, height, radius, NOTCH_EAR_PX).fillPath}
            fill={notchShadow.color}
          />
        </svg>
      )}

      {/* Unified Continuous Liquid Glass Surface (Main Body + Left/Right Curved Edges as ONE element) */}
      <div
        ref={clipContainerRef}
        style={{
          ...resolved.containerStyle,
          // The overlay window is transparent: WebView2 cannot see the desktop behind it, so a
          // backdrop blur here only re-blurs our own (mostly empty) pixels every frame while the
          // visualizer animates. The tinted glass fill still gives the frosted look.
          ...(isDesktopOverlay ? { backdropFilter: 'none', WebkitBackdropFilter: 'none' } : null),
          width: '100%',
          height: '100%',
          borderRadius: isNotchSilhouette ? 0 : radius,
          border: isNotchSilhouette ? 'none' : outerEdgeBorder,
          boxShadow: isNotchSilhouette ? 'none' : topAndInnerHighlight,
          color: resolved.textColor,
          isolation: 'isolate',
          overflow: 'hidden',
          transition: `background-color ${colorTransitionMs}ms cubic-bezier(0.22, 1, 0.36, 1), border-color 220ms ease, filter 280ms ease`,
        }}
        className="relative"
      >
        {/* Top Specular Bevel Sheen spanning full width including left & right curves */}
        {resolved.renderSpecularLayer && (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-0"
            style={{
              borderRadius: 'inherit',
              background: isLight
                ? 'linear-gradient(140deg, rgba(255,255,255,0.38) 0%, rgba(255,255,255,0.05) 42%, transparent 66%)'
                : 'linear-gradient(140deg, rgba(255,255,255,0.14) 0%, rgba(255,255,255,0.025) 40%, transparent 66%)',
            }}
          />
        )}

        {/* Synchronized Dynamic Ambient Color Layer flowing continuously from edge to edge */}
        {ambientActiveForMedia && (
          <DynamicAmbientLighting
            visuals={ambient.visuals}
            hovered={hovered}
            audio={{
              bass: spectrum?.bass ?? 0,
              rms: spectrum?.amplitude ?? 0,
              treble: spectrum?.treble ?? 0,
              beat: spectrum?.beat ?? 0,
              playing: isPlaying,
            }}
          />
        )}

        {/* Embedded Three.js 3D Audio Visualizer */}
        <AudioVisualizer
          config={harmonizedLighting}
          adaptivePalette={adaptivePalette}
          frame={spectrum}
          isPlaying={isPlaying}
          active={visualizerActive}
        />

        {/* Dynamic Specular Reflection across full glass width */}
        <GlassReflection
          frame={spectrum}
          isPlaying={isPlaying}
          hovered={hovered}
          reactivityEnabled={lighting.audio_reactivity_enabled}
        />

        {/* Subtle Inner Luminance */}
        <AudioReactiveGlow
          lighting={harmonizedLighting}
          frame={spectrum}
          isPlaying={isPlaying}
          radius={isNotchSilhouette ? 0 : radius}
        />

        {/* Foreground Content framed cleanly inside safe inner bounds while edges share full glass */}
        <div
          className="relative z-10 h-full w-full"
          style={
            isNotchSilhouette
              ? { paddingLeft: NOTCH_EAR_PX, paddingRight: NOTCH_EAR_PX }
              : undefined
          }
        >
          {children}
        </div>
      </div>

      {/* Continuous Liquid Glass Hairline Edge following left concave curve, bottom corners & right concave curve */}
      {isNotchSilhouette && (
        <svg
          ref={edgeSvgRef}
          aria-hidden
          viewBox={`0 0 ${targetOuterW} ${height}`}
          className="pointer-events-none absolute inset-0 z-20 h-full w-full overflow-visible"
        >
          <path
            ref={edgePathRef}
            d={buildNotchPaths(width, height, radius, NOTCH_EAR_PX).edgePath}
            fill="none"
            stroke={outerEdgeBorderColor}
            strokeWidth="1.15"
            strokeLinejoin="round"
            style={{ transition: 'stroke 220ms ease' }}
          />
        </svg>
      )}
    </div>
  );
}
