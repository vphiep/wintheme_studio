/**
 * Island activity coordination: one pure module that decides WHAT the island shows when the
 * timer, media, a pinned media session and notifications compete for the compact surface.
 *
 * The five dimensions stay separate:
 *   Appearance  — NOTCH | DYNAMIC_ISLAND | ADAPTIVE           (IslandStateMachine.appearanceMode)
 *   Visibility  — VISIBLE | HOVERED | DISMISSING | ...        (IslandVisibilityController)
 *   Activity    — idle / media / timer / notification ...     (this module + IslandStateMachine)
 *   Panel       — EXPANDED | COLLAPSED | CLOSED                (resolveTimerPanelState)
 *   Pin         — none | pinned (activity / always visible)    (config.pinned_media)
 * Nothing here owns timers or side effects: callers pass `now` and the current snapshots.
 */
import type {
  IslandMediaPin,
  IslandPinnedMediaSettings,
  IslandTimerActivitySettings,
  MediaSessionInfo,
} from '../../../types/liquidGlass';

// ---------------------------------------------------------------------------------------------
// Media provider detection (never guesses: anything unproven is UNKNOWN)
// ---------------------------------------------------------------------------------------------

export type MediaProvider = 'spotify' | 'soundcloud' | 'apple_music' | 'youtube_music' | 'unknown';

export const MEDIA_PROVIDER_LABEL: Record<MediaProvider, string> = {
  spotify: 'Spotify',
  soundcloud: 'SoundCloud',
  apple_music: 'Apple Music',
  youtube_music: 'YouTube Music',
  unknown: 'Media',
};

const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();

function hostOf(url: string | null | undefined): string {
  const raw = norm(url);
  if (!raw) return '';
  try {
    return new URL(raw.includes('://') ? raw : `https://${raw}`).hostname;
  } catch {
    return '';
  }
}

const isHost = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

function providerFromHost(host: string): MediaProvider | null {
  if (!host) return null;
  if (isHost(host, 'music.youtube.com')) return 'youtube_music';
  if (isHost(host, 'soundcloud.com')) return 'soundcloud';
  if (isHost(host, 'open.spotify.com')) return 'spotify';
  if (isHost(host, 'music.apple.com')) return 'apple_music';
  return null;
}

/** Titles match when one contains the other (browsers append " - YouTube Music" etc.). */
function titlesAgree(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = norm(a);
  const y = norm(b);
  if (!x || !y) return false;
  return x === y || x.includes(y) || y.includes(x);
}

/**
 * Identifies the provider of the ACTIVE session. Native apps are identified by their AUMID;
 * browser players only by the browser-integration context, and only when that context's title
 * agrees with the session's title (the context may describe a different tab).
 */
export function detectMediaProvider(media: Partial<MediaSessionInfo> | null | undefined): MediaProvider {
  if (!media) return 'unknown';
  const aumid = norm(media.source_app_id);
  if (aumid.includes('spotify')) return 'spotify';
  if (aumid.includes('applemusic') || aumid.includes('apple.music') || aumid.includes('itunes')) {
    return 'apple_music';
  }
  // Installed web apps (PWA) sometimes embed the site in their AUMID.
  if (aumid.includes('music.youtube.com')) return 'youtube_music';
  if (aumid.includes('soundcloud')) return 'soundcloud';

  const ctx = media.browser_context;
  if (ctx) {
    const host = norm(ctx.host) || hostOf(ctx.page_url);
    const fromHost = providerFromHost(host) ?? providerFromHost(hostOf(ctx.page_url));
    if (fromHost && (titlesAgree(ctx.title, media.title) || !norm(media.title))) {
      return fromHost;
    }
  }
  return 'unknown';
}

// ---------------------------------------------------------------------------------------------
// Timer service status (independent of any panel)
// ---------------------------------------------------------------------------------------------

export type TimerServiceStatus = 'IDLE' | 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'CANCELLED';
export type TimerPanelState = 'EXPANDED' | 'COLLAPSED' | 'CLOSED';

export interface TimerSnapshotLike {
  presetMin: number;
  endsAt: number | null;
  pausedRemainingMs: number;
  stopwatchStartedAt: number | null;
  stopwatchAccumulatedMs: number;
  outcome?: 'completed' | 'cancelled' | null;
  outcomeAt?: number | null;
}

/** How long a cancelled countdown keeps its "cancelled" indicator. */
export const CANCELLED_HOLD_MS = 1_500;

export function countdownStatus(s: TimerSnapshotLike, now: number, completionHoldMs: number): TimerServiceStatus {
  if (s.endsAt !== null) return s.endsAt <= now ? 'COMPLETED' : 'RUNNING';
  const full = Math.max(1, s.presetMin) * 60_000;
  if (s.pausedRemainingMs > 0 && s.pausedRemainingMs < full) return 'PAUSED';
  const since = s.outcomeAt != null ? now - s.outcomeAt : Number.POSITIVE_INFINITY;
  if (s.outcome === 'completed' && since >= 0 && since < completionHoldMs) return 'COMPLETED';
  if (s.outcome === 'cancelled' && since >= 0 && since < CANCELLED_HOLD_MS) return 'CANCELLED';
  return 'IDLE';
}

export function stopwatchStatus(s: TimerSnapshotLike): TimerServiceStatus {
  if (s.stopwatchStartedAt !== null) return 'RUNNING';
  return s.stopwatchAccumulatedMs > 0 ? 'PAUSED' : 'IDLE';
}

export interface TimerActivity {
  kind: 'countdown' | 'stopwatch';
  status: TimerServiceStatus;
  /** Remaining (countdown) or elapsed (stopwatch) milliseconds. */
  valueMs: number;
  /** 0..1 progress of the countdown (stopwatch: 0). */
  progress: number;
}

/** The timer activity that deserves island space, or null when nothing is going on. */
export function resolveTimerActivity(
  s: TimerSnapshotLike,
  now: number,
  completionHoldMs: number
): TimerActivity | null {
  const status = countdownStatus(s, now, completionHoldMs);
  if (status !== 'IDLE') {
    const total = Math.max(1, s.presetMin) * 60_000;
    const remaining =
      status === 'COMPLETED' || status === 'CANCELLED'
        ? 0
        : s.endsAt !== null
        ? Math.max(0, s.endsAt - now)
        : s.pausedRemainingMs;
    return {
      kind: 'countdown',
      status,
      valueMs: remaining,
      progress: status === 'COMPLETED' ? 1 : Math.min(1, Math.max(0, 1 - remaining / total)),
    };
  }
  const sw = stopwatchStatus(s);
  if (sw !== 'IDLE') {
    const elapsed = s.stopwatchAccumulatedMs + (s.stopwatchStartedAt !== null ? now - s.stopwatchStartedAt : 0);
    return { kind: 'stopwatch', status: sw, valueMs: Math.max(0, elapsed), progress: 0 };
  }
  return null;
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** Countdown: `mm:ss` (or `h:mm:ss` past an hour), rounded UP so 0:00 only shows at the end. */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${pad2(m)}:${pad2(s)}` : `${pad2(m)}:${pad2(s)}`;
}

/** Elapsed: always `hh:mm:ss`. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  return `${pad2(Math.floor(total / 3600))}:${pad2(Math.floor((total % 3600) / 60))}:${pad2(total % 60)}`;
}

export function resolveTimerPanelState(opts: {
  islandMode: string;
  hubTab: string;
  timerShownOnIsland: boolean;
}): TimerPanelState {
  if (opts.islandMode === 'expanded' && opts.hubTab === 'utilities') return 'EXPANDED';
  return opts.timerShownOnIsland ? 'COLLAPSED' : 'CLOSED';
}

// ---------------------------------------------------------------------------------------------
// Settings normalisation (configs saved before these features existed have no section)
// ---------------------------------------------------------------------------------------------

export const DEFAULT_TIMER_ACTIVITY: IslandTimerActivitySettings = {
  show_on_island: true,
  compact_style: 'digits',
  completion_hold_ms: 10_000,
  completion_notification: true,
  completion_chime: true,
};

export const DEFAULT_PINNED_MEDIA: IslandPinnedMediaSettings = {
  pin_activity_enabled: true,
  always_visible: false,
  pin: null,
};

export function normalizeTimerActivity(v?: Partial<IslandTimerActivitySettings> | null): IslandTimerActivitySettings {
  const s = { ...DEFAULT_TIMER_ACTIVITY, ...(v ?? {}) };
  return {
    ...s,
    compact_style: s.compact_style === 'ring' ? 'ring' : 'digits',
    completion_hold_ms: Math.min(120_000, Math.max(0, Number(s.completion_hold_ms) || 0)),
  };
}

export function normalizePinnedMedia(v?: Partial<IslandPinnedMediaSettings> | null): IslandPinnedMediaSettings {
  const s = { ...DEFAULT_PINNED_MEDIA, ...(v ?? {}) };
  return { pin_activity_enabled: s.pin_activity_enabled !== false, always_visible: Boolean(s.always_visible), pin: s.pin ?? null };
}

/** Builds the pin for the currently shown session. */
export function createMediaPin(media: MediaSessionInfo, now = Date.now()): IslandMediaPin {
  return {
    session_id: media.active_session_id ?? '',
    source_app_id: media.source_app_id ?? '',
    provider: detectMediaProvider(media),
    title: media.title ?? '',
    artist: media.artist ?? '',
    pinned_at_ms: Math.round(now),
  };
}

/** True when the active session IS the pinned one (exact session, else same app). */
export function isPinnedSession(media: Partial<MediaSessionInfo>, pin: IslandMediaPin | null | undefined): boolean {
  if (!pin || !media.has_session) return false;
  if (pin.session_id && media.active_session_id === pin.session_id) return true;
  return Boolean(pin.source_app_id) && media.source_app_id === pin.source_app_id;
}

// ---------------------------------------------------------------------------------------------
// Priority resolution
// ---------------------------------------------------------------------------------------------

export type IslandPrimaryActivity =
  | 'notification'
  | 'timer_alert'
  | 'pinned_media'
  | 'pinned_unavailable'
  | 'timer'
  | 'media'
  | 'idle';

export type IslandSecondaryActivity = 'timer' | 'media' | 'pinned_media';

export interface ActivityResolution {
  primary: IslandPrimaryActivity;
  /** Activities that stay visible as minimal capsules beside the island (never silently dropped). */
  secondary: IslandSecondaryActivity[];
  reason: string;
}

export interface ActivityInputs {
  notificationActive: boolean;
  timer: TimerActivity | null;
  timerOnIsland: boolean;
  media: Pick<MediaSessionInfo, 'has_session' | 'is_playing' | 'active_session_id' | 'source_app_id'> & {
    pinned_session_available?: boolean | null;
  };
  pinned: IslandPinnedMediaSettings;
}

/**
 * Explicit priority rules (highest first):
 *  1. A transient notification owns the surface (secondary activities stay as capsules).
 *  2. A COMPLETED timer alerts (for `completion_hold_ms`) above everything else.
 *  3. A pinned media session (Pin Activity) is primary while it exists; when it disappears the
 *     island shows the pinned-unavailable state — it never silently switches to another app.
 *  4. Playing (unpinned) media beats a running/paused timer; the timer stays as a capsule.
 *  5. A running / paused / just-cancelled timer.
 *  6. Paused/unplayed media session.
 *  7. Idle.
 * Always Visible keeps the pinned media as a capsule whenever something else is primary.
 */
export function resolveIslandActivity(i: ActivityInputs): ActivityResolution {
  const timer = i.timerOnIsland ? i.timer : null;
  const timerActive = timer !== null && timer.status !== 'COMPLETED';
  const timerAlert = timer !== null && timer.status === 'COMPLETED';
  const pin = i.pinned.pin_activity_enabled ? i.pinned.pin : null;
  const pinAvailable = pin ? i.media.pinned_session_available !== false && isPinnedSession({ ...i.media }, pin) : false;
  const hasMedia = i.media.has_session;

  const secondary: IslandSecondaryActivity[] = [];
  const withPinCapsule = () => {
    if (pin && i.pinned.always_visible && pinAvailable) secondary.push('pinned_media');
  };

  if (i.notificationActive) {
    if (timerActive || timerAlert) secondary.push('timer');
    withPinCapsule();
    return { primary: 'notification', secondary, reason: 'Notification has temporary precedence' };
  }
  if (timerAlert) {
    if (pin) withPinCapsule();
    else if (hasMedia && i.media.is_playing) secondary.push('media');
    return { primary: 'timer_alert', secondary, reason: 'Timer completed' };
  }
  if (pin) {
    if (timerActive) secondary.push('timer');
    return pinAvailable
      ? { primary: 'pinned_media', secondary, reason: 'Pinned media session' }
      : { primary: 'pinned_unavailable', secondary, reason: 'Pinned session unavailable (not replaced)' };
  }
  if (hasMedia && i.media.is_playing) {
    if (timerActive) secondary.push('timer');
    return { primary: 'media', secondary, reason: 'Playing media' };
  }
  if (timerActive) {
    if (hasMedia) secondary.push('media');
    return { primary: 'timer', secondary, reason: 'Active timer' };
  }
  if (hasMedia) return { primary: 'media', secondary, reason: 'Media session' };
  return { primary: 'idle', secondary, reason: 'Nothing active' };
}
