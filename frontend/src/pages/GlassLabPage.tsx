import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { LiquidGlassLensRenderer } from '../design-system/liquid-glass/LiquidGlassLensRenderer.ts';
import {
  LENS_MARGIN_PX,
  lensLabelShadow,
  lensShapeFor,
  lensSpillStyle,
  resolveLensParams,
  type GlassFamily,
  type LensParams,
} from '../design-system/liquid-glass/liquidGlassLens.ts';
import { materialConfigFromSettings } from '../design-system/liquid-glass/LiquidGlassOptics.ts';
import {
  StudioButton,
  StudioPageHeader,
  StudioSection,
  StudioSelect,
  StudioSlider,
  StudioToggle,
} from '../components/studio/StudioPrimitives';
import { isTauriRuntime } from '../services/tauriClient';

/**
 * Glass Test Lab — the island's Liquid Glass engine (same renderer, same parameters, same
 * background-input path) drawn over chosen backgrounds, all material families side by side.
 *
 * One WebGL2 context draws every sample: each surface samples its own rectangle of one shared
 * background texture into its own viewport. "Desktop (live)" feeds it the real desktop behind
 * this window through the island's native capture (`capture_rect`); the synthetic scenes feed
 * it a canvas. Nothing is drawn at rest: only on a change, or while a background moves.
 */

type Scene = 'colorful' | 'light-ui' | 'dark-ui' | 'swatches' | 'contrast' | 'desktop';

const SCENES: Array<{ id: Scene; label: string }> = [
  { id: 'colorful', label: 'Colorful wallpaper' },
  { id: 'light-ui', label: 'Light app UI' },
  { id: 'dark-ui', label: 'Dark app UI' },
  { id: 'swatches', label: 'Solid colors' },
  { id: 'contrast', label: 'High contrast' },
  { id: 'desktop', label: 'Desktop behind this window (live)' },
];

const FAMILIES: GlassFamily[] = ['clear', 'regular', 'frosted'];
const FAMILY_LABEL: Record<GlassFamily, string> = {
  clear: 'Clear',
  regular: 'Regular',
  frosted: 'Frosted',
};

interface Tuning {
  transmission: number;
  tint: number;
  blur: number;
  refraction: number;
  thickness: number;
  specular: number;
  edge: number;
  adaptation: number;
  size: number;
}

const DEFAULT_TUNING: Tuning = {
  transmission: 1,
  tint: 0.34,
  blur: 18,
  refraction: 0.72,
  thickness: 0.65,
  specular: 0.82,
  edge: 0.86,
  adaptation: 1,
  size: 1,
};

interface Tile {
  key: string;
  family: GlassFamily;
  light: boolean;
  x: number;
  y: number;
  w: number;
  h: number;
  r: number;
  label: string;
  sub?: string;
}

const STAGE_H = 600;

function layoutTiles(stageW: number, stageH: number, size: number): Tile[] {
  const pad = 22;
  const colW = (stageW - pad * 3) / 2;
  const rowH = (stageH - pad * 4) / 3;
  const tiles: Tile[] = [];
  FAMILIES.forEach((family, row) => {
    [false, true].forEach((light, col) => {
      const x0 = pad + col * (colW + pad);
      const y0 = pad + row * (rowH + pad);
      const pillH = Math.round(44 * size);
      const pillW = Math.round(Math.min(colW * 0.46, 230 * size));
      const panelW = Math.round(Math.min(colW * 0.46, 250 * size));
      const panelH = Math.round(Math.min(rowH - 8, 130 * size));
      const name = `${FAMILY_LABEL[family]} · ${light ? 'Light' : 'Dark'}`;
      tiles.push({
        key: `${family}-${light}-pill`,
        family,
        light,
        x: Math.round(x0 + colW * 0.02),
        y: Math.round(y0 + (rowH - pillH) / 2),
        w: pillW,
        h: pillH,
        r: pillH / 2,
        label: name,
      });
      tiles.push({
        key: `${family}-${light}-panel`,
        family,
        light,
        x: Math.round(x0 + colW - panelW - colW * 0.02),
        y: Math.round(y0 + (rowH - panelH) / 2),
        w: panelW,
        h: panelH,
        r: Math.min(30, panelH / 2),
        label: '08:10  Now Playing',
        sub: name,
      });
    });
  });
  return tiles;
}

/** Synthetic backgrounds, drawn in CSS px; `t` (seconds) moves them. */
function paintScene(g: CanvasRenderingContext2D, scene: Scene, W: number, H: number, t: number) {
  const ox = (t * 40) % 240;
  if (scene === 'colorful') {
    const grad = g.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#0a84ff');
    grad.addColorStop(0.3, '#5e5ce6');
    grad.addColorStop(0.55, '#bf5af2');
    grad.addColorStop(0.8, '#ff375f');
    grad.addColorStop(1, '#ff9f0a');
    g.fillStyle = grad;
    g.fillRect(0, 0, W, H);
    for (let i = 0; i < 9; i++) {
      const cx = ((i * 197 + t * (20 + i * 6)) % (W + 200)) - 100;
      const cy = (i * 131) % H;
      const rg = g.createRadialGradient(cx, cy, 0, cx, cy, 120 + (i % 3) * 40);
      const c = ['#30d158', '#ffd60a', '#64d2ff', '#ff6482', '#ffffff'][i % 5];
      rg.addColorStop(0, c);
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      g.fillStyle = rg;
      g.fillRect(0, 0, W, H);
    }
    g.font = '600 26px Segoe UI, sans-serif';
    g.fillStyle = 'rgba(255,255,255,0.9)';
    for (let y = 60; y < H; y += 92) g.fillText('Liquid Glass — the quick brown fox 0123456789', 24 - ox, y);
  } else if (scene === 'light-ui' || scene === 'dark-ui') {
    const light = scene === 'light-ui';
    g.fillStyle = light ? '#e9ecf0' : '#16181d';
    g.fillRect(0, 0, W, H);
    g.fillStyle = light ? '#f8f9fb' : '#1f2228';
    g.fillRect(W * 0.18, 0, W * 0.82, H);
    for (let i = 0; i < 12; i++) {
      const x = W * 0.2 + ((i % 4) * (W * 0.19)) - (ox % (W * 0.19));
      const y = 40 + Math.floor(i / 4) * 190;
      g.fillStyle = light ? '#d6dae0' : '#2a2e36';
      g.fillRect(x, y, W * 0.17, 150);
      g.fillStyle = ['#ff9f0a', '#0a84ff', '#30d158', '#bf5af2'][i % 4];
      g.fillRect(x, y, W * 0.17, 70);
    }
    g.font = '600 24px Segoe UI, sans-serif';
    g.fillStyle = light ? '#7c818a' : '#9aa0aa';
    g.fillText('Home', 20, 40);
    g.font = '500 15px Segoe UI, sans-serif';
    for (let y = 80; y < H; y += 26) g.fillText('About   Music   Library', 20, y);
  } else if (scene === 'swatches') {
    const cols = ['#ffffff', '#f2f2f7', '#8e8e93', '#1c1c1e', '#000000', '#ff3b30', '#ff9500', '#ffcc00', '#34c759', '#007aff', '#5856d6', '#af52de'];
    const bw = W / cols.length;
    cols.forEach((c, i) => {
      g.fillStyle = c;
      g.fillRect(i * bw - (ox % bw), 0, bw + 1, H);
      g.fillRect(i * bw - (ox % bw) + W, 0, bw + 1, H);
    });
  } else if (scene === 'contrast') {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, W, H);
    g.fillStyle = '#000000';
    for (let x = -ox; x < W; x += 24) g.fillRect(x, 0, 12, H * 0.4);
    for (let y = H * 0.4; y < H * 0.7; y += 20)
      for (let x = ((y / 20) % 2) * 20 - ox; x < W; x += 40) g.fillRect(x, y, 20, 20);
    g.font = '800 44px Segoe UI, sans-serif';
    for (let y = H * 0.78; y < H + 40; y += 54) g.fillText('CONTRAST  Aa  0123  CONTRAST', 10 - ox, y);
  }
}

export function GlassLabPage() {
  const stageRef = useRef<HTMLDivElement | null>(null);
  const bgRef = useRef<HTMLCanvasElement | null>(null);
  const glRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<LiquidGlassLensRenderer | null>(null);
  const [stageW, setStageW] = useState(900);
  const [scene, setScene] = useState<Scene>('colorful');
  const [moving, setMoving] = useState(false);
  const [tuning, setTuning] = useState<Tuning>(DEFAULT_TUNING);
  const [glOk, setGlOk] = useState(true);
  const [desktopState, setDesktopState] = useState<'off' | 'live' | 'unavailable'>('off');
  const [stats, setStats] = useState({ drawMs: 0, uploadMs: 0, fps: 0 });
  const statsRef = useRef({ draw: 0, upload: 0, frames: 0, since: performance.now() });
  const desktopReadyRef = useRef(false);
  const timeRef = useRef(0);

  const tiles = useMemo(() => layoutTiles(stageW, STAGE_H, tuning.size), [stageW, tuning.size]);

  const params = useMemo(() => {
    const cfg = materialConfigFromSettings(
      {
        opacity: tuning.tint,
        blur: tuning.blur,
        refraction: tuning.refraction,
        thickness: tuning.thickness,
        specular_intensity: tuning.specular,
        edge_lighting_intensity: tuning.edge,
      },
      '#38BDF8'
    );
    const out = new Map<string, LensParams>();
    for (const t of tiles) {
      out.set(
        t.key,
        resolveLensParams(
          cfg,
          {
            isLightSurface: t.light,
            family: t.family,
            transmission: tuning.transmission,
            adaptation: tuning.adaptation,
          },
          Math.min(t.w, t.h)
        )
      );
    }
    return out;
  }, [tiles, tuning]);

  // Stage width follows the page.
  useEffect(() => {
    const el = stageRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setStageW(Math.max(560, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // One renderer (one WebGL2 context) for every sample.
  useEffect(() => {
    const canvas = glRef.current;
    if (!canvas) return;
    const r = new LiquidGlassLensRenderer(canvas);
    if (!r.ok) {
      setGlOk(false);
      r.dispose();
      return;
    }
    rendererRef.current = r;
    return () => {
      rendererRef.current = null;
      r.dispose();
    };
  }, []);

  /** Paints the background (synthetic scenes) and the glass. */
  const render = useCallback(
    (uploadBackground: boolean) => {
      const r = rendererRef.current;
      const bg = bgRef.current;
      if (!r || !r.usable || !bg) return;
      const dpr = Math.min(2.5, window.devicePixelRatio || 1);
      const W = stageW;
      const H = STAGE_H;
      if (scene !== 'desktop' && uploadBackground) {
        const bw = Math.round(W * dpr);
        const bh = Math.round(H * dpr);
        if (bg.width !== bw) bg.width = bw;
        if (bg.height !== bh) bg.height = bh;
        const g = bg.getContext('2d');
        if (!g) return;
        g.setTransform(dpr, 0, 0, dpr, 0, 0);
        paintScene(g, scene, W, H, timeRef.current);
        const t0 = performance.now();
        r.uploadSource(bg, bg.width, bg.height);
        statsRef.current.upload += performance.now() - t0;
      }
      if (scene === 'desktop' && !desktopReadyRef.current) return;
      const t0 = performance.now();
      r.beginFrame(W * dpr, H * dpr);
      for (const t of tiles) {
        const p = params.get(t.key);
        if (!p) continue;
        r.draw({
          width: t.w,
          height: t.h,
          dpr,
          margin: LENS_MARGIN_PX,
          shape: lensShapeFor(t.w, t.h, t.r, 0),
          params: p,
          reveal: 1,
          viewport: { x: t.x * dpr, y: t.y * dpr },
          texRect: {
            x: (t.x - LENS_MARGIN_PX) / W,
            y: (t.y - LENS_MARGIN_PX) / H,
            w: (t.w + 2 * LENS_MARGIN_PX) / W,
            h: (t.h + 2 * LENS_MARGIN_PX) / H,
          },
          mask: true,
        });
      }
      const s = statsRef.current;
      s.draw += performance.now() - t0;
      s.frames += 1;
      const now = performance.now();
      if (now - s.since > 1000) {
        setStats({
          drawMs: s.draw / s.frames,
          uploadMs: s.upload / s.frames,
          fps: (s.frames * 1000) / (now - s.since),
        });
        statsRef.current = { draw: 0, upload: 0, frames: 0, since: now };
      }
    },
    [stageW, scene, tiles, params]
  );
  // Effects that must not restart on every parameter change (the desktop capture loop) call
  // the latest render through this ref.
  const renderRef = useRef(render);
  renderRef.current = render;

  // On demand: redraw when anything changes; a moving background animates (and stops).
  useEffect(() => {
    if (scene === 'desktop') return;
    let raf = 0;
    if (moving) {
      const start = performance.now() - timeRef.current * 1000;
      const loop = (ts: number) => {
        timeRef.current = (ts - start) / 1000;
        render(true);
        raf = requestAnimationFrame(loop);
      };
      raf = requestAnimationFrame(loop);
    } else {
      raf = requestAnimationFrame(() => render(true));
    }
    return () => cancelAnimationFrame(raf);
  }, [render, moving, scene]);

  // Desktop (live): the island's own capture path, event-paced like the island's lens.
  useEffect(() => {
    if (scene !== 'desktop') return;
    desktopReadyRef.current = false;
    if (!isTauriRuntime()) {
      setDesktopState('unavailable');
      return;
    }
    let cancelled = false;
    let timer = 0;
    let interval = 33;
    let fresh = true;
    const tick = async () => {
      if (cancelled) return;
      const stage = stageRef.current;
      const r = rendererRef.current;
      const bg = bgRef.current;
      if (!stage || !r || !bg) return;
      const rect = stage.getBoundingClientRect();
      try {
        const buf = await invoke<ArrayBuffer>('capture_lab_backdrop', {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: STAGE_H,
          scale: 0.75,
          fresh,
        });
        fresh = false;
        if (cancelled) return;
        if (buf.byteLength > 8) {
          interval = 33;
          const dv = new DataView(buf);
          const w = dv.getUint32(0, true);
          const h = dv.getUint32(4, true);
          if (w && h && buf.byteLength >= 8 + w * h * 4) {
            const t0 = performance.now();
            r.upload(new Uint8Array(buf, 8, w * h * 4), w, h);
            statsRef.current.upload += performance.now() - t0;
            if (bg.width !== w) bg.width = w;
            if (bg.height !== h) bg.height = h;
            bg.getContext('2d')?.putImageData(new ImageData(new Uint8ClampedArray(buf, 8, w * h * 4), w, h), 0, 0);
            desktopReadyRef.current = true;
            setDesktopState('live');
            renderRef.current(false);
          }
        } else {
          interval = Math.min(250, interval + 36);
        }
      } catch {
        setDesktopState('unavailable');
        cancelled = true;
        return;
      }
      timer = window.setTimeout(tick, interval);
    };
    void tick();
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      desktopReadyRef.current = false;
      setDesktopState('off');
      void invoke('release_lab_backdrop').catch(() => undefined);
    };
  }, [scene]);

  // Desktop source: parameters changed while the desktop is still -> redraw from the texture.
  useEffect(() => {
    if (scene === 'desktop') render(false);
  }, [scene, render]);

  const set = (k: keyof Tuning) => (v: number) => setTuning((t) => ({ ...t, [k]: v }));

  return (
    <div className="space-y-6">
      <StudioPageHeader
        title="Glass Test Lab"
        description="The Dynamic Island's WebGL Liquid Glass engine, drawn with the same renderer and parameters over chosen backgrounds. Clear, Regular and Frosted, dark and light, side by side."
        actions={
          <StudioButton size="sm" onClick={() => setTuning(DEFAULT_TUNING)}>
            Reset
          </StudioButton>
        }
      />

      <StudioSection
        title="Background"
        description={
          scene === 'desktop'
            ? desktopState === 'unavailable'
              ? 'Live desktop capture needs the desktop app (Windows 10 2004 or later).'
              : 'The real desktop behind this window, through the island’s native capture. This window is hidden from screenshots and screen sharing while this source is on.'
            : 'Synthetic background input, uploaded to the same texture path as the desktop capture.'
        }
      >
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <StudioSelect value={scene} onChange={(e) => setScene(e.target.value as Scene)}>
            {SCENES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </StudioSelect>
          <StudioToggle
            checked={moving}
            onChange={setMoving}
            disabled={scene === 'desktop'}
            label="Moving background"
            description="Animates the scene; the glass redraws only while it moves."
          />
        </div>
      </StudioSection>

      <div
        ref={stageRef}
        data-glass-lab-stage
        className="relative w-full overflow-hidden rounded-2xl border border-[var(--border-default)]"
        style={{ height: STAGE_H }}
      >
        <canvas
          ref={bgRef}
          aria-hidden
          className="absolute inset-0"
          style={{ width: stageW, height: STAGE_H }}
        />
        {tiles.map((t) => {
          const p = params.get(t.key);
          return p ? (
            <div
              key={`${t.key}-spill`}
              aria-hidden
              className="pointer-events-none absolute"
              style={{
                left: t.x + t.w * 0.12,
                top: t.y + t.h - 3,
                width: t.w * 0.76,
                height: 18,
                filter: 'blur(3px)',
                ...lensSpillStyle(p),
              }}
            />
          ) : null;
        })}
        <canvas
          ref={glRef}
          aria-hidden
          data-glass-lab-gl={glOk ? 'webgl2' : 'unavailable'}
          className="pointer-events-none absolute inset-0"
          style={{ width: stageW, height: STAGE_H }}
        />
        {tiles.map((t) => (
          <div
            key={`${t.key}-label`}
            className="pointer-events-none absolute flex flex-col items-center justify-center text-center"
            style={{
              left: t.x,
              top: t.y,
              width: t.w,
              height: t.h,
              color: t.light ? '#0b0b0c' : '#ffffff',
              textShadow: lensLabelShadow(t.light),
            }}
          >
            <span className="text-[13px] font-semibold leading-tight">{t.label}</span>
            {t.sub && <span className="mt-1 text-[11px] font-medium opacity-75">{t.sub}</span>}
          </div>
        ))}
        {!glOk && (
          <div className="absolute inset-0 grid place-items-center bg-black/60 text-sm text-white">
            WebGL2 is unavailable: the glass falls back to its CSS look.
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StudioSection title="Optics" description="Shared material settings, applied to every family.">
          <div className="space-y-3.5">
            <StudioSlider label="Transmission" value={tuning.transmission} min={0} max={1} step={0.01} onChange={set('transmission')} valueLabel={`${Math.round(tuning.transmission * 100)}%`} />
            <StudioSlider label="Tint intensity" value={tuning.tint} min={0} max={1} step={0.01} onChange={set('tint')} valueLabel={tuning.tint.toFixed(2)} />
            <StudioSlider label="Blur radius" value={tuning.blur} min={0} max={40} step={1} onChange={set('blur')} valueLabel={`${tuning.blur}`} />
            <StudioSlider label="Refraction strength" value={tuning.refraction} min={0} max={1} step={0.01} onChange={set('refraction')} valueLabel={tuning.refraction.toFixed(2)} />
            <StudioSlider label="Lens thickness" value={tuning.thickness} min={0} max={1} step={0.01} onChange={set('thickness')} valueLabel={tuning.thickness.toFixed(2)} />
          </div>
        </StudioSection>
        <StudioSection title="Light & adaptation" description="Reflections and how the veil follows the backdrop.">
          <div className="space-y-3.5">
            <StudioSlider label="Specular intensity" value={tuning.specular} min={0} max={1} step={0.01} onChange={set('specular')} valueLabel={tuning.specular.toFixed(2)} />
            <StudioSlider label="Edge lighting" value={tuning.edge} min={0} max={1} step={0.01} onChange={set('edge')} valueLabel={tuning.edge.toFixed(2)} />
            <StudioSlider label="Background brightness adaptation" value={tuning.adaptation} min={0} max={2} step={0.05} onChange={set('adaptation')} valueLabel={`${Math.round(tuning.adaptation * 100)}%`} />
            <StudioSlider label="Component size" value={tuning.size} min={0.7} max={1.4} step={0.05} onChange={set('size')} valueLabel={`${Math.round(tuning.size * 100)}%`} />
            <p className="pt-1 text-[11px] text-[var(--text-tertiary)]" data-glass-lab-stats>
              {tiles.length} surfaces, 1 WebGL2 context · draw {stats.drawMs.toFixed(2)} ms · upload{' '}
              {stats.uploadMs.toFixed(2)} ms · {stats.fps.toFixed(0)} frames/s
            </p>
          </div>
        </StudioSection>
      </div>
    </div>
  );
}
