import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type ReactNode,
} from 'react';
import { animate, cancelFrame, frame, useMotionValue, type ValueAnimationTransition } from 'framer-motion';
import { useMotionEngine } from '../../animations/motion-provider';
import { accessibleSpring } from '../../animations/reduced-motion';
import { resolveIslandShellSpring } from '../../animations/spring-physics';
import {
  AmbientLighting as DynamicAmbientLighting,
  DEFAULT_AMBIENT_COLOR_CONFIG,
  useAmbientColor,
} from '../../design-system/ambient-color';
import {
  blurAxisToOverlayBlurPx,
  blurAxisToWebGLBlurPx,
  blurIntensityToBlurAxis,
  buildRefractionMap,
  cssOpacityToOpacityAxis,
  DEFAULT_LIQUID_GLASS_THEME,
  MATERIAL_FAMILY_PRESETS,
  materialConfigFromSettings,
  normalizeIslandGlassSettings,
  opacityAxisToWebGLVeilBase,
  resolveIslandSurfacePolarity,
  resolveLiquidGlassOptics,
  useLiquidGlass,
  useResolvedGlassMaterial,
  type BackdropProbe,
  type GlassMaterialInput,
  type IslandGlassMaterialSettings,
} from '../../design-system/liquid-glass';
import { useIslandBackdrop } from './useIslandBackdrop';
import {
  INITIAL_LIVE_LENS_DIAGNOSTICS,
  useLiveBackdropLens,
  type LiveLensDiagnostics,
} from './useLiveBackdropLens';
import { useLiquidGlassLensGL } from './useLiquidGlassLensGL';
import {
  LENS_MARGIN_PX,
  glassFamilyFor,
  lensLabelShadow,
  lensSpillStyle,
  lensVeilAmount,
  resolveLensForeground,
  resolveLensParams,
  type GlassRenderDiagnostics,
} from '../../design-system/liquid-glass/liquidGlassLens.ts';
import { useForegroundTransition } from '../../design-system/liquid-glass/useForegroundTransition.ts';

/** Trailing settle debounce for CSS-fallback SVG masks so intermediate spring frames never spawn uncacheable SVG Documents. */
const MASK_SETTLE_DEBOUNCE_MS = 140;
import {
  EntranceAnimationController,
  type ContentChoreographyMode,
  type MaterialChoreographyMode,
} from '../../animations/entrance/EntranceAnimationController';
import {
  normalizeEntranceSettings,
  resolveEntranceConfig,
  type EntranceAnimationSettings,
  type EntrancePresetId,
  type EntranceStage,
} from '../../animations/entrance/entrance-presets';
import type {
  AudioSpectrumFrame,
  CosmicFluidAnimationMode,
  GlassMaterialVariant,
  IslandThemeId,
  LightingStudioConfig,
} from '../../types/liquidGlass';
import {
  getIslandTheme,
  getThemeSolidHex,
  resolveIslandControlTokens,
} from './islandThemes';
import { AudioReactiveGlow } from './lighting/AudioReactiveGlow';
import { glowColorFromArtwork, musicGlowStrength, musicGlowTarget, stepMusicGlow } from './lighting/musicEdgeGlow';
import { getLatestSpectrum, subscribeSpectrum } from '../../media/spectrumBus';
import { FramePacer, nextGridWait } from '../../animations/framePacing';
import type { IslandEdgeCue } from './notch/islandHudQueue';
import { GlassReflection } from './lighting/GlassReflection';
import { AudioVisualizer } from './visualizer/AudioVisualizer';
import { CosmicFluidArtworkLayer } from './artwork/CosmicFluidArtworkLayer';
import { StarryNightArtworkLayer } from './artwork/StarryNightArtworkLayer';
import type { CosmicIslandVisualState } from './artwork/cosmicFluidModel';
import {
  resolveAdaptiveVisualizerPalette,
  type VisualizerBackgroundSample,
} from './visualizer/AdaptiveVisualizerColorEngine';
import {
  buildDeformedSilhouettePaths,
  buildNotchPaths,
  buildUnifiedSilhouettePaths,
  NOTCH_EAR_PX,
  type ContourDeformMode,
} from './notch/notchGeometry';
import { shouldBuildClipSvgMask } from './windowGeometry';
import '../../design-system/liquid-glass/liquid-glass.css';

export { buildNotchPaths, buildUnifiedSilhouettePaths, NOTCH_EAR_PX };

const smoothstep = (edge0: number, edge1: number, x: number) => {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-4, edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

interface DynamicIslandGlassProps {
  children: ReactNode;
  variant?: GlassMaterialVariant;
  themeId?: IslandThemeId;
  cosmicAnimationMode?: CosmicFluidAnimationMode;
  tone?: 'dark' | 'light' | 'adaptive';
  silhouette?: 'notch' | 'dynamic_island';
  animationSpeed?: number;
  isDesktopOverlay?: boolean;
  /** Representative backdrop estimate for in-app preview stages (ignored on desktop overlay). */
  stageBackdrop?: BackdropProbe | null;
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
  /** Shared LiquidGlassMaterial optics (same object for Notch and Dynamic Island). */
  material?: Partial<IslandGlassMaterialSettings> | null;
  /** Entrance animation settings; undefined = never play an entrance (e.g. static previews). */
  entrance?: Partial<EntranceAnimationSettings> | null;
  /** Bump `nonce` to replay the entrance on the real surface (settings preview). */
  entranceReplay?: {
    nonce: number;
    preset?: EntrancePresetId | null;
    surface?: 'notch' | 'dynamic_island' | null;
    /** The overlay window is being shown again (unparked): wait for the compositor; honour `enabled`. */
    reveal?: boolean;
    /** Play even when entrance animations are disabled (temporary-dismiss restore). */
    force?: boolean;
  };
  onEntranceStage?: (stage: EntranceStage) => void;
  /** Bump `nonce` to play the exit (the entrance backwards) before the overlay window closes. */
  exitRequest?: { nonce: number; preset?: EntrancePresetId | null; force?: boolean } | null;
  /** Called with the request's nonce once the exit finished (not when superseded). */
  onExitComplete?: (nonce: number) => void;
  /** Play the entrance when this surface is created (desktop overlay window). */
  playEntranceOnMount?: boolean;
  /** Container top offset in px when floating as Dynamic Island (0 when attached as Notch). */
  topOffsetPx?: number;
  spectrum?: AudioSpectrumFrame;
  /** Edge glow in the artwork's colour, pulsing with the beat while media plays. */
  musicGlow?: boolean;
  /** One-shot light on the edge (charger plugged in / battery low); a new `seq` replays it. */
  edgeCue?: { kind: IslandEdgeCue; seq: number } | null;
  /** Bump to give the island a short sideways shake (timer finished, battery low). */
  shakeSeq?: number;
  /** Optional draft spring physics override (used by Motion & Glass Test Lab). */
  springOverride?: { stiffness: number; damping: number; mass: number } | null;
  /** Semantic presentation state for artwork-driven surfaces (idle / hover / media / expanded / notification). */
  visualState?: CosmicIslandVisualState;
  /** True when the Island overlay is hidden/parked so animated artwork layers pause cleanly. */
  hidden?: boolean;
  onMouseEnter?: () => void;
  onMouseLeave?: () => void;
  onMouseMove?: () => void;
  onClick: (e: ReactMouseEvent<HTMLDivElement>) => void;
}

/**
 * Single-authority clipping Liquid Glass Dynamic Island & MacBook Notch container.
 * Consumes ONE shared LiquidGlassMaterial Engine + Dynamic Ambient Color Engine across
 * the main body AND both left/right curved edges simultaneously.
 */
export function DynamicIslandGlass({
  children,
  variant = 'regular',
  themeId = 'liquid-glass',
  cosmicAnimationMode = '2.5d',
  tone = 'adaptive',
  silhouette = 'dynamic_island',
  animationSpeed = 1.0,
  isDesktopOverlay = false,
  stageBackdrop = null,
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
  material,
  entrance,
  entranceReplay,
  onEntranceStage,
  exitRequest,
  onExitComplete,
  playEntranceOnMount = false,
  topOffsetPx,
  spectrum,
  musicGlow = false,
  edgeCue = null,
  shakeSeq = 0,
  springOverride = null,
  visualState,
  hidden = false,
  onMouseEnter,
  onMouseLeave,
  onMouseMove,
  onClick,
}: DynamicIslandGlassProps) {
  const { reducedMotion } = useMotionEngine();
  const clampedSpeed = Math.max(0.5, Math.min(2.0, animationSpeed));
  const spring: ValueAnimationTransition<number> = reducedMotion
    ? { duration: 0.08, ease: 'linear' }
    : springOverride
    ? {
        type: 'spring',
        stiffness: Math.max(60, Math.round(springOverride.stiffness)),
        damping: Math.max(6, Number(springOverride.damping.toFixed(2))),
        mass: Math.max(0.2, Number(springOverride.mass.toFixed(2))),
        restDelta: 0.001,
        restSpeed: 0.01,
      }
    : {
        type: 'spring',
        stiffness: Math.round(420 * clampedSpeed),
        damping: Number((34 * Math.sqrt(clampedSpeed)).toFixed(2)),
        mass: 0.85,
        restDelta: 0.001,
        restSpeed: 0.01,
      };
  void accessibleSpring;
  const isNotchSilhouette = silhouette === 'notch';
  const targetOuterW = isNotchSilhouette ? width + NOTCH_EAR_PX * 2 : width;

  const islandTheme = useMemo(() => getIslandTheme(themeId), [themeId]);
  const artworkTheme = islandTheme.artworkTheme;
  const isArtworkSurface = Boolean(artworkTheme);
  const resolvedArtworkState: CosmicIslandVisualState =
    visualState ?? (isPlaying ? 'media' : hovered ? 'hover' : height >= 140 ? 'expanded' : 'idle');
  const pointerNormRef = useRef<{ x: number; y: number }>({ x: 0.5, y: 0.5 });
  const materialSettings = useMemo(() => normalizeIslandGlassSettings(material), [material]);
  // Live lens: the real desktop behind the glass, streamed natively into a canvas inside the
  // surface so it can be refracted & frosted (a transparent window cannot see the desktop).
  const lensCanvasRef = useRef<HTMLCanvasElement | null>(null);
  // Glass themes and frosted ones both draw through the lens (frosted is its own optical family,
  // not a CSS blur that only sees the transparent window). Matte themes are opaque by design.
  const lensWanted =
    isDesktopOverlay &&
    materialSettings.backdrop_lensing &&
    (islandTheme.usesLiveLens || islandTheme.surfaceStyle === 'frosted');
  // WebGL Liquid Glass lens: takes the captured frames and draws the whole glass (bend, frost,
  // tint, rim light) in one shader. Without WebGL2 the CSS/SVG layers below stay in charge.
  const glCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveLensDiagRef = useRef<LiveLensDiagnostics>({ ...INITIAL_LIVE_LENS_DIAGNOSTICS });
  const [liveFrameBackdrop, setLiveFrameBackdrop] = useState<{
    luminance: number;
    color: string;
  } | null>(null);
  const handleLiveBackdropSample = useCallback((sample: { luminance: number; color: string }) => {
    setLiveFrameBackdrop((prev) =>
      prev && Math.abs(prev.luminance - sample.luminance) <= 0.025 ? prev : sample
    );
  }, []);
  const glassTargetSize = useMemo(
    () => ({ width: targetOuterW, height }),
    [targetOuterW, height]
  );
  const glLens = useLiquidGlassLensGL(lensWanted, glCanvasRef, {
    onBackdropSample: handleLiveBackdropSample,
    reducedMotion,
    lensCanvasRef,
    targetSize: glassTargetSize,
  });
  const lensTargetSize = useMemo(
    () => ({
      width: targetOuterW + LENS_MARGIN_PX * 2,
      height: height + LENS_MARGIN_PX * 2,
    }),
    [targetOuterW, height]
  );
  const liveLens = useLiveBackdropLens(lensWanted, lensCanvasRef, {
    onFrame: glLens.onFrame,
    wantsFreshFrame: glLens.wantsFreshFrame,
    // Keep capture scale steady across transient WebGL context loss so capture doesn't restart.
    scale: glLens.supported ? 1 : undefined,
    diagnosticsRef: liveLensDiagRef,
    targetSize: lensTargetSize,
    useEnvelopeCropping: glLens.supported,
  });
  const glOn = glLens.ready && liveLens;
  // Disable the GDI perimeter probe (`sample_island_backdrop`) whenever WebGL2 live lens is
  // actively supplying behind-glass pixels; it resumes automatically on CSS fallback.
  const desktopBackdrop = useIslandBackdrop(
    isDesktopOverlay &&
      materialSettings.adaptive_backdrop &&
      islandTheme.surfaceStyle !== 'matte' &&
      !glOn
  );
  const effectiveDesktopBackdrop: BackdropProbe | null = useMemo(() => {
    if (glOn && liveFrameBackdrop) {
      return {
        luminance: liveFrameBackdrop.luminance,
        color: liveFrameBackdrop.color,
        contrast: 0.3,
      };
    }
    return desktopBackdrop;
  }, [glOn, liveFrameBackdrop, desktopBackdrop]);
  const backdrop = isDesktopOverlay ? effectiveDesktopBackdrop : stageBackdrop;
  const glOnRef = useRef(glOn);
  glOnRef.current = glOn;
  const svgVisualNeededRef = useRef(true);
  svgVisualNeededRef.current = !glOn || (musicGlow && hasMediaSession) || Boolean(edgeCue);
  useEffect(() => {
    if (!glOn) setLiveFrameBackdrop(null);
  }, [glOn]);
  const reducedTransparency = usePrefersReducedTransparency();
  const resolvedPolarity =
    islandTheme.polarity === 'light'
      ? 'light'
      : islandTheme.polarity === 'dark'
      ? 'dark'
      : resolveIslandSurfacePolarity({
          variant,
          tone,
          silhouette,
          isDesktopOverlay,
          backdrop,
          adaptiveBackdrop: materialSettings.adaptive_backdrop,
        });

  // Read global Liquid Glass theme tokens once so theme updates propagate cleanly to both
  // the WebGL2 lens and the CSS fallback optics without redundant material resolutions.
  const { theme: glassTheme } = useLiquidGlass();
  const hasCustomGlobalTint =
    glassTheme.glassTint.toUpperCase() !== DEFAULT_LIQUID_GLASS_THEME.glassTint.toUpperCase();

  // Resolve Dynamic Ambient Color Engine synced with playback, WASAPI spectrum & palette cache
  const ambient = useAmbientColor({
    scopeId: 'dynamic-island',
    isLightSurface: resolvedPolarity === 'light',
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

  // AmbientColor acts as subtle environmental lighting from real media artwork or explicit
  // custom ambient colors—never as a constant fallback tint coat over idle or artwork-less glass.
  const hasArtworkPalette = hasMediaSession && Boolean(artworkUrl);
  const hasExplicitAmbientColors =
    ambient.preset === 'custom' &&
    ambient.config.manualColors.primary.toUpperCase() !==
      DEFAULT_AMBIENT_COLOR_CONFIG.manualColors.primary.toUpperCase();
  const ambientActiveForMedia =
    !islandTheme.suppressAmbientWash &&
    ambient.enabled &&
    (hasArtworkPalette || (hasMediaSession && hasExplicitAmbientColors));

  // Resolve ONE shared LiquidGlassMaterial surface across the whole container & edges
  const isTintedFamily = variant === 'tinted' || glassTheme.materialFamily === 'tinted';
  const idleBackdropHex = backdrop?.color ?? (resolvedPolarity === 'light' ? '#F4F4F5' : '#18181B');
  const effectiveAmbientHex = ambientActiveForMedia
    ? ambient.palette.primary
    : visualizerActive
    ? lighting.primary_color
    : hasCustomGlobalTint
    ? glassTheme.glassTint
    : isTintedFamily
    ? MATERIAL_FAMILY_PRESETS.tinted.tint
    : idleBackdropHex;
  const shouldApplyChromaticTint =
    ambientActiveForMedia ||
    visualizerActive ||
    hasCustomGlobalTint ||
    isTintedFamily;

  // When an enclosed living artwork fills the glass shell (e.g. Cosmic Fluid or The Starry Night),
  // foreground typography sits on the dark artwork interior + selective legibility scrim rather
  // than raw bright desktop wallpaper behind the shell.
  const effectiveOpticsBackdrop: BackdropProbe | null = useMemo(
    () =>
      isArtworkSurface
        ? { luminance: 0.14, color: artworkTheme === 'starry-night-3d' ? '#101C3A' : '#101830', contrast: 0.55 }
        : backdrop,
    [isArtworkSurface, artworkTheme, backdrop]
  );

  const integratedGlassInput: GlassMaterialInput = useMemo(
    () => ({
      preset: variant,
      borderRadius: radius,
      appearance: resolvedPolarity,
      backgroundLuminance:
        effectiveOpticsBackdrop?.luminance ?? (resolvedPolarity === 'light' ? 0.82 : 0.18),
      backgroundColor: effectiveOpticsBackdrop?.color,
      tint: shouldApplyChromaticTint ? effectiveAmbientHex : undefined,
      canSampleBackdrop: !isDesktopOverlay && islandTheme.surfaceStyle !== 'matte' && !isArtworkSurface,
    }),
    [
      variant,
      radius,
      resolvedPolarity,
      effectiveOpticsBackdrop?.luminance,
      effectiveOpticsBackdrop?.color,
      shouldApplyChromaticTint,
      effectiveAmbientHex,
      isDesktopOverlay,
      islandTheme.surfaceStyle,
      isArtworkSurface,
    ]
  );

  const resolved = useResolvedGlassMaterial(integratedGlassInput);
  // Explicit Surface Profile polarity (e.g. Opaline Milk, Arctic Frost, Obsidian Matte) takes
  // authority over generic regular-glass heuristics so bright opaline/frost profiles never drop
  // back into dark-mode white text over dark or colorful wallpapers.
  const isLight =
    islandTheme.polarity === 'light'
      ? true
      : islandTheme.polarity === 'dark'
      ? false
      : resolved.isLightSurface;

  const themeSolidHex = getThemeSolidHex(islandTheme);
  const useSolidSurfaceBg = Boolean(
    themeSolidHex && (islandTheme.surfaceStyle === 'matte' || !ambientActiveForMedia)
  );
  const backgroundSample: VisualizerBackgroundSample = useMemo(
    () => ({
      baseBgHex: useSolidSurfaceBg && themeSolidHex
        ? themeSolidHex
        : ambientActiveForMedia
        ? isLight
          ? '#ECECEF'
          : ambient.palette.background
        : isLight
        ? '#ECECEF'
        : '#0B0B0E',
      gradientStops: useSolidSurfaceBg
        ? []
        : ambientActiveForMedia
        ? [
            ambient.palette.dominant,
            ambient.palette.primary,
            ambient.palette.secondary,
            ambient.palette.background,
          ]
        : isLight
        ? ['#F4F4F5', '#FAFAFA']
        : ['#121215', '#1C1C21'],
      isLightSurface: isLight,
      isNotchSilhouette,
    }),
    [
      useSolidSurfaceBg,
      themeSolidHex,
      isNotchSilhouette,
      isLight,
      ambientActiveForMedia,
      ambient.palette.dominant,
      ambient.palette.primary,
      ambient.palette.secondary,
      ambient.palette.background,
    ]
  );

  const adaptivePalette = useMemo(
    () =>
      resolveAdaptiveVisualizerPalette({
        config: lighting,
        ambientPalette: ambient.palette,
        ambientEnabled: ambient.enabled,
        background: backgroundSample,
        themeProfile: islandTheme.visualizerStyle,
      }),
    [lighting, ambient.palette, ambient.enabled, backgroundSample, islandTheme.visualizerStyle]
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

  // ── Shared LiquidGlassMaterial optics ────────────────────────────────────────────────
  // ONE material config + ONE optics resolution drive both silhouettes, modulated by global
  // LiquidGlassThemeConfig so theme adjustments propagate live without duplicating overrides.
  const lensFamily =
    islandTheme.surfaceStyle === 'frosted'
      ? 'frosted'
      : glassTheme.materialFamily !== 'auto'
      ? glassTheme.materialFamily
      : glassFamilyFor(variant, islandTheme.surfaceStyle);
  const effectiveReducedTransparency = reducedTransparency || !glassTheme.transparency;
  const hasAmbientSource =
    !islandTheme.suppressAmbientWash &&
    (ambientActiveForMedia ||
      visualizerActive ||
      lensFamily === 'tinted' ||
      hasCustomGlobalTint);
  const hasQuickAdjustMaterial =
    glassTheme.clarity !== null && islandTheme.surfaceStyle !== 'matte';
  const quickAdjustOpacityAxis = useMemo(() => {
    if (!hasQuickAdjustMaterial) return null;
    if (typeof glassTheme.globalOverrides.opacity === 'number') {
      return cssOpacityToOpacityAxis(glassTheme.globalOverrides.opacity);
    }
    return 0.46;
  }, [hasQuickAdjustMaterial, glassTheme.globalOverrides.opacity]);
  const quickAdjustBlurAxis = useMemo(() => {
    if (!hasQuickAdjustMaterial) return null;
    if (typeof glassTheme.globalOverrides.blur === 'number') {
      return Math.min(1, Math.max(0, glassTheme.globalOverrides.blur / 48));
    }
    return blurIntensityToBlurAxis(glassTheme.blurIntensity);
  }, [hasQuickAdjustMaterial, glassTheme.globalOverrides.blur, glassTheme.blurIntensity]);

  const themeModulatedSettings = useMemo<IslandGlassMaterialSettings>(
    () => ({
      ...materialSettings,
      opacity: hasQuickAdjustMaterial && typeof glassTheme.globalOverrides.opacity === 'number'
        ? Math.min(1, Math.max(0.04, glassTheme.globalOverrides.opacity))
        : Math.min(1, Math.max(0.04, materialSettings.opacity * glassTheme.materialIntensity)),
      blur:
        hasQuickAdjustMaterial && quickAdjustBlurAxis !== null
          ? blurAxisToOverlayBlurPx(quickAdjustBlurAxis)
          : Math.min(40, Math.max(0, materialSettings.blur * glassTheme.blurIntensity)),
      refraction: Math.min(1, Math.max(0, materialSettings.refraction * glassTheme.refractionIntensity)),
      specular_intensity: Math.min(
        1,
        Math.max(0, materialSettings.specular_intensity * glassTheme.specularIntensity)
      ),
      depth: Math.min(1, Math.max(0, materialSettings.depth * glassTheme.depthIntensity)),
      ambient_tint:
        lensFamily === 'tinted' || hasCustomGlobalTint
          ? Math.min(1, Math.max(materialSettings.ambient_tint, glassTheme.tintStrength * 2))
          : materialSettings.ambient_tint,
    }),
    [
      materialSettings,
      hasQuickAdjustMaterial,
      quickAdjustBlurAxis,
      glassTheme.globalOverrides.opacity,
      glassTheme.materialIntensity,
      glassTheme.blurIntensity,
      glassTheme.refractionIntensity,
      glassTheme.specularIntensity,
      glassTheme.depthIntensity,
      glassTheme.tintStrength,
      lensFamily,
      hasCustomGlobalTint,
    ]
  );
  const materialConfig = useMemo(() => {
    const base = materialConfigFromSettings(
      themeModulatedSettings,
      effectiveAmbientHex,
      hasQuickAdjustMaterial ? undefined : variant
    );
    return {
      ...base,
      ambientTint: Math.min(1, Math.max(0, base.ambientTint * islandTheme.ambientTintBoost)),
      dispersion: Math.min(1, Math.max(0, base.dispersion * islandTheme.dispersionBoost)),
    };
  }, [
    themeModulatedSettings,
    effectiveAmbientHex,
    hasQuickAdjustMaterial,
    variant,
    islandTheme.ambientTintBoost,
    islandTheme.dispersionBoost,
  ]);
  // Label scheme on screen now (read when the optics resolve): gives the light/dark ink decision
  // hysteresis for a fluctuating backdrop behind the *same* profile, while clearing immediately
  // on an intentional Surface Profile switch so light/dark polarity transitions in 1 frame.
  const shownSchemeRef = useRef<'light-content' | 'dark-content' | undefined>(undefined);
  const shownSchemeThemeRef = useRef<string>(islandTheme.id);
  if (shownSchemeThemeRef.current !== islandTheme.id) {
    shownSchemeThemeRef.current = islandTheme.id;
    shownSchemeRef.current = undefined;
  }
  const optics = useMemo(
    () =>
      resolveLiquidGlassOptics(materialConfig, {
        isLightSurface: isLight,
        previousForegroundScheme: shownSchemeRef.current,
        backdrop: effectiveOpticsBackdrop,
        hovered,
        pressed,
        // Only the in-app preview has real HTML behind it; a transparent top-level WebView2
        // window cannot see the desktop, so backdrop sampling there is done natively instead.
        canSampleBackdrop: !isDesktopOverlay && islandTheme.surfaceStyle !== 'matte' && !isArtworkSurface,
        liveLens,
        hasAmbientSource,
        quality: resolved.config.performanceQuality,
        silhouette,
        variant: lensFamily === 'tinted' ? 'tinted' : variant,
        surfaceStyle: islandTheme.surfaceStyle,
        solidColor: islandTheme.solidColor,
        solidAlpha: islandTheme.solidAlpha,
        edgeAlphaScale: islandTheme.edgeAlphaScale,
        specularAlphaScale: islandTheme.specularAlphaScale,
        opticalProfile: islandTheme.opticalProfile,
      }),
    [
      materialConfig,
      isLight,
      effectiveOpticsBackdrop,
      hovered,
      pressed,
      isDesktopOverlay,
      isArtworkSurface,
      liveLens,
      hasAmbientSource,
      resolved.config.performanceQuality,
      silhouette,
      lensFamily,
      variant,
      islandTheme.surfaceStyle,
      islandTheme.solidColor,
      islandTheme.solidAlpha,
      islandTheme.edgeAlphaScale,
      islandTheme.specularAlphaScale,
      islandTheme.opticalProfile,
    ]
  );

  // The lens takes the settings without the variant's scaling: the family carries that character
  // (applying both would count it twice), while still honoring per-theme `ambientTintBoost`.
  const lensConfig = useMemo(() => {
    const base = materialConfigFromSettings(themeModulatedSettings, effectiveAmbientHex);
    return {
      ...base,
      ambientTint: Math.min(1, Math.max(0, base.ambientTint * islandTheme.ambientTintBoost)),
    };
  }, [themeModulatedSettings, effectiveAmbientHex, islandTheme.ambientTintBoost]);
  const lensParams = useMemo(
    () =>
      resolveLensParams(
        lensConfig,
        {
          isLightSurface: isLight,
          family: lensFamily,
          ambientHex: hasAmbientSource ? effectiveAmbientHex : null,
          hovered,
          pressed,
          reducedTransparency: effectiveReducedTransparency,
          adaptation: glassTheme.environmentAdaptation.enabled
            ? glassTheme.environmentAdaptation.intensity * 1.2
            : 0,
          edgeAlphaScale: islandTheme.edgeAlphaScale,
          specularAlphaScale: islandTheme.specularAlphaScale,
          dispersionBoost: islandTheme.dispersionBoost,
          clarity: hasQuickAdjustMaterial ? glassTheme.clarity : null,
          directBlurPx:
            hasQuickAdjustMaterial && quickAdjustBlurAxis !== null
              ? blurAxisToWebGLBlurPx(quickAdjustBlurAxis)
              : null,
          directVeilBase:
            hasQuickAdjustMaterial && quickAdjustOpacityAxis !== null
              ? opacityAxisToWebGLVeilBase(quickAdjustOpacityAxis, isLight)
              : null,
          opticalProfile: islandTheme.opticalProfile,
        },
        Math.min(height, targetOuterW)
      ),
    [
      lensConfig,
      lensFamily,
      isLight,
      hasAmbientSource,
      effectiveAmbientHex,
      hovered,
      pressed,
      effectiveReducedTransparency,
      glassTheme.environmentAdaptation.enabled,
      glassTheme.environmentAdaptation.intensity,
      glassTheme.clarity,
      hasQuickAdjustMaterial,
      quickAdjustBlurAxis,
      quickAdjustOpacityAxis,
      islandTheme.edgeAlphaScale,
      islandTheme.specularAlphaScale,
      islandTheme.dispersionBoost,
      islandTheme.opticalProfile,
      height,
      targetOuterW,
    ]
  );
  const { setParams: setLensParams, setGeometry: setLensGeometry } = glLens;
  useEffect(() => {
    setLensParams(lensParams);
  }, [lensParams, setLensParams]);

  // Foreground typography contrast: on the WebGL lens path, evaluate against the actual behind-glass
  // pixels and the real WebGL veil (`resolveLensForeground`, shared with Glass Test Lab) so
  // readability matches what is drawn rather than the denser CSS fallback model or perimeter strips.
  const effectiveForeground = useMemo(() => {
    if (!glOn || islandTheme.surfaceStyle === 'matte') {
      return {
        appearanceInfo: optics.appearanceInfo,
        cssVars: optics.foregroundCssVars,
      };
    }
    const bgLum = liveFrameBackdrop?.luminance ?? backdrop?.luminance ?? (isLight ? 0.82 : 0.18);
    const bgColor = liveFrameBackdrop?.color ?? backdrop?.color ?? null;
    const opticalVeilHex = islandTheme.opticalProfile
      ? `#${islandTheme.opticalProfile.baseRgb
          .map((c) => Math.max(0, Math.min(255, Math.round(c))).toString(16).padStart(2, '0'))
          .join('')
          .toUpperCase()}`
      : null;
    const bundle = resolveLensForeground({
      family: lensFamily,
      isLightSurface: isLight,
      veilAlpha: lensVeilAmount(lensParams, bgLum),
      veilColor: opticalVeilHex,
      backgroundLuminance: bgLum,
      backgroundColor: bgColor,
      tintColor: lensFamily === 'tinted' ? effectiveAmbientHex : null,
      tintMix: lensParams.ambientMix,
      hovered,
      active: pressed,
      previousScheme: shownSchemeRef.current,
    });
    return {
      appearanceInfo: bundle.appearanceInfo,
      cssVars: bundle.cssVars,
    };
  }, [
    glOn,
    islandTheme.surfaceStyle,
    islandTheme.opticalProfile,
    optics.appearanceInfo,
    optics.foregroundCssVars,
    liveFrameBackdrop?.luminance,
    liveFrameBackdrop?.color,
    backdrop?.luminance,
    backdrop?.color,
    isLight,
    lensFamily,
    lensParams,
    effectiveAmbientHex,
    hovered,
    pressed,
  ]);
  const isDarkForeground = effectiveForeground.appearanceInfo.foregroundScheme === 'dark-content';

  // Runtime diagnostics: what the glass draws and with what material. The material values must
  // not change when the app behind the island changes (only the measured backdrop does).
  // window.__winthemeGlassDiagnostics() returns them; localStorage 'wintheme:glass-debug' = '1'
  // also logs every change of the resolved material.
  const renderPath: GlassRenderDiagnostics['renderPath'] =
    islandTheme.surfaceStyle === 'matte'
      ? 'matte'
      : glOn
      ? 'webgl-lens'
      : liveLens
      ? 'canvas-lens'
      : 'css-fallback';
  const diagRef = useRef<() => GlassRenderDiagnostics>(() => null as never);
  diagRef.current = () => {
    const cap = liveLensDiagRef.current;
    return {
      materialVariant: variant,
      family: lensFamily,
      themeId,
      surfacePolarity: isLight ? 'light' : 'dark',
      foregroundScheme: effectiveForeground.appearanceInfo.foregroundScheme,
      windowActive: typeof document !== 'undefined' && document.hasFocus(),
      renderPath,
      backgroundSource: liveLens ? 'desktop-capture' : backdrop ? 'perimeter-probe' : 'none',
      fallbackActive: renderPath === 'css-fallback' || renderPath === 'canvas-lens',
      captureStatus: cap.status,
      captureFailureCount: cap.failureCount,
      retryState: cap.retryState,
      retryIntervalMs: cap.retryIntervalMs,
      webglStatus: glLens.webglStatus(),
      materialConfig: {
        opacity: materialSettings.opacity,
        blur: materialSettings.blur,
        thickness: materialSettings.thickness,
        refraction: materialSettings.refraction,
        adaptiveBackdrop: materialSettings.adaptive_backdrop,
        backdropLensing: materialSettings.backdrop_lensing,
      },
      veilBase: lensParams.veilBase,
      veilMax: lensParams.veilMax,
      blurPx: lensParams.blurPx,
      saturation: lensParams.saturation,
      brightness: lensParams.brightness,
      scatter: lensParams.scatter,
      veilApplied: lensVeilAmount(lensParams, glLens.frameLightness() ?? backdrop?.luminance ?? 0),
      probeLuminance: backdrop?.luminance ?? null,
      frameLightness: glLens.frameLightness(),
      frameColor: glLens.frameColor(),
    };
  };
  useEffect(() => {
    if (!isDesktopOverlay) return;
    const w = window as unknown as { __winthemeGlassDiagnostics?: () => GlassRenderDiagnostics };
    const get = () => diagRef.current();
    w.__winthemeGlassDiagnostics = get;
    return () => {
      if (w.__winthemeGlassDiagnostics === get) delete w.__winthemeGlassDiagnostics;
    };
  }, [isDesktopOverlay]);
  const materialSignature = `${renderPath}|${variant}|${lensFamily}|${isLight}|${lensParams.veilBase.toFixed(3)}|${lensParams.veilMax.toFixed(3)}|${lensParams.blurPx.toFixed(2)}|${lensParams.saturation}|${lensParams.brightness.toFixed(3)}`;
  useEffect(() => {
    if (!isDesktopOverlay) return;
    try {
      if (window.localStorage.getItem('wintheme:glass-debug') !== '1') return;
    } catch {
      return;
    }
    console.info('[liquid-glass] material', diagRef.current());
  }, [isDesktopOverlay, materialSignature]);

  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const ids = {
    fill: `lg-fill-${uid}`,
    edge: `lg-edge-${uid}`,
    body: `lg-body-${uid}`,
    tint: `lg-tint-${uid}`,
    rim: `lg-rim-${uid}`,
    shade: `lg-shade-${uid}`,
    spec: `lg-spec-${uid}`,
    soft: `lg-soft-${uid}`,
    clip: `lg-clip-${uid}`,
    refract: `lg-refract-${uid}`,
    halo: `lg-halo-${uid}`,
  };

  // Imperative Motion springs drive size, radius AND every optical layer's geometry in lockstep
  // from ONE shared timeline (0 React re-renders while animating).
  const wMv = useMotionValue(targetOuterW);
  const hMv = useMotionValue(height);
  const rMv = useMotionValue(radius);
  const attachMv = useMotionValue(isNotchSilhouette ? 1 : 0);
  const bulgeMv = useMotionValue(0);
  const deformMv = useMotionValue(0);
  const deformPhaseMv = useMotionValue(0);
  const revealMaskMv = useMotionValue(-1);
  const scaleMv = useMotionValue(1);
  // Entrance channels (driven by the shared EntranceAnimationController).
  const exMv = useMotionValue(0);
  const eyMv = useMotionValue(0);
  const esxMv = useMotionValue(1);
  const esyMv = useMotionValue(1);
  const erotMv = useMotionValue(0);
  const materialMv = useMotionValue(1);
  const contentMv = useMotionValue(1);
  const sweepMv = useMotionValue(-1);
  const presenceMv = useMotionValue(1);
  const pointerXMv = useMotionValue(0.5);
  const pointerYMv = useMotionValue(0.3);
  const pointerMixMv = useMotionValue(0);
  useEffect(() => {
    setLensGeometry({
      width: wMv,
      height: hMv,
      radius: rMv,
      attach: attachMv,
      reveal: materialMv,
      pointerX: pointerXMv,
      pointerY: pointerYMv,
      pointerMix: pointerMixMv,
    });
    return () => setLensGeometry(null);
  }, [setLensGeometry, wMv, hMv, rMv, attachMv, materialMv, pointerXMv, pointerYMv, pointerMixMv]);

  const motionOuterRef = useRef<HTMLDivElement | null>(null);
  const outerShadowRef = useRef<HTMLDivElement | null>(null);
  const glassSpillRef = useRef<HTMLDivElement | null>(null);
  const clipContainerRef = useRef<HTMLDivElement | null>(null);
  // Adaptive typography: the resolver picks the target colours; this moves the rendered
  // `--foreground-*` variables there smoothly (interruptible, no per-frame React render).
  useForegroundTransition(clipContainerRef, effectiveForeground.cssVars, undefined, reducedMotion);
  useEffect(() => {
    shownSchemeRef.current = effectiveForeground.appearanceInfo.foregroundScheme;
  }, [effectiveForeground.appearanceInfo.foregroundScheme]);
  const svgRefs = useRef<SVGSVGElement[]>([]);
  const fillPathRef = useRef<SVGPathElement | null>(null);
  const edgePathRef = useRef<SVGPathElement | null>(null);
  const topEdgePathRef = useRef<SVGPathElement | null>(null);
  /** Closed contour for the edge cues when detached (open, like `edge`, while attached as a Notch). */
  const ringPathRef = useRef<SVGPathElement | null>(null);
  /** Top closure of the music glow (halo + core), shown by the same rule as the rim's. */
  const glowTopRefs = useRef<(SVGPathElement | null)[]>([null, null]);
  const bodySvgRef = useRef<SVGSVGElement | null>(null);
  const opticsSvgRef = useRef<SVGSVGElement | null>(null);
  const tintUseRef = useRef<SVGUseElement | null>(null);
  const innerShadeUseRef = useRef<SVGUseElement | null>(null);
  const specUseRef = useRef<SVGUseElement | null>(null);
  const sheenUseRef = useRef<SVGUseElement | null>(null);
  const edgeGroupRef = useRef<SVGGElement | null>(null);
  const interiorRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const displaceRef = useRef<SVGFEDisplacementMapElement | null>(null);
  const sweepGradRef = useRef<SVGLinearGradientElement | null>(null);
  const sweepUseRef = useRef<SVGUseElement | null>(null);
  const specGradRef = useRef<SVGRadialGradientElement | null>(null);
  const rimGradRef = useRef<SVGLinearGradientElement | null>(null);
  const bodyGradRef = useRef<SVGLinearGradientElement | null>(null);
  const baseBackdropRef = useRef<HTMLDivElement | null>(null);
  const lensRimRef = useRef<HTMLDivElement | null>(null);
  const backdropMeshRef = useRef<HTMLDivElement | null>(null);
  const isNotchRef = useRef(isNotchSilhouette);
  isNotchRef.current = isNotchSilhouette;
  const targetAttachRef = useRef(isNotchSilhouette ? 1 : 0);
  targetAttachRef.current = isNotchSilhouette ? 1 : 0;
  const topOffsetRef = useRef(isNotchSilhouette ? 0 : (topOffsetPx ?? 16));
  topOffsetRef.current = isNotchSilhouette ? 0 : (topOffsetPx ?? 16);
  const contourModeRef = useRef<ContourDeformMode>('standard');
  const materialModeRef = useRef<MaterialChoreographyMode>('standard');
  const contentModeRef = useRef<ContentChoreographyMode>('standard');
  const specCenterRef = useRef({ cx: optics.specular.cx, cy: optics.specular.cy });
  specCenterRef.current = { cx: optics.specular.cx, cy: optics.specular.cy };
  const backdropOpticsRef = useRef({
    backdrop: optics.backdrop,
    backdropFilter: optics.backdropFilter,
    lensRim: optics.lensRim,
  });
  backdropOpticsRef.current = {
    backdrop: optics.backdrop,
    backdropFilter: optics.backdropFilter,
    lensRim: optics.lensRim,
  };
  const deformRef = useRef(optics.motion.deformation);
  deformRef.current = reducedMotion ? 0 : optics.motion.deformation;
  const refractionScaleRef = useRef(0);
  refractionScaleRef.current = optics.refraction.scale / Math.max(40, targetOuterW);
  const strokeSizesRef = useRef({
    innerShadowW: optics.innerShadow.width * 2,
    sheenW: optics.edge.innerGlowWidth * 3,
  });
  strokeSizesRef.current = {
    innerShadowW: optics.innerShadow.width * 2,
    sheenW: optics.edge.innerGlowWidth * 3,
  };
  const registerSvg = (el: SVGSVGElement | null) => {
    if (el && !svgRefs.current.includes(el)) svgRefs.current.push(el);
  };

  const applyTransform = () => {
    const el = motionOuterRef.current;
    if (!el) return;
    const s = scaleMv.get();
    // Organic deformation: the surface briefly stretches along its motion and compresses
    // across it, proportional to the shared spring's velocity (never a separate timeline).
    // Entrances sculpt their own trajectories and must not get extra velocity squash stacked on top.
    const k = entranceRunningRef.current ? 0 : deformRef.current;
    const vw = k ? wMv.getVelocity() : 0;
    const vh = k ? hMv.getVelocity() : 0;
    const sx = 1 + Math.max(-0.035, Math.min(0.035, (vw / 9000 - vh / 14000) * k));
    const sy = 1 + Math.max(-0.035, Math.min(0.035, (vh / 9000 - vw / 14000) * k));
    const fx = s * sx * esxMv.get();
    const fy = s * sy * esyMv.get();
    const tx = exMv.get();
    const ty = eyMv.get();
    const rot = erotMv.get();
    const still =
      Math.abs(fx - 1) < 0.0005 &&
      Math.abs(fy - 1) < 0.0005 &&
      Math.abs(tx) < 0.05 &&
      Math.abs(ty) < 0.05 &&
      Math.abs(rot) < 0.01;
    // Rotate about the surface centre even when the transform origin is the top edge (Notch).
    const pivotY = isNotchRef.current ? hMv.get() / 2 : 0;
    const rotate =
      Math.abs(rot) < 0.01
        ? ''
        : ` translate(0px, ${pivotY.toFixed(2)}px) rotate(${rot.toFixed(2)}deg) translate(0px, ${(-pivotY).toFixed(2)}px)`;
    el.style.transform = still
      ? ''
      : `translate(${tx.toFixed(2)}px, ${ty.toFixed(2)}px)${rotate} scale(${fx.toFixed(4)}, ${fy.toFixed(4)})`;
  };

  // Strategy-aware Material Choreography: each entrance strategy drives the shared
  // LiquidGlassMaterial optics (opacity, blur, tint, inner shadow, rim, specular, refraction, scan mask).
  const applyMaterial = () => {
    const m = Math.max(0, Math.min(1, materialMv.get()));
    const mode = materialModeRef.current;
    const d = Math.max(0, Math.min(1, deformMv.get()));
    const phase = deformPhaseMv.get();
    const maskP = revealMaskMv.get();

    let body = Math.min(1, m * 1.85);
    let tintP = smoothstep(0.06, 0.85, m);
    let innerP = smoothstep(0.14, 0.88, m);
    let edgeP = smoothstep(0.18, 0.92, m);
    let specP = smoothstep(0.24, 0.96, m);
    let refractP = smoothstep(0.28, 1.0, m);

    if (mode === 'glass_unfold') {
      // Edge highlights trace the thin sheet first, then glass thickness, blur & refraction unfold.
      edgeP = smoothstep(0.04, 0.45, m);
      body = smoothstep(0.12, 0.84, m);
      innerP = smoothstep(0.28, 0.92, m);
      specP = smoothstep(0.22, 0.88, m);
      refractP = smoothstep(0.36, 1.0, m);
    } else if (mode === 'ink_splash') {
      // Rich environmental tint fills the irregular spreading lobes early.
      tintP = smoothstep(0.02, 0.52, m);
      edgeP = smoothstep(0.1, 0.72, m);
    } else if (mode === 'liquid_drop') {
      // Dense droplet mid-air -> refraction surge on impact squash.
      body = Math.min(1, 0.35 + m * 0.65);
      refractP = Math.min(1.45, smoothstep(0.15, 0.95, m) * (1 + d * phase * 0.42));
      specP = smoothstep(0.1, 0.8, m);
    } else if (mode === 'liquid_drip') {
      // Wet glossy sheen & crisp edge rim tracing every hanging lobe and cusp.
      edgeP = smoothstep(0.04, 0.55, m);
      specP = smoothstep(0.06, 0.65, m);
      refractP = Math.min(1.35, smoothstep(0.18, 0.92, m) * (1 + d * 0.25));
    } else if (mode === 'gravity_pull') {
      // Glass is already formed while it is pulled; refraction thickens with the centre stretch.
      refractP = Math.min(1.3, refractP * (1 + 0.3 * d));
    } else if (mode === 'materialize') {
      // True optical condensation: subtle rim catches light first, then body & frost condense smoothly.
      body = smoothstep(0.0, 0.72, m);
      edgeP = smoothstep(0.05, 0.65, m);
      specP = smoothstep(0.12, 0.82, m);
      innerP = smoothstep(0.18, 0.9, m);
      refractP = smoothstep(0.1, 0.95, m);
    } else if (mode === 'magnetic_snap') {
      // Fast tactile glass acquisition matching magnetic deceleration.
      body = Math.min(1, 0.25 + m * 1.15);
      edgeP = smoothstep(0.04, 0.58, m);
      specP = smoothstep(0.12, 0.72, m);
      refractP = smoothstep(0.14, 0.85, m);
    } else if (mode === 'liquid_bloom') {
      // Jewel-like meniscus bloom: edge highlight & surface specular lead organic body expansion.
      body = Math.min(1, 0.2 + m * 1.25);
      edgeP = smoothstep(0.04, 0.52, m);
      specP = smoothstep(0.08, 0.68, m);
      refractP = smoothstep(0.16, 0.92, m);
    } else if (mode === 'light_sweep') {
      // Silhouette & optics stay at full fidelity inside the directional scan mask.
      body = m > 0.01 ? 1 : 0;
      tintP = body;
      innerP = body;
      edgeP = body;
      specP = body;
      refractP = maskP >= 0 ? Math.max(0.2, maskP) : m;
    }

    // Track shifting specular hotspot for organic / wave strategies without React renders.
    const g = specGradRef.current;
    if (g && m < 0.999) {
      const base = specCenterRef.current;
      if (mode === 'morphing_blob') {
        const cx = base.cx * (1 - d) + (0.34 + phase * 0.32) * d;
        g.setAttribute('cx', cx.toFixed(3));
      } else if (mode === 'liquid_wave') {
        const cx = base.cx * (1 - d * 0.5) + (0.5 + 0.24 * Math.sin(phase * 4.2)) * (d * 0.5);
        g.setAttribute('cx', cx.toFixed(3));
      } else if (mode === 'liquid_drop') {
        const cy = base.cy * (1 - d * 0.6) + (0.72 - phase * 0.32) * (d * 0.6);
        g.setAttribute('cy', cy.toFixed(3));
      } else if (mode === 'gravity_pull') {
        // Highlight hangs lower with the stretch, then drifts a little with the surface tension.
        const ripple = Math.max(0, Math.min(1, bulgeMv.get()));
        g.setAttribute('cy', (base.cy + 0.16 * d).toFixed(3));
        g.setAttribute('cx', (base.cx + 0.05 * ripple * Math.sin(phase * Math.PI * 2)).toFixed(3));
      } else if (mode === 'tumble_drop') {
        // The highlight rolls across the orb / square as it tumbles, then returns home.
        const roll = Math.max(0, 1 - phase * 1.6);
        g.setAttribute('cx', (base.cx + 0.22 * roll * Math.sin(phase * Math.PI * 3)).toFixed(3));
      }
    } else if (
      g &&
      m >= 0.999 &&
      (mode === 'morphing_blob' ||
        mode === 'liquid_wave' ||
        mode === 'liquid_drop' ||
        mode === 'gravity_pull' ||
        mode === 'tumble_drop')
    ) {
      g.setAttribute('cx', specCenterRef.current.cx.toFixed(3));
      g.setAttribute('cy', specCenterRef.current.cy.toFixed(3));
    }

    const clipEl = clipContainerRef.current;
    if (clipEl) {
      clipEl.style.opacity = body >= 0.999 ? '' : body.toFixed(3);
      const { backdrop: b, backdropFilter, lensRim } = backdropOpticsRef.current;
      const baseBdEl = baseBackdropRef.current;
      if (baseBdEl && b.enabled) {
        const blurScalar = mode === 'light_sweep' && maskP >= 0 ? Math.max(0.35, maskP) : m;
        if (blurScalar >= 0.999) {
          baseBdEl.style.backdropFilter = backdropFilter;
          baseBdEl.style.setProperty('-webkit-backdrop-filter', backdropFilter);
        } else {
          const bf = `blur(${(b.blurPx * blurScalar).toFixed(1)}px) saturate(${Math.round(100 + (b.saturation - 100) * blurScalar)}%) brightness(${(1 + (b.brightness - 1) * blurScalar).toFixed(2)})`;
          baseBdEl.style.backdropFilter = bf;
          baseBdEl.style.setProperty('-webkit-backdrop-filter', bf);
        }
      }
      if (lensRimRef.current) {
        lensRimRef.current.style.opacity = lensRim.enabled ? (m >= 0.999 ? '1' : m.toFixed(3)) : '0';
      }
      if (maskP >= 0 && maskP < 0.999) {
        const edgePct = maskP * 114 - 4;
        const mask = `linear-gradient(108deg, rgba(0,0,0,1) ${(edgePct - 14).toFixed(1)}%, rgba(0,0,0,0.45) ${(edgePct - 2).toFixed(1)}%, transparent ${(edgePct + 6).toFixed(1)}%)`;
        for (const layer of [
          glCanvasRef.current,
          lensCanvasRef.current,
          baseBackdropRef.current,
          backdropMeshRef.current,
          bodySvgRef.current,
          interiorRef.current,
          opticsSvgRef.current,
        ]) {
          if (!layer) continue;
          layer.style.maskImage = mask;
          layer.style.setProperty('-webkit-mask-image', mask);
        }
      } else {
        // clipEl's own mask is the backdrop shape mask, owned by syncGeometryToDom.
        for (const layer of [
          glCanvasRef.current,
          lensCanvasRef.current,
          baseBackdropRef.current,
          backdropMeshRef.current,
          bodySvgRef.current,
          interiorRef.current,
          opticsSvgRef.current,
        ]) {
          if (!layer) continue;
          layer.style.maskImage = '';
          layer.style.removeProperty('-webkit-mask-image');
        }
      }
    }
    if (glassSpillRef.current) {
      const spillOp = Math.min(1, m * presenceMv.get());
      glassSpillRef.current.style.opacity = spillOp >= 0.999 ? '' : spillOp.toFixed(3);
    }
    if (tintUseRef.current) tintUseRef.current.style.opacity = tintP >= 0.999 ? '' : tintP.toFixed(3);
    if (opticsSvgRef.current) {
      opticsSvgRef.current.style.opacity = glOnRef.current || (m <= 0.001 && maskP < 0) ? '0' : '';
    }
    if (innerShadeUseRef.current) innerShadeUseRef.current.style.opacity = innerP >= 0.999 ? '' : innerP.toFixed(3);
    if (edgeGroupRef.current) edgeGroupRef.current.style.opacity = edgeP >= 0.999 ? '' : edgeP.toFixed(3);
    if (specUseRef.current) specUseRef.current.style.opacity = specP >= 0.999 ? '' : specP.toFixed(3);
    if (sheenUseRef.current) sheenUseRef.current.style.opacity = specP >= 0.999 ? '' : specP.toFixed(3);
    if (interiorRef.current) interiorRef.current.style.opacity = m >= 0.999 ? '' : m.toFixed(3);
    displaceRef.current?.setAttribute('scale', (refractionScaleRef.current * refractP).toFixed(4));
  };

  const applyContent = () => {
    const c = Math.max(0, Math.min(1, contentMv.get()));
    const el = contentRef.current;
    if (!el) return;
    if (c >= 0.999) {
      el.removeAttribute('data-entrance-revealing');
      el.style.opacity = '';
      el.style.transform = '';
      el.style.clipPath = '';
      el.style.removeProperty('-webkit-clip-path');
      el.style.maskImage = '';
      el.style.removeProperty('-webkit-mask-image');
      el.style.removeProperty('--lg-p-weather');
      el.style.removeProperty('--lg-p-clock');
      el.style.removeProperty('--lg-p-battery');
      el.style.removeProperty('--lg-p-temp');
      el.style.removeProperty('--lg-p-media');
      return;
    }

    const mode = contentModeRef.current;
    el.style.clipPath = '';
    el.style.removeProperty('-webkit-clip-path');
    el.style.maskImage = '';
    el.style.removeProperty('-webkit-mask-image');

    if (mode === 'slot_stagger' || mode === 'gravity_settle') {
      el.setAttribute('data-entrance-revealing', 'true');
      el.style.opacity = c < 0.015 ? '0' : Math.min(1, c * 3.2).toFixed(3);
      // Gravity: content drops the last 2px into place (it never deforms with the contour).
      el.style.transform =
        mode === 'gravity_settle' ? `translateY(${((c - 1) * 2).toFixed(2)}px)` : '';
      el.style.setProperty('--lg-p-weather', smoothstep(0.0, 0.5, c).toFixed(3));
      el.style.setProperty('--lg-p-clock', smoothstep(0.15, 0.65, c).toFixed(3));
      el.style.setProperty('--lg-p-battery', smoothstep(0.3, 0.8, c).toFixed(3));
      el.style.setProperty('--lg-p-temp', smoothstep(0.42, 0.92, c).toFixed(3));
      el.style.setProperty('--lg-p-media', smoothstep(0.25, 0.95, c).toFixed(3));
      return;
    }

    el.removeAttribute('data-entrance-revealing');
    if (mode === 'scan_reveal') {
      el.style.opacity = c <= 0.01 ? '0' : '1';
      el.style.transform = '';
      const edgePct = c * 116 - 4;
      const mask = `linear-gradient(108deg, rgba(0,0,0,1) ${(edgePct - 12).toFixed(1)}%, transparent ${(edgePct + 4).toFixed(1)}%)`;
      el.style.maskImage = mask;
      el.style.setProperty('-webkit-mask-image', mask);
    } else if (mode === 'center_emerge' || mode === 'wave_reveal') {
      const insetX = ((1 - c) * (mode === 'wave_reveal' ? 46 : 42)).toFixed(1);
      const cp = `inset(0% ${insetX}% 0% ${insetX}% round 12px)`;
      el.style.opacity = Math.min(1, c * 1.4).toFixed(3);
      el.style.transform = `scale(${(0.95 + c * 0.05).toFixed(4)})`;
      el.style.clipPath = cp;
      el.style.setProperty('-webkit-clip-path', cp);
    } else if (mode === 'dots_merge') {
      // Content rises out of the fused pill from its centre.
      el.style.opacity = c.toFixed(3);
      el.style.transform = `scale(${(0.94 + c * 0.06).toFixed(4)})`;
    } else if (mode === 'tumble_land') {
      el.style.opacity = c.toFixed(3);
      el.style.transform = `scale(${(0.9 + c * 0.1).toFixed(4)})`;
    } else if (mode === 'impact_settle') {
      el.style.opacity = c.toFixed(3);
      el.style.transform = `translateY(${((1 - c) * 6).toFixed(2)}px) scale(${(0.92 + c * 0.08).toFixed(4)})`;
    } else if (mode === 'overshoot_follow') {
      const bounce = Math.sin(c * Math.PI) * 0.035;
      el.style.opacity = c.toFixed(3);
      el.style.transform = `scale(${(0.92 + c * 0.08 + bounce).toFixed(4)}, ${(0.97 + c * 0.03 - bounce * 0.4).toFixed(4)})`;
    } else if (mode === 'morph_fade') {
      el.style.opacity = c.toFixed(3);
      el.style.transform = `scaleX(${(0.94 + c * 0.06).toFixed(4)})`;
    } else if (mode === 'unfold_reveal') {
      el.style.opacity = c.toFixed(3);
      el.style.transform = `scaleY(${(0.82 + c * 0.18).toFixed(4)})`;
    } else if (mode === 'drip_merge') {
      el.style.opacity = c.toFixed(3);
      el.style.transform = `translateY(${((c - 1) * 5).toFixed(2)}px)`;
    } else if (mode === 'glass_condense') {
      el.style.opacity = smoothstep(0.0, 0.92, c).toFixed(3);
      el.style.transform = `scale(${(0.985 + c * 0.015).toFixed(4)})`;
    } else if (mode === 'magnetic_lock') {
      el.style.opacity = smoothstep(0.0, 0.85, c).toFixed(3);
      el.style.transform = `translateY(${((c - 1) * 3.5).toFixed(2)}px) scale(${(0.98 + c * 0.02).toFixed(4)})`;
    } else if (mode === 'bloom_emerge') {
      el.style.opacity = smoothstep(0.0, 0.9, c).toFixed(3);
      el.style.transform = `scale(${(0.955 + c * 0.045).toFixed(4)})`;
    } else {
      el.style.opacity = c.toFixed(3);
      el.style.transform = `translateY(${((1 - c) * 3).toFixed(2)}px) scale(${(0.985 + c * 0.015).toFixed(4)})`;
    }
  };

  const applySweep = () => {
    const v = sweepMv.get();
    const u = sweepUseRef.current;
    if (!u) return;
    const visible = v > -0.35 && v < 1.35;
    u.style.opacity = visible ? '1' : '0';
    sweepGradRef.current?.setAttribute('gradientTransform', `translate(${(v - 0.5).toFixed(3)} 0)`);
  };

  // Backdrop masks are SVG data URLs: every distinct URL forces Chromium to parse and allocate a
  // full SVGImage Page/LocalFrame/Document + OS handles in Blink's MemoryCache.
  // - On the WebGL2 live lens (`glOn`), NO CSS `backdrop-filter` elements are mounted, so SVG
  //   masks are cleared immediately and NEVER allocated (0 Documents, 0 leaked handles).
  // - On CSS fallback pure rounded rectangles, `border-radius` + `overflow: hidden` clips
  //   `backdrop-filter` natively without an SVG clip mask.
  // - Only CSS fallback non-RRect contours (Notch ears / deformed entrance) need an SVG mask:
  //   rebuild on first paint and via a trailing settle debounce (`MASK_SETTLE_DEBOUNCE_MS`) using
  //   integer-rounded dimensions so `mask-size: 100% 100%` + live `clip-path: path(...)` track
  //   spring motion smoothly while settled shapes hit Blink's cache across repeated cycles.
  const maskStateRef = useRef<{
    clipKey: string;
    rimKey: string;
    timer: ReturnType<typeof setTimeout> | null;
    next: { w: number; h: number; fillPath: string; isPureRoundedRect: boolean } | null;
  }>({ clipKey: '', rimKey: '', timer: null, next: null });

  const clearBackdropMasks = () => {
    const st = maskStateRef.current;
    if (st.timer) {
      clearTimeout(st.timer);
      st.timer = null;
    }
    st.next = null;
    st.clipKey = '';
    st.rimKey = '';
    const clipEl = clipContainerRef.current;
    if (clipEl?.style.maskImage) {
      clipEl.style.maskImage = '';
      clipEl.style.removeProperty('-webkit-mask-image');
    }
    if (lensRimRef.current?.style.maskImage) {
      lensRimRef.current.style.maskImage = '';
      lensRimRef.current.style.removeProperty('-webkit-mask-image');
    }
  };

  const writeBackdropMasks = (
    w: number,
    h: number,
    fillPath: string,
    isPureRoundedRect: boolean
  ) => {
    const clipEl = clipContainerRef.current;
    if (!clipEl) return;
    const backdropEnabled = backdropOpticsRef.current.backdrop.enabled;
    if (!backdropEnabled || glOnRef.current) {
      clearBackdropMasks();
      return;
    }

    const st = maskStateRef.current;
    const rw = Math.max(1, Math.round(w));
    const rh = Math.max(1, Math.round(h));
    const needClipMask = shouldBuildClipSvgMask({
      backdropEnabled,
      glOn: glOnRef.current,
      isPureRoundedRect,
    });

    if (needClipMask) {
      const clipKey = `${rw}|${rh}|${fillPath}`;
      if (st.clipKey !== clipKey || !clipEl.style.maskImage) {
        st.clipKey = clipKey;
        const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${rw} ${rh}' preserveAspectRatio='none'><path d='${fillPath}'/></svg>`;
        const mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
        clipEl.style.maskImage = mask;
        clipEl.style.setProperty('-webkit-mask-image', mask);
        clipEl.style.maskSize = '100% 100%';
        clipEl.style.setProperty('-webkit-mask-size', '100% 100%');
        clipEl.style.maskRepeat = 'no-repeat';
        clipEl.style.setProperty('-webkit-mask-repeat', 'no-repeat');
      }
    } else if (st.clipKey || clipEl.style.maskImage) {
      st.clipKey = '';
      clipEl.style.maskImage = '';
      clipEl.style.removeProperty('-webkit-mask-image');
    }

    const lr = backdropOpticsRef.current.lensRim;
    const rimEl = lensRimRef.current;
    if (rimEl && lr.enabled) {
      const rimKey = `${rw}|${rh}|${fillPath}|${lr.widthPx}`;
      if (st.rimKey !== rimKey || !rimEl.style.maskImage) {
        st.rimKey = rimKey;
        const feather = Math.max(1.5, lr.widthPx * 0.55);
        // Clip the blurred perimeter stroke strictly inside `fillPath` so the Fresnel lens mask
        // never leaks opaque alpha into the four rectangular corners outside the rounded surface.
        const rimSvg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${rw} ${rh}' preserveAspectRatio='none'><defs><clipPath id='c'><path d='${fillPath}'/></clipPath><filter id='f' x='-20%' y='-50%' width='140%' height='200%'><feGaussianBlur stdDeviation='${feather.toFixed(1)}'/></filter></defs><g clip-path='url(#c)'><path d='${fillPath}' fill='none' stroke='white' stroke-width='${(lr.widthPx * 2.4).toFixed(1)}' stroke-linejoin='round' filter='url(#f)'/></g></svg>`;
        const rimMask = `url("data:image/svg+xml,${encodeURIComponent(rimSvg)}")`;
        rimEl.style.maskImage = rimMask;
        rimEl.style.setProperty('-webkit-mask-image', rimMask);
        rimEl.style.maskSize = '100% 100%';
        rimEl.style.setProperty('-webkit-mask-size', '100% 100%');
        rimEl.style.maskRepeat = 'no-repeat';
        rimEl.style.setProperty('-webkit-mask-repeat', 'no-repeat');
      }
    } else if (st.rimKey || rimEl?.style.maskImage) {
      st.rimKey = '';
      if (rimEl) {
        rimEl.style.maskImage = '';
        rimEl.style.removeProperty('-webkit-mask-image');
      }
    }
  };

  const applyBackdropMasks = (
    w: number,
    h: number,
    fillPath: string,
    isPureRoundedRect: boolean
  ) => {
    const backdropEnabled = backdropOpticsRef.current.backdrop.enabled;
    if (!backdropEnabled || glOnRef.current) {
      clearBackdropMasks();
      return;
    }
    const st = maskStateRef.current;
    const needClipMask = shouldBuildClipSvgMask({
      backdropEnabled,
      glOn: glOnRef.current,
      isPureRoundedRect,
    });
    const lr = backdropOpticsRef.current.lensRim;
    const needRimMask = Boolean(lensRimRef.current && lr.enabled);
    if (!needClipMask && !needRimMask) {
      clearBackdropMasks();
      return;
    }
    const needsInitialPaint =
      (needClipMask && !clipContainerRef.current?.style.maskImage) ||
      (needRimMask && !lensRimRef.current?.style.maskImage);
    if (needsInitialPaint) {
      if (st.timer) {
        clearTimeout(st.timer);
        st.timer = null;
      }
      st.next = null;
      writeBackdropMasks(w, h, fillPath, isPureRoundedRect);
      return;
    }
    // Trailing settle debounce: reset while actively springing so only settled contours build
    // an SVG data URL (reusing Blink's MemoryCache on repeated visits to compact/expanded sizes).
    st.next = { w, h, fillPath, isPureRoundedRect };
    if (st.timer) clearTimeout(st.timer);
    st.timer = setTimeout(() => {
      st.timer = null;
      const n = st.next;
      st.next = null;
      if (n) writeBackdropMasks(n.w, n.h, n.fillPath, n.isPureRoundedRect);
    }, MASK_SETTLE_DEBOUNCE_MS);
  };

  useEffect(
    () => () => {
      const st = maskStateRef.current;
      if (st.timer) clearTimeout(st.timer);
      // Must be reset: StrictMode re-runs effects on the same refs, and a stale id here would
      // make applyBackdropMasks believe a rebuild is still queued forever.
      st.timer = null;
      st.next = null;
      st.clipKey = '';
      st.rimKey = '';
    },
    []
  );

  const lastSyncedGeomRef = useRef<{
    w: number;
    h: number;
    r: number;
    attach: number;
    bulge: number;
    deform: number;
    phase: number;
    mode: ContourDeformMode;
    entranceRunning: boolean;
  } | null>(null);

  const syncGeometryToDom = (force = false) => {
    const outerEl = motionOuterRef.current;
    const clipEl = clipContainerRef.current;
    if (!outerEl || !clipEl) return;

    // Small minimums so entrance presets can start from a narrow top-edge meniscus / thin glass line.
    const w = Math.max(6, wMv.get());
    const h = Math.max(2, hMv.get());
    const r = Math.max(1, rMv.get());
    const attach = Math.max(0, Math.min(1, attachMv.get()));
    const bulge = Math.max(0, Math.min(1, bulgeMv.get()));
    const deform = Math.max(0, Math.min(1, deformMv.get()));
    const phase = deformPhaseMv.get();
    const mode = contourModeRef.current;
    const entranceRunning = entranceRunningRef.current;

    const prev = lastSyncedGeomRef.current;
    if (
      !force &&
      prev &&
      prev.mode === mode &&
      prev.entranceRunning === entranceRunning &&
      Math.abs(prev.w - w) < 0.03 &&
      Math.abs(prev.h - h) < 0.03 &&
      Math.abs(prev.r - r) < 0.03 &&
      Math.abs(prev.attach - attach) < 0.001 &&
      Math.abs(prev.bulge - bulge) < 0.001 &&
      Math.abs(prev.deform - deform) < 0.001 &&
      Math.abs(prev.phase - phase) < 0.001
    ) {
      return;
    }
    lastSyncedGeomRef.current = { w, h, r, attach, bulge, deform, phase, mode, entranceRunning };

    outerEl.style.width = `${w.toFixed(2)}px`;
    outerEl.style.height = `${h.toFixed(2)}px`;

    const { fillPath, edgePath, topEdgePath, topEdgeOpacity } = buildDeformedSilhouettePaths(
      w,
      h,
      r,
      { mode: contourModeRef.current, attach, bulge, deform, phase, earPad: NOTCH_EAR_PX }
    );
    // Hardware-accelerated RRect clip when the contour is a pure Dynamic Island rounded rect
    // (attach = 0, bulge = 0, deform = 0): matches the Bézier silhouette identically while
    // avoiding per-frame SVG path-mask rasterization in Chromium's compositor.
    const isPureRoundedRect =
      attach <= 0.001 && bulge <= 0.001 && deform <= 0.001;
    if (isPureRoundedRect) {
      const clampedR = Math.max(0.5, Math.min(r, h * 0.5, w * 0.5));
      if (clipEl.style.clipPath) {
        clipEl.style.clipPath = '';
        clipEl.style.removeProperty('-webkit-clip-path');
      }
      clipEl.style.borderRadius = `${clampedR.toFixed(2)}px`;
      const shadowEl = outerShadowRef.current;
      if (shadowEl) {
        shadowEl.style.left = '0px';
        shadowEl.style.right = '0px';
        shadowEl.style.borderRadius = `${clampedR.toFixed(2)}px`;
      }
    } else {
      if (clipEl.style.borderRadius) {
        clipEl.style.borderRadius = '';
      }
      const pathFn = `path("${fillPath}")`;
      clipEl.style.clipPath = pathFn;
      clipEl.style.setProperty('-webkit-clip-path', pathFn);
      const shadowEl = outerShadowRef.current;
      if (shadowEl) {
        const ear = Math.min(NOTCH_EAR_PX, w * 0.34) * Math.max(0, Math.min(1, attach));
        const bottomR = Math.max(0.5, Math.min(r, h * 0.5));
        shadowEl.style.left = `${ear.toFixed(2)}px`;
        shadowEl.style.right = `${ear.toFixed(2)}px`;
        shadowEl.style.borderRadius =
          attach > 0.001
            ? `0px 0px ${bottomR.toFixed(2)}px ${bottomR.toFixed(2)}px`
            : `${bottomR.toFixed(2)}px`;
      }
    }
    applyBackdropMasks(w, h, fillPath, isPureRoundedRect);
    if (force || svgVisualNeededRef.current || entranceRunningRef.current) {
      const vb = `0 0 ${w.toFixed(2)} ${h.toFixed(2)}`;
      for (const svg of svgRefs.current) svg.setAttribute('viewBox', vb);
      fillPathRef.current?.setAttribute('d', fillPath);
      edgePathRef.current?.setAttribute('d', edgePath);
      if (topEdgePathRef.current) {
        topEdgePathRef.current.setAttribute('d', topEdgePath);
        topEdgePathRef.current.style.opacity = topEdgeOpacity.toFixed(3);
      }
      ringPathRef.current?.setAttribute('d', attach <= 0.001 ? fillPath : edgePath);
      for (const el of glowTopRefs.current) {
        if (!el) continue;
        el.setAttribute('d', topEdgePath);
        el.style.opacity = topEdgeOpacity.toFixed(3);
      }
      // Scale inner-shadow & sheen stroke widths down proportionally on tiny entrance beads/drips
      // so thick blurs never turn small droplets or cusps muddy.
      // Loading dots are much smaller than their box: scale with the dots, not the box.
      const strokeScale =
        contourModeRef.current === 'loading_dots'
          ? 0.25 + 0.75 * deform
          : Math.min(1, Math.max(0.15, Math.min(w, h) / 28));
      innerShadeUseRef.current?.setAttribute(
        'stroke-width',
        (strokeSizesRef.current.innerShadowW * strokeScale).toFixed(2)
      );
      sheenUseRef.current?.setAttribute(
        'stroke-width',
        (strokeSizesRef.current.sheenW * strokeScale).toFixed(2)
      );
    }

    const contentEl = contentRef.current;
    if (contentEl) {
      const t = targetRef.current;
      if (entranceRunningRef.current) {
        // Keep foreground laid out at fixed target dimensions centered inside the clipping mask
        // so icons/text never squish, wrap, or jitter horizontally during expansion.
        const innerTargetW = Math.max(40, t.w - NOTCH_EAR_PX * 2 * targetAttachRef.current);
        contentEl.style.position = 'absolute';
        contentEl.style.left = '50%';
        contentEl.style.top = '50%';
        contentEl.style.width = `${innerTargetW}px`;
        contentEl.style.height = `${t.h}px`;
        contentEl.style.marginLeft = `${(-innerTargetW / 2).toFixed(2)}px`;
        contentEl.style.marginTop = `${(-t.h / 2).toFixed(2)}px`;
        contentEl.style.paddingLeft = '';
        contentEl.style.paddingRight = '';
      } else {
        if (force || prev?.entranceRunning) {
          contentEl.style.position = '';
          contentEl.style.left = '';
          contentEl.style.top = '';
          contentEl.style.width = '';
          contentEl.style.height = '';
          contentEl.style.marginLeft = '';
          contentEl.style.marginTop = '';
        }
        const earPadContent = Math.min(NOTCH_EAR_PX, w * 0.34) * attach;
        const padStr = earPadContent > 0.2 ? `${earPadContent.toFixed(1)}px` : '';
        if (contentEl.style.paddingLeft !== padStr) {
          contentEl.style.paddingLeft = padStr;
          contentEl.style.paddingRight = padStr;
        }
      }
    }
    applyTransform();
  };

  useLayoutEffect(() => {
    syncGeometryToDom(true);
    applyMaterial();
    applyContent();
    applySweep();
    // Up to seven shape values move together on each animation frame; each used to run a full
    // geometry sync of its own. Coalesce them into one sync in framer's render step instead.
    let geometryQueued = false;
    let materialQueued = false;
    const flushGeometry = () => {
      geometryQueued = false;
      syncGeometryToDom();
      if (materialQueued) {
        materialQueued = false;
        if (materialMv.get() < 0.999) applyMaterial();
      }
    };
    const queueGeometry = (withMaterial = false) => {
      if (withMaterial) materialQueued = true;
      if (geometryQueued) return;
      geometryQueued = true;
      frame.render(flushGeometry);
    };
    const unsubs = [
      wMv.on('change', () => queueGeometry()),
      hMv.on('change', () => queueGeometry()),
      rMv.on('change', () => queueGeometry()),
      attachMv.on('change', () => queueGeometry()),
      bulgeMv.on('change', () => queueGeometry()),
      deformMv.on('change', () => queueGeometry(true)),
      deformPhaseMv.on('change', () => queueGeometry(true)),
      revealMaskMv.on('change', applyMaterial),
      scaleMv.on('change', applyTransform),
      exMv.on('change', applyTransform),
      eyMv.on('change', applyTransform),
      esxMv.on('change', applyTransform),
      esyMv.on('change', applyTransform),
      erotMv.on('change', applyTransform),
      bulgeMv.on('change', () => {
        if (materialMv.get() < 0.999) applyMaterial();
      }),
      materialMv.on('change', applyMaterial),
      contentMv.on('change', applyContent),
      sweepMv.on('change', applySweep),
      presenceMv.on('change', (v) => {
        const el = motionOuterRef.current;
        if (el) el.style.opacity = v >= 0.999 ? '' : v.toFixed(3);
        if (glassSpillRef.current) {
          const spillOp = Math.min(1, materialMv.get() * v);
          glassSpillRef.current.style.opacity = spillOp >= 0.999 ? '' : spillOp.toFixed(3);
        }
      }),
    ];
    return () => {
      unsubs.forEach((u) => u());
      cancelFrame(flushGeometry);
    };
  }, []);

  const shapeSpring: ValueAnimationTransition<number> = reducedMotion
    ? { duration: 0.08, ease: 'linear' }
    : resolveIslandShellSpring(
        glassTheme.performanceQuality,
        animationSpeed,
        optics.motion.stiffnessScale
      );

  // ── Entrance Animation (shared controller, one run at a time) ─────────────────────────
  const targetRef = useRef({ w: targetOuterW, h: height, r: radius });
  targetRef.current = { w: targetOuterW, h: height, r: radius };
  const shapeSpringRef = useRef(shapeSpring);
  shapeSpringRef.current = shapeSpring;
  const entranceRunningRef = useRef(false);
  const controllerRef = useRef<EntranceAnimationController | null>(null);
  if (!controllerRef.current) {
    controllerRef.current = new EntranceAnimationController(
      {
        w: wMv,
        h: hMv,
        r: rMv,
        x: exMv,
        y: eyMv,
        sx: esxMv,
        sy: esyMv,
        rot: erotMv,
        attach: attachMv,
        bulge: bulgeMv,
        deform: deformMv,
        deformPhase: deformPhaseMv,
        revealMask: revealMaskMv,
        material: materialMv,
        content: contentMv,
        sweep: sweepMv,
        presence: presenceMv,
        target: () => targetRef.current,
        targetAttach: () => targetAttachRef.current,
        topOffset: () => topOffsetRef.current,
        setContourMode: (m) => {
          contourModeRef.current = m;
        },
        setMaterialMode: (m) => {
          materialModeRef.current = m;
        },
        setContentMode: (m) => {
          contentModeRef.current = m;
        },
      },
      (stage) => {
        motionOuterRef.current?.setAttribute('data-entrance-stage', stage);
        onEntranceStage?.(stage);
      }
    );
  }
  const entranceSettingsRef = useRef(entrance);
  entranceSettingsRef.current = entrance;
  const silhouetteRef = useRef(silhouette);
  silhouetteRef.current = silhouette;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;

  // ── Music edge glow: intensity follows the beat at ~30 fps, without React renders ──
  // Mounted for the whole media session; playback only moves the target, so a pause, a quiet
  // passage or a brief playback-state blip fades smoothly instead of popping on and off.
  const musicGlowMounted = musicGlow && hasMediaSession;
  const hasEdgeCue = Boolean(edgeCue);
  useLayoutEffect(() => {
    // Synchronously resync SVG viewBox & silhouette paths whenever fallback or edge cues activate
    // so there is never a stale frame or flash when switching between WebGL2 and SVG paths.
    if (!glOn || musicGlowMounted || hasEdgeCue) {
      syncGeometryToDom(true);
    }
  }, [glOn, musicGlowMounted, hasEdgeCue]);
  const musicGlowColor = glowColorFromArtwork(ambient.palette.primary);
  const musicGlowPeak = musicGlowStrength(themeId);
  const musicGlowRef = useRef<SVGGElement | null>(null);
  const musicGlowLevelRef = useRef(0);
  const glowPlaying = !!isPlaying;
  useEffect(() => {
    const el = musicGlowRef.current;
    if (!musicGlowMounted || !el) return;
    if (reducedMotion) {
      musicGlowLevelRef.current = glowPlaying ? 0.4 : 0;
      el.style.opacity = (musicGlowLevelRef.current * musicGlowPeak).toFixed(3);
      return;
    }
    let latest = getLatestSpectrum();
    const unsubscribe = subscribeSpectrum((frame) => {
      latest = frame;
    });
    let last = performance.now();
    let lastWrittenOpacity = -1;
    const pacer = new FramePacer();
    pacer.request(function tick(now) {
      const level = stepMusicGlow(
        musicGlowLevelRef.current,
        musicGlowTarget(latest, glowPlaying, now),
        now - last
      );
      last = now;
      musicGlowLevelRef.current = level;
      // Paused and fully faded: nothing left to animate until playback resumes.
      if (!glowPlaying && level < 0.002) {
        if (lastWrittenOpacity !== 0) {
          el.style.opacity = '0';
          lastWrittenOpacity = 0;
        }
        return;
      }
      const nextOpacity = level * musicGlowPeak;
      // The audio analysis arrives ~30 times a second: following it faster only recomposites the
      // blurred halo (and wakes the page) on every refresh of a 120-200 Hz display.
      if (Math.abs(nextOpacity - lastWrittenOpacity) >= 0.008) {
        el.style.opacity = nextOpacity.toFixed(3);
        lastWrittenOpacity = nextOpacity;
      }
      pacer.request(tick, nextGridWait(now));
    });
    return () => {
      pacer.cancel();
      unsubscribe();
    };
  }, [musicGlowMounted, glowPlaying, reducedMotion, musicGlowPeak]);

  // ── Shake: a short sideways wiggle on the shared x value (never during an entrance) ──
  const shakeControlRef = useRef<{ stop: () => void } | null>(null);
  useEffect(() => {
    if (!shakeSeq || reducedMotion || entranceRunningRef.current) return;
    const controls = animate(exMv, [0, -7, 6, -4, 3, -1.5, 0], { duration: 0.55, ease: 'easeInOut' });
    shakeControlRef.current = controls;
    return () => {
      controls.stop();
      if (shakeControlRef.current === controls) shakeControlRef.current = null;
      exMv.set(0);
    };
  }, [shakeSeq]);
  const entrancePlaySeqRef = useRef(0);

  const waitForCompositorSettled = (seq: number, maxWaitMs = 1500): Promise<boolean> =>
    new Promise((resolve) => {
      if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') {
        resolve(seq === entrancePlaySeqRef.current);
        return;
      }
      const start = performance.now();
      let lastTs: number | null = null;
      let steadyFrames = 0;

      const step = (ts: number) => {
        if (seq !== entrancePlaySeqRef.current) {
          resolve(false);
          return;
        }
        const elapsed = ts - start;
        if (document.visibilityState === 'visible') {
          if (lastTs !== null && ts - lastTs < 65) {
            steadyFrames += 1;
          } else {
            steadyFrames = 0;
          }
          lastTs = ts;
        } else {
          lastTs = null;
          steadyFrames = 0;
        }
        if (steadyFrames >= 1 || elapsed >= maxWaitMs) {
          resolve(true);
          return;
        }
        window.requestAnimationFrame(step);
      };

      window.requestAnimationFrame(step);
    });

  const runEntrance = (
    presetOverride?: EntrancePresetId | null,
    opts: { waitForCompositor?: boolean } = {}
  ) => {
    const controller = controllerRef.current!;
    const cfg = resolveEntranceConfig(entranceSettingsRef.current, silhouetteRef.current, {
      reducedMotion: reducedMotionRef.current,
      presetOverride: presetOverride ?? null,
    });
    const seq = ++entrancePlaySeqRef.current;
    shakeControlRef.current?.stop();
    shakeControlRef.current = null;
    for (const c of shapeControlsRef.current) c.stop();
    shapeControlsRef.current = [];
    entranceRunningRef.current = true;
    controller.prime(cfg); // synchronous initial pose -> commit to DOM before paint (zero flash)
    syncGeometryToDom(true);
    applyMaterial();
    applyContent();
    applyTransform();

    const startPlayback = async () => {
      if (opts.waitForCompositor) {
        const ok = await waitForCompositorSettled(seq);
        if (!ok || seq !== entrancePlaySeqRef.current) return;
      }
      const completed = await controller.play(cfg, { primed: true });
      if (!completed || seq !== entrancePlaySeqRef.current) return;
      entranceRunningRef.current = false;
      syncGeometryToDom(true);
      // Geometry may have changed during the entrance (state arrived): settle onto it.
      const t = targetRef.current;
      shapeControlsRef.current = [
        animate(wMv, t.w, shapeSpringRef.current),
        animate(hMv, t.h, shapeSpringRef.current),
        animate(rMv, t.r, shapeSpringRef.current),
        animate(attachMv, targetAttachRef.current, shapeSpringRef.current),
        animate(bulgeMv, 0, shapeSpringRef.current),
        animate(deformMv, 0, shapeSpringRef.current),
      ];
    };

    void startPlayback();
  };

  // Exit: the entrance played backwards, then the owner closes the window.
  const onExitCompleteRef = useRef(onExitComplete);
  onExitCompleteRef.current = onExitComplete;
  const runExit = (nonce: number, opts: { preset?: EntrancePresetId | null; force?: boolean } = {}) => {
    entrancePlaySeqRef.current += 1;
    const controller = controllerRef.current!;
    const settings = normalizeEntranceSettings(entranceSettingsRef.current);
    // `force` (temporary dismiss) always animates out, even with entrance animations disabled.
    if (!settings.enabled && !opts.force) {
      onExitCompleteRef.current?.(nonce);
      return;
    }
    const cfg = resolveEntranceConfig(entranceSettingsRef.current, silhouetteRef.current, {
      reducedMotion: reducedMotionRef.current,
      presetOverride: opts.preset ?? null,
    });
    shakeControlRef.current?.stop();
    shakeControlRef.current = null;
    for (const c of shapeControlsRef.current) c.stop();
    shapeControlsRef.current = [];
    entranceRunningRef.current = true; // the exit timeline owns geometry until the window closes
    void controller.playExit(cfg).then((completed) => {
      if (completed) onExitCompleteRef.current?.(nonce);
    });
  };

  const lastExitNonce = useRef(exitRequest?.nonce ?? 0);
  useLayoutEffect(() => {
    const nonce = exitRequest?.nonce ?? 0;
    if (nonce === 0) {
      // Clearing `exitRequest` back to null on unpark/restore/cancel must NEVER trigger a spurious runExit(0).
      lastExitNonce.current = 0;
      return;
    }
    if (nonce === lastExitNonce.current) return;
    lastExitNonce.current = nonce;
    runExit(nonce, { preset: exitRequest?.preset ?? null, force: exitRequest?.force });
  }, [exitRequest?.nonce]);

  // Plays ONLY when the surface is created (window creation / first mount), never on re-render.
  useLayoutEffect(() => {
    const settings = normalizeEntranceSettings(entranceSettingsRef.current);
    if (playEntranceOnMount && settings.enabled) {
      runEntrance(null, { waitForCompositor: true });
    }
    return () => {
      entrancePlaySeqRef.current += 1;
      entranceRunningRef.current = false;
      controllerRef.current?.cancel();
    };
  }, []);

  // Explicit replay (settings "Preview" button / restart request).
  const lastReplayNonce = useRef(entranceReplay?.nonce ?? 0);
  useLayoutEffect(() => {
    const nonce = entranceReplay?.nonce ?? 0;
    if (nonce === lastReplayNonce.current) return;
    lastReplayNonce.current = nonce;
    if (entranceReplay?.surface && entranceReplay.surface !== silhouette) return;
    if (entranceReplay?.reveal) {
      // Window shown again after an exit: play the entrance like a fresh window would.
      if (!normalizeEntranceSettings(entranceSettingsRef.current).enabled && !entranceReplay?.force) {
        entrancePlaySeqRef.current += 1;
        entranceRunningRef.current = false;
        controllerRef.current?.finish(); // no entrance: just the resting surface (undo the exit)
        syncGeometryToDom(true);
        applyMaterial();
        applyContent();
        applyTransform();
        return;
      }
      runEntrance(entranceReplay?.preset ?? null, { waitForCompositor: true });
      return;
    }
    runEntrance(entranceReplay?.preset ?? null);
  }, [entranceReplay?.nonce]);

  const shapeControlsRef = useRef<Array<{ stop: () => void }>>([]);
  useEffect(() => {
    return () => {
      for (const c of shapeControlsRef.current) c.stop();
      shapeControlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (entranceRunningRef.current) return; // the entrance timeline owns geometry right now
    // Do NOT stop previous animations before calling animate(): Framer Motion reads each
    // MotionValue's live velocity before superseding the active animation, ensuring continuous
    // interruptible retargeting on rapid Page Dock switches.
    shapeControlsRef.current = [
      animate(wMv, targetOuterW, shapeSpring),
      animate(hMv, height, shapeSpring),
      animate(rMv, radius, shapeSpring),
      animate(attachMv, isNotchSilhouette ? 1 : 0, shapeSpring),
      animate(bulgeMv, 0, shapeSpring),
      animate(deformMv, 0, shapeSpring),
    ];
  }, [
    targetOuterW,
    height,
    radius,
    isNotchSilhouette,
    animationSpeed,
    reducedMotion,
    optics.motion.stiffnessScale,
    glassTheme.performanceQuality,
  ]);

  useEffect(() => {
    syncGeometryToDom(true); // backdrop mask follows backdrop enablement & WebGL2 handoff
    if (materialMv.get() >= 0.999) applyMaterial();
  }, [
    glOn,
    optics.backdropFilter,
    optics.backdrop.enabled,
    optics.lensRim.enabled,
    optics.lensRim.widthPx,
    optics.refraction.scale,
    targetOuterW,
  ]);

  const scaleControlRef = useRef<{ stop: () => void } | null>(null);
  useEffect(() => {
    return () => {
      scaleControlRef.current?.stop();
      scaleControlRef.current = null;
    };
  }, []);

  useEffect(() => {
    // Keep subtle 1.015 hover lift only for compact floating pills; expanded cards stay crisp at 1.0
    // so text/buttons never experience sub-pixel blur or snap on unhover. Do NOT stop prior control
    // between updates so Framer Motion preserves live velocity on rapid hover/press interruption.
    const isCompactFloatingPill = !isNotchSilhouette && height <= 68;
    const targetScale =
      pressed && !reducedMotion
        ? 0.972
        : hovered && !reducedMotion && isCompactFloatingPill
        ? 1.015
        : 1;
    scaleControlRef.current = animate(scaleMv, targetScale, spring);
  }, [pressed, hovered, isNotchSilhouette, height, reducedMotion, animationSpeed]);

  const hasOverlaySpatialBackdrop = isDesktopOverlay && Boolean(backdrop?.paletteGrid?.length === 8);
  const needsRefractionMap =
    !glOn &&
    optics.refraction.enabled &&
    (ambientActiveForMedia || hasOverlaySpatialBackdrop || liveLens);

  // Refraction lens map: generated once per settled target size ONLY when an SVG filter actually uses it.
  const [refractionMap, setRefractionMap] = useState<string | null>(null);
  useEffect(() => {
    if (!needsRefractionMap) {
      setRefractionMap(null);
      return;
    }
    const t = window.setTimeout(() => {
      setRefractionMap(
        buildRefractionMap(
          isNotchSilhouette ? width : targetOuterW,
          height,
          radius,
          materialConfig.thickness
        )
      );
    }, 180);
    return () => window.clearTimeout(t);
  }, [needsRefractionMap, isNotchSilhouette, width, targetOuterW, height, radius, materialConfig.thickness]);

  const refractActive = needsRefractionMap && refractionMap !== null;

  const spatialBackdropBackground = useMemo(() => {
    if (islandTheme.surfaceStyle === 'matte') return undefined;
    const g = backdrop?.paletteGrid;
    if (!isDesktopOverlay || liveLens || !g || g.length < 8) return undefined;
    // g = [tl, tcl, tcr, tr, bl, bcl, bcr, br]
    return [
      `radial-gradient(ellipse 46% 78% at 10% 18%, ${g[0]}cc 0%, transparent 72%)`,
      `radial-gradient(ellipse 42% 74% at 38% 16%, ${g[1]}bb 0%, transparent 72%)`,
      `radial-gradient(ellipse 42% 74% at 64% 16%, ${g[2]}bb 0%, transparent 72%)`,
      `radial-gradient(ellipse 46% 78% at 90% 18%, ${g[3]}cc 0%, transparent 72%)`,
      `radial-gradient(ellipse 46% 78% at 10% 82%, ${g[4]}cc 0%, transparent 72%)`,
      `radial-gradient(ellipse 42% 74% at 38% 84%, ${g[5]}bb 0%, transparent 72%)`,
      `radial-gradient(ellipse 42% 74% at 64% 84%, ${g[6]}bb 0%, transparent 72%)`,
      `radial-gradient(ellipse 46% 78% at 90% 82%, ${g[7]}cc 0%, transparent 72%)`,
      `linear-gradient(135deg, ${g[0]} 0%, ${g[2]} 50%, ${g[7]} 100%)`,
    ].join(', ');
  }, [isDesktopOverlay, liveLens, backdrop?.paletteGrid]);

  // Coalesce pointer glare updates to at most one getBoundingClientRect() + SVG attribute write
  // per animation frame so 125-1000Hz pointer sweeps never trigger synchronous layout thrashing.
  const pointerGlareRafRef = useRef<number | null>(null);
  const pendingPointerPosRef = useRef<{ x: number; y: number } | null>(null);
  const opticsRef = useRef(optics);
  opticsRef.current = optics;
  const fluidMotionRef = useRef(materialConfig.fluidMotion);
  fluidMotionRef.current = materialConfig.fluidMotion;

  useEffect(() => {
    return () => {
      if (pointerGlareRafRef.current !== null) {
        window.cancelAnimationFrame(pointerGlareRafRef.current);
        pointerGlareRafRef.current = null;
      }
    };
  }, []);

  const pointerMixControlRef = useRef<{ stop: () => void } | null>(null);
  const pointerMixTargetRef = useRef(0);
  useEffect(() => {
    return () => {
      pointerMixControlRef.current?.stop();
      pointerMixControlRef.current = null;
    };
  }, []);

  const flushPointerGlare = () => {
    pointerGlareRafRef.current = null;
    const pos = pendingPointerPosRef.current;
    const el = motionOuterRef.current;
    if (!pos || !el || reducedMotionRef.current || entranceRunningRef.current) return;
    const rect = el.getBoundingClientRect();
    const px = Math.max(0, Math.min(1, (pos.x - rect.left) / Math.max(1, rect.width)));
    const py = Math.max(0, Math.min(1, (pos.y - rect.top) / Math.max(1, rect.height)));
    const fm = fluidMotionRef.current;
    pointerXMv.set(px);
    pointerYMv.set(py);
    pointerNormRef.current = { x: px, y: py };
    const targetMix = Math.min(1, 0.55 + fm * 0.45);
    if (Math.abs(pointerMixTargetRef.current - targetMix) > 0.01) {
      pointerMixTargetRef.current = targetMix;
      pointerMixControlRef.current = animate(pointerMixMv, targetMix, {
        duration: 0.18,
        ease: 'easeOut',
      });
    }
    if (glOnRef.current) return;

    const g = specGradRef.current;
    if (!g) return;
    const curOptics = opticsRef.current;
    const m = 0.65 * fm;
    const cx = curOptics.specular.cx * (1 - m) + px * m;
    const cy = curOptics.specular.cy * (1 - m) + py * m;
    g.setAttribute('cx', cx.toFixed(3));
    g.setAttribute('cy', cy.toFixed(3));
    g.setAttribute(
      'gradientTransform',
      `translate(${cx.toFixed(3)} ${cy.toFixed(3)}) scale(${(curOptics.specular.rx * 2).toFixed(3)} ${(curOptics.specular.ry * 2).toFixed(3)}) translate(${(-cx).toFixed(3)} ${(-cy).toFixed(3)})`
    );

    const dx = px - 0.5;
    const dy = py - 0.5;
    const dLen = Math.hypot(dx, dy);
    if (dLen > 0.04) {
      const pLightX = dx / dLen;
      const pLightY = dy / dLen;
      const mRim = 0.48 * fm;
      const blx = curOptics.light.x * (1 - mRim) + pLightX * mRim;
      const bly = curOptics.light.y * (1 - mRim) + pLightY * mRim;
      const bLen = Math.hypot(blx, bly) || 1;
      const nx = blx / bLen;
      const ny = bly / bLen;
      const x1 = (0.5 + nx * 0.5).toFixed(3);
      const y1 = (0.5 + ny * 0.5).toFixed(3);
      const x2 = (0.5 - nx * 0.5).toFixed(3);
      const y2 = (0.5 - ny * 0.5).toFixed(3);
      for (const grad of [rimGradRef.current, bodyGradRef.current]) {
        if (!grad) continue;
        grad.setAttribute('x1', x1);
        grad.setAttribute('y1', y1);
        grad.setAttribute('x2', x2);
        grad.setAttribute('y2', y2);
      }
    }
  };

  // Light follows the pointer fluidly: specular hotspot + rim light axis glide along BOTH WebGL2 and SVG glass.
  const handlePointerMove = (e: ReactMouseEvent<HTMLDivElement>) => {
    onMouseMove?.();
    if (reducedMotionRef.current || !motionOuterRef.current) return;
    pendingPointerPosRef.current = { x: e.clientX, y: e.clientY };
    if (pointerGlareRafRef.current === null) {
      pointerGlareRafRef.current = window.requestAnimationFrame(flushPointerGlare);
    }
  };
  const handlePointerLeave = () => {
    if (pointerGlareRafRef.current !== null) {
      window.cancelAnimationFrame(pointerGlareRafRef.current);
      pointerGlareRafRef.current = null;
    }
    pendingPointerPosRef.current = null;
    pointerNormRef.current = { x: 0.5, y: 0.5 };
    onMouseLeave?.();
    pointerMixTargetRef.current = 0;
    pointerMixControlRef.current = animate(pointerMixMv, 0, {
      duration: reducedMotion ? 0.05 : 0.32,
      ease: 'easeOut',
    });
    if (entranceRunningRef.current) return;
    const g = specGradRef.current;
    if (g) {
      g.setAttribute('cx', optics.specular.cx.toFixed(3));
      g.setAttribute('cy', optics.specular.cy.toFixed(3));
      g.setAttribute(
        'gradientTransform',
        `translate(${optics.specular.cx} ${optics.specular.cy}) scale(${(optics.specular.rx * 2).toFixed(3)} ${(optics.specular.ry * 2).toFixed(3)}) translate(${-optics.specular.cx} ${-optics.specular.cy})`
      );
    }
    for (const grad of [rimGradRef.current, bodyGradRef.current]) {
      if (!grad) continue;
      grad.setAttribute('x1', String(optics.lightAxis.x1));
      grad.setAttribute('y1', String(optics.lightAxis.y1));
      grad.setAttribute('x2', String(optics.lightAxis.x2));
      grad.setAttribute('y2', String(optics.lightAxis.y2));
    }
  };

  const colorTransitionMs = Math.max(
    180,
    ambient.config.transitionDurationMs ?? lighting.color_transition_ms ?? 900
  );
  // Material property interpolation: SVG paint properties transition on the compositor-friendly
  // CSS path, synchronized for every layer through one shared duration/curve.
  const paintTransition = `stop-color ${colorTransitionMs}ms cubic-bezier(0.22, 1, 0.36, 1), stop-opacity 320ms cubic-bezier(0.22, 1, 0.36, 1), opacity 320ms ease, stroke-opacity 320ms ease`;
  const stop = (offset: string | number, color: string, opacity: number) => (
    <stop
      offset={offset}
      style={{ stopColor: color, stopOpacity: Number(opacity.toFixed(3)), transition: paintTransition }}
    />
  );

  // Freeze mount-time geometry for React JSX so re-renders never overwrite the active imperative
  // spring's width, height, clip-path, ear padding, or SVG paths with destination values for a frame.
  const initialMountGeomRef = useRef<{
    w: number;
    h: number;
    vb0: string;
    initialEarPad: number | undefined;
    paths: ReturnType<typeof buildUnifiedSilhouettePaths>;
  } | null>(null);
  if (!initialMountGeomRef.current) {
    const paths = buildUnifiedSilhouettePaths(targetOuterW, height, radius, {
      attach: isNotchSilhouette ? 1 : 0,
      bulge: 0,
      earPad: NOTCH_EAR_PX,
    });
    initialMountGeomRef.current = {
      w: targetOuterW,
      h: height,
      vb0: `0 0 ${targetOuterW} ${height}`,
      initialEarPad: isNotchSilhouette ? NOTCH_EAR_PX : undefined,
      paths,
    };
  }
  const initialPaths = initialMountGeomRef.current.paths;
  const vb0 = initialMountGeomRef.current.vb0;
  const ax = optics.lightAxis;
  const lx = optics.light.x;
  const ly = optics.light.y;
  const svgLayer = 'pointer-events-none absolute inset-0 h-full w-full';

  const isEffectiveLightSurface =
    effectiveForeground.appearanceInfo.foregroundScheme === 'dark-content';
  const controlTokens = useMemo(
    () =>
      resolveIslandControlTokens(islandTheme.id, {
        tone: isEffectiveLightSurface ? 'light' : 'dark',
        accentHex: ambient.palette.primary,
      }),
    [islandTheme.id, isEffectiveLightSurface, ambient.palette.primary]
  );

  const outerStyle = {
    width: initialMountGeomRef.current.w,
    height: initialMountGeomRef.current.h,
    willChange: 'transform',
    transformOrigin: isNotchSilhouette ? '50% 0%' : '50% 50%',
    ...(controlTokens.cssVars as CSSProperties),
  };

  return (
    <div
      ref={motionOuterRef}
      onMouseEnter={onMouseEnter}
      onMouseLeave={handlePointerLeave}
      onMouseMove={handlePointerMove}
      onClick={onClick}
      data-liquid-glass={silhouette}
      data-island-theme={islandTheme.id}
      style={outerStyle}
      className="relative select-none"
    >
      {/* Silhouette-matched layered outer shadow for luminous profiles (e.g. Opaline Milk):
          rendered as a sibling behind clipContainerRef so it never breaks backdrop-filter or
          darkens the translucent interior, and tracks rounded corners identically. */}
      {optics.outerShadow.alpha > 0 && (
        <div
          ref={outerShadowRef}
          aria-hidden
          data-island-outer-shadow
          className="pointer-events-none absolute inset-y-0"
          style={{
            left: isNotchSilhouette ? NOTCH_EAR_PX : 0,
            right: isNotchSilhouette ? NOTCH_EAR_PX : 0,
            borderRadius: isNotchSilhouette
              ? `0px 0px ${Math.min(radius, height * 0.5)}px ${Math.min(radius, height * 0.5)}px`
              : `${Math.min(radius, height * 0.5, targetOuterW * 0.5)}px`,
            boxShadow: `0 ${optics.outerShadow.dy}px ${optics.outerShadow.blur}px rgba(15, 23, 42, ${optics.outerShadow.alpha.toFixed(3)}), 0 2px 6px rgba(15, 23, 42, ${(optics.outerShadow.alpha * 0.52).toFixed(3)})`,
            transition: reducedMotion ? undefined : 'box-shadow 260ms ease, opacity 260ms ease',
          }}
        />
      )}
      {/* Light that passed through the clear glass and lands just below its bottom edge. */}
      {glOn && (
        <div
          ref={glassSpillRef}
          aria-hidden
          data-island-glass-spill
          className="pointer-events-none absolute"
          style={{
            left: '12%',
            right: '12%',
            top: 'calc(100% - 3px)',
            height: 18,
            ...lensSpillStyle(lensParams),
            filter: 'blur(3px)',
          }}
        />
      )}
      {/* Unified continuous Liquid Glass surface — body and both curved ends are ONE element */}
      <div
        ref={clipContainerRef}
        data-foreground-scheme={effectiveForeground.appearanceInfo.foregroundScheme}
        data-glass-material={effectiveForeground.appearanceInfo.material}
        data-contrast-mode={effectiveForeground.appearanceInfo.contrastMode}
        style={{
          // --foreground-* variables are owned by useForegroundTransition (do not set them here).
          width: '100%',
          height: '100%',
          color: 'var(--foreground-primary)',
          isolation: 'isolate',
          overflow: 'hidden',
          clipPath: `path("${initialPaths.fillPath}")`,
          WebkitClipPath: `path("${initialPaths.fillPath}")`,
        }}
        className="relative"
      >
        {/* Desktop Overlay live lens: the real desktop behind the glass, bent at the curved rim
            (displacement map); the backdrop blur / lens ring layers below frost and sharpen it. */}
        {lensWanted && (
          <canvas
            ref={lensCanvasRef}
            aria-hidden
            className="pointer-events-none absolute z-0"
            style={{
              // Captured with a margin: the rim refracts the scene just OUTSIDE the glass inward.
              left: -LENS_MARGIN_PX,
              top: -LENS_MARGIN_PX,
              width: `calc(100% + ${LENS_MARGIN_PX * 2}px)`,
              height: `calc(100% + ${LENS_MARGIN_PX * 2}px)`,
              opacity: liveLens && !glOn ? 1 : 0,
              transition: reducedMotion ? undefined : 'opacity 180ms ease',
              filter: liveLens && !glOn && refractionMap ? `url(#${ids.refract}-lens)` : undefined,
            }}
          />
        )}
        {lensWanted && (
          <canvas
            ref={glCanvasRef}
            aria-hidden
            data-island-glass-lens={glOn ? 'webgl' : 'idle'}
            data-glass-render-path={renderPath}
            data-glass-family={lensFamily}
            className="pointer-events-none absolute left-0 top-0 z-0"
            style={{
              opacity: glOn ? 1 : 0,
              visibility: glOn ? 'visible' : 'hidden',
              transition: reducedMotion ? undefined : 'opacity 180ms ease',
            }}
          />
        )}
        {liveLens && !glOn && refractionMap && (
          <svg aria-hidden width="0" height="0" className="absolute">
            {/* Pixel-space lens: equal bend on the short (top/bottom) and long rims, sampling
                outward so the scene beyond the edge wraps into the glass like Liquid Glass. */}
            <filter
              id={`${ids.refract}-lens`}
              x="0"
              y="0"
              width={targetOuterW + LENS_MARGIN_PX * 2}
              height={height + LENS_MARGIN_PX * 2}
              filterUnits="userSpaceOnUse"
              primitiveUnits="userSpaceOnUse"
              colorInterpolationFilters="sRGB"
            >
              <feImage
                href={refractionMap}
                x={LENS_MARGIN_PX}
                y={LENS_MARGIN_PX}
                width={targetOuterW}
                height={height}
                preserveAspectRatio="none"
                result="map"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="map"
                scale={-Math.min(LENS_MARGIN_PX * 2, Math.max(6, optics.refraction.scale * 1.1))}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </svg>
        )}

        {/* In-app Stage backdrop blur (sits as a sibling before lensRimRef so neither forms a backdrop root over the other).
            `borderRadius: 'inherit'` is mandatory in Chromium/Blink: an isolated `overflow: hidden; border-radius`
            parent does NOT clip a child's `backdrop-filter` rectangle unless the child carries matching radii. */}
        {optics.backdrop.enabled && !glOn && !isArtworkSurface && (
          <div
            ref={baseBackdropRef}
            aria-hidden
            className="pointer-events-none absolute inset-0 z-0"
            style={{
              borderRadius: 'inherit',
              backdropFilter: optics.backdropFilter,
              WebkitBackdropFilter: optics.backdropFilter,
            }}
          />
        )}

        {/* Fresnel Perimeter Lens Ring: sharpens, saturates, and brightens the curved glass bezel */}
        {(!isDesktopOverlay || liveLens) && !glOn && !isArtworkSurface && optics.lensRim.enabled && (
          <div
            ref={lensRimRef}
            aria-hidden
            className="pointer-events-none absolute inset-0 z-0"
            style={{
              borderRadius: 'inherit',
              backdropFilter: `blur(${optics.lensRim.blurPx}px) saturate(${optics.lensRim.saturation}%) brightness(${optics.lensRim.brightness}) contrast(1.06)`,
              WebkitBackdropFilter: `blur(${optics.lensRim.blurPx}px) saturate(${optics.lensRim.saturation}%) brightness(${optics.lensRim.brightness}) contrast(1.06)`,
            }}
          />
        )}

        {/* Desktop Overlay spatial backdrop field: blurred & displaced by the curved lens map */}
        {spatialBackdropBackground && !isArtworkSurface && (
          <div
            ref={backdropMeshRef}
            aria-hidden
            className="pointer-events-none absolute inset-0 z-0"
            style={{
              borderRadius: 'inherit',
              backgroundImage: spatialBackdropBackground,
              filter: `${refractActive ? `url(#${ids.refract}) ` : ''}blur(${Math.max(6, Math.round(optics.backdrop.blurPx * 0.65))}px) saturate(${optics.backdrop.saturation}%) brightness(${optics.backdrop.brightness})`,
              transform: 'scale(1.08)',
              opacity: 0.92,
              transition: `filter 320ms ease, opacity 320ms ease`,
            }}
          />
        )}

        {/* Shared paint servers + geometry (one path element per contour, reused via <use>) */}
        <svg
          ref={(el) => {
            registerSvg(el);
            bodySvgRef.current = el;
          }}
          aria-hidden
          viewBox={vb0}
          className={`${svgLayer} z-[1]`}
          style={{
            opacity: glOn ? 0 : 1,
            transition: reducedMotion ? undefined : 'opacity 180ms ease',
          }}
        >
          <defs>
            <path id={ids.fill} ref={fillPathRef} d={initialPaths.fillPath} />
            {/* pathLength normalises dash lengths for the edge cue's running light. */}
            <path id={ids.edge} ref={edgePathRef} d={initialPaths.edgePath} pathLength={100} />
            <path
              id={`${ids.edge}-ring`}
              ref={ringPathRef}
              d={initialPaths.topEdgeOpacity >= 0.999 ? initialPaths.fillPath : initialPaths.edgePath}
              pathLength={100}
            />
            <clipPath id={ids.clip}>
              <use href={`#${ids.fill}`} />
            </clipPath>
            {/* Thickness shading: clearer luminous center with slightly denser meniscus edges */}
            <linearGradient id={ids.body} ref={bodyGradRef} x1={ax.x1} y1={ax.y1} x2={ax.x2} y2={ax.y2}>
              {stop(0, optics.body.litColor, Math.min(1, optics.body.alpha * 1.04))}
              {stop(0.46, optics.body.baseColor, Math.max(0.04, optics.body.alpha * 0.90))}
              {stop(1, optics.body.shadeColor, Math.min(1, optics.body.alpha * 1.06 + 0.02))}
            </linearGradient>
            {/* Subtle grazing environmental reflection weighted toward the curved meniscus */}
            <radialGradient id={ids.tint} cx="0.5" cy="0.5" r="0.72">
              {stop(0, optics.body.tintColor, optics.body.tintAlpha * 0.28)}
              {stop(0.68, optics.body.tintColor, optics.body.tintAlpha * 0.56)}
              {stop(1, optics.body.tintColor, optics.body.tintAlpha)}
            </radialGradient>
          </defs>
          {/* LAYER 1/2 — refractive glass body (keep <defs> always active for shared clip/paths) */}
          <g
            style={{
              visibility: glOn || isArtworkSurface ? 'hidden' : 'visible',
              transition: reducedMotion
                ? undefined
                : glOn
                ? 'visibility 0s linear 180ms'
                : 'visibility 0s linear 0s',
            }}
          >
            <use href={`#${ids.fill}`} fill={`url(#${ids.body})`} />
            <use ref={tintUseRef} href={`#${ids.fill}`} fill={`url(#${ids.tint})`} />
          </g>
        </svg>

        {/* Predefined living artwork surfaces enclosed inside the unified Liquid Glass clip */}
        {artworkTheme === 'cosmic-fluid' && (
          <CosmicFluidArtworkLayer
            width={targetOuterW}
            height={height}
            radius={radius}
            animationMode={cosmicAnimationMode}
            visualState={resolvedArtworkState}
            hovered={hovered}
            isPlaying={isPlaying}
            audioReactivityEnabled={lighting.audio_reactivity_enabled}
            spectrum={spectrum}
            refraction={themeModulatedSettings.refraction}
            specular={themeModulatedSettings.specular_intensity}
            edgeLighting={themeModulatedSettings.edge_lighting_intensity}
            performanceQuality={glassTheme.performanceQuality}
            reducedMotion={reducedMotion}
            hidden={hidden}
            pointerRef={pointerNormRef}
          />
        )}
        {artworkTheme === 'starry-night-3d' && (
          <StarryNightArtworkLayer
            width={targetOuterW}
            height={height}
            radius={radius}
            visualState={resolvedArtworkState}
            hovered={hovered}
            isPlaying={isPlaying}
            audioReactivityEnabled={lighting.audio_reactivity_enabled}
            spectrum={spectrum}
            refraction={themeModulatedSettings.refraction}
            specular={themeModulatedSettings.specular_intensity}
            edgeLighting={themeModulatedSettings.edge_lighting_intensity}
            performanceQuality={glassTheme.performanceQuality}
            reducedMotion={reducedMotion}
            hidden={hidden}
            pointerRef={pointerNormRef}
          />
        )}

        {/* Interior: ambient diffusion seen THROUGH the lens (refracted at the curved rim) */}
        <div
          ref={interiorRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 z-[2]"
          style={refractActive && ambientActiveForMedia ? { filter: `url(#${ids.refract})` } : undefined}
        >
          {ambientActiveForMedia && (
            // With the real scene behind the glass (live lens) the media ambient is a hint, not
            // a coat of paint. (interiorRef's own opacity belongs to the material reveal.)
            // On the WebGL lens the ambient colour is mixed into the transmission in the shader;
            // this layer only adds a faint, additive (never darkening) glow on top of it.
            <div
              className="absolute inset-0"
              style={
                glOn
                  ? { opacity: 0.16, mixBlendMode: 'screen' }
                  : liveLens
                  ? { opacity: 0.24 }
                  : { opacity: 0.42 }
              }
            >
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
            </div>
          )}
        </div>
        {optics.refraction.enabled && refractionMap && (
          <svg aria-hidden width="0" height="0" className="absolute">
            <filter
              id={ids.refract}
              x="0"
              y="0"
              width="1"
              height="1"
              primitiveUnits="objectBoundingBox"
              colorInterpolationFilters="sRGB"
            >
              <feImage href={refractionMap} x="0" y="0" width="1" height="1" preserveAspectRatio="none" result="map" />
              <feDisplacementMap
                ref={displaceRef}
                in="SourceGraphic"
                in2="map"
                scale={optics.refraction.scale / Math.max(40, targetOuterW)}
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </svg>
        )}

        {/* Embedded Three.js 3D Audio Visualizer (Three.js stays restricted to this) */}
        <AudioVisualizer
          config={harmonizedLighting}
          adaptivePalette={adaptivePalette}
          frame={spectrum}
          isPlaying={isPlaying}
          active={visualizerActive}
        />

        {/* Audio-reactive specular drift (the WebGL lens has its own reflections: a white sheet on
            top of it would only cloud the clear glass) */}
        {!glOn && <GlassReflection
          frame={spectrum}
          isPlaying={isPlaying}
          hovered={hovered}
          reactivityEnabled={lighting.audio_reactivity_enabled}
        />}

        <AudioReactiveGlow
          lighting={harmonizedLighting}
          frame={spectrum}
          isPlaying={isPlaying}
          radius="inherit"
        />

        {/* LAYERS 3–5 — inner optical shading, specular, curvature-aware edge lighting.
            All read the same light axis, so the main body and both rounded ends light together. */}
        <svg
          ref={(el) => {
            registerSvg(el);
            opticsSvgRef.current = el;
          }}
          aria-hidden
          viewBox={vb0}
          className={`${svgLayer} z-[5]`}
          style={{
            opacity: glOn ? 0 : 1,
            transition: reducedMotion ? undefined : 'opacity 180ms ease',
          }}
        >
          <defs>
            {/* Light-facing rim bright, mid-sides clear, opposite corner catches strong Fresnel reflection */}
            <linearGradient id={ids.rim} ref={rimGradRef} x1={ax.x1} y1={ax.y1} x2={ax.x2} y2={ax.y2}>
              {stop(0, optics.edge.color, optics.edge.litAlpha)}
              {stop(0.22, optics.edge.color, optics.edge.falloffAlpha * 1.45)}
              {stop(0.5, optics.edge.color, optics.edge.falloffAlpha)}
              {stop(0.78, optics.edge.color, optics.edge.falloffAlpha * 1.55)}
              {stop(1, optics.edge.color, optics.edge.farAlpha)}
            </linearGradient>
            {/* Inner shadow pools on the side facing AWAY from the light */}
            <linearGradient id={ids.shade} x1={ax.x1} y1={ax.y1} x2={ax.x2} y2={ax.y2}>
              {stop(0, optics.innerShadow.color, optics.innerShadow.alpha * 0.15)}
              {stop(0.5, optics.innerShadow.color, optics.innerShadow.alpha * 0.45)}
              {stop(1, optics.innerShadow.color, optics.innerShadow.alpha)}
            </linearGradient>
            <radialGradient
              id={ids.spec}
              ref={specGradRef}
              cx={optics.specular.cx}
              cy={optics.specular.cy}
              r="0.5"
              gradientTransform={`translate(${optics.specular.cx} ${optics.specular.cy}) scale(${(optics.specular.rx * 2).toFixed(3)} ${(optics.specular.ry * 2).toFixed(3)}) translate(${-optics.specular.cx} ${-optics.specular.cy})`}
            >
              {stop(0, optics.specular.color, optics.specular.alpha)}
              {stop(0.45, optics.specular.color, optics.specular.alpha * 0.32)}
              {stop(1, optics.specular.color, 0)}
            </radialGradient>
            {optics.innerShadow.blur > 0 && (
              <filter id={ids.soft} x="-10%" y="-10%" width="120%" height="120%">
                <feGaussianBlur stdDeviation={optics.innerShadow.blur} />
              </filter>
            )}
            <filter id={ids.halo} x="-10%" y="-30%" width="120%" height="160%">
              <feGaussianBlur stdDeviation={2.6} />
            </filter>
          </defs>
          <g
            clipPath={`url(#${ids.clip})`}
            style={{
              visibility: glOn ? 'hidden' : 'visible',
              transition: reducedMotion
                ? undefined
                : glOn
                ? 'visibility 0s linear 180ms'
                : 'visibility 0s linear 0s',
            }}
          >
            {/* Subtle specular surface reflection (smooth radial gradient; does not need blur) */}
            <use ref={specUseRef} href={`#${ids.fill}`} fill={`url(#${ids.spec})`} />
            {/* Consolidated Gaussian blur pass #1: inner shadow + lit-face sheen */}
            <g filter={optics.innerShadow.blur > 0 ? `url(#${ids.soft})` : undefined}>
              <use
                ref={innerShadeUseRef}
                href={`#${ids.fill}`}
                fill="none"
                stroke={`url(#${ids.shade})`}
                strokeWidth={optics.innerShadow.width * 2}
                strokeOpacity={artworkTheme === 'starry-night-3d' ? 0.35 : 1}
              />
              <use
                ref={sheenUseRef}
                href={`#${ids.fill}`}
                fill="none"
                stroke={optics.specular.color}
                strokeOpacity={optics.specular.sheenAlpha}
                strokeWidth={optics.edge.innerGlowWidth * 3}
                style={{
                  transform: `translate(${(-lx * optics.edge.innerGlowWidth * 1.4).toFixed(2)}px, ${(-ly * optics.edge.innerGlowWidth * 1.4).toFixed(2)}px)`,
                  transition: paintTransition,
                }}
              />
            </g>
            <g ref={edgeGroupRef}>
              {/* Consolidated Gaussian blur pass #2: inner edge glow + spectral dispersion fringes */}
              {(optics.edge.innerGlowAlpha > 0 || optics.dispersion.enabled) && (
                <g filter={optics.innerShadow.blur > 0 ? `url(#${ids.soft})` : undefined}>
                  {optics.edge.innerGlowAlpha > 0 && (
                    <use
                      href={`#${ids.edge}`}
                      fill="none"
                      stroke={`url(#${ids.rim})`}
                      strokeOpacity={optics.edge.innerGlowAlpha / Math.max(0.01, optics.edge.litAlpha)}
                      strokeWidth={optics.edge.innerGlowWidth * 2}
                      style={{ transition: paintTransition }}
                    />
                  )}
                  {optics.dispersion.enabled && (
                    <>
                      <use
                        href={`#${ids.edge}`}
                        fill="none"
                        stroke="rgb(206, 228, 246)"
                        strokeOpacity={optics.dispersion.alpha * 0.62}
                        strokeWidth={2}
                        style={{ transform: `translate(${(lx * optics.dispersion.offset).toFixed(2)}px, ${(ly * optics.dispersion.offset).toFixed(2)}px)` }}
                      />
                      <use
                        href={`#${ids.edge}`}
                        fill="none"
                        stroke="rgb(246, 224, 206)"
                        strokeOpacity={optics.dispersion.alpha * 0.54}
                        strokeWidth={2}
                        style={{ transform: `translate(${(-lx * optics.dispersion.offset).toFixed(2)}px, ${(-ly * optics.dispersion.offset).toFixed(2)}px)` }}
                      />
                    </>
                  )}
                </g>
              )}
              {/* Outer edge reflection: crisp hairline drawn on the contour, clipped to its inner half
                  so it never bleeds a halo outside the silhouette. */}
              {islandTheme.opticalProfile?.edgeHairlineColor && (
                <use
                  href={`#${ids.edge}`}
                  fill="none"
                  stroke={islandTheme.opticalProfile.edgeHairlineColor}
                  strokeWidth={2}
                  strokeLinejoin="round"
                />
              )}
              <use
                href={`#${ids.edge}`}
                fill="none"
                stroke={`url(#${ids.rim})`}
                strokeWidth={2.6}
                strokeLinejoin="round"
              />
              {/* Top-bezel rim closure: hidden when attached as Notch (opacity 0), fades in as it detaches */}
              <path
                ref={topEdgePathRef}
                d={initialPaths.topEdgePath}
                fill="none"
                stroke={`url(#${ids.rim})`}
                strokeWidth={2.6}
                style={{ opacity: initialPaths.topEdgeOpacity }}
              />
            </g>
          </g>
        </svg>

        {/* Specular reveal sweep (entrance only): a light band travelling across the forming glass */}
        <svg ref={registerSvg} aria-hidden viewBox={vb0} className={`${svgLayer} z-[6]`}>
          <defs>
            <linearGradient id={`${ids.spec}-sweep`} ref={sweepGradRef} x1="0" y1="0" x2="1" y2="0.35">
              <stop offset="0.3" stopColor={optics.specular.color} stopOpacity="0" />
              <stop offset="0.5" stopColor={optics.specular.color} stopOpacity={isLight ? 0.75 : 0.42} />
              <stop offset="0.7" stopColor={optics.specular.color} stopOpacity="0" />
            </linearGradient>
          </defs>
          <use ref={sweepUseRef} href={`#${ids.fill}`} fill={`url(#${ids.spec}-sweep)`} style={{ opacity: 0 }} />
        </svg>

        {/* LAYER 6 — foreground content, framed inside safe bounds */}
        <div
          ref={contentRef}
          className="relative z-10 h-full w-full"
          style={{
            ...(initialMountGeomRef.current.initialEarPad !== undefined
              ? {
                  paddingLeft: initialMountGeomRef.current.initialEarPad,
                  paddingRight: initialMountGeomRef.current.initialEarPad,
                }
              : null),
            // Labels on clear glass or luminous Starry Night artwork: a crisp subtle text shadow
            // preserves WCAG readability over bright golden stars & cyan swirls without a dark scrim.
            ...(glOn
              ? {
                  textShadow: lensLabelShadow(isDarkForeground),
                  transition: reducedMotion ? undefined : 'text-shadow 240ms ease-in-out',
                }
              : artworkTheme === 'starry-night-3d'
              ? {
                  textShadow:
                    '0 1px 3px rgba(5, 11, 28, 0.78), 0 0 10px rgba(5, 11, 28, 0.46)',
                }
              : null),
          }}
        >
          {children}
        </div>

        {/* Edge glow & cues above the content, so an opaque card (status toast, expanded player)
            never hides them; both are clipped to the inside of the contour. */}
        <svg ref={registerSvg} aria-hidden viewBox={vb0} className={`${svgLayer} z-[11]`}>
          <g clipPath={`url(#${ids.clip})`}>
            {/* Music: the edge glows in the artwork's colour, its intensity following the beat.
                Drawn on the contour itself, so in Notch mode it curves through both ears. */}
            {musicGlowMounted && (
              <g ref={musicGlowRef} style={{ opacity: 0, willChange: 'opacity' }}>
                {[
                  { width: musicGlowPeak >= 1 ? 12 : 9, opacity: 0.8, blurred: true },
                  { width: 2.4, opacity: 0.95, blurred: false },
                ].map((layer, i) => (
                  // The contour is open at the top (a Notch is flush with the screen edge there), so a
                  // detached island needs the top closure too. Both strokes are opaque and share one
                  // group opacity + blur: where they meet there is no seam and no brighter spot.
                  <g
                    key={layer.blurred ? 'halo' : 'core'}
                    fill="none"
                    stroke={musicGlowColor}
                    strokeWidth={layer.width}
                    strokeLinecap="round"
                    opacity={layer.opacity}
                    filter={layer.blurred ? `url(#${ids.halo})` : undefined}
                    style={{ transition: 'stroke 600ms ease' }}
                  >
                    <use href={`#${ids.edge}`} />
                    <path
                      ref={(el) => {
                        glowTopRefs.current[i] = el;
                      }}
                      data-island-glow-top
                      d={initialPaths.topEdgePath}
                      style={{ opacity: initialPaths.topEdgeOpacity }}
                    />
                  </g>
                ))}
              </g>
            )}
            {/* Charger plugged in: a light runs around the edge; battery low: the edge pulses red. */}
            {edgeCue && (
              <g
                key={edgeCue.seq}
                className={`island-edge-cue island-edge-cue--${edgeCue.kind}${reducedMotion ? ' island-edge-cue--still' : ''}`}
              >
                <use
                  href={`#${ids.edge}-ring`}
                  className="island-edge-cue__stroke"
                  fill="none"
                  stroke={edgeCue.kind === 'charging' ? '#34D399' : '#F43F5E'}
                  strokeWidth={10}
                  strokeLinecap="round"
                  filter={`url(#${ids.halo})`}
                />
                <use
                  href={`#${ids.edge}-ring`}
                  className="island-edge-cue__stroke"
                  fill="none"
                  stroke={edgeCue.kind === 'charging' ? '#A7F3D0' : '#FDA4AF'}
                  strokeWidth={2.4}
                  strokeLinecap="round"
                />
              </g>
            )}
          </g>
        </svg>
      </div>
    </div>
  );
}

/** `prefers-reduced-transparency` (Windows: Settings > Accessibility > Transparency effects off). */
function usePrefersReducedTransparency(): boolean {
  const query = '(prefers-reduced-transparency: reduce)';
  const [reduce, setReduce] = useState(
    () => typeof window !== 'undefined' && !!window.matchMedia?.(query).matches
  );
  useEffect(() => {
    const mq = window.matchMedia?.(query);
    if (!mq) return;
    const on = () => setReduce(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, []);
  return reduce;
}
