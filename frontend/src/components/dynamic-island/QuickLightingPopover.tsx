import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { listen } from '@tauri-apps/api/event';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AudioWaveform,
  Bluetooth,
  Crop,
  ExternalLink,
  Flashlight,
  LocateFixed,
  Mic,
  MicOff,
  Moon,
  Palette,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useMotionEngine } from '../../animations/motion-provider';
import { popoverVariants } from '../../animations/motion-variants';
import { accessibleSpring } from '../../animations/reduced-motion';
import {
  type AmbientModePreset,
  useAmbientColor,
} from '../../design-system/ambient-color';
import {
  useForegroundTransition,
  useGlassSurface,
  useLiquidGlass,
} from '../../design-system/liquid-glass';
import { useI18n } from '../../localization';
import { formatIpcError, isTauriRuntime, tauriClient } from '../../services/tauriClient';
import type {
  IslandThemeId,
  LightingStudioConfig,
  MediaSessionInfo,
  SystemTelemetry,
  VisualizerMode,
} from '../../types/liquidGlass';
import { resolveAccessoryThemeOverrides } from './islandThemes';
import { GlassButton, GlassSlider, GlassToggle } from '../glass';
import { NetworkIcon } from './NetworkIcon';
import { MediaArtworkThumb } from './MediaArtworkThumb';
import { MarqueeText } from './MarqueeText';

type ControlTab = 'system' | 'lighting' | 'visualizer';
const CONTROL_TAB_KEY = 'wintheme.controlCenter.tab.v1';
const CONTROL_TABS: { id: ControlTab; icon: typeof Palette }[] = [
  { id: 'system', icon: SlidersHorizontal },
  { id: 'lighting', icon: Palette },
  { id: 'visualizer', icon: AudioWaveform },
];

function loadControlTab(): ControlTab {
  try {
    const saved = window.localStorage.getItem(CONTROL_TAB_KEY);
    if (saved === 'system' || saved === 'lighting' || saved === 'visualizer') return saved;
  } catch {
    // ignore
  }
  return 'system';
}

interface QuickLightingPopoverProps {
  open: boolean;
  audioReactivityEnabled: boolean;
  visualizerMode?: VisualizerMode;
  lighting?: LightingStudioConfig;
  onChangeVisualizerMode?: (mode: VisualizerMode) => void;
  onChangeLighting?: (patch: Partial<LightingStudioConfig>) => void;
  telemetry?: SystemTelemetry;
  media?: MediaSessionInfo;
  darkMode?: boolean;
  themeId?: IslandThemeId;
  onSetVolume?: (percent: number) => void;
  onToggleMute?: () => void;
  onToggleMic?: () => void;
  onSetBrightness?: (percent: number) => void;
  onMediaAction?: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') => void;
  onToggleThemeMode?: () => void;
  onOpenIslandLightingStudio?: () => void;
  isDesktopOverlay?: boolean;
  anchorHeight?: number;
  anchorRef?: RefObject<HTMLDivElement | null>;
  onToggleAudioReactivity?: (enabled: boolean) => void;
  onClose: () => void;
  onOpenFullStudio?: () => void;
  onSmartRecenter?: () => void;
  onActivity?: () => void;
}

const MODE_ORDER: AmbientModePreset[] = [
  'youtube-ambient',
  'apple-music-ambient',
  'liquid-glass-ambient',
  'minimal-ambient',
  'custom',
];

const VISUALIZER_MODE_ORDER: VisualizerMode[] = [
  'silk_wave',
  'aurora',
  'duo',
  'orb',
  'wave',
  'spectrum',
  'particles',
];

const POPOVER_WIDTH = 368;
const POPOVER_RADIUS = 24;

export function QuickLightingPopover({
  open,
  audioReactivityEnabled,
  visualizerMode = 'orb',
  lighting,
  onChangeVisualizerMode,
  onChangeLighting,
  telemetry,
  media,
  darkMode = true,
  themeId,
  onSetVolume,
  onToggleMute,
  onToggleMic,
  onSetBrightness,
  onMediaAction,
  onToggleThemeMode,
  onOpenIslandLightingStudio,
  isDesktopOverlay = false,
  anchorHeight = 192,
  anchorRef,
  onToggleAudioReactivity,
  onClose,
  onOpenFullStudio,
  onSmartRecenter,
  onActivity,
}: QuickLightingPopoverProps) {
  const { t } = useI18n();
  const { getSpring, reducedMotion } = useMotionEngine();
  const spring = accessibleSpring(getSpring('snappy'), reducedMotion);
  const ambient = useAmbientColor({ scopeId: 'dynamic-island' });
  const { theme: glassTheme, setTheme: setGlassTheme } = useLiquidGlass();
  const aCfg = ambient.config;
  const panelRef = useRef<HTMLDivElement | null>(null);
  const [portalCoords, setPortalCoords] = useState<{ top: number; left: number } | null>(null);
  const [selectedTab, setSelectedTab] = useState<ControlTab>(loadControlTab);
  const hasMediaRow = Boolean(media?.has_session && onMediaAction);
  const hasSystemTab = Boolean(telemetry) || hasMediaRow;
  const tab: ControlTab = selectedTab === 'system' && !hasSystemTab ? 'lighting' : selectedTab;
  const selectTab = (next: ControlTab) => {
    onActivity?.();
    setSelectedTab(next);
    try {
      window.localStorage.setItem(CONTROL_TAB_KEY, next);
    } catch {
      // ignore
    }
  };

  const themeOverride = resolveAccessoryThemeOverrides(themeId, {
    tone: darkMode ? 'dark' : 'light',
    accentHex: ambient.palette.primary,
  });
  const ctrl = themeOverride.controlTokens;
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const glass = useGlassSurface({
    role: 'control-center',
    appearance: themeOverride.toneOverride,
    borderRadius: POPOVER_RADIUS,
    tint: ambient.palette.primary,
    isDesktopOverlay,
  });
  useForegroundTransition(surfaceRef, glass.foregroundCssVars, undefined, reducedMotion);

  const usePortal = !isDesktopOverlay && typeof document !== 'undefined' && Boolean(anchorRef);

  // Measure actual rendered height dynamically so Quick Settings never clips past the viewport bottom.
  useLayoutEffect(() => {
    if (!open || !usePortal || !anchorRef?.current) return;

    const updatePosition = () => {
      const rect = anchorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const measuredH = panelRef.current?.offsetHeight || 370;
      const centerLeft = rect.left + rect.width / 2 - POPOVER_WIDTH / 2;
      const clampedLeft = Math.max(12, Math.min(vw - POPOVER_WIDTH - 12, centerLeft));

      const belowTop = rect.bottom + 10;
      const top =
        belowTop + measuredH <= vh - 12
          ? belowTop
          : Math.max(12, vh - measuredH - 12);

      setPortalCoords({ top, left: clampedLeft });
    };

    updatePosition();
    const ro = panelRef.current ? new ResizeObserver(updatePosition) : null;
    if (ro && panelRef.current) ro.observe(panelRef.current);
    window.addEventListener('resize', updatePosition);
    window.addEventListener('scroll', updatePosition, true);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', updatePosition);
      window.removeEventListener('scroll', updatePosition, true);
    };
  }, [open, usePortal, anchorRef, anchorHeight]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopPropagation();
        onClose();
      }
    };

    const onPointerDown = (ev: PointerEvent) => {
      const target = ev.target as Node | null;
      if (!target) return;
      if (panelRef.current?.contains(target)) return;
      if (anchorRef?.current?.contains(target)) return;
      onClose();
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [open, onClose, anchorRef]);

  const colorSourceMode = aCfg.autoExtract
    ? aCfg.preset === 'liquid-glass-ambient'
      ? 'automatic'
      : 'artwork'
    : 'custom';

  const handleSelectColorSource = (mode: 'artwork' | 'custom' | 'automatic') => {
    onActivity?.();
    if (mode === 'artwork') {
      ambient.updateConfig({ autoExtract: true });
    } else if (mode === 'custom') {
      ambient.updateConfig({ autoExtract: false });
    } else {
      ambient.setPreset('liquid-glass-ambient');
      ambient.updateConfig({ autoExtract: true, preset: 'liquid-glass-ambient' });
    }
  };

  const [optimisticMode, setOptimisticMode] = useState<VisualizerMode | null>(null);
  useEffect(() => setOptimisticMode(null), [visualizerMode]);
  const activeVisualizerMode = optimisticMode ?? visualizerMode;

  const [flashlightOn, setFlashlightOn] = useState(false);
  const [screenshotNote, setScreenshotNote] = useState<{
    tone: 'ok' | 'error';
    text: string;
  } | null>(null);
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const pending = listen<boolean>('screen-light:changed', (ev) => {
      setFlashlightOn(Boolean(ev.payload));
    });
    return () => {
      void pending.then((fn) => fn()).catch(() => undefined);
    };
  }, []);

  const [localLightingPatch, setLocalLightingPatch] = useState<Partial<LightingStudioConfig>>({});
  useEffect(() => {
    setLocalLightingPatch({});
  }, [lighting?.audio_sensitivity, lighting?.bass_sensitivity, lighting?.fps_limit]);

  const effectiveAudioSensitivity =
    localLightingPatch.audio_sensitivity ?? lighting?.audio_sensitivity ?? 1.0;
  const effectiveBassSensitivity =
    localLightingPatch.bass_sensitivity ?? lighting?.bass_sensitivity ?? 1.15;
  const effectiveFpsLimit = localLightingPatch.fps_limit ?? lighting?.fps_limit ?? 60;

  const commitLightingPatch = (patch: Partial<LightingStudioConfig>) => {
    onActivity?.();
    setLocalLightingPatch((prev) => ({ ...prev, ...patch }));
    if (onChangeLighting) {
      onChangeLighting(patch);
      return;
    }
    void tauriClient.updateLightingConfig(patch);
  };

  const handleSelectVisualizerMode = (mode: VisualizerMode) => {
    onActivity?.();
    setOptimisticMode(mode);
    if (onChangeVisualizerMode) {
      onChangeVisualizerMode(mode);
      return;
    }
    commitLightingPatch({ mode });
  };

  const handleOpenFull = () => {
    onClose();
    if (onOpenFullStudio) {
      onOpenFullStudio();
    } else {
      void tauriClient.openStudioSection('dynamic-island', 'lighting');
    }
  };

  const {
    boxShadow: containerBoxShadow,
    backdropFilter: innerBackdrop,
    WebkitBackdropFilter: innerWebkitBackdrop,
    ...surfacePaintStyles
  } = glass.surfaceStyle;

  // On tall vertical cards (>280px, e.g. Artwork Hero or Hub), open centered cleanly near the top of the card
  // so the popover never overflows past the bottom of 125%/150% DPI laptop monitors.
  const overlayAnchorClass =
    anchorHeight > 280
      ? 'pointer-events-auto absolute left-1/2 top-11 z-[60] w-[356px] select-none'
      : 'pointer-events-auto absolute left-1/2 top-[calc(100%+10px)] z-[60] w-[356px] select-none';

  const content = (
    <AnimatePresence>
      {open && (
        <motion.div
          ref={panelRef}
          data-island-popover
          role="dialog"
          aria-label={t('lighting:quickSettings.title')}
          variants={popoverVariants}
          initial={reducedMotion ? { opacity: 0 } : 'initial'}
          animate={reducedMotion ? { opacity: 1 } : 'animate'}
          exit={reducedMotion ? { opacity: 0 } : 'exit'}
          transition={spring}
          onClick={(e) => {
            e.stopPropagation();
            onActivity?.();
          }}
          onPointerDown={(e) => {
            e.stopPropagation();
            onActivity?.();
          }}
          onMouseEnter={() => onActivity?.()}
          style={
            usePortal && portalCoords
              ? {
                  position: 'fixed',
                  top: portalCoords.top,
                  left: portalCoords.left,
                  width: POPOVER_WIDTH,
                  zIndex: 9999,
                  borderRadius: POPOVER_RADIUS,
                  boxShadow: containerBoxShadow,
                  willChange: 'transform, opacity',
                }
              : {
                  // Horizontal centering must go through framer's `x` — a Tailwind
                  // `-translate-x-1/2` class is overwritten by the inline transform framer
                  // writes for the y/scale popover animation, shifting the panel right.
                  x: '-50%',
                  borderRadius: POPOVER_RADIUS,
                  boxShadow: containerBoxShadow,
                  willChange: 'transform, opacity',
                }
          }
          className={usePortal ? 'pointer-events-auto select-none' : overlayAnchorClass}
        >
          {/* Inner rounded surface isolates backdrop-filter & clip-path cleanly on all 4 corners */}
          <div
            ref={surfaceRef}
            data-island-theme={ctrl.themeId}
            data-foreground-scheme={glass.appearanceInfo.foregroundScheme}
            data-glass-material={glass.family}
            data-glass-backend={glass.backend}
            data-contrast-mode={glass.appearanceInfo.contrastMode}
            style={{
              ...surfacePaintStyles,
              ...themeOverride.style,
              ...(ctrl.cssVars as CSSProperties),
              backdropFilter: themeOverride.style?.backdropFilter ?? innerBackdrop,
              WebkitBackdropFilter: themeOverride.style?.WebkitBackdropFilter ?? innerWebkitBackdrop,
              color: themeOverride.style?.color ?? 'var(--foreground-primary)',
              borderRadius: POPOVER_RADIUS,
              clipPath: `inset(0 round ${POPOVER_RADIUS}px)`,
              overflowY: 'auto',
              overflowX: 'hidden',
              maxHeight: '78vh',
              isolation: 'isolate',
              transform: 'translateZ(0)',
            }}
            className="relative p-3"
          >
            {!ctrl.isMatte && ctrl.controlHighlightBackground !== 'none' && (
              <div
                aria-hidden
                className="lg-specular-layer"
                style={{
                  background: ctrl.controlHighlightBackground,
                  borderRadius: POPOVER_RADIUS,
                }}
              />
            )}
            {glass.renderEdgeRing && !ctrl.isMatte && (
              <div
                aria-hidden
                className="lg-edge-ring"
                style={{
                  ...glass.edgeRingStyle,
                  borderColor: ctrl.controlBorder,
                  borderRadius: Math.max(8, POPOVER_RADIUS - 1),
                }}
              />
            )}

            <div className="relative z-10 space-y-2">
              {/* HEADER */}
              <div className="flex items-center justify-between gap-2 border-b border-glass-border pb-1.5">
                <div className="flex items-center gap-2">
                  <Sparkles className="h-3.5 w-3.5" style={{ color: ctrl.controlIconAccent }} />
                  <span className="text-xs font-semibold text-fg-primary">
                    {t('common:desktop.controlCenter')}
                  </span>
                </div>

                <div className="flex items-center gap-1.5">
                  {onSmartRecenter && (
                    <button
                      type="button"
                      data-quick-recenter
                      onClick={() => {
                        onActivity?.();
                        onSmartRecenter();
                      }}
                      title={t('dynamic-island:smart.recenterHint')}
                      style={{ color: ctrl.controlIconAccent }}
                      className="inline-flex items-center gap-1 rounded-full border border-glass-border bg-glass-subtle px-2 py-0.5 text-[10px] font-semibold transition hover:bg-glass-hover"
                    >
                      <LocateFixed className="h-2.5 w-2.5" style={{ color: ctrl.controlIconAccent }} />
                      {t('dynamic-island:smart.recenter')}
                    </button>
                  )}
                  {onOpenIslandLightingStudio && (
                    <button
                      type="button"
                      onClick={() => {
                        onActivity?.();
                        onClose();
                        onOpenIslandLightingStudio();
                      }}
                      className="inline-flex items-center gap-1 rounded-full bg-glass-subtle px-2 py-0.5 text-[10px] font-medium text-fg-primary hover:bg-glass-hover"
                    >
                      <Sparkles className="h-2.5 w-2.5" style={{ color: ctrl.controlIconAccent }} />
                      {t('lighting:quickSettings.title')}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={onClose}
                    aria-label={t('common:actions.close')}
                    className="rounded-full bg-glass-subtle p-1 text-fg-icon hover:bg-glass-hover hover:text-fg-primary"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              </div>

              {/* TABS: split the long panel into System / Lighting / Visualizer pages */}
              <div
                role="tablist"
                aria-label={t('common:desktop.controlCenter')}
                className="grid gap-1 rounded-xl border border-glass-border bg-glass-track p-0.5"
                style={{ gridTemplateColumns: `repeat(${hasSystemTab ? 3 : 2}, minmax(0, 1fr))` }}
              >
                {CONTROL_TABS.filter((item) => item.id !== 'system' || hasSystemTab).map(({ id, icon: Icon }) => {
                  const active = tab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => selectTab(id)}
                      className={`relative flex min-w-0 items-center justify-center gap-1 rounded-[10px] px-1.5 py-1 text-[10px] font-semibold transition-colors ${
                        active ? 'text-fg-primary' : 'text-fg-muted hover:text-fg-primary'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="control-center-tab-pill"
                          transition={spring}
                          className="absolute inset-0 rounded-[10px] bg-glass-active shadow-sm ring-1 ring-glass-border-strong"
                        />
                      )}
                      <Icon
                        className="relative h-3 w-3 shrink-0"
                        style={active ? { color: ctrl.controlIconAccent } : undefined}
                      />
                      <span className="relative truncate">{t(`lighting:quickSettings.tabs.${id}`)}</span>
                    </button>
                  );
                })}
              </div>

              <motion.div
                key={tab}
                role="tabpanel"
                initial={reducedMotion ? false : { opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className="space-y-2"
              >
              {tab === 'system' && (
                <>
              {/* SYSTEM QUICK TILES: Wi-Fi / Bluetooth / Dark-Light */}
              {telemetry && (
                <div className="grid grid-cols-3 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      onActivity?.();
                      void tauriClient.launchAppShortcut('ms-settings:network-wifi');
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-glass-border bg-glass-subtle px-2 py-1.5 text-left text-[10px] font-medium text-fg-primary hover:bg-glass-hover"
                  >
                    <NetworkIcon
                      telemetry={telemetry}
                      className="h-3.5 w-3.5 shrink-0"
                      onlineClassName="text-fg-info"
                    />
                    <span className="truncate">
                      {telemetry.network_label || t('common:desktop.wifi')}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onActivity?.();
                      void tauriClient.launchAppShortcut('ms-settings:bluetooth');
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-glass-border bg-glass-subtle px-2 py-1.5 text-left text-[10px] font-medium text-fg-primary hover:bg-glass-hover"
                  >
                    <Bluetooth className="h-3.5 w-3.5 shrink-0 text-fg-info" />
                    <span className="truncate">{t('common:desktop.bluetooth')}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onActivity?.();
                      onToggleThemeMode?.();
                    }}
                    className="flex items-center gap-1.5 rounded-xl border border-glass-border bg-glass-subtle px-2 py-1.5 text-left text-[10px] font-medium text-fg-primary hover:bg-glass-hover"
                  >
                    {darkMode ? (
                      <Moon className="h-3.5 w-3.5 shrink-0" style={{ color: ctrl.controlIconAccent }} />
                    ) : (
                      <Sun className="h-3.5 w-3.5 shrink-0" style={{ color: ctrl.controlBrightnessAccent }} />
                    )}
                    <span className="truncate">
                      {darkMode ? t('common:desktop.darkMode') : t('common:desktop.lightMode')}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={telemetry.mic_active}
                    onClick={() => {
                      onActivity?.();
                      if (onToggleMic) {
                        onToggleMic();
                      } else {
                        void tauriClient.setMicMute(telemetry.mic_active);
                      }
                    }}
                    className={`flex items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left text-[10px] font-medium transition ${
                      telemetry.mic_active
                        ? 'border-amber-400/45 bg-amber-400/18 text-fg-warning hover:bg-amber-400/25'
                        : 'border-glass-border bg-glass-subtle text-fg-primary hover:bg-glass-hover'
                    }`}
                  >
                    {telemetry.mic_active ? (
                      <Mic className="h-3.5 w-3.5 shrink-0 text-fg-warning" />
                    ) : (
                      <MicOff className="h-3.5 w-3.5 shrink-0 text-fg-muted" />
                    )}
                    <span className="truncate">
                      {telemetry.mic_active
                        ? t('dynamic-island:expanded.micActive')
                        : t('dynamic-island:expanded.micMuted')}
                    </span>
                  </button>

                  <button
                    type="button"
                    aria-pressed={flashlightOn}
                    onClick={() => {
                      onActivity?.();
                      const next = !flashlightOn;
                      setFlashlightOn(next);
                      void tauriClient.setScreenLight(next).catch(() => undefined);
                    }}
                    className={`flex items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left text-[10px] font-medium transition ${
                      flashlightOn
                        ? 'border-amber-400/50 bg-amber-400/22 text-fg-warning hover:bg-amber-400/30'
                        : 'border-glass-border bg-glass-subtle text-fg-primary hover:bg-glass-hover'
                    }`}
                  >
                    <Flashlight
                      className={`h-3.5 w-3.5 shrink-0 ${
                        flashlightOn ? 'text-fg-warning' : 'text-fg-icon'
                      }`}
                    />
                    <span className="truncate">{t('dynamic-island:utilities.flashlight')}</span>
                  </button>

                  <button
                    type="button"
                    data-quick-screenshot
                    onClick={() => {
                      onActivity?.();
                      void tauriClient
                        .triggerScreenshot('snip')
                        .then((res) => {
                          setScreenshotNote({
                            tone: 'ok',
                            text:
                              res.method === 'capture'
                                ? t('dynamic-island:utilities.screenshotCaptured', {
                                    dims: res.width && res.height ? `${res.width}×${res.height}` : 'PNG',
                                  })
                                : t('dynamic-island:utilities.screenshotSnipOpened'),
                          });
                        })
                        .catch((err: unknown) => {
                          setScreenshotNote({
                            tone: 'error',
                            text: formatIpcError(err),
                          });
                        })
                        .finally(() => {
                          window.setTimeout(() => setScreenshotNote(null), 3200);
                        });
                    }}
                    title={screenshotNote?.text ?? t('dynamic-island:utilities.screenshot')}
                    className={`flex items-center gap-1.5 rounded-xl border px-2 py-1.5 text-left text-[10px] font-medium transition ${
                      screenshotNote?.tone === 'error'
                        ? 'border-rose-400/45 bg-rose-500/18 text-fg-danger'
                        : screenshotNote?.tone === 'ok'
                        ? 'border-emerald-400/45 bg-emerald-500/18 text-fg-success'
                        : 'border-glass-border bg-glass-subtle text-fg-primary hover:bg-glass-hover'
                    }`}
                  >
                    <Crop className="h-3.5 w-3.5 shrink-0 text-fg-info" />
                    <span className="truncate">
                      {screenshotNote ? screenshotNote.text : t('dynamic-island:utilities.screenshot')}
                    </span>
                  </button>
                </div>
              )}

              {/* SYSTEM VOLUME & BRIGHTNESS + SHARED LIQUID GLASS INTENSITY */}
              {(onSetVolume || onSetBrightness) && telemetry && (
                <div className="space-y-1.5 rounded-xl border border-glass-border bg-glass-track px-2.5 py-2">
                  {onSetVolume && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          onActivity?.();
                          onToggleMute?.();
                        }}
                        className="shrink-0 text-fg-icon transition hover:text-fg-primary"
                        aria-label={t('common:desktop.toggleMute')}
                      >
                        {telemetry.muted || telemetry.volume_percent === 0 ? (
                          <VolumeX className="h-3.5 w-3.5" style={{ color: ctrl.controlDangerColor }} />
                        ) : (
                          <Volume2 className="h-3.5 w-3.5" style={{ color: ctrl.controlIconAccent }} />
                        )}
                      </button>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={telemetry.muted ? 0 : telemetry.volume_percent}
                        onChange={(e) => {
                          onActivity?.();
                          onSetVolume(Number(e.target.value));
                        }}
                        style={{ accentColor: ctrl.controlIconAccent }}
                        className="h-1.5 flex-1"
                        aria-label={t('media:volume')}
                      />
                      <span className="w-8 text-right font-tabular text-[10px] text-fg-secondary">
                        {telemetry.muted ? 0 : telemetry.volume_percent}%
                      </span>
                    </div>
                  )}

                  {onSetBrightness && (
                    <div className="flex items-center gap-2">
                      <Sun
                        className="h-3.5 w-3.5 shrink-0"
                        style={{ color: ctrl.controlBrightnessAccent }}
                      />
                      <input
                        type="range"
                        min={10}
                        max={100}
                        value={telemetry.brightness_percent ?? 80}
                        onChange={(e) => {
                          onActivity?.();
                          onSetBrightness(Number(e.target.value));
                        }}
                        style={{ accentColor: ctrl.controlBrightnessAccent }}
                        className="h-1.5 flex-1"
                        aria-label={t('media:brightness')}
                      />
                      <span className="w-8 text-right font-tabular text-[10px] text-fg-secondary">
                        {telemetry.brightness_percent ?? 80}%
                      </span>
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <Sparkles className="h-3 w-3 shrink-0 text-fg-icon-muted" />
                    <span className="shrink-0 text-[10px] text-fg-secondary">
                      {t('settings:liquidGlass.opacity')}
                    </span>
                    <input
                      type="range"
                      min={0.15}
                      max={2.5}
                      step={0.05}
                      value={glassTheme.materialIntensity}
                      onChange={(e) => {
                        onActivity?.();
                        const nextIntensity = Number(e.target.value);
                        const nextOverrides = { ...glassTheme.globalOverrides };
                        delete nextOverrides.opacity;
                        setGlassTheme({
                          materialIntensity: nextIntensity,
                          globalOverrides: nextOverrides,
                        });
                      }}
                      className="h-1.5 flex-1 accent-cyan-400"
                    />
                    <span className="w-8 text-right font-tabular text-[10px] text-fg-secondary">
                      {Math.round(glassTheme.materialIntensity * 100)}%
                    </span>
                  </div>
                </div>
              )}

              {/* INLINE MINI MEDIA CONTROLS */}
              {hasMediaRow && media && onMediaAction && (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-glass-border bg-glass-subtle px-2.5 py-1.5">
                  <div className="flex min-w-0 items-center gap-2">
                    <div className="relative h-6 w-6 shrink-0 overflow-hidden rounded-md">
                      <MediaArtworkThumb
                        media={media}
                        alt=""
                        tintHex={lighting?.primary_color ?? '#38BDF8'}
                        showSiteBadge={false}
                      />
                    </div>
                    <div className="min-w-0">
                      <MarqueeText className="text-[10px] font-semibold text-fg-primary">{media.title}</MarqueeText>
                      <p className="truncate text-[9px] text-fg-muted">
                        {media.artist || media.source_app_name}
                      </p>
                    </div>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        onActivity?.();
                        onMediaAction('previous');
                      }}
                      className="rounded-full p-1 text-fg-icon hover:bg-glass-hover hover:text-fg-primary"
                      aria-label={t('media:controls.previous')}
                    >
                      <SkipBack className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onActivity?.();
                        onMediaAction('toggle');
                      }}
                      className="rounded-full bg-glass-active p-1 text-fg-primary hover:bg-glass-hover"
                      aria-label={media.is_playing ? t('media:controls.pause') : t('media:controls.play')}
                    >
                      {media.is_playing ? (
                        <Pause className="h-3 w-3 fill-current" />
                      ) : (
                        <Play className="h-3 w-3 fill-current" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onActivity?.();
                        onMediaAction('next');
                      }}
                      className="rounded-full p-1 text-fg-icon hover:bg-glass-hover hover:text-fg-primary"
                      aria-label={t('media:controls.next')}
                    >
                      <SkipForward className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              )}

                </>
              )}

              {tab === 'lighting' && (
                <>
              {/* AMBIENT TOGGLE HEADER */}
              <div>
                <div className="mb-1 flex items-center justify-between pt-0.5">
                <span className="text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  {t('lighting:ambientModeLabel')}
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={aCfg.enabled}
                  aria-label={t('lighting:enableAmbient')}
                  onClick={() => {
                    onActivity?.();
                    ambient.setEnabled(!aCfg.enabled);
                  }}
                  className="flex h-4 w-8 items-center rounded-full border border-glass-border-strong p-0.5 transition-colors"
                  style={{
                    backgroundColor: aCfg.enabled
                      ? ambient.palette.primary
                      : 'var(--glass-track-bg)',
                  }}
                >
                  <motion.span
                    layout
                    transition={spring}
                    className="h-3 w-3 rounded-full bg-white shadow"
                    style={{ marginLeft: aCfg.enabled ? 'auto' : 0 }}
                  />
                </button>
              </div>
                <div className="grid grid-cols-3 gap-1">
                  {MODE_ORDER.map((mode) => {
                    const active = aCfg.preset === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => {
                          onActivity?.();
                          ambient.setPreset(mode);
                        }}
                        className={`truncate rounded-xl border px-2 py-1 text-[10px] font-medium transition ${
                          active
                            ? 'border-glass-border-strong bg-glass-active text-fg-primary shadow-sm'
                            : 'border-glass-border bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                        }`}
                      >
                        {t(`lighting:modes.${mode}.short`)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* COLOR SOURCE */}
              <div>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  {t('lighting:colorSource.title')}
                </p>
                <div className="grid grid-cols-3 gap-1 rounded-xl border border-glass-border bg-glass-track p-1">
                  {(
                    [
                      ['artwork', t('lighting:colorSource.artwork')],
                      ['custom', t('lighting:colorSource.customPalette')],
                      ['automatic', t('lighting:colorSource.automatic')],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleSelectColorSource(key)}
                      className={`truncate rounded-lg px-1.5 py-1 text-[10px] font-medium transition ${
                        colorSourceMode === key
                          ? 'bg-glass-active text-fg-primary shadow'
                          : 'text-fg-muted hover:text-fg-primary'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              {/* INTENSITY & BLUR SLIDERS */}
              <div className="space-y-1.5">
                <GlassSlider
                  label={t('lighting:sliders.ambientIntensity')}
                  valueLabel={`${Math.round(aCfg.ambientIntensity * 100)}%`}
                  min={0}
                  max={1}
                  step={0.01}
                  value={aCfg.ambientIntensity}
                  onChange={(v) => {
                    onActivity?.();
                    ambient.updateConfig({ ambientIntensity: v });
                  }}
                  accentHex={ambient.palette.primary}
                />
                <GlassSlider
                  label={t('lighting:sliders.blurRadius')}
                  valueLabel={`${Math.round(aCfg.blurPercentage)}%`}
                  min={0}
                  max={100}
                  step={1}
                  value={aCfg.blurPercentage}
                  onChange={(v) => {
                    onActivity?.();
                    ambient.updateConfig({ blurPercentage: v });
                  }}
                  accentHex={ambient.palette.primary}
                />
              </div>

                </>
              )}

              {tab === 'visualizer' && (
                <>
              {/* 3D VISUALIZER MODE */}
              <div>
                <p className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-fg-muted">
                  {t('lighting:presets.visualizerTitle')}
                </p>
                <div className="grid grid-cols-3 gap-1">
                  {VISUALIZER_MODE_ORDER.map((mode) => {
                    const active = activeVisualizerMode === mode;
                    return (
                      <button
                        key={mode}
                        type="button"
                        aria-pressed={active}
                        onClick={() => handleSelectVisualizerMode(mode)}
                        className={`truncate rounded-xl border px-2 py-1 text-[10px] font-medium transition ${
                          active
                            ? 'border-glass-border-strong bg-glass-active text-fg-primary shadow-sm'
                            : 'border-glass-border bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-primary'
                        }`}
                      >
                        {t(`lighting:visualizerModes.${mode}`)}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* AUDIO REACTIVE TOGGLE */}
              <GlassToggle
                checked={audioReactivityEnabled && aCfg.audioReactiveIntensity > 0}
                onChange={(checked) => {
                  onActivity?.();
                  onToggleAudioReactivity?.(checked);
                  ambient.updateConfig({
                    audioReactiveIntensity: checked
                      ? Math.max(0.45, aCfg.audioReactiveIntensity || 0.65)
                      : 0,
                  });
                }}
                label={t('lighting:quickSettings.audioReactive')}
                accentHex={ambient.palette.primary}
                className="!px-3 !py-1.5"
              />

              {/* VISUALIZER SENSITIVITY & FREQUENCY SLIDERS */}
              <div className="space-y-1.5 rounded-xl border border-glass-border bg-glass-track px-2.5 py-2">
                <GlassSlider
                  label={t('lighting:quickSettings.sensitivity')}
                  valueLabel={`${Math.round(effectiveAudioSensitivity * 100)}%`}
                  min={0.3}
                  max={2.2}
                  step={0.05}
                  value={effectiveAudioSensitivity}
                  onChange={(v) => commitLightingPatch({ audio_sensitivity: v })}
                  accentHex={ambient.palette.primary}
                />
                <GlassSlider
                  label={t('lighting:quickSettings.bassGain')}
                  valueLabel={`${Math.round(effectiveBassSensitivity * 100)}%`}
                  min={0.3}
                  max={2.4}
                  step={0.05}
                  value={effectiveBassSensitivity}
                  onChange={(v) => commitLightingPatch({ bass_sensitivity: v })}
                  accentHex={ambient.palette.primary}
                />
                <GlassSlider
                  label={t('lighting:quickSettings.frameRate')}
                  valueLabel={`${effectiveFpsLimit} FPS`}
                  min={15}
                  max={120}
                  step={15}
                  value={effectiveFpsLimit}
                  onChange={(v) => commitLightingPatch({ fps_limit: Math.round(v) })}
                  accentHex={ambient.palette.primary}
                />
              </div>

                </>
              )}
              </motion.div>

              {/* FOOTER */}
              <div className="flex items-center justify-between gap-2 pt-0.5">
                <GlassButton
                  size="sm"
                  variant="glass"
                  className="shrink-0 whitespace-nowrap !px-2.5 !py-1 !text-[11px]"
                  onClick={() => {
                    onActivity?.();
                    ambient.resetConfig();
                  }}
                >
                  <RotateCcw className="h-3 w-3" />
                  {t('common:actions.reset')}
                </GlassButton>

                <GlassButton
                  size="sm"
                  variant="primary"
                  accentHex={ambient.palette.primary}
                  className="min-w-0 truncate whitespace-nowrap !px-2.5 !py-1 !text-[11px]"
                  onClick={handleOpenFull}
                >
                  <ExternalLink className="h-3 w-3 shrink-0" />
                  <span className="truncate">{t('lighting:quickSettings.openFullStudio')}</span>
                </GlassButton>
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );

  if (usePortal) {
    return createPortal(content, document.body);
  }
  return content;
}
