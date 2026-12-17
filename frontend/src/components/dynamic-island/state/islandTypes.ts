import type {
  DynamicIslandConfig,
  DynamicIslandMode,
  IslandAppearanceMode,
  IslandNotification,
  MediaSessionInfo,
} from '../../../types/liquidGlass.ts';
import type { MediaContentType } from '../../../media/MediaTypeClassifier.ts';
import type { TimerActivity } from '../activity/islandActivityCoordinator.ts';

export type PresentationState = 'MINIMAL' | 'COMPACT' | 'EXPANDED';

export type IslandActivityType =
  | 'MEDIA'
  | 'NOTIFICATION'
  | 'SYSTEM_TASK'
  | 'DOWNLOAD'
  | 'CLIPBOARD'
  | 'LIGHTING'
  | 'QUICK_CONTROLS'
  | 'CUSTOM';

export type ActivityLifecycleStatus =
  | 'PENDING'
  | 'ACTIVE'
  | 'SUSPENDED'
  | 'COMPLETED'
  | 'EXPIRED'
  | 'DISMISSED';

export type ActivityUrgency = 'passive' | 'normal' | 'high' | 'critical';

export const TERMINAL_ACTIVITY_STATUSES = new Set<ActivityLifecycleStatus>([
  'COMPLETED',
  'EXPIRED',
  'DISMISSED',
]);

export function isTerminalActivityStatus(status: ActivityLifecycleStatus): boolean {
  return TERMINAL_ACTIVITY_STATUSES.has(status);
}

export interface NotificationActivityItem {
  id: string;
  title: string;
  body: string;
  appName: string;
  severity: string;
  timestamp: string;
}

export interface NotificationActivityPayload {
  latest: NotificationActivityItem;
  items: NotificationActivityItem[];
  count: number;
  groupKey: string;
}

export interface MediaActivityPayload {
  media: MediaSessionInfo;
  contentType: MediaContentType;
  pinnedSession: boolean;
  pinnedUnavailable: boolean;
  /** Capability flag only: true when a real queue provider (internal or Spotify) has upcoming items. */
  hasUpcomingQueue: boolean;
}

export interface SystemTaskActivityPayload {
  taskKind: 'timer' | 'stopwatch' | 'task';
  label: string;
  timer?: TimerActivity | null;
  progress?: number;
  statusText?: string;
}

export interface DownloadActivityPayload {
  title: string;
  progressPercent: number;
  bytesLoaded?: number;
  bytesTotal?: number;
  speedText?: string;
  source?: string;
}

export interface ClipboardActivityPayload {
  preview: string;
  category: string;
  itemCount: number;
}

export interface LightingActivityPayload {
  preset?: string;
  mode?: string;
}

export interface QuickControlsActivityPayload {
  section?: 'system' | 'lighting' | 'visualizer' | 'quick';
}

export interface CustomActivityPayload {
  view: string;
  label?: string;
  meta?: Record<string, unknown>;
}

export type IslandActivityPayload =
  | NotificationActivityPayload
  | MediaActivityPayload
  | SystemTaskActivityPayload
  | DownloadActivityPayload
  | ClipboardActivityPayload
  | LightingActivityPayload
  | QuickControlsActivityPayload
  | CustomActivityPayload
  | Record<string, unknown>;

export interface IslandActivity<TPayload = IslandActivityPayload> {
  id: string;
  type: IslandActivityType;
  priority: number;
  status: ActivityLifecycleStatus;
  payload: TPayload;
  urgency: ActivityUrgency;
  groupKey?: string;
  groupCount?: number;
  /** True when the activity prefers a compact indicator pill rather than taking over the primary surface. */
  preferCompactIndicator: boolean;
  /** True when explicitly opened/focused by user action (protected from normal notification interruption). */
  userInitiated: boolean;
  preferredPresentation?: PresentationState;
  createdAtMs: number;
  updatedAtMs: number;
  expiresAtMs: number | null;
}

export interface ActivityRegistrationInput<TPayload = IslandActivityPayload> {
  id: string;
  type: IslandActivityType;
  priority?: number;
  payload: TPayload;
  urgency?: ActivityUrgency;
  groupKey?: string;
  preferCompactIndicator?: boolean;
  userInitiated?: boolean;
  preferredPresentation?: PresentationState;
  ttlMs?: number | null;
  expiresAtMs?: number | null;
}

export type ExpansionReason = 'none' | 'hover' | 'click' | 'activity' | 'hotkey';

export interface InteractionState {
  hovered: boolean;
  pressed: boolean;
  focusWithin: boolean;
  dragging: boolean;
  activeControl: boolean;
  /** Persistence flag: PINNED is a flag here, never a separate presentation state. */
  pinned: boolean;
  expansionReason: ExpansionReason;
  hoverPending: boolean;
  collapsePending: boolean;
  /** Timestamp until which passive hover expansion is suppressed (e.g. immediately after explicit collapse). */
  suppressHoverUntilMs: number;
}

export interface IslandPolicyConfig {
  hoverActivationDelayMs: number;
  mouseLeaveCollapseDelayMs: number;
  autoCollapseMs: number;
  notificationDurationMs: number;
  enableHoverExpansion: boolean;
  autoActivitySwitching: boolean;
  criticalOverridesInteraction: boolean;
  /** Default view inside EXPANDED when idle (never Quick Controls). */
  defaultExpandedView: string;
}

export interface PriorityResolutionResult {
  primary: IslandActivity | null;
  secondary: IslandActivity[];
  /** Activities currently suspended beneath an overlay (most recent last). */
  suspendedIds: string[];
  /** Pending notifications waiting for user interaction to finish. */
  deferredNotificationIds: string[];
  reason: string;
}

export interface IslandControllerSnapshot {
  appearanceMode: IslandAppearanceMode;
  presentation: PresentationState;
  /** Presentation before a temporary hover-peek or overlay, used for deterministic collapse/restoration. */
  restingPresentation: PresentationState;
  interaction: InteractionState;
  policy: IslandPolicyConfig;
  activities: Record<string, IslandActivity>;
  activityOrder: string[];
  /** Stack of suspended primary activity IDs in overlay order. */
  overlayStack: string[];
  primaryActivityId: string | null;
  secondaryActivityIds: string[];
  deferredNotificationIds: string[];
  /** Active view tab inside EXPANDED when showing a hub/custom/quick view. */
  activeExpandedView: string;
  /** Last valid backend mode for compatibility bridging. */
  backendMode: DynamicIslandMode;
  /** Backend notification IDs dismissed locally while awaiting confirmation from Rust sync. */
  dismissedBackendNotifIds?: string[];
  /** Timestamp until which stale backend 'expanded'/'interactive' echoes are ignored right after local COLLAPSE. */
  pendingBackendCollapseUntilMs?: number;
  lastTransitionReason: string;
  /** Monotonic state epoch to guard async callbacks. */
  epoch: number;
  /** Monotonic interaction epoch bumped only on user/interaction/visibility/mode changes (not passive telemetry ticks). */
  interactionEpoch: number;
}

export type IslandControllerEvent =
  | { type: 'SET_APPEARANCE_MODE'; mode: IslandAppearanceMode }
  | { type: 'UPDATE_POLICY'; patch: Partial<IslandPolicyConfig> }
  | { type: 'POINTER_ENTER'; enableHoverExpansion?: boolean }
  | { type: 'POINTER_LEAVE' }
  | { type: 'HOVER_ACTIVATE_TIMER_FIRED' }
  | { type: 'COLLAPSE_TIMER_FIRED' }
  | { type: 'IDLE_COLLAPSE_TIMER_FIRED' }
  | { type: 'EXPIRATION_TICK' }
  | { type: 'POINTER_DOWN' }
  | { type: 'POINTER_UP' }
  | { type: 'CLICK'; targetView?: string }
  | { type: 'FOCUS_WITHIN_CHANGE'; active: boolean }
  | { type: 'DRAGGING_CHANGE'; active: boolean }
  | { type: 'ACTIVE_CONTROL_CHANGE'; active: boolean }
  | { type: 'SET_PINNED'; pinned: boolean }
  | { type: 'TOGGLE_PINNED' }
  | { type: 'SELECT_EXPANDED_VIEW'; view: string }
  | { type: 'OPEN_QUICK_CONTROLS'; section?: 'system' | 'lighting' | 'visualizer' | 'quick' }
  | { type: 'CLOSE_QUICK_CONTROLS' }
  | { type: 'OPEN_LIGHTING_STUDIO' }
  | { type: 'CLOSE_LIGHTING_STUDIO' }
  | { type: 'COLLAPSE'; suppressHoverMs?: number }
  | { type: 'ESCAPE' }
  | { type: 'OUTSIDE_CLICK' }
  | { type: 'WINDOW_BLUR'; pointerStillInside?: boolean }
  | { type: 'DOCUMENT_HIDDEN' }
  | { type: 'REGISTER_ACTIVITY'; activity: ActivityRegistrationInput }
  | { type: 'COMPLETE_ACTIVITY'; id: string }
  | { type: 'DISMISS_ACTIVITY'; id: string }
  | { type: 'PUSH_NOTIFICATION'; notification: IslandNotification; urgency?: ActivityUrgency; groupKey?: string; ttlMs?: number }
  | { type: 'DISMISS_NOTIFICATION'; id?: string | null }
  | { type: 'ACTIVATE_SECONDARY'; id: string }
  | {
      type: 'SYNC_BACKEND_STATE';
      backendMode: DynamicIslandMode;
      config?: Partial<DynamicIslandConfig>;
      media: MediaSessionInfo;
      contentType: MediaContentType;
      pinnedSession?: boolean;
      pinnedUnavailable?: boolean;
      hasUpcomingQueue?: boolean;
      timer?: TimerActivity | null;
      timerOnIsland?: boolean;
      activeNotification?: IslandNotification | null;
      notificationQueue?: IslandNotification[];
      shelfCount?: number;
    };
