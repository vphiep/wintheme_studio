import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { RotateCcw, Sparkles, Wifi, BatteryCharging, SlidersHorizontal, X } from 'lucide-react';
import {
  applyMaterialQuickAdjustToTheme,
  BALANCED_QUICK_ADJUST_VALUES,
  blurAxisToCssBlurPx,
  blurAxisToWebGLBlurPx,
  buildDynamicPadSurfaceStyle,
  clarityAxisToOptics,
  extractMaterialQuickAdjustFromTheme,
  LENS_MARGIN_PX,
  lensLabelShadow,
  lensShapeFor,
  lensVeilAmount,
  LiquidGlassEngine,
  MATERIAL_QUICK_ADJUST_PRESETS,
  matchMaterialPreset,
  normalizeLiquidGlassTheme,
  opacityAxisToCssOpacity,
  opacityAxisToWebGLVeilBase,
  padPointerToValues,
  resolveLensForeground,
  stepQuickAdjustPadKeyboard,
  useLiquidGlass,
  type LiquidGlassThemeConfig,
  type MaterialQuickAdjustPresetId,
  type MaterialQuickAdjustValues,
} from '../../design-system/liquid-glass';
import { LiquidGlassLensRenderer } from '../../design-system/liquid-glass/LiquidGlassLensRenderer';
import { GlassCard } from './GlassCard';
import { GlassPanel } from './GlassPanel';

export interface LiquidGlassMaterialQuickAdjustProps {
  /** Controls visibility when used as a dialog/popover (default true). */
  open?: boolean;
  /** `'modal'` renders a centered dialog overlay; `'inline'` embeds directly in a page/container. */
  variant?: 'modal' | 'inline';
  /** Called when closed via Close button, Cancel, Escape, backdrop click, or after Apply. */
  onClose?: () => void;
  /** Optional callback invoked when the user commits with Apply. */
  onApplied?: (values: MaterialQuickAdjustValues, theme: LiquidGlassThemeConfig) => void;
  className?: string;
}

/**
 * Paints a deterministic, high-detail wallpaper + geometric + typographic scene ONCE onto
 * the preview backdrop canvas so blur, clarity/scatter, refraction, and opacity differences
 * are immediately unmistakable without running any continuous animation or desktop capture.
 */
function paintMaterialPreviewScene(canvas: HTMLCanvasElement, cssW: number, cssH: number, dpr: number) {
  const pw = Math.max(1, Math.round(cssW * dpr));
  const ph = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== pw) canvas.width = pw;
  if (canvas.height !== ph) canvas.height = ph;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  // Rich multi-stop backdrop balancing deep obsidian, electric sapphire, magenta, and warm gold
  const bg = ctx.createLinearGradient(0, 0, cssW, cssH);
  bg.addColorStop(0, '#0B132B');
  bg.addColorStop(0.28, '#1D3557');
  bg.addColorStop(0.56, '#5B21B6');
  bg.addColorStop(0.82, '#DB2777');
  bg.addColorStop(1, '#F59E0B');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, cssW, cssH);

  // High-contrast radial light pools so refraction along pill/card rims is crisp and obvious
  const orbs: Array<[number, number, number, string]> = [
    [cssW * 0.18, cssH * 0.24, 96, 'rgba(56, 189, 248, 0.85)'],
    [cssW * 0.52, cssH * 0.18, 84, 'rgba(244, 114, 182, 0.80)'],
    [cssW * 0.84, cssH * 0.28, 92, 'rgba(251, 191, 36, 0.82)'],
    [cssW * 0.28, cssH * 0.78, 108, 'rgba(16, 185, 129, 0.72)'],
    [cssW * 0.74, cssH * 0.74, 110, 'rgba(248, 250, 252, 0.78)'],
  ];
  for (const [cx, cy, r, col] of orbs) {
    const rg = ctx.createRadialGradient(cx, cy, 4, cx, cy, r);
    rg.addColorStop(0, col);
    rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(0, 0, cssW, cssH);
  }

  // Fine high-frequency diagonal architectural stripes & crisp geometric tiles to expose blur vs clarity
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;
  for (let x = -cssH; x < cssW + cssH; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + cssH * 0.55, cssH);
    ctx.stroke();
  }

  // Crisp bright & dark high-contrast accent bands behind the Dynamic Island pill & lower cards
  ctx.fillStyle = 'rgba(255, 255, 255, 0.90)';
  ctx.fillRect(cssW * 0.36, 18, 10, 46);
  ctx.fillStyle = '#38BDF8';
  ctx.fillRect(cssW * 0.44, 18, 14, 46);
  ctx.fillStyle = '#FDE047';
  ctx.fillRect(cssW * 0.54, 18, 10, 46);
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(cssW * 0.62, 18, 12, 46);

  // Sharp fine text stripes across the background so 0% vs 50% vs 100% blur is immediately legible
  ctx.font = '700 13px "Segoe UI", system-ui, sans-serif';
  ctx.fillStyle = 'rgba(255, 255, 255, 0.82)';
  const rows = [
    'LIQUID GLASS · CLARITY · REFRACTION · DIFFUSION · 0123456789',
    'OPTICAL TRANSMISSION · BEZEL MENISCUS · SPECULAR · CONTRAST',
    'FROSTED SCATTER ↔ CLEAR LENS · OPAQUE ↔ TRANSPARENT · 60/120HZ',
  ];
  for (let i = 0; i < rows.length; i++) {
    ctx.fillText(rows[i], 14, 34 + i * 74);
  }

  // Subtle horizontal contrast bar behind lower glass card / panel
  ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
  ctx.fillRect(18, cssH - 70, cssW * 0.42, 14);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.fillRect(cssW * 0.52, cssH - 70, cssW * 0.42, 14);

  ctx.restore();
}

function cloneTheme(t: LiquidGlassThemeConfig): LiquidGlassThemeConfig {
  return normalizeLiquidGlassTheme({
    ...t,
    environmentAdaptation: { ...t.environmentAdaptation },
    globalOverrides: { ...t.globalOverrides },
  });
}

/**
 * Live material preview powered by BOTH backends of the canonical `LiquidGlassEngine`:
 *  1. Dynamic Island-style pill rendered through ONE persistent on-demand WebGL2
 *     `LiquidGlassLensRenderer` (falls back cleanly to CSS `LiquidGlassEngine.resolve` if
 *     WebGL2 is unavailable). Never runs full-screen capture or recreates contexts during drags.
 *  2. Real `GlassCard` and `GlassPanel` components rendered over the same textured backdrop
 *     canvas via the live `LiquidGlassProvider` context.
 */
function MaterialLivePreviewStage({
  values,
  previewThemeConfig,
}: {
  values: MaterialQuickAdjustValues;
  previewThemeConfig: LiquidGlassThemeConfig;
}) {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bgCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pillGlCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<LiquidGlassLensRenderer | null>(null);
  const [glActive, setGlActive] = useState(false);
  const [stageSize, setStageSize] = useState({ width: 412, height: 168 });

  const pillWidth = Math.min(284, Math.max(204, Math.round(stageSize.width * 0.68)));
  const pillHeight = 34;
  const pillLeft = Math.round((stageSize.width - pillWidth) / 2);
  const pillTop = 10;

  const isLightSurface =
    previewThemeConfig.appearance === 'light' ||
    (previewThemeConfig.appearance === 'adaptive' && previewThemeConfig.desktopLuminance > 0.54);

  const clarityOptics = useMemo(() => clarityAxisToOptics(values.x), [values.x]);
  const descriptor = useMemo(
    () => LiquidGlassEngine.resolveDescriptor({ preset: clarityOptics.family }, previewThemeConfig),
    [clarityOptics.family, previewThemeConfig]
  );
  const webglParams = useMemo(
    () =>
      LiquidGlassEngine.resolveWebGLParams(
        descriptor,
        {
          isLightSurface,
          clarity: values.x,
          directBlurPx: blurAxisToWebGLBlurPx(values.blur),
          directVeilBase: opacityAxisToWebGLVeilBase(values.y, isLightSurface),
        },
        pillHeight,
        previewThemeConfig
      ),
    [descriptor, isLightSurface, values.x, values.y, values.blur, pillHeight, previewThemeConfig]
  );

  // Adaptive foreground tokens for the WebGL2 Dynamic Island pill
  const pillForeground = useMemo(
    () =>
      resolveLensForeground({
        family: webglParams.family,
        isLightSurface,
        veilAlpha: lensVeilAmount(webglParams, 0.36),
        backgroundLuminance: 0.36,
        backgroundColor: '#3B2F63',
      }),
    [webglParams, isLightSurface]
  );

  // CSS fallback resolution for environments without WebGL2
  const pillFallbackResolved = useMemo(
    () =>
      LiquidGlassEngine.resolve(
        {
          preset: clarityOptics.family,
          borderRadius: pillHeight / 2,
          appearance: isLightSurface ? 'light' : 'dark',
          backgroundLuminance: 0.36,
          canSampleBackdrop: true,
        },
        previewThemeConfig
      ),
    [clarityOptics.family, pillHeight, isLightSurface, previewThemeConfig]
  );

  // Track stage size without polling
  useLayoutEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const sync = () => {
      const r = el.getBoundingClientRect();
      if (r.width >= 120 && r.height >= 120) {
        setStageSize((prev) =>
          Math.abs(prev.width - Math.round(r.width)) > 1 ||
          Math.abs(prev.height - Math.round(r.height)) > 1
            ? { width: Math.round(r.width), height: Math.round(r.height) }
            : prev
        );
      }
    };
    sync();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Create ONE persistent WebGL2 LiquidGlassLensRenderer for the lifetime of this preview
  useEffect(() => {
    const glCanvas = pillGlCanvasRef.current;
    if (!glCanvas) return;
    const renderer = new LiquidGlassLensRenderer(glCanvas);
    rendererRef.current = renderer;
    setGlActive(renderer.usable);
    renderer.onContextLost = () => setGlActive(false);
    renderer.onRestored = () => {
      const bg = bgCanvasRef.current;
      if (bg && renderer.usable) {
        renderer.uploadSource(bg, bg.width, bg.height);
        setGlActive(true);
      }
    };
    return () => {
      renderer.dispose({ releaseContext: true });
      rendererRef.current = null;
      setGlActive(false);
    };
  }, []);

  // Paint the deterministic preview background ONCE per size change & upload to WebGL2
  useEffect(() => {
    const bg = bgCanvasRef.current;
    if (!bg) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    paintMaterialPreviewScene(bg, stageSize.width, stageSize.height, dpr);
    const renderer = rendererRef.current;
    if (renderer?.usable) {
      renderer.uploadSource(bg, bg.width, bg.height);
    }
  }, [stageSize.width, stageSize.height]);

  // Free the 2D preview backing store on real modal unmount
  useEffect(() => {
    const bg = bgCanvasRef.current;
    return () => {
      if (!bg) return;
      queueMicrotask(() => {
        if (!bg.isConnected) {
          bg.width = 0;
          bg.height = 0;
        }
      });
    };
  }, []);

  // Draw the WebGL2 Dynamic Island pill on demand whenever optical parameters or size change
  useEffect(() => {
    const renderer = rendererRef.current;
    const bg = bgCanvasRef.current;
    if (!renderer?.usable || !bg) return;
    if (!renderer.hasBackdrop) {
      renderer.uploadSource(bg, bg.width, bg.height);
    }
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const margin = LENS_MARGIN_PX;
    const texRect = {
      x: Math.max(0, (pillLeft - margin) / Math.max(1, stageSize.width)),
      y: Math.max(0, (pillTop - margin) / Math.max(1, stageSize.height)),
      w: Math.min(1, (pillWidth + margin * 2) / Math.max(1, stageSize.width)),
      h: Math.min(1, (pillHeight + margin * 2) / Math.max(1, stageSize.height)),
    };
    renderer.draw({
      width: pillWidth,
      height: pillHeight,
      dpr,
      margin,
      shape: lensShapeFor(pillWidth, pillHeight, pillHeight / 2, 0),
      params: webglParams,
      reveal: 1,
      texRect,
      mask: true,
    });
  }, [webglParams, pillWidth, pillHeight, pillLeft, pillTop, stageSize.width, stageSize.height, glActive]);

  const cssBlurPx = blurAxisToCssBlurPx(values.blur);
  const cssOpacityPct = Math.round(opacityAxisToCssOpacity(values.y) * 100);

  return (
    <div
      ref={stageRef}
      data-testid="material-live-preview"
      data-preview-backend={glActive ? 'webgl2+css' : 'css'}
      style={{ contain: 'layout paint' }}
      className="relative h-[168px] w-full shrink-0 overflow-hidden rounded-2xl border border-white/15 select-none"
    >
      {/* Deterministic optical backdrop canvas (0 desktop captures, 0 idle rAF) */}
      <canvas
        ref={bgCanvasRef}
        aria-hidden
        className="pointer-events-none absolute inset-0 h-full w-full"
      />

      {/* Surface 1: Dynamic Island-style pill (real WebGL2 LiquidGlassLensRenderer + CSS fallback) */}
      <div
        data-testid="preview-island-pill"
        style={{
          left: `${pillLeft}px`,
          top: `${pillTop}px`,
          width: `${pillWidth}px`,
          height: `${pillHeight}px`,
          ...(glActive ? pillForeground.cssVars : pillFallbackResolved.containerStyle),
        }}
        className="absolute flex items-center justify-between overflow-hidden rounded-full px-4"
      >
        <canvas
          ref={pillGlCanvasRef}
          aria-hidden
          className="pointer-events-none absolute inset-0 h-full w-full"
          style={{ opacity: glActive ? 1 : 0 }}
        />
        <div
          className="relative z-10 flex w-full items-center justify-between gap-2 text-[11px] font-semibold"
          style={{
            color: glActive ? pillForeground.tokens.primary : pillFallbackResolved.textColor,
            textShadow: glActive ? lensLabelShadow(isLightSurface) : undefined,
          }}
        >
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
            <span>Dynamic Island</span>
          </span>
          <span className="flex items-center gap-2 font-mono text-[10px] opacity-85">
            <Wifi className="h-3 w-3" />
            <BatteryCharging className="h-3 w-3" />
            <span>12:40</span>
          </span>
        </div>
      </div>

      {/* Surface 2 & 3: Real GlassCard & GlassPanel consuming live LiquidGlassProvider */}
      <div className="relative z-10 grid h-full grid-cols-2 items-end gap-2 px-2.5 pb-2.5 pt-[52px]">
        <div data-testid="preview-glass-card" className="h-full">
          <GlassCard
            material={{ preset: 'regular', borderRadius: 16 }}
            className="h-full"
          >
            <div className="flex h-full flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className="truncate text-xs font-semibold leading-tight">Glass Card</span>
                <span className="shrink-0 rounded-full border border-white/25 bg-white/12 px-1.5 py-0.5 text-[8.5px] font-semibold uppercase tracking-wider">
                  {clarityOptics.family}
                </span>
              </div>
              <p className="text-[10.5px] leading-snug opacity-80">
                Adaptive foreground &amp; live material optics.
              </p>
              <div className="flex items-center justify-between border-t border-white/15 pt-1.5 text-[10px] opacity-85">
                <span>Clarity {Math.round(values.x * 100)}%</span>
                <span className="font-mono">{cssOpacityPct}%</span>
              </div>
            </div>
          </GlassCard>
        </div>

        <div data-testid="preview-glass-panel" className="h-full">
          <GlassPanel
            variant="frosted"
            radius="lg"
            className="h-full p-3.5"
          >
            <div className="flex h-full flex-col justify-between gap-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <div className="flex min-w-0 items-center gap-1.5 text-xs font-semibold leading-tight">
                  <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 opacity-85" />
                  <span className="truncate">Glass Panel</span>
                </div>
                <span className="shrink-0 font-mono text-[10px] opacity-80">
                  {cssBlurPx}px
                </span>
              </div>
              <p className="text-[10.5px] leading-snug opacity-80">
                Control Center, Dock &amp; overlays share this material.
              </p>
              <div className="flex items-center gap-1.5 pt-1">
                <span className="h-1.5 flex-1 rounded-full bg-current opacity-20" />
                <span className="h-1.5 w-10 rounded-full bg-current opacity-45" />
              </div>
            </div>
          </GlassPanel>
        </div>
      </div>
    </div>
  );
}

/**
 * WinTheme Studio — Liquid Glass Material Mode: Interactive Quick Adjust.
 *
 * Inspired by iPhone Photos' tactile 2D square adjustment pad, connected directly to the single
 * canonical `LiquidGlassEngine` / `LiquidGlassProvider` state:
 * - Square pad X: Frosted (0.0) ↔ Clear (1.0)
 * - Square pad Y: Transparent (0.0, bottom) ↔ Opaque (1.0, top)
 * - Blur Intensity slider: 0%–100% mapped onto the actual engine blur range
 * - Four calibrated presets: Crystal, Frosted, Clear, Balanced
 * - Clean Draft / Applied lifecycle: live propagation during drag via `previewTheme`
 *   (0 localStorage writes, 0 Rust IPC), single commit on Apply, full restore on Cancel/Close.
 */
export function LiquidGlassMaterialQuickAdjust({
  open = true,
  variant = 'modal',
  onClose,
  onApplied,
  className = '',
}: LiquidGlassMaterialQuickAdjustProps) {
  const { theme, setTheme, previewTheme } = useLiquidGlass();

  const appliedThemeRef = useRef<LiquidGlassThemeConfig>(cloneTheme(theme));
  const [draft, setDraft] = useState<MaterialQuickAdjustValues>(() =>
    extractMaterialQuickAdjustFromTheme(theme)
  );
  const draftRef = useRef<MaterialQuickAdjustValues>(draft);
  draftRef.current = draft;

  const dirtyRef = useRef(false);
  const committedRef = useRef(false);
  const [dragging, setDragging] = useState(false);

  const padRef = useRef<HTMLDivElement | null>(null);
  const padRectRef = useRef<DOMRect | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const pendingPointerRef = useRef<{ clientX: number; clientY: number } | null>(null);
  const rafRef = useRef<number | null>(null);
  const previewThemeRef = useRef(previewTheme);
  previewThemeRef.current = previewTheme;

  // Capture clean applied snapshot every time the panel opens
  useEffect(() => {
    if (!open) return;
    const snap = cloneTheme(theme);
    appliedThemeRef.current = snap;
    const initial = extractMaterialQuickAdjustFromTheme(snap);
    draftRef.current = initial;
    setDraft(initial);
    dirtyRef.current = false;
    committedRef.current = false;
    // Intentionally capture snapshot only on open transition, not on our own preview updates
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const cancelPendingFrame = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    pendingPointerRef.current = null;
  }, []);

  const pushDraft = useCallback((next: MaterialQuickAdjustValues) => {
    draftRef.current = next;
    dirtyRef.current = true;
    setDraft(next);
    const patch = applyMaterialQuickAdjustToTheme(appliedThemeRef.current, next);
    previewThemeRef.current(patch);
  }, []);

  const flushPendingPointer = useCallback(() => {
    rafRef.current = null;
    const pending = pendingPointerRef.current;
    const rect = padRectRef.current ?? padRef.current?.getBoundingClientRect() ?? null;
    if (!pending || !rect) return;
    pendingPointerRef.current = null;
    const next = padPointerToValues(
      pending.clientX,
      pending.clientY,
      rect,
      draftRef.current.blur
    );
    pushDraft(next);
  }, [pushDraft]);

  const schedulePointerSample = useCallback(
    (clientX: number, clientY: number) => {
      pendingPointerRef.current = { clientX, clientY };
      if (rafRef.current === null) {
        rafRef.current = window.requestAnimationFrame(flushPendingPointer);
      }
    },
    [flushPendingPointer]
  );

  const handleCancel = useCallback(() => {
    cancelPendingFrame();
    activePointerIdRef.current = null;
    setDragging(false);
    if (dirtyRef.current && !committedRef.current) {
      previewThemeRef.current(appliedThemeRef.current);
    }
    dirtyRef.current = false;
    const restored = extractMaterialQuickAdjustFromTheme(appliedThemeRef.current);
    draftRef.current = restored;
    setDraft(restored);
    onClose?.();
  }, [cancelPendingFrame, onClose]);

  const handleApply = useCallback(() => {
    // Flush any queued pointer movement before committing
    const pending = pendingPointerRef.current;
    cancelPendingFrame();
    if (pending) {
      const rect = padRectRef.current ?? padRef.current?.getBoundingClientRect() ?? null;
      if (rect) {
        const flushed = padPointerToValues(
          pending.clientX,
          pending.clientY,
          rect,
          draftRef.current.blur
        );
        draftRef.current = flushed;
        setDraft(flushed);
      }
    }
    const patch = applyMaterialQuickAdjustToTheme(appliedThemeRef.current, draftRef.current);
    const committed = normalizeLiquidGlassTheme({
      ...appliedThemeRef.current,
      ...patch,
      globalOverrides: {
        ...appliedThemeRef.current.globalOverrides,
        ...(patch.globalOverrides ?? {}),
      },
    });
    setTheme(patch);
    appliedThemeRef.current = committed;
    dirtyRef.current = false;
    committedRef.current = true;
    onApplied?.(draftRef.current, committed);
    onClose?.();
  }, [cancelPendingFrame, setTheme, onApplied, onClose]);

  const handleReset = useCallback(() => {
    cancelPendingFrame();
    pushDraft({ ...BALANCED_QUICK_ADJUST_VALUES });
  }, [cancelPendingFrame, pushDraft]);

  const handleSelectPreset = useCallback(
    (presetId: MaterialQuickAdjustPresetId) => {
      cancelPendingFrame();
      const preset = MATERIAL_QUICK_ADJUST_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      pushDraft({ ...preset.values });
    },
    [cancelPendingFrame, pushDraft]
  );

  // Restore applied theme cleanly if unmounted while dirty (without persisting)
  useEffect(() => {
    return () => {
      if (rafRef.current !== null) {
        window.cancelAnimationFrame(rafRef.current);
        rafRef.current = null;
      }
      if (dirtyRef.current && !committedRef.current) {
        previewThemeRef.current(appliedThemeRef.current);
      }
    };
  }, []);

  // Track active pointer moves and releases at window level while dragging so out-of-bounds
  // drags clamp smoothly to [0, 1] and always release cleanly even if capture is interrupted.
  useEffect(() => {
    if (!dragging) return;
    const onWinMove = (ev: PointerEvent) => {
      if (activePointerIdRef.current !== null && ev.pointerId !== activePointerIdRef.current) return;
      ev.preventDefault();
      schedulePointerSample(ev.clientX, ev.clientY);
    };
    const onWinEnd = (ev: Event) => {
      if (
        'pointerId' in ev &&
        activePointerIdRef.current !== null &&
        (ev as PointerEvent).pointerId !== activePointerIdRef.current
      ) {
        return;
      }
      if (pendingPointerRef.current) {
        flushPendingPointer();
      }
      cancelPendingFrame();
      const padEl = padRef.current;
      if (padEl && activePointerIdRef.current !== null) {
        try {
          if (padEl.hasPointerCapture(activePointerIdRef.current)) {
            padEl.releasePointerCapture(activePointerIdRef.current);
          }
        } catch {
          // ignore
        }
      }
      activePointerIdRef.current = null;
      padRectRef.current = null;
      setDragging(false);
    };
    window.addEventListener('pointermove', onWinMove, { passive: false });
    window.addEventListener('pointerup', onWinEnd);
    window.addEventListener('pointercancel', onWinEnd);
    window.addEventListener('blur', onWinEnd);
    return () => {
      window.removeEventListener('pointermove', onWinMove);
      window.removeEventListener('pointerup', onWinEnd);
      window.removeEventListener('pointercancel', onWinEnd);
      window.removeEventListener('blur', onWinEnd);
    };
  }, [dragging, schedulePointerSample, flushPendingPointer, cancelPendingFrame]);

  // Escape key closes and restores previous applied state in modal mode
  useEffect(() => {
    if (!open || variant !== 'modal') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        handleCancel();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [open, variant, handleCancel]);

  const handlePadPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    e.preventDefault();
    const el = e.currentTarget;
    el.focus({ preventScroll: true });
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      // Synthetic pointer events in tests may not have an active pointer id
    }
    activePointerIdRef.current = e.pointerId;
    padRectRef.current = el.getBoundingClientRect();
    setDragging(true);
    const immediate = padPointerToValues(
      e.clientX,
      e.clientY,
      padRectRef.current,
      draftRef.current.blur
    );
    pushDraft(immediate);
  };

  const handlePadPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    e.preventDefault();
    schedulePointerSample(e.clientX, e.clientY);
  };

  const endPadDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    if (pendingPointerRef.current) {
      flushPendingPointer();
    }
    cancelPendingFrame();
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    } catch {
      // ignore
    }
    activePointerIdRef.current = null;
    padRectRef.current = null;
    setDragging(false);
  };

  const handlePadLostCapture = (e: ReactPointerEvent<HTMLDivElement>) => {
    // Only clean up if the pointer button is no longer held; active out-of-bounds drags
    // continue seamlessly via the window pointermove/pointerup listeners.
    if (e.buttons !== 0) return;
    if (pendingPointerRef.current) {
      flushPendingPointer();
    }
    cancelPendingFrame();
    activePointerIdRef.current = null;
    padRectRef.current = null;
    setDragging(false);
  };

  const handlePadKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const next = stepQuickAdjustPadKeyboard(draftRef.current, e.key, e.shiftKey);
    if (!next) return;
    e.preventDefault();
    pushDraft(next);
  };

  const activePreset = useMemo(() => matchMaterialPreset(draft), [draft]);
  const padVisual = useMemo(() => buildDynamicPadSurfaceStyle(draft), [draft]);
  const previewThemeConfig = useMemo<LiquidGlassThemeConfig>(() => {
    const patch = applyMaterialQuickAdjustToTheme(appliedThemeRef.current, draft);
    return normalizeLiquidGlassTheme({
      ...appliedThemeRef.current,
      ...patch,
      globalOverrides: {
        ...appliedThemeRef.current.globalOverrides,
        ...(patch.globalOverrides ?? {}),
      },
    });
  }, [draft]);

  if (!open) return null;

  const blurPercent = Math.round(draft.blur * 100);
  const clarityPercent = Math.round(draft.x * 100);
  const opacityPercent = Math.round(draft.y * 100);
  const cssBlurPx = blurAxisToCssBlurPx(draft.blur);

  const panelContent = (
    <div
      data-testid="liquid-glass-material-quick-adjust"
      role={variant === 'modal' ? 'dialog' : 'region'}
      aria-modal={variant === 'modal' ? true : undefined}
      aria-label="Liquid Glass Material Quick Adjust"
      style={{ backgroundColor: 'rgba(17, 19, 26, 0.98)' }}
      className={`flex max-h-[95vh] w-full max-w-[436px] flex-col gap-2.5 overflow-y-auto rounded-[24px] border border-white/15 bg-[#11131A]/[0.98] p-3.5 text-[#F8FAFC] shadow-[0_24px_70px_-18px_rgba(0,0,0,0.82)] ${className}`}
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl border border-white/15 bg-white/8 text-sky-300">
            <Sparkles className="h-4 w-4" />
          </div>
          <div>
            <h2 className="text-sm font-semibold leading-tight tracking-tight text-white">
              Liquid Glass
            </h2>
            <p className="text-[11px] font-medium text-white/60">Material</p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            data-testid="material-reset-btn"
            onClick={handleReset}
            title="Reset to Balanced"
            className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[11px] font-medium text-white/80 transition hover:bg-white/[0.12] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
          {onClose && (
            <button
              type="button"
              data-testid="material-close-btn"
              onClick={handleCancel}
              aria-label="Close Material Quick Adjust"
              className="flex h-7 w-7 items-center justify-center rounded-full border border-white/12 bg-white/[0.06] text-white/75 transition hover:bg-white/[0.14] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Live Preview — real LiquidGlassEngine (WebGL2 pill + CSS GlassCard & GlassPanel) */}
      <MaterialLivePreviewStage
        values={draft}
        previewThemeConfig={previewThemeConfig}
      />

      {/* Interactive 2D Square Adjustment Pad */}
      <div className="flex shrink-0 flex-col items-center gap-1">
        <div className="relative w-full max-w-[196px]">
          <div
            ref={padRef}
            data-testid="material-square-pad"
            tabIndex={0}
            role="slider"
            aria-label="Material clarity and opacity pad"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={clarityPercent}
            aria-valuetext={`Clarity ${clarityPercent}%, Opacity ${opacityPercent}%, Blur ${blurPercent}%`}
            onPointerDown={handlePadPointerDown}
            onPointerMove={handlePadPointerMove}
            onPointerUp={endPadDrag}
            onPointerCancel={endPadDrag}
            onLostPointerCapture={handlePadLostCapture}
            onKeyDown={handlePadKeyDown}
            style={{
              backgroundColor: '#161A24',
              backgroundImage: padVisual.backgroundImage,
              contain: 'layout paint',
            }}
            className={`relative aspect-square w-full cursor-crosshair overflow-hidden rounded-[22px] border border-white/20 shadow-[inset_0_1px_1px_rgba(255,255,255,0.28),inset_0_-10px_24px_rgba(0,0,0,0.32)] touch-none select-none outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-sky-400/90 focus-visible:ring-offset-2 focus-visible:ring-offset-[#11131A] ${
              dragging ? 'border-white/35' : ''
            }`}
          >
            {/* Subtle iPhone Photos-style fine reference crosshairs */}
            <div
              aria-hidden
              className="pointer-events-none absolute inset-0"
              style={{
                backgroundImage:
                  'linear-gradient(to right, rgba(255,255,255,0.09) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.09) 1px, transparent 1px)',
                backgroundSize: '25% 25%',
                backgroundPosition: '-1px -1px',
              }}
            />

            {/* Dynamic center crosshair tracking thumb */}
            <div
              aria-hidden
              className="pointer-events-none absolute top-0 bottom-0 w-px bg-white/18"
              style={{ left: `${padVisual.thumbLeftPct}%` }}
            />
            <div
              aria-hidden
              className="pointer-events-none absolute left-0 right-0 h-px bg-white/18"
              style={{ top: `${padVisual.thumbTopPct}%` }}
            />

            {/* Axis labels */}
            <span
              aria-hidden
              className="pointer-events-none absolute left-1/2 top-2.5 -translate-x-1/2 rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white/95"
            >
              Opaque
            </span>
            <span
              aria-hidden
              className="pointer-events-none absolute bottom-2.5 left-1/2 -translate-x-1/2 rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white/90"
            >
              Transparent
            </span>
            <span
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white/95"
            >
              Frosted
            </span>
            <span
              aria-hidden
              className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 rounded-full bg-black/45 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-white/95"
            >
              Clear
            </span>

            {/* Draggable circular control point (inset by 14px radius so 0%/100% never clips) */}
            <div
              data-testid="material-pad-thumb"
              data-thumb-x={padVisual.thumbLeftPct}
              data-thumb-y={padVisual.thumbTopPct}
              aria-hidden
              style={{
                left: `calc(14px + (100% - 28px) * ${(padVisual.thumbLeftPct / 100).toFixed(4)})`,
                top: `calc(14px + (100% - 28px) * ${(padVisual.thumbTopPct / 100).toFixed(4)})`,
                transform: `translate3d(-50%, -50%, 0) scale(${dragging ? 1.12 : 1})`,
                willChange: 'left, top, transform',
              }}
              className="pointer-events-none absolute flex h-7 w-7 items-center justify-center rounded-full border-2 border-white bg-white/30 shadow-[0_4px_14px_rgba(0,0,0,0.45),inset_0_1px_2px_rgba(255,255,255,0.85)] transition-transform duration-100"
            >
              <span className="h-2.5 w-2.5 rounded-full bg-white shadow-[0_0_6px_rgba(255,255,255,0.9)]" />
            </div>
          </div>

          {/* Live normalized coordinate summary */}
          <div className="mt-2 flex items-center justify-between px-1 text-[10.5px] font-medium text-white/60">
            <span>
              Clarity <strong className="font-mono text-white/90">{clarityPercent}%</strong>
            </span>
            <span className="text-white/45">
              {activePreset ? MATERIAL_QUICK_ADJUST_PRESETS.find((p) => p.id === activePreset)?.label : 'Custom'}
            </span>
            <span>
              Opacity <strong className="font-mono text-white/90">{opacityPercent}%</strong>
            </span>
          </div>
        </div>
      </div>

      {/* Blur Intensity Slider */}
      <div className="space-y-1.5 rounded-2xl border border-white/10 bg-white/[0.04] px-3.5 py-2.5">
        <div className="flex items-center justify-between text-xs">
          <label htmlFor="lg-material-blur-slider" className="font-medium text-white/90">
            Blur Intensity
          </label>
          <span
            data-testid="material-blur-readout"
            className="font-mono text-[11px] font-semibold text-white/90"
          >
            {blurPercent}% <span className="font-normal text-white/50">({cssBlurPx}px)</span>
          </span>
        </div>
        <div className="relative flex items-center">
          <input
            id="lg-material-blur-slider"
            data-testid="material-blur-slider"
            type="range"
            min={0}
            max={100}
            step={1}
            value={blurPercent}
            aria-label="Blur Intensity"
            onChange={(e) => {
              const nextBlur = Number(e.target.value) / 100;
              pushDraft({ ...draftRef.current, blur: nextBlur });
            }}
            className="h-2 w-full cursor-pointer appearance-none rounded-full bg-white/15 accent-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80"
          />
        </div>
      </div>

      {/* Built-In Material Presets */}
      <div className="grid grid-cols-4 gap-2" role="group" aria-label="Material presets">
        {MATERIAL_QUICK_ADJUST_PRESETS.map((preset) => {
          const isSelected = activePreset === preset.id;
          return (
            <button
              key={preset.id}
              type="button"
              data-testid={`material-preset-${preset.id}`}
              aria-pressed={isSelected}
              onClick={() => handleSelectPreset(preset.id)}
              title={preset.description}
              className={`rounded-xl border px-2 py-2 text-center text-[11.5px] font-semibold transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80 ${
                isSelected
                  ? 'border-white bg-white text-[#0A0C12] shadow-[0_6px_16px_-4px_rgba(255,255,255,0.35)]'
                  : 'border-white/12 bg-white/[0.05] text-white/80 hover:border-white/25 hover:bg-white/[0.1] hover:text-white'
              }`}
            >
              {preset.label}
            </button>
          );
        })}
      </div>

      {/* Footer Actions: Cancel / Apply */}
      <div className="flex shrink-0 items-center justify-end gap-2 border-t border-white/10 pt-2.5">
        <button
          type="button"
          data-testid="material-cancel-btn"
          onClick={handleCancel}
          className="rounded-xl border border-white/14 bg-white/[0.06] px-4 py-1.5 text-xs font-medium text-white/85 transition hover:bg-white/[0.12] hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80"
        >
          Cancel
        </button>
        <button
          type="button"
          data-testid="material-apply-btn"
          onClick={handleApply}
          className="rounded-xl bg-white px-4 py-1.5 text-xs font-semibold text-[#0A0C12] shadow-sm transition hover:bg-white/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400/80"
        >
          Apply
        </button>
      </div>
    </div>
  );

  if (variant === 'inline') {
    return panelContent;
  }

  const modalOverlay = (
    <div
      data-testid="material-quick-adjust-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
      style={{ backgroundColor: 'rgba(0, 0, 0, 0.68)' }}
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-3"
    >
      {panelContent}
    </div>
  );

  if (typeof document !== 'undefined' && document.body) {
    return createPortal(modalOverlay, document.body);
  }
  return modalOverlay;
}
