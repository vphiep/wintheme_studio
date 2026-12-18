/**
 * Fixed-size, zero-leak milestone tracer for Dynamic Island hover / expansion interactions.
 *
 * Records discrete `performance.now()` timestamps + `performance.mark()` entries for the
 * 9-stage interaction path (pointer enter -> React state commit -> lazy shell/content load ->
 * HWND bounds IPC -> backdrop envelope IPC -> first presented expanded frame).
 *
 * Keeps at most 16 recent interaction cycles in memory (bounded ring, zero growth during
 * long-idle runs) and exposes `window.__winthemeInteractionTrace` for CDP profiling.
 */

export interface InteractionCycleTrace {
  cycle: number;
  isFirstHover: boolean;
  pointerEnterMs: number;
  hoverStateCommitMs: number | null;
  expandedShellImportStartMs: number | null;
  expandedShellMountMs: number | null;
  expandedContentMountMs: number | null;
  expandedContentTab: string | null;
  boundsIpcStartMs: number | null;
  boundsIpcEndMs: number | null;
  boundsIpcCalls: number;
  hitRegionIpcCalls: number;
  backdropGrowReqMs: number | null;
  backdropGrowRecvMs: number | null;
  backdropGrowBytes: number | null;
  firstExpandedFrameMs: number | null;
  reactCommitsDuringExpand: number;
}

const MAX_CYCLES = 16;

class InteractionTracer {
  private cycles: InteractionCycleTrace[] = [];
  private active: InteractionCycleTrace | null = null;
  private cycleCounter = 0;

  private mark(name: string) {
    try {
      if (typeof performance !== 'undefined' && typeof performance.mark === 'function') {
        performance.mark(name);
      }
    } catch {
      // Ignore in restricted runtimes
    }
  }

  beginPointerEnter(): InteractionCycleTrace {
    const now = performance.now();
    // Deduplicate nested enter events fired within the same active hover cycle (< 80 ms)
    if (this.active && now - this.active.pointerEnterMs < 80) {
      return this.active;
    }
    this.cycleCounter += 1;
    const entry: InteractionCycleTrace = {
      cycle: this.cycleCounter,
      isFirstHover: this.cycleCounter === 1,
      pointerEnterMs: now,
      hoverStateCommitMs: null,
      expandedShellImportStartMs: null,
      expandedShellMountMs: null,
      expandedContentMountMs: null,
      expandedContentTab: null,
      boundsIpcStartMs: null,
      boundsIpcEndMs: null,
      boundsIpcCalls: 0,
      hitRegionIpcCalls: 0,
      backdropGrowReqMs: null,
      backdropGrowRecvMs: null,
      backdropGrowBytes: null,
      firstExpandedFrameMs: null,
      reactCommitsDuringExpand: 0,
    };
    this.active = entry;
    this.cycles.push(entry);
    if (this.cycles.length > MAX_CYCLES) {
      this.cycles.shift();
    }
    this.mark(`island:hover-enter:${entry.cycle}`);
    return entry;
  }

  markHoverStateCommitted() {
    if (!this.active) return;
    if (this.active.hoverStateCommitMs === null) {
      this.active.hoverStateCommitMs = performance.now();
      this.mark(`island:hover-commit:${this.active.cycle}`);
    }
    if (this.active.firstExpandedFrameMs === null) {
      this.active.reactCommitsDuringExpand += 1;
    }
  }

  markExpandedShellImportStart() {
    if (!this.active || this.active.expandedShellImportStartMs !== null) return;
    this.active.expandedShellImportStartMs = performance.now();
    this.mark(`island:shell-import-start:${this.active.cycle}`);
  }

  markExpandedShellMounted() {
    if (!this.active || this.active.expandedShellMountMs !== null) return;
    this.active.expandedShellMountMs = performance.now();
    this.mark(`island:shell-mount:${this.active.cycle}`);
  }

  markExpandedContentMounted(tab: string) {
    if (!this.active || this.active.expandedContentMountMs !== null) return;
    const target = this.active;
    target.expandedContentMountMs = performance.now();
    target.expandedContentTab = tab;
    this.mark(`island:content-mount:${target.cycle}`);
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(() => {
        if (target.firstExpandedFrameMs === null) {
          target.firstExpandedFrameMs = performance.now();
          this.mark(`island:first-expanded-frame:${target.cycle}`);
        }
      });
    }
  }

  markBoundsIpcStart(): () => void {
    const target = this.active;
    if (!target || target.firstExpandedFrameMs !== null) {
      return () => {};
    }
    target.boundsIpcCalls += 1;
    if (target.boundsIpcStartMs === null) {
      target.boundsIpcStartMs = performance.now();
      this.mark(`island:bounds-ipc-start:${target.cycle}`);
    }
    return () => {
      if (target.boundsIpcEndMs === null) {
        target.boundsIpcEndMs = performance.now();
        this.mark(`island:bounds-ipc-end:${target.cycle}`);
      }
    };
  }

  markHitRegionIpc() {
    if (!this.active || this.active.firstExpandedFrameMs !== null) return;
    this.active.hitRegionIpcCalls += 1;
  }

  markBackdropGrowStart(): (bytes: number) => void {
    const target = this.active;
    if (!target || target.backdropGrowReqMs !== null) {
      return () => {};
    }
    target.backdropGrowReqMs = performance.now();
    this.mark(`island:backdrop-grow-req:${target.cycle}`);
    return (bytes: number) => {
      if (target.backdropGrowRecvMs === null) {
        target.backdropGrowRecvMs = performance.now();
        target.backdropGrowBytes = bytes;
        this.mark(`island:backdrop-grow-recv:${target.cycle}`);
      }
    };
  }

  endHover() {
    this.active = null;
  }

  snapshot() {
    return {
      cycles: this.cycles.map((c) => ({ ...c })),
      active: this.active ? { ...this.active } : null,
    };
  }
}

export const interactionTracer = new InteractionTracer();

if (typeof window !== 'undefined') {
  (window as unknown as Record<string, unknown>).__winthemeInteractionTrace = () =>
    interactionTracer.snapshot();
}
