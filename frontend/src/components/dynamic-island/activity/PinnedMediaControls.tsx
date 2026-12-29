import { Maximize2, Pin, PinOff, RefreshCw } from 'lucide-react';
import { tauriClient } from '../../../services/tauriClient';
import { AnimatePresence, motion, type MotionStyle } from 'framer-motion';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useMotionEngine } from '../../../animations/motion-provider';
import { useForegroundTransition, useGlassSurface } from '../../../design-system/liquid-glass';
import { useI18n } from '../../../localization';
import type { IslandPinnedMediaSettings, IslandThemeId, MediaSessionInfo } from '../../../types/liquidGlass';
import { useIslandAppearanceContext } from '../islandAppearanceContext';
import { resolveAccessoryThemeOverrides } from '../islandThemes';
import {
  MEDIA_PROVIDER_LABEL,
  createMediaPin,
  detectMediaProvider,
  isPinnedSession,
  type MediaProvider,
} from './islandActivityCoordinator';
import { useIslandPinOpen } from './islandPinOpenContext';

export type PinScope = 'activity' | 'always';

/** Applies a pin action to the pinned-media settings (pure). */
export function applyPinAction(
  settings: IslandPinnedMediaSettings,
  media: MediaSessionInfo,
  action: PinScope | 'unpin'
): IslandPinnedMediaSettings {
  if (action === 'unpin') return { ...settings, pin: null, always_visible: false };
  return {
    ...settings,
    pin_activity_enabled: true,
    always_visible: action === 'always',
    pin: createMediaPin(media),
  };
}

interface PinMediaButtonProps {
  media: MediaSessionInfo;
  settings: IslandPinnedMediaSettings;
  onChange: (next: IslandPinnedMediaSettings) => void;
  onActivity?: () => void;
  className?: string;
  /** Where the scope menu opens; 'down' for controls at the top of a clipped surface. */
  placement?: 'up' | 'down';
  themeId?: IslandThemeId;
  tone?: 'dark' | 'light' | 'adaptive';
  isDesktopOverlay?: boolean;
}

/** Pin / Unpin control for the expanded player with the two pin scopes. */
export function PinMediaButton({
  media,
  settings,
  onChange,
  onActivity,
  className = '',
  placement = 'up',
  themeId,
  tone,
  isDesktopOverlay,
}: PinMediaButtonProps) {
  const { t } = useI18n();
  const { reducedMotion } = useMotionEngine();
  const appearanceCtx = useIslandAppearanceContext();
  const resolvedOverlay =
    isDesktopOverlay ??
    (typeof window !== 'undefined' &&
      new URLSearchParams(window.location.search).get('window') === 'dynamic-island');
  const effectiveThemeId = themeId ?? appearanceCtx?.themeId;
  const effectiveTone = tone ?? appearanceCtx?.tone;
  const themeOverride = resolveAccessoryThemeOverrides(effectiveThemeId, {
    tone: effectiveTone,
    accentHex: appearanceCtx?.accentHex,
  });
  const ctrl = themeOverride.controlTokens;
  const menuGlass = useGlassSurface({
    role: 'context-menu',
    appearance:
      themeOverride.toneOverride ??
      (effectiveTone && effectiveTone !== 'adaptive' ? effectiveTone : undefined),
    borderRadius: 12,
    isDesktopOverlay: resolvedOverlay,
  });
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // The menu is portalled to <body>: inside the island it was clipped by the glass shell
  // (overflow hidden + transforms), which hid the last items.
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  useForegroundTransition(
    menuRef,
    menuGlass.foregroundCssVars,
    undefined,
    reducedMotion,
    Boolean(open && anchor)
  );
  useLayoutEffect(() => {
    if (!open) return;
    const update = () => setAnchor(rootRef.current?.getBoundingClientRect() ?? null);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);
  const pinOpen = useIslandPinOpen();
  const pinnedHere = settings.pin_activity_enabled && isPinnedSession(media, settings.pin);
  // "Player & HUD bar": the expanded player itself stays open (island-level pin).
  const playerPinned = Boolean(pinOpen?.pinned);
  const scope: PinScope | 'player' | null = playerPinned
    ? 'player'
    : pinnedHere
    ? settings.always_visible
      ? 'always'
      : 'activity'
    : null;
  const anyPin = pinnedHere || playerPinned;

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node;
      if (!rootRef.current?.contains(target) && !menuRef.current?.contains(target)) setOpen(false);
    };
    window.addEventListener('pointerdown', onDown, true);
    return () => window.removeEventListener('pointerdown', onDown, true);
  }, [open]);

  if (!media.has_session) return null;

  const choose = (action: PinScope | 'player' | 'unpin') => {
    onActivity?.();
    setOpen(false);
    if (action === 'player') {
      // Keep the player open on screen, and keep it on this app's session.
      if (!pinnedHere) onChange(applyPinAction(settings, media, 'activity'));
      pinOpen?.setPinned(true);
      return;
    }
    pinOpen?.setPinned(false);
    onChange(applyPinAction(settings, media, action));
  };

  const openFullscreen = () => {
    onActivity?.();
    setOpen(false);
    void tauriClient.setMediaFullscreen(true);
  };

  const item = (action: PinScope | 'player' | 'unpin', label: string, active: boolean, hint?: string, detail?: string) => (
    <button
      type="button"
      key={action}
      onClick={(e) => {
        e.stopPropagation();
        choose(action);
      }}
      onPointerDown={(e) => e.stopPropagation()}
      data-pin-scope={action}
      title={detail}
      className={`flex w-full items-start justify-between gap-3 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-fg-primary hover:bg-glass-hover ${
        active ? 'bg-glass-active' : ''
      }`}
    >
      <span className="min-w-0">
        <span className="block">{label}</span>
        {hint && <span className="block truncate text-[9.5px] font-normal leading-snug text-fg-muted">{hint}</span>}
      </span>
      {active && <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-current" />}
    </button>
  );

  return (
    <div ref={rootRef} className={`relative ${className}`}>
      <button
        type="button"
        data-pin-media={scope ?? 'none'}
        aria-label={anyPin ? t('dynamic-island:interaction.unpin') : t('dynamic-island:interaction.pin')}
        aria-expanded={open}
        title={anyPin ? t('dynamic-island:interaction.pinned') : t('dynamic-island:interaction.pin')}
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          setOpen((v) => !v);
        }}
        onPointerDown={(e) => e.stopPropagation()}
        className={`rounded-full p-2 transition-colors ${
          anyPin
            ? 'bg-glass-active text-fg-primary ring-1 ring-glass-border-strong'
            : 'bg-glass-subtle text-fg-icon hover:bg-glass-hover hover:text-fg-primary'
        }`}
      >
        <Pin className={`h-4 w-4 ${anyPin ? 'fill-current' : ''}`} />
      </button>
      {typeof document !== 'undefined' &&
        createPortal(
          <AnimatePresence>
            {open && anchor && (
              <motion.div
                ref={menuRef}
                data-pin-menu
                data-island-portal
                data-island-hit
                data-island-theme={ctrl.themeId}
                data-foreground-scheme={menuGlass.appearanceInfo.foregroundScheme}
                data-glass-material={menuGlass.family}
                data-glass-backend={menuGlass.backend}
                initial={
                  reducedMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        y: placement === 'up' ? 4 : -4,
                        scale: 0.96,
                      }
                }
                animate={reducedMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
                exit={
                  reducedMotion
                    ? { opacity: 0 }
                    : {
                        opacity: 0,
                        y: placement === 'up' ? 4 : -4,
                        scale: 0.96,
                      }
                }
                transition={{ duration: reducedMotion ? 0.01 : 0.14 }}
                style={{
                  ...(menuGlass.surfaceStyle as MotionStyle),
                  ...(themeOverride.style as MotionStyle),
                  ...(ctrl.cssVars as MotionStyle),
                  color: ctrl.controlText,
                  ...(anchor
                    ? {
                        position: 'fixed',
                        right: Math.max(6, window.innerWidth - anchor.right),
                        ...(placement === 'up'
                          ? { bottom: window.innerHeight - anchor.top + 8 }
                          : { top: anchor.bottom + 8 }),
                      }
                    : {}),
                }}
                className="lg-surface island-adaptive-control z-[9999] w-56 overflow-hidden rounded-xl text-fg-primary"
              >
                {!ctrl.isMatte && ctrl.controlHighlightBackground !== 'none' && (
                  <div
                    aria-hidden
                    className="lg-specular-layer"
                    style={{ background: ctrl.controlHighlightBackground, borderRadius: 'inherit' }}
                  />
                )}
                {menuGlass.renderEdgeRing && !ctrl.isMatte && (
                  <div
                    aria-hidden
                    className="lg-edge-ring"
                    style={{ ...menuGlass.edgeRingStyle, borderColor: ctrl.controlBorder }}
                  />
                )}
                <div
                  className="relative z-10 overflow-y-auto p-1"
                  style={
                    anchor
                      ? {
                          // Never cut off by the overlay window: scroll instead of hiding the last items.
                          maxHeight: Math.max(
                            96,
                            placement === 'up' ? anchor.top - 14 : window.innerHeight - anchor.bottom - 14
                          ),
                        }
                      : undefined
                  }
                >
                  <span className="block px-2.5 pb-0.5 pt-1 text-[9px] font-semibold uppercase tracking-wider text-fg-muted">
                    {t('dynamic-island:interaction.pinGroupIsland')}
                  </span>
                  {item(
                    'activity',
                    t('dynamic-island:interaction.pinActivity'),
                    scope === 'activity',
                    t('dynamic-island:interaction.pinActivityShort'),
                    t('dynamic-island:interaction.pinActivityHint')
                  )}
                  {item(
                    'always',
                    t('dynamic-island:interaction.pinAlways'),
                    scope === 'always',
                    t('dynamic-island:interaction.pinAlwaysShort'),
                    t('dynamic-island:interaction.pinAlwaysHint')
                  )}
                  {pinOpen &&
                    item(
                      'player',
                      t('dynamic-island:interaction.pinPlayer'),
                      scope === 'player',
                      t('dynamic-island:interaction.pinPlayerShort'),
                      t('dynamic-island:interaction.pinPlayerHint')
                    )}
                  {anyPin && item('unpin', t('dynamic-island:interaction.unpin'), false)}
                  <span className="my-1 block h-px bg-glass-border" />
                  <button
                    type="button"
                    data-pin-fullscreen
                    onClick={(e) => {
                      e.stopPropagation();
                      openFullscreen();
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[11px] font-medium text-fg-primary hover:bg-glass-hover"
                  >
                    <Maximize2 className="h-3.5 w-3.5 text-fg-icon" />
                    {t('dynamic-island:interaction.pinFullscreen')}
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>,
          document.body
        )}
    </div>
  );
}

/** Small pin badge for compact media views. */
export function PinnedBadge({ provider }: { provider: MediaProvider }) {
  return (
    <span
      data-pinned-badge={provider}
      title={MEDIA_PROVIDER_LABEL[provider]}
      className="pointer-events-none absolute left-1.5 top-1/2 z-20 flex h-4 w-4 -translate-y-1/2 items-center justify-center rounded-full bg-glass-active text-fg-primary shadow ring-1 ring-glass-border-strong"
    >
      <Pin className="h-2.5 w-2.5 fill-current" />
    </span>
  );
}

interface PinnedMediaUnavailableProps {
  media: MediaSessionInfo;
  settings: IslandPinnedMediaSettings;
  onChange: (next: IslandPinnedMediaSettings) => void;
  onActivity?: () => void;
}

/**
 * The pinned session is gone (app / tab closed, session disappeared). The island says so and
 * offers Unpin or an explicit switch — it never silently shows another provider as the pin.
 */
export function PinnedMediaUnavailable({
  media,
  settings,
  onChange,
  onActivity,
}: PinnedMediaUnavailableProps) {
  const { t } = useI18n();
  const pin = settings.pin;
  if (!pin) return null;
  const provider = (pin.provider in MEDIA_PROVIDER_LABEL ? pin.provider : 'unknown') as MediaProvider;
  const otherAvailable = media.has_session && !isPinnedSession(media, pin);
  const otherName =
    MEDIA_PROVIDER_LABEL[detectMediaProvider(media)] !== MEDIA_PROVIDER_LABEL.unknown
      ? MEDIA_PROVIDER_LABEL[detectMediaProvider(media)]
      : media.source_app_name || MEDIA_PROVIDER_LABEL.unknown;

  const stop = (e: { stopPropagation(): void }) => e.stopPropagation();
  return (
    <div
      data-island-activity="pinned-unavailable"
      className="flex h-full w-full items-center justify-between gap-2 px-3.5 text-xs"
      onClick={stop}
    >
      <span className="flex min-w-0 items-center gap-2">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-glass-subtle text-fg-icon">
          <PinOff className="h-3.5 w-3.5" />
        </span>
        <span className="min-w-0 leading-tight">
          <span className="block truncate text-[11px] font-semibold text-fg-primary">
            {t('dynamic-island:interaction.pinnedUnavailable', {
              provider: MEDIA_PROVIDER_LABEL[provider],
            })}
          </span>
          {pin.title && <span className="block truncate text-[10px] text-fg-muted">{pin.title}</span>}
        </span>
      </span>
      <span className="flex shrink-0 items-center gap-1">
        {otherAvailable && (
          <button
            type="button"
            title={t('dynamic-island:interaction.switchPin', {
              app: otherName,
            })}
            onPointerDown={stop}
            onClick={(e) => {
              e.stopPropagation();
              onActivity?.();
              onChange(applyPinAction(settings, media, settings.always_visible ? 'always' : 'activity'));
            }}
            className="inline-flex items-center gap-1 rounded-full bg-glass-subtle px-2 py-1 text-[10px] font-semibold text-fg-primary hover:bg-glass-hover"
          >
            <RefreshCw className="h-2.5 w-2.5" />
            <span className="max-w-[72px] truncate">{otherName}</span>
          </button>
        )}
        <button
          type="button"
          onPointerDown={stop}
          onClick={(e) => {
            e.stopPropagation();
            onActivity?.();
            onChange(applyPinAction(settings, media, 'unpin'));
          }}
          className="rounded-full bg-glass-subtle px-2 py-1 text-[10px] font-semibold text-fg-primary hover:bg-glass-hover"
        >
          {t('dynamic-island:interaction.unpin')}
        </button>
      </span>
    </div>
  );
}
