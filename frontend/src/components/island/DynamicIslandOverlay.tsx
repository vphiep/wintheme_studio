import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { motion, useAnimationControls } from 'framer-motion';
import { GlobalMotionProvider } from '../../animations/motion-provider';
import { resolveIslandShellSpring } from '../../animations/spring-physics';
import { AmbientColorProvider } from '../../design-system/ambient-color';
import {
  GlassEnvironmentProvider,
  LiquidGlassProvider,
} from '../../design-system/liquid-glass';
import { I18nProvider } from '../../localization';
import { acceptNewestIslandState } from '../../media/playbackTimelineStore';
import { useSharpMedia } from '../../media/sharpArtwork';
import { tauriClient } from '../../services/tauriClient';
import { createPatchReconciler } from '../../stores/patchReconciler';
import type {
  DynamicIslandMode,
  DynamicIslandState,
  LightingStudioConfig,
  LiquidGlassWorkspace,
  MediaSessionInfo,
} from '../../types/liquidGlass';
import type { CurrentAppearanceSnapshot } from '../../types/settings';
import { interactionTracer } from '../dynamic-island/interactionTrace';
import { DEFAULT_LIGHTING_CONFIG, DynamicIsland } from '../dynamic-island/DynamicIsland';
import { getIslandTheme } from '../dynamic-island/islandThemes';
import { resolveOverlayWindowBounds } from '../dynamic-island/windowGeometry';
import { NotchServices } from '../dynamic-island/notch/NotchServices';
import { onTimerCompleted, setTimerCompletionPrefs } from '../dynamic-island/notch/notchStores';
import { normalizeTimerActivity } from '../dynamic-island/activity/islandActivityCoordinator';
import {
  IslandVisibilityController,
  type IslandVisibilityState,
} from '../dynamic-island/visibility/IslandVisibilityController';
import type { EntranceStage } from '../../animations/entrance/entrance-presets';
import type {
  IslandPinnedMediaSettings,
  SmartIslandPosition,
  SmartPlacementEvent,
} from '../../types/liquidGlass';
import { isTauriRuntime } from '../../services/tauriClient';
import {
  ISLAND_UNPARK_EVENT,
  ISLAND_EXIT_CANCEL_EVENT,
  ISLAND_EXIT_EVENT,
  ISLAND_REPLAY_ENTRANCE_EVENT,
  type EntrancePresetId,
} from '../../animations/entrance/entrance-presets';

/** Emitted by the native side when a temporary dismiss ends (`island_window.rs`). */
const ISLAND_TEMP_RESTORE_EVENT = 'island:temp-restore';
/** Smart Island placement changes (`services/smart_island/runtime.rs`). */
const SMART_PLACEMENT_EVENT = 'island:smart-placement';
/** Animated fullscreen suppression events (`island_window.rs`). */
const ISLAND_FULLSCREEN_HIDE_EVENT = 'island:fullscreen-hide';
const ISLAND_FULLSCREEN_SHOW_EVENT = 'island:fullscreen-show';

export function DynamicIslandOverlay() {
  const [islandState, setIslandState] = useState<DynamicIslandState | null>(null);
  const [lighting, setLighting] = useState<LightingStudioConfig>(DEFAULT_LIGHTING_CONFIG);
  const [darkMode, setDarkMode] = useState(true);
  const [accentHex, setAccentHex] = useState('#38BDF8');
  const [silhouetteOverride, setSilhouetteOverride] = useState<'notch' | 'dynamic_island' | null>(null);
  // Everything on screen reads this copy: same state, with the cover at full resolution.
  const sharpMedia = useSharpMedia(islandState?.media, islandState?.config.hires_artwork_enabled !== false);
  const shownState = useMemo(
    () => (islandState && sharpMedia ? { ...islandState, media: sharpMedia } : islandState),
    [islandState, sharpMedia]
  );
  const derivedInitialSilhouette: 'notch' | 'dynamic_island' =
    islandState?.config.appearance_mode === 'notch'
      ? 'notch'
      : islandState?.config.appearance_mode === 'dynamic_island'
      ? 'dynamic_island'
      : islandState &&
        islandState.mode === 'compact' &&
        !islandState.media.has_session &&
        !islandState.media.is_playing
      ? 'notch'
      : 'dynamic_island';
  const silhouette = silhouetteOverride ?? derivedInitialSilhouette;
  const [quickSettingsNonce, setQuickSettingsNonce] = useState(0);
  const [entranceReplay, setEntranceReplay] = useState<{
    nonce: number;
    preset?: EntrancePresetId | null;
    surface?: 'notch' | 'dynamic_island' | null;
    reveal?: boolean;
    force?: boolean;
  }>({ nonce: 0 });
  // Exit requested by the backend before it closes this window; `generation` identifies the request.
  // Temporary-dismiss exits reuse the same channel (generation -1, tracked in dismissExitNonces).
  const [exitRequest, setExitRequest] = useState<{
    nonce: number;
    generation: number;
    preset?: EntrancePresetId | null;
    force?: boolean;
  } | null>(null);
  const dismissExitNoncesRef = useRef<Set<number>>(new Set());
  const fullscreenExitGenRef = useRef<Map<number, number>>(new Map());

  // ---- Smart Island placement: position comes from the native engine, Motion animates it -----
  const [smartPosition, setSmartPosition] = useState<SmartIslandPosition>('default');
  const smartMotion = useAnimationControls();
  const smartHiddenRef = useRef(false);
  const [smartAutoHidden, setSmartAutoHidden] = useState(false);
  const [smartReason, setSmartReason] = useState<string>('');
  /** A placement event arrived: the initial status query (possibly older) must not override it. */
  const smartEventSeenRef = useRef(false);
  const reducedMotionRef = useRef(false);
  const handleSmartFootprint = useCallback(
    (width: number, height: number, compactWidth: number, notch: boolean, interacting: boolean) => {
      void tauriClient.reportIslandFootprint(width, height, compactWidth, notch, interacting);
    },
    []
  );

  // ---- Visibility dimension: ONE controller for the whole overlay ------------------------------
  const islandStateRef = useRef<DynamicIslandState | null>(null);
  islandStateRef.current = islandState;
  const restorePreset = (): EntrancePresetId | null => {
    const p = islandStateRef.current?.config.temporary_dismiss?.restore_preset ?? '';
    return p ? (p as EntrancePresetId) : null;
  };
  const [visibilityState, setVisibilityState] = useState<IslandVisibilityState>('VISIBLE');
  const visibilityRef = useRef<IslandVisibilityController | null>(null);
  if (!visibilityRef.current) {
    visibilityRef.current = new IslandVisibilityController({
      playExit: () =>
        setExitRequest((prev) => {
          const nonce = (prev?.nonce ?? 0) + 1;
          dismissExitNoncesRef.current.add(nonce);
          return { nonce, generation: -1, preset: restorePreset(), force: true };
        }),
      hideWindow: async (ms) => {
        if (!isTauriRuntime()) return false; // browser preview: the controller keeps the deadline
        const generation = await tauriClient.islandHideTemporarily(ms);
        return generation > 0;
      },
      requestNativeRestore: () => tauriClient.islandRestoreTemporary(),
      playRestore: () => {
        setExitRequest(null);
        setEntranceReplay((prev) => ({
          nonce: prev.nonce + 1,
          preset: restorePreset(),
          surface: null,
          reveal: true,
          force: true,
        }));
      },
    });
  }
  const visibility = visibilityRef.current;
  useEffect(() => visibility.subscribe(setVisibilityState), [visibility]);

  // Background activity that must not wait out the dismiss: a finished timer restores early.
  useEffect(
    () =>
      onTimerCompleted(() => {
        if (visibility.isAway) visibility.restore('activity');
      }),
    [visibility]
  );

  const timerPrefs = normalizeTimerActivity(islandState?.config.timer_activity);
  useEffect(() => {
    setTimerCompletionPrefs({
      chime: timerPrefs.completion_chime,
      notification: timerPrefs.completion_notification,
    });
  }, [timerPrefs.completion_chime, timerPrefs.completion_notification]);

  const handleEntranceStage = useCallback(
    (stage: EntranceStage) => {
      if (stage === 'COMPLETE') visibility.restoreFinished();
    },
    [visibility]
  );
  const handleTemporaryDismiss = useCallback(() => {
    const ms = islandStateRef.current?.config.temporary_dismiss?.duration_ms ?? 15_000;
    visibility.dismiss(ms);
  }, [visibility]);
  const handleHoverChange = useCallback((h: boolean) => visibility.setHovered(h), [visibility]);
  const commitIslandState = useCallback((next: DynamicIslandState) => {
    setIslandState((prev) => acceptNewestIslandState(prev, next));
  }, []);

  const handleUpdatePinnedMedia = useCallback(
    (next: IslandPinnedMediaSettings) => {
      const cfg = islandStateRef.current?.config;
      if (!cfg) return;
      void tauriClient.updateIslandConfig({ ...cfg, pinned_media: next }).then(commitIslandState);
    },
    [commitIslandState]
  );

  const handleChangeQuickActiveColor = useCallback(
    (color: string) => {
      const cfg = islandStateRef.current?.config;
      if (!cfg) return;
      void tauriClient
        .updateIslandConfig({ ...cfg, quick_active_color: color })
        .then(commitIslandState);
    },
    [commitIslandState]
  );
  const exitGenerationRef = useRef<Map<number, number>>(new Map());
  const committedBoundsRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const targetBoundsRef = useRef<{ w: number; h: number }>({ w: 0, h: 0 });
  const shrinkBoundsTimerRef = useRef<number | null>(null);
  const boundsDrainPromiseRef = useRef<Promise<void> | null>(null);
  const pendingBoundsCommitRef = useRef<{ w: number; h: number } | null>(null);
  const lastPopoverRef = useRef<boolean | null>(null);
  const revealedRef = useRef(false);

  // Single-slot latest-wins serialized bounds IPC: guarantees at most ONE `setIslandLayoutBounds`
  // request is in flight at a time so an older delayed shrink can never overtake a newer expand,
  // and awaiting `enqueueBoundsCommit` always waits until the latest queued bounds have landed.
  const enqueueBoundsCommit = useCallback((w: number, h: number): Promise<void> => {
    if (w <= 0 || h <= 0) return boundsDrainPromiseRef.current ?? Promise.resolve();
    if (
      committedBoundsRef.current.w === w &&
      committedBoundsRef.current.h === h &&
      !boundsDrainPromiseRef.current
    ) {
      return Promise.resolve();
    }
    pendingBoundsCommitRef.current = { w, h };
    if (boundsDrainPromiseRef.current) {
      return boundsDrainPromiseRef.current;
    }
    const drain = (async () => {
      try {
        while (pendingBoundsCommitRef.current) {
          const next = pendingBoundsCommitRef.current;
          pendingBoundsCommitRef.current = null;
          if (
            committedBoundsRef.current.w === next.w &&
            committedBoundsRef.current.h === next.h
          ) {
            continue;
          }
          committedBoundsRef.current = { w: next.w, h: next.h };
          const done = interactionTracer.markBoundsIpcStart();
          try {
            await tauriClient.setIslandLayoutBounds(next.w, next.h);
          } catch {
            // Best-effort native sync; next bounds update will reconcile.
          } finally {
            done();
          }
        }
      } finally {
        boundsDrainPromiseRef.current = null;
      }
    })();
    boundsDrainPromiseRef.current = drain;
    return drain;
  }, []);

  const resyncBoundsBeforeReveal = useCallback(async () => {
    if (shrinkBoundsTimerRef.current !== null) {
      window.clearTimeout(shrinkBoundsTimerRef.current);
      shrinkBoundsTimerRef.current = null;
    }
    // Reset horizontal high-water mark ONLY while the overlay is hidden prior to reveal.
    committedBoundsRef.current = { w: 0, h: 0 };
    const rawTarget = targetBoundsRef.current;
    if (rawTarget.w > 0 && rawTarget.h > 0) {
      const resolved = resolveOverlayWindowBounds(rawTarget, { w: 0, h: 0 });
      await enqueueBoundsCommit(resolved.w, resolved.h);
    }
  }, [enqueueBoundsCommit]);

  // Reveal the overlay window only after React has mounted, layout bounds are synced to Rust,
  // and DynamicIslandGlass has synchronously primed its entrance pose (zero unprimed flash).
  useEffect(() => {
    if (!islandState || revealedRef.current) return;
    revealedRef.current = true;
    let cancelled = false;
    void resyncBoundsBeforeReveal().finally(() => {
      if (cancelled) return;
      window.requestAnimationFrame(() => {
        if (!cancelled) {
          void tauriClient.revealIslandWindow();
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [islandState, resyncBoundsBeforeReveal]);

  // Unparked / returned from fullscreen / restored from dismiss: ensure the native HWND matches
  // React's target layout bounds BEFORE becoming visible so wide pills never clip on reveal.
  useEffect(() => {
    if (!entranceReplay.reveal) return;
    let cancelled = false;
    void resyncBoundsBeforeReveal().finally(() => {
      if (cancelled) return;
      window.requestAnimationFrame(() => {
        if (!cancelled) {
          void tauriClient.revealIslandWindow();
        }
      });
    });
    return () => {
      cancelled = true;
    };
  }, [entranceReplay.nonce, entranceReplay.reveal, resyncBoundsBeforeReveal]);

  useEffect(() => {
    return () => {
      if (shrinkBoundsTimerRef.current !== null) {
        window.clearTimeout(shrinkBoundsTimerRef.current);
      }
    };
  }, []);

  const handleLayoutBoundsChange = useCallback(
    (width: number, height: number) => {
      const rw = Math.round(width);
      const rh = Math.round(height);
      if (targetBoundsRef.current.w === rw && targetBoundsRef.current.h === rh) return;
      targetBoundsRef.current = { w: rw, h: rh };

      const cur = committedBoundsRef.current;
      // Enforce horizontal stability across visible states: HWND width never shrinks while
      // visible (eliminating the Win32 SetWindowPos horizontal shift vs out-of-process WebView2
      // DirectComposition lag); only height grows immediately and shrinks after spring settle.
      const desired = resolveOverlayWindowBounds({ w: rw, h: rh }, cur);
      if (desired.w <= 0 || desired.h <= 0) return;

      if (cur.w === 0 && cur.h === 0) {
        void enqueueBoundsCommit(desired.w, desired.h);
        return;
      }

      const growsW = desired.w > cur.w;
      const growsH = desired.h > cur.h;
      const shrinksH = desired.h < cur.h;

      if (growsW || growsH) {
        if (shrinkBoundsTimerRef.current !== null) {
          window.clearTimeout(shrinkBoundsTimerRef.current);
          shrinkBoundsTimerRef.current = null;
        }
        void enqueueBoundsCommit(Math.max(desired.w, cur.w), Math.max(desired.h, cur.h));
      }

      // Delay shrinking OS window height until the calibrated shell spring finishes settling
      // (~420 ms), trimming only transparent pixels below the top-aligned pill (Δx = 0, Δy = 0).
      if (shrinksH) {
        if (shrinkBoundsTimerRef.current !== null) {
          window.clearTimeout(shrinkBoundsTimerRef.current);
        }
        shrinkBoundsTimerRef.current = window.setTimeout(() => {
          shrinkBoundsTimerRef.current = null;
          const settled = resolveOverlayWindowBounds(
            targetBoundsRef.current,
            committedBoundsRef.current
          );
          if (settled.w > 0 && settled.h > 0) {
            void enqueueBoundsCommit(settled.w, settled.h);
          }
        }, 420);
      } else if (shrinkBoundsTimerRef.current !== null) {
        // Target returned to current committed height (e.g. re-hover mid-collapse): drop stale shrink timer.
        window.clearTimeout(shrinkBoundsTimerRef.current);
        shrinkBoundsTimerRef.current = null;
      }
    },
    [enqueueBoundsCommit]
  );

  // Lighting patches sent from this window whose responses have not arrived yet; they stay
  // applied on top of backend echoes so sliders never jump back mid-drag.
  const pendingLightingRef = useRef(createPatchReconciler<LightingStudioConfig>());

  const commitLightingPatch = useCallback((patch: Partial<LightingStudioConfig>) => {
    setLighting((prev) => ({ ...prev, ...patch }));
    const pending = pendingLightingRef.current;
    const id = pending.begin(patch);
    void tauriClient
      .updateLightingConfig(patch)
      .then((ws) => {
        pending.end(id);
        setLighting(pending.overlay(ws.lighting));
      })
      .catch(() => {
        pending.end(id);
        // Fall back to whatever the backend actually holds.
        void tauriClient
          .getLiquidGlassWorkspace()
          .then((ws) => setLighting(pending.overlay(ws.lighting)))
          .catch(() => undefined);
      });
  }, []);

  const handleQuickPopoverOpenChange = useCallback((open: boolean) => {
    if (lastPopoverRef.current === open) return;
    lastPopoverRef.current = open;
    void tauriClient.setIslandQuickPopoverOpen(open);
  }, []);

  const handleExitComplete = useCallback((nonce: number) => {
    if (dismissExitNoncesRef.current.delete(nonce)) {
      setExitRequest(null);
      visibilityRef.current?.exitFinished();
      return;
    }
    const fsGen = fullscreenExitGenRef.current.get(nonce);
    fullscreenExitGenRef.current.delete(nonce);
    if (fsGen !== undefined) {
      void tauriClient.finishFullscreenHide(fsGen);
      return;
    }
    const generation = exitGenerationRef.current.get(nonce);
    exitGenerationRef.current.delete(nonce);
    if (generation !== undefined) void tauriClient.finishIslandExit(generation);
  }, []);

  useEffect(() => {
    const isTextEditable = (el: EventTarget | null): el is HTMLInputElement | HTMLTextAreaElement => {
      if (!(el instanceof HTMLElement)) return false;
      if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
      if (el instanceof HTMLInputElement) {
        const type = el.type.toLowerCase();
        return (
          !el.readOnly &&
          !el.disabled &&
          !['range', 'checkbox', 'radio', 'button', 'submit', 'reset', 'file', 'color'].includes(type)
        );
      }
      return false;
    };

    let blurTimer: number | null = null;
    let inputFocused = false;
    const setFocusMode = (active: boolean) => {
      if (blurTimer !== null) {
        window.clearTimeout(blurTimer);
        blurTimer = null;
      }
      if (inputFocused === active) return;
      inputFocused = active;
      void tauriClient.setIslandInputFocus(active);
    };

    const onPointerDown = (ev: PointerEvent) => {
      if (isTextEditable(ev.target)) {
        const el = ev.target;
        setFocusMode(true);
        window.requestAnimationFrame(() => el.focus());
      }
    };
    const onFocusIn = (ev: FocusEvent) => {
      if (isTextEditable(ev.target)) {
        setFocusMode(true);
      }
    };
    const onFocusOut = () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      blurTimer = window.setTimeout(() => {
        if (!isTextEditable(document.activeElement)) {
          setFocusMode(false);
        }
      }, 80);
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    return () => {
      if (blurTimer !== null) window.clearTimeout(blurTimer);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      if (inputFocused) void tauriClient.setIslandInputFocus(false);
    };
  }, []);

  useEffect(() => {
    const clearCss =
      'background: transparent !important; background-color: transparent !important; border: none !important; box-shadow: none !important;';
    document.documentElement.className = 'bg-transparent';
    document.documentElement.style.cssText = clearCss;
    document.body.className = 'bg-transparent overflow-hidden m-0 p-0';
    document.body.style.cssText = `${clearCss} overflow: hidden; margin: 0; padding: 0;`;
    const rootEl = document.getElementById('root');
    if (rootEl) rootEl.style.cssText = clearCss;

    void tauriClient.getIslandState().then(commitIslandState);
    void tauriClient
      .getLiquidGlassWorkspace()
      .then((ws) => setLighting(pendingLightingRef.current.overlay(ws.lighting)));
    void tauriClient.getCurrentAppearance().then((a) => {
      setDarkMode(a.app_mode === 'dark');
      if (a.accent_color) setAccentHex(a.accent_color);
    });
    void tauriClient.takePendingTrayQuickSettings().then((pending) => {
      if (pending) setQuickSettingsNonce((n) => n + 1);
    });

    let unlistenState: (() => void) | undefined;
    let unlistenWorkspace: (() => void) | undefined;
    let unlistenAppearance: (() => void) | undefined;
    let unlistenTrayQuick: (() => void) | undefined;
    let unlistenEntrance: (() => void) | undefined;
    let unlistenExit: (() => void) | undefined;
    let unlistenExitCancel: (() => void) | undefined;
    let unlistenUnpark: (() => void) | undefined;
    let unlistenTempRestore: (() => void) | undefined;
    let unlistenFullscreenHide: (() => void) | undefined;
    let unlistenFullscreenShow: (() => void) | undefined;

    let unlistenSmart: (() => void) | undefined;
    void tauriClient.getSmartIslandStatus().then((status) => {
      if (status && !smartEventSeenRef.current) {
        setSmartPosition(status.position);
        setSmartReason(status.reason);
        smartHiddenRef.current = status.visibility === 'auto_hidden';
        setSmartAutoHidden(smartHiddenRef.current);
      }
    });
    void listen<SmartPlacementEvent>(SMART_PLACEMENT_EVENT, (event) => {
      const next = event.payload;
      if (!next) return;
      smartEventSeenRef.current = true;
      const wasHidden = smartHiddenRef.current;
      smartHiddenRef.current = next.visibility === 'auto_hidden';
      setSmartAutoHidden(smartHiddenRef.current);
      setSmartPosition(next.position);
      setSmartReason(next.reason);
      if (reducedMotionRef.current || next.visibility !== 'visible') return;
      if (wasHidden) {
        // Reveal transition is owned by ISLAND_FULLSCREEN_SHOW_EVENT (plays configured entrance).
        smartMotion.set({ opacity: 1, y: 0, scale: 1 });
      } else if (next.animate) {
        // The OS window glides ~320 ms; the glass body breathes with it.
        void smartMotion.start({
          scale: [1, 0.965, 1],
          y: [0, -1.5, 0],
          transition: { duration: 0.34, ease: [0.22, 1, 0.36, 1] },
        });
      }
    }).then((fn) => {
      unlistenSmart = fn;
    });

    void listen<{ generation: number }>(ISLAND_FULLSCREEN_HIDE_EVENT, (event) => {
      const generation = event.payload?.generation ?? 0;
      smartMotion.stop();
      smartMotion.set({ opacity: 1, y: 0, scale: 1 });
      setExitRequest((prev) => {
        const nonce = (prev?.nonce ?? 0) + 1;
        fullscreenExitGenRef.current.set(nonce, generation);
        return { nonce, generation, preset: null };
      });
    }).then((fn) => {
      unlistenFullscreenHide = fn;
    });

    void listen(ISLAND_FULLSCREEN_SHOW_EVENT, () => {
      fullscreenExitGenRef.current.clear();
      committedBoundsRef.current = { w: 0, h: 0 };
      setExitRequest(null);
      smartMotion.stop();
      smartMotion.set({ opacity: 1, y: 0, scale: 1 });
      setEntranceReplay((prev) => ({
        nonce: prev.nonce + 1,
        preset: null,
        surface: null,
        reveal: true,
      }));
    }).then((fn) => {
      unlistenFullscreenShow = fn;
    });

    // The native deadline (or the island hotkey) ended a temporary dismiss.
    void listen<{ reason?: string }>(ISLAND_TEMP_RESTORE_EVENT, (event) => {
      committedBoundsRef.current = { w: 0, h: 0 };
      setExitRequest(null);
      const reason = event.payload?.reason === 'manual' ? 'manual' : 'timeout';
      const restored = visibilityRef.current?.restore(reason, { fromNative: true });
      // If the native side hid & restored directly (e.g. external IPC / rapid race while
      // visibility was already VISIBLE), still run the primed reveal handshake immediately so
      // the window never waits 900ms for Rust's reveal fallback timer.
      if (!restored) {
        setEntranceReplay((prev) => ({
          nonce: prev.nonce + 1,
          preset: restorePreset(),
          surface: null,
          reveal: true,
          force: true,
        }));
      }
    }).then((fn) => {
      unlistenTempRestore = fn;
    });

    // The backend kept this window hidden + asleep after the exit and now shows it again.
    void listen(ISLAND_UNPARK_EVENT, () => {
      exitGenerationRef.current.clear();
      dismissExitNoncesRef.current.clear();
      committedBoundsRef.current = { w: 0, h: 0 };
      setExitRequest(null);
      visibilityRef.current?.reset();
      setEntranceReplay((prev) => ({ nonce: prev.nonce + 1, preset: null, surface: null, reveal: true }));
    }).then((fn) => {
      unlistenUnpark = fn;
    });

    // Hiding: play the entrance backwards, then tell the backend it may close the window.
    void listen<{ generation: number }>(ISLAND_EXIT_EVENT, (event) => {
      const generation = event.payload?.generation ?? 0;
      dismissExitNoncesRef.current.clear();
      visibilityRef.current?.reset(); // the app closes the island: any temporary dismiss is over
      setExitRequest((prev) => {
        const nonce = (prev?.nonce ?? 0) + 1;
        exitGenerationRef.current.set(nonce, generation);
        return { nonce, generation };
      });
    }).then((fn) => {
      unlistenExit = fn;
    });
    // Re-enabled while the exit was running: the window stays, so bring the island back in.
    void listen(ISLAND_EXIT_CANCEL_EVENT, () => {
      exitGenerationRef.current.clear();
      committedBoundsRef.current = { w: 0, h: 0 };
      setExitRequest(null);
      setEntranceReplay((prev) => ({ nonce: prev.nonce + 1, preset: null, surface: null, reveal: true }));
    }).then((fn) => {
      unlistenExitCancel = fn;
    });

    // Settings "Preview" replays the entrance on this real overlay surface (no restart needed).
    void listen<{ preset?: EntrancePresetId | null; surface?: 'notch' | 'dynamic_island' | null }>(
      ISLAND_REPLAY_ENTRANCE_EVENT,
      (event) => {
        setEntranceReplay((prev) => ({
          nonce: prev.nonce + 1,
          preset: event.payload?.preset ?? null,
          surface: event.payload?.surface ?? null,
        }));
      }
    ).then((fn) => {
      unlistenEntrance = fn;
    });

    void listen<DynamicIslandState>('island:state-changed', (event) => {
      commitIslandState(event.payload);
    }).then((fn) => {
      unlistenState = fn;
    });

    void listen<LiquidGlassWorkspace>('workspace:changed', (event) => {
      if (event.payload?.lighting) {
        setLighting(pendingLightingRef.current.overlay(event.payload.lighting));
      }
    }).then((fn) => {
      unlistenWorkspace = fn;
    });

    void listen<CurrentAppearanceSnapshot>('appearance:changed', (event) => {
      if (event.payload) {
        setDarkMode(event.payload.app_mode === 'dark');
        if (event.payload.accent_color) setAccentHex(event.payload.accent_color);
      }
    }).then((fn) => {
      unlistenAppearance = fn;
    });

    void listen('tray:open-quick-settings', () => {
      void tauriClient.takePendingTrayQuickSettings();
      setQuickSettingsNonce((n) => n + 1);
    }).then((fn) => {
      unlistenTrayQuick = fn;
    });

    return () => {
      unlistenState?.();
      unlistenWorkspace?.();
      unlistenAppearance?.();
      unlistenTrayQuick?.();
      unlistenEntrance?.();
      unlistenExit?.();
      unlistenExitCancel?.();
      unlistenUnpark?.();
      unlistenTempRestore?.();
      unlistenFullscreenHide?.();
      unlistenFullscreenShow?.();
      unlistenSmart?.();
    };
  }, [smartMotion]);

  if (islandState) reducedMotionRef.current = islandState.telemetry.reduced_motion;

  if (!islandState) return null;

  return (
    <I18nProvider>
      <NotchServices />
      <GlobalMotionProvider osReducedMotion={islandState.telemetry.reduced_motion}>
      <LiquidGlassProvider>
        <AmbientColorProvider>
          <GlassEnvironmentProvider
            value={{
              appearance: (() => {
                const profile = getIslandTheme(islandState.config.theme_id);
                if (profile.polarity !== 'auto') return profile.polarity;
                return islandState.config.material === 'light' ? 'light' : 'dark';
              })(),
              dominantColor: lighting.primary_color,
              accentColor: accentHex,
            }}
          >
          <motion.div
            initial={false}
            animate={{
              paddingTop:
                silhouette === 'notch'
                  ? 0
                  : Math.max(8, islandState.config.top_offset_px ?? 16),
            }}
            transition={
              islandState.telemetry.reduced_motion
                ? { duration: 0.08, ease: 'linear' }
                : resolveIslandShellSpring('balanced', islandState.config.animation_speed ?? 1, 1)
            }
            className={`pointer-events-none flex h-screen w-screen items-start ${
              smartPosition === 'default' && islandState.config.anchor === 'left'
                ? 'justify-start'
                : smartPosition === 'default' && islandState.config.anchor === 'right'
                ? 'justify-end'
                : 'justify-center'
            } bg-transparent px-[24px] pb-[26px]`}
          >
            <motion.div className="pointer-events-none" animate={smartMotion} initial={false}>
              <DynamicIsland
                state={shownState ?? islandState}
                lighting={lighting}
                accentHex={accentHex}
                darkMode={darkMode}
                openQuickSettingsNonce={quickSettingsNonce}
                entranceReplay={entranceReplay}
                exitRequest={exitRequest}
                onExitComplete={handleExitComplete}
                onEntranceStage={handleEntranceStage}
                visibilityState={visibilityState}
                onTemporaryDismiss={handleTemporaryDismiss}
                onHoverChange={handleHoverChange}
                onUpdatePinnedMedia={handleUpdatePinnedMedia}
                onChangeQuickActiveColor={handleChangeQuickActiveColor}
                smartCompact={smartPosition === 'compact'}
                smartPosition={smartPosition}
                onSmartRecenter={
                  smartPosition === 'left' ||
                  smartPosition === 'right' ||
                  (smartPosition === 'compact' &&
                    (smartReason === 'collision' || smartReason === 'no_safe_position'))
                    ? () => void tauriClient.recenterSmartIsland()
                    : undefined
                }
                smartAutoHidden={smartAutoHidden}
                onSmartFootprintChange={handleSmartFootprint}
                tone="adaptive"
                isDesktopOverlay
                dismissOnOutsideClick
                onSilhouetteChange={setSilhouetteOverride}
                onDismissNotification={(notificationId, collapseAfter) =>
                  void tauriClient
                    .dismissIslandNotification(notificationId, collapseAfter)
                    .then(commitIslandState)
                }
                onModeChange={(mode: DynamicIslandMode) =>
                  void tauriClient.setIslandMode(mode).then(commitIslandState)
                }
                onUpdateMedia={(media: MediaSessionInfo) =>
                  void tauriClient.updateIslandMedia(media).then(commitIslandState)
                }
                onMediaAction={(action) =>
                  void tauriClient.controlMediaSession(action).then(commitIslandState)
                }
                onSeekMedia={(pos) =>
                  tauriClient
                    .seekMediaSession(pos)
                    .then((next) => {
                      commitIslandState(next);
                      return true;
                    })
                    .catch(() => false)
                }
                onSelectSession={(sessionId) =>
                  void tauriClient.selectMediaSession(sessionId).then(commitIslandState)
                }
                onQuickPopoverOpenChange={handleQuickPopoverOpenChange}
                onLayoutBoundsChange={handleLayoutBoundsChange}
                onChangeLighting={commitLightingPatch}
                onToggleAudioReactivity={(enabled) =>
                  commitLightingPatch({ audio_reactivity_enabled: enabled })
                }
                onSetVolume={(percent) =>
                  void tauriClient.setSystemVolume(percent).then((telemetry) =>
                    setIslandState((prev) => (prev ? { ...prev, telemetry } : prev))
                  )
                }
                onToggleMute={(muted) =>
                  void tauriClient.setSystemMute(muted).then((telemetry) =>
                    setIslandState((prev) => (prev ? { ...prev, telemetry } : prev))
                  )
                }
                onSetBrightness={(percent) =>
                  void tauriClient.setSystemBrightness(percent).then((telemetry) =>
                    setIslandState((prev) => (prev ? { ...prev, telemetry } : prev))
                  )
                }
            onToggleThemeMode={() => {
              void tauriClient.getCurrentAppearance().then((cur) => {
                const nextMode = cur.app_mode === 'dark' ? 'light' : 'dark';
                setDarkMode(nextMode === 'dark');
                return tauriClient.setThemeMode({ app_mode: nextMode, system_mode: nextMode });
              });
            }}
              />
            </motion.div>
          </motion.div>
        </GlassEnvironmentProvider>
        </AmbientColorProvider>
      </LiquidGlassProvider>
    </GlobalMotionProvider>
    </I18nProvider>
  );
}
