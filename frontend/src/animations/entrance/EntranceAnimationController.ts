import { animate, type AnimationPlaybackControls, type MotionValue } from 'framer-motion';
import type { EntranceAnimationConfig, EntrancePresetId, EntranceStage } from './entrance-presets';
import { ElasticSpringAnimation } from './strategies/ElasticSpringAnimation.ts';
import { GlassUnfoldAnimation } from './strategies/GlassUnfoldAnimation.ts';
import { InkSplashAnimation } from './strategies/InkSplashAnimation.ts';
import { LightSweepAnimation } from './strategies/LightSweepAnimation.ts';
import { LiquidDripAnimation } from './strategies/LiquidDripAnimation.ts';
import { LiquidDropAnimation } from './strategies/LiquidDropAnimation.ts';
import { LiquidWaveAnimation } from './strategies/LiquidWaveAnimation.ts';
import { MinimalFadeAnimation } from './strategies/MinimalFadeAnimation.ts';
import { MorphingBlobAnimation } from './strategies/MorphingBlobAnimation.ts';
import { TopEdgeLiquidRevealAnimation } from './strategies/TopEdgeLiquidRevealAnimation.ts';
import {
  EASE_OUT,
  type Ease,
  type EntranceHandles,
  type EntranceStrategy,
  type StrategyContext,
} from './strategies/types.ts';

export type { ContentChoreographyMode, EntranceHandles, MaterialChoreographyMode } from './strategies/types';

const STRATEGIES: Record<EntrancePresetId, EntranceStrategy> = {
  top_edge_liquid_reveal: TopEdgeLiquidRevealAnimation,
  liquid_drip: LiquidDripAnimation,
  liquid_drop: LiquidDropAnimation,
  liquid_ink: InkSplashAnimation,
  elastic_spring: ElasticSpringAnimation,
  morphing_blob: MorphingBlobAnimation,
  liquid_wave: LiquidWaveAnimation,
  glass_unfold: GlassUnfoldAnimation,
  light_sweep: LightSweepAnimation,
  minimal_fade: MinimalFadeAnimation,
};

export function getEntranceStrategy(preset: EntrancePresetId): EntranceStrategy {
  return STRATEGIES[preset] ?? MinimalFadeAnimation;
}

/**
 * Shared Entrance Animation Controller for the Notch and Dynamic Island.
 * Delegates initial geometry, motion trajectory, contour deformation, material reveal,
 * content choreography, and settling to each preset's dedicated EntranceStrategy.
 */
export class EntranceAnimationController {
  private token = 0;
  private active = new Set<AnimationPlaybackControls>();
  private _stage: EntranceStage = 'COMPLETE';

  private readonly h: EntranceHandles;
  private readonly onStage?: (stage: EntranceStage) => void;

  constructor(handles: EntranceHandles, onStage?: (stage: EntranceStage) => void) {
    this.h = handles;
    this.onStage = onStage;
  }

  get stage(): EntranceStage {
    return this._stage;
  }

  get running(): boolean {
    return this._stage !== 'COMPLETE';
  }

  private setStage(stage: EntranceStage) {
    if (this._stage === stage) return;
    this._stage = stage;
    this.onStage?.(stage);
  }

  private stopAll() {
    for (const c of this.active) c.stop();
    this.active.clear();
  }

  private track(c: AnimationPlaybackControls): Promise<void> {
    this.active.add(c);
    return Promise.resolve(c).then(
      () => {
        this.active.delete(c);
      },
      () => {
        this.active.delete(c);
      }
    );
  }

  private tween(
    mv: MotionValue<number>,
    to: number | number[],
    seconds: number,
    ease: Ease = EASE_OUT,
    extra: { delay?: number; times?: number[] } = {}
  ) {
    return this.track(
      animate(mv, to as number, { duration: Math.max(0.01, seconds), ease, ...extra } as never)
    );
  }

  private spring(
    mv: MotionValue<number>,
    to: number,
    cfg: EntranceAnimationConfig,
    delay = 0,
    override?: { stiffness?: number; damping?: number }
  ) {
    const restDelta = Math.abs(to) <= 2 ? 0.0005 : 0.05;
    if (Math.abs(mv.get() - to) <= restDelta && Math.abs(mv.getVelocity()) < 1e-3) {
      mv.set(to);
      return Promise.resolve();
    }
    return this.track(
      animate(mv, to, {
        type: 'spring',
        stiffness: override?.stiffness ?? cfg.springStiffness,
        damping: override?.damping ?? cfg.springDamping,
        mass: 0.9,
        delay,
        restDelta,
        restSpeed: restDelta * 2,
      })
    );
  }

  /** Synchronously places the surface in the strategy's initial pose before first paint. */
  prime(cfg: EntranceAnimationConfig) {
    this.stopAll();
    this.token++;
    const h = this.h;
    const strategy = getEntranceStrategy(cfg.preset);
    h.setContourMode?.(strategy.contourMode);
    h.setMaterialMode?.(strategy.materialMode);
    h.setContentMode?.(strategy.contentMode);

    // Reset shared baseline channels; strategy.prime overrides its signature pose.
    h.x.set(0);
    h.y.set(0);
    h.sx.set(1);
    h.sy.set(1);
    h.attach?.set(h.targetAttach?.() ?? 1);
    h.bulge?.set(0);
    h.deform?.set(0);
    h.deformPhase?.set(0);
    h.revealMask?.set(-1);
    h.sweep.set(-1);
    h.content.set(cfg.enableContentReveal ? 0 : 1);
    h.material.set(cfg.initialOpacity);

    strategy.prime(h, cfg);
    this.setStage('INITIALIZE');
  }

  /** Snap every channel back to resting target geometry & clean modes. */
  finish() {
    this.stopAll();
    this.token++;
    const h = this.h;
    const { w, h: H, r } = h.target();
    h.setContourMode?.('standard');
    h.setMaterialMode?.('standard');
    h.setContentMode?.('standard');
    h.w.set(w);
    h.h.set(H);
    h.r.set(r);
    h.x.set(0);
    h.y.set(0);
    h.sx.set(1);
    h.sy.set(1);
    h.attach?.set(h.targetAttach?.() ?? 1);
    h.bulge?.set(0);
    h.deform?.set(0);
    h.deformPhase?.set(0);
    h.revealMask?.set(-1);
    h.material.set(1);
    h.content.set(1);
    h.sweep.set(-1);
    this.setStage('COMPLETE');
  }

  /** Abort a running entrance; the surface is never left half-formed. */
  cancel() {
    if (this.running) this.finish();
  }

  restart(cfg: EntranceAnimationConfig) {
    this.prime(cfg);
    return this.play(cfg, { primed: true });
  }

  /** Executes the active strategy timeline. Resolves true if completed, false if superseded. */
  async play(cfg: EntranceAnimationConfig, opts: { primed?: boolean } = {}): Promise<boolean> {
    if (!opts.primed) this.prime(cfg);
    const token = this.token;
    const alive = () => token === this.token;
    const h = this.h;
    const D = cfg.duration / 1000;
    const k = cfg.deformationIntensity;

    if (cfg.delay > 0) {
      await new Promise((res) => setTimeout(res, cfg.delay));
      if (!alive()) return false;
    }

    const strategy = getEntranceStrategy(cfg.preset);
    const ctx: StrategyContext = {
      h,
      D,
      k,
      alive,
      target: () => h.target(),
      setStage: (s) => this.setStage(s),
      drive: (seconds, onFrame, ease = 'linear') =>
        this.track(
          animate(0, 1, {
            duration: Math.max(0.05, seconds),
            ease,
            onUpdate: (v) => {
              if (alive()) onFrame(v);
            },
          })
        ),
      tween: (mv, to, sec, ease, extra) => this.tween(mv, to, sec, ease, extra),
      spring: (mv, to, c, delay, ov) => this.spring(mv, to, c, delay, ov),
      revealContent: (seconds, delay = 0, ease = EASE_OUT) => {
        if (!cfg.enableContentReveal) {
          h.content.set(1);
          return Promise.resolve();
        }
        this.setStage('CONTENT_REVEAL');
        return this.tween(h.content, 1, Math.max(0.12, seconds), ease, { delay });
      },
      settle: (c, delay = 0) => {
        const t = h.target();
        const restAttach = h.targetAttach?.() ?? 1;
        this.setStage('GEOMETRY_SETTLE');
        const tasks: Promise<void>[] = [
          this.spring(h.w, t.w, c, delay),
          this.spring(h.h, t.h, c, delay),
          this.spring(h.r, t.r, c, delay),
          this.spring(h.x, 0, c, delay),
          this.spring(h.y, 0, c, delay),
          this.spring(h.sx, 1, c, delay),
          this.spring(h.sy, 1, c, delay),
        ];
        if (h.attach) tasks.push(this.spring(h.attach, restAttach, c, delay));
        if (h.bulge) tasks.push(this.spring(h.bulge, 0, c, delay));
        if (h.deform) tasks.push(this.spring(h.deform, 0, c, delay));
        return Promise.all(tasks).then(() => undefined);
      },
    };

    const completed = await strategy.play(ctx, cfg);
    if (!completed || !alive()) return false;
    this.finish();
    return true;
  }
}
