import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import type {
  AppPreferences,
  CurrentAppearanceSnapshot,
  SystemDiagnostics,
  ThemeMode,
} from '../types/settings';
import type {
  AudioMixerSession,
  BluetoothDevicesResponse,
  BrowserMediaContext,
  WifiNetworksResponse,
  DisplayBounds,
  DynamicIslandConfig,
  DynamicIslandMode,
  DynamicIslandState,
  IndexedRootConfig,
  InstalledAppShortcut,
  PackageIdentityDiagnostics,
  SearchIndexStats,
  SearchQueryRequest,
  SearchQueryResponse,
  LightingStudioConfig,
  LiquidGlassWorkspace,
  MediaSessionInfo,
  NotificationCenterSnapshot,
  NotificationListenerSnapshot,
  NotificationPreferences,
  PlaybackQueueSnapshot,
  QuickControlsSnapshot,
  QueueInsertTarget,
  QueueSection,
  RoundedHitRect,
  DynamicWindowDiagnostics,
  ScreenTimeReport,
  SmartIslandStatus,
  SpotifyAuthStatus,
  SystemMonitorSnapshot,
  SystemTelemetry,
} from '../types/liquidGlass';

import type {
  AccountPlaylist,
  DetectedResource,
  ImportErrorPayload,
  ImportPreview,
  ImportProgress,
  ImportedPlaylist,
  ImportedTrack,
  LibraryQuery,
  MusicImportSettings,
  MusicProviderKind,
} from '../types/musicLibrary';

export interface ScreenshotOutcome {
  method: 'snip' | 'capture';
  width?: number | null;
  height?: number | null;
  saved_path?: string | null;
  copied_to_clipboard: boolean;
}

/** Browser-preview fallback for features that only exist in the desktop app. */
function desktopOnly(): never {
  const err: ImportErrorPayload = {
    // `blocked` offers no follow-up action: there is nothing to configure outside the desktop app.
    code: 'blocked',
    message: 'Music import is available in the WinTheme Studio desktop app.',
  };
  throw err;
}

export function formatIpcError(err: unknown, fallback = 'Operation failed'): string {
  if (err instanceof Error) return err.message || fallback;
  if (typeof err === 'string') return err || fallback;
  if (
    err &&
    typeof err === 'object' &&
    'message' in err &&
    typeof (err as { message: unknown }).message === 'string'
  ) {
    return (
      (err as { message: string }).message.replace(
        /^(?:Permission denied while accessing OS resource|Windows API error|Unsupported feature on this Windows build|Security policy violation):\s*/i,
        ''
      ) || fallback
    );
  }
  return fallback;
}

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// Browser-only preview state used exclusively when viewing Vite outside the Tauri shell.
let previewAppearance: CurrentAppearanceSnapshot = {
  app_mode: 'dark',
  system_mode: 'dark',
  accent_color: '#00E5FF',
  transparency_enabled: true,
};




let previewPrefs: AppPreferences = {
  start_with_windows: false,
  start_minimized: false,
  minimize_to_tray: true,
  close_to_tray: true,
  show_tray_icon: true,
};

const PREVIEW_APPEARANCE_STORAGE_KEY = 'wintheme:preview-island-appearance:v1';

function loadPreviewAppearanceOverrides(): Partial<Pick<DynamicIslandConfig, 'theme_id' | 'cosmic_animation_mode'>> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(PREVIEW_APPEARANCE_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const out: Partial<Pick<DynamicIslandConfig, 'theme_id' | 'cosmic_animation_mode'>> = {};
    if (typeof parsed.theme_id === 'string' && parsed.theme_id.length > 0) {
      out.theme_id = parsed.theme_id as DynamicIslandConfig['theme_id'];
    }
    if (parsed.cosmic_animation_mode === '2.5d' || parsed.cosmic_animation_mode === '3d-fluid') {
      out.cosmic_animation_mode = parsed.cosmic_animation_mode;
    }
    return out;
  } catch {
    return {};
  }
}

function savePreviewAppearanceOverrides(config: DynamicIslandConfig): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(
      PREVIEW_APPEARANCE_STORAGE_KEY,
      JSON.stringify({
        theme_id: config.theme_id ?? 'liquid-glass',
        cosmic_animation_mode: config.cosmic_animation_mode ?? '2.5d',
      })
    );
  } catch {
    // Ignore storage quota or private-mode errors in browser preview.
  }
}

const initialPreviewAppearance = loadPreviewAppearanceOverrides();

let previewWorkspace: LiquidGlassWorkspace = {
  active_material: 'regular',
  adaptive_wallpaper_tint: true,
  island: {
    enabled: true,
    overlay_window_open: false,
    material: 'dark',
    theme_id: initialPreviewAppearance.theme_id ?? 'liquid-glass',
    cosmic_animation_mode: initialPreviewAppearance.cosmic_animation_mode ?? '2.5d',
    quick_active_color: '#C4B5FD',
    monitor_index: 0,
    anchor: 'center',
    top_offset_px: 12,
    auto_collapse_seconds: 3,
    respect_fullscreen: true,
    audio_visualization_enabled: true,
    visualization_fps: 30,
    system_hud_enabled: true,
    system_alerts_enabled: true,
    music_edge_glow_enabled: true,
    hires_artwork_enabled: true,
    hide_windows_osd: false,
    appearance_mode: 'adaptive',
    enable_hover_expansion: true,
    hover_delay_ms: 120,
    notification_duration_ms: 4500,
    animation_speed: 1.0,
    idle_width: 264,
    idle_height: 40,
    expanded_width: 476,
    expanded_height: 316,
    corner_radius: 26,
    auto_activity_switching: true,
    default_media_presentation: 'compact_pill',
    follow_active_monitor: false,
    global_hotkey_enabled: true,
    global_hotkey_shortcut: 'alt+shift+i',
    global_hotkey_action: 'toggle_expand',
  },
  lighting: {
    preset: 'liquid-energy',
    mode: 'orb',
    palette_id: 'cyan-teal',
    primary_color: '#38BDF8',
    secondary_color: '#14B8A6',
    accent_color: '#60A5FA',
    audio_sensitivity: 1.0,
    bass_sensitivity: 1.15,
    mid_sensitivity: 1.0,
    treble_sensitivity: 1.05,
    noise_threshold: 0.015,
    depth_3d: 0.75,
    distortion: 0.55,
    glow_intensity: 0.72,
    particle_density: 0.7,
    quality: 'high',
    fps_limit: 60,
    audio_reactivity_enabled: true,
    beat_detection_enabled: true,
    beat_threshold: 1.35,
    attack_speed: 0.55,
    release_speed: 0.22,
    smoothing: 0.35,
    color_mode: 'auto_adaptive',
    ambient_sync_enabled: true,
    adaptive_contrast_enabled: true,
    custom_contrast_protection: true,
    adaptive_palette_intensity: 0.85,
    color_transition_ms: 900,
    contrast_strength: 0.78,
    highlight_intensity: 0.75,
  },
};

let previewSuspendedMode: DynamicIslandMode | null = null;
let previewIslandState: DynamicIslandState = {
  mode: 'compact',
  config: previewWorkspace.island,
  media: {
    has_session: true,
    is_playing: true,
    is_paused: false,
    active_session_id: 'SpotifyAB.SpotifyMusic#0',
    source_app_id: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify',
    source_app_name: 'Spotify',
    playback_type_hint: 'music',
    can_play_pause: true,
    can_seek: true,
    can_skip_next: true,
    can_skip_previous: true,
    can_shuffle: true,
    can_repeat: true,
    shuffle_active: false,
    repeat_mode: 'none',
    title: 'Midnight Glass',
    artist: 'Studio Ambient',
    album: 'Liquid Sessions',
    progress_seconds: 68,
    duration_seconds: 214,
    position_seconds: 68,
    duration_precise_seconds: 214,
    playback_rate: 1.0,
    sessions: [
      {
        session_id: 'SpotifyAB.SpotifyMusic#0',
        source_app_id: 'SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify',
        source_app_name: 'Spotify',
        title: 'Midnight Glass',
        artist: 'Studio Ambient',
        album: 'Liquid Sessions',
        is_playing: true,
        playback_type_hint: 'music',
        has_artwork: true,
      },
    ],
  },
  telemetry: {
    battery_percent: 92,
    on_ac_power: true,
    volume_percent: 64,
    muted: false,
    mic_active: false,
    network_connected: true,
    network_label: 'Wi-Fi 6E · Connected',
    network_type: 'wifi',
    cpu_usage_percent: 14.2,
    memory_usage_percent: 48.0,
    reduced_motion: false,
    brightness_percent: 80,
    brightness_supported: true,
  },
};

async function call<T>(command: string, args: Record<string, unknown> | undefined, fallback: () => T): Promise<T> {
  if (isTauriRuntime()) {
    return invoke<T>(command, args);
  }
  return Promise.resolve(fallback());
}

const emptyQueueSnapshot = (): PlaybackQueueSnapshot => ({
  active_source: 'idle',
  current: null,
  is_playing: false,
  position_seconds: 0,
  duration_seconds: 0,
  next_in_queue: [],
  next_from_context: [],
  context_label: null,
  recently_played: [],
  shuffle: false,
  repeat: 'none',
  capabilities: {
    mode: 'idle',
    queue_source_kind: 'internal_queue',
    provider_status: 'not_applicable',
    can_control_queue: true,
    can_play_pause: false,
    can_skip_previous: false,
    can_skip_next: false,
    can_shuffle: true,
    can_repeat: true,
    can_seek: false,
  },
  last_error: null,
  total_upcoming: 0,
  external_queue_synced_at_ms: null,
  spotify_status: {
    configured_client_id: false,
    connected: false,
    has_playback_scope: false,
    availability: 'disconnected',
    redirect_uri: 'http://127.0.0.1:43821/callback',
  },
});

export const tauriClient = {
  getPackageIdentityDiagnostics: () =>
    call<PackageIdentityDiagnostics>('get_package_identity_diagnostics', undefined, () => ({
      windowsBuild: 26200,
      supportsSparseMsix: true,
      hasPackageIdentity: false,
      packageFamilyName: null,
      packageFullName: null,
      executablePath: null,
      localDataDir: '',
      databasePath: '',
      databaseExists: false,
      databaseBytes: 0,
      isVirtualizedAppdata: false,
      notificationListenerSupported: false,
      listenerState: 'package_identity_required',
      actionableHint: 'Preview mode: Windows Package Identity unavailable.',
    })),

  getSystemDiagnostics: () =>
    call<SystemDiagnostics>('get_system_diagnostics', undefined, () => ({
      app_version: '0.2.0',
      app_license: 'MIT',
      windows: {
        os_name: 'Windows 11',
        display_version: '24H2',
        build_number: 26200,
        edition: 'Professional',
        is_windows_11: true,
        supports_start_layout: true,
        supports_system_backdrop: true,
        taskbar_icon_size_native: false,
      },
    })),

  getCurrentAppearance: () =>
    call<CurrentAppearanceSnapshot>('get_current_appearance', undefined, () => ({
      ...previewAppearance,
    })),

  /** Switches Windows app / system light-dark mode (from the island Control Center). */
  setThemeMode: (payload: { app_mode: ThemeMode; system_mode: ThemeMode }) =>
    call<CurrentAppearanceSnapshot>('set_theme_mode', { payload }, () => {
      previewAppearance = { ...previewAppearance, ...payload };
      return { ...previewAppearance };
    }),

  getPreferences: () =>
    call<AppPreferences>('get_preferences', undefined, () => ({ ...previewPrefs })),

  savePreferences: (preferences: AppPreferences) =>
    call<AppPreferences>('save_preferences', { preferences }, () => {
      previewPrefs = preferences;
      return preferences;
    }),

  getLiquidGlassWorkspace: () =>
    call<LiquidGlassWorkspace>('get_liquid_glass_workspace', undefined, () => ({
      ...previewWorkspace,
    })),

  saveLiquidGlassWorkspace: (workspace: LiquidGlassWorkspace) =>
    call<LiquidGlassWorkspace>('save_liquid_glass_workspace', { workspace }, () => {
      previewWorkspace = workspace;
      return workspace;
    }),

  /**
   * The single write path for lighting settings: only the keys in `patch` change, merged
   * atomically by the backend, which then broadcasts `workspace:changed` to every window.
   */
  updateLightingConfig: (patch: Partial<LightingStudioConfig>) =>
    call<LiquidGlassWorkspace>('update_lighting_config', { patch }, () => {
      previewWorkspace = {
        ...previewWorkspace,
        lighting: { ...previewWorkspace.lighting, ...patch },
      };
      return { ...previewWorkspace };
    }),

  getIslandState: () =>
    call<DynamicIslandState>('get_island_state', undefined, () => ({ ...previewIslandState })),

  setIslandMode: (mode: DynamicIslandMode) =>
    call<DynamicIslandState>('set_island_mode', { mode }, () => {
      previewIslandState = { ...previewIslandState, mode };
      return previewIslandState;
    }),

  updateIslandConfig: (config: DynamicIslandConfig) =>
    call<DynamicIslandState>('update_island_config', { config }, () => {
      savePreviewAppearanceOverrides(config);
      previewWorkspace = { ...previewWorkspace, island: config };
      previewIslandState = { ...previewIslandState, config };
      return previewIslandState;
    }),

  pushIslandNotification: (
    title: string,
    body: string,
    appName = 'WinTheme Studio',
    severity = 'info'
  ) =>
    call<DynamicIslandState>(
      'push_island_notification',
      { title, body, appName, severity },
      () => {
        const nextNotif = {
          id: `notif-${Date.now()}`,
          title,
          body,
          app_name: appName,
          severity,
          timestamp: new Date().toISOString(),
        };
        const isCritical = severity.toLowerCase() === 'critical' || severity.toLowerCase() === 'urgent';
        const isUserPanel =
          previewIslandState.mode === 'expanded' || previewIslandState.mode === 'interactive';
        if (isUserPanel && !isCritical) {
          const queue = [...(previewIslandState.notification_queue ?? [])];
          if (!previewIslandState.active_notification) {
            previewIslandState = { ...previewIslandState, active_notification: nextNotif };
          } else {
            queue.push(nextNotif);
            previewIslandState = { ...previewIslandState, notification_queue: queue.slice(-4) };
          }
          return previewIslandState;
        }
        if (previewIslandState.mode !== 'notification' && previewSuspendedMode === null) {
          previewSuspendedMode = previewIslandState.mode;
        }
        const queue = [...(previewIslandState.notification_queue ?? [])];
        if (previewIslandState.active_notification) {
          queue.push(previewIslandState.active_notification);
        }
        previewIslandState = {
          ...previewIslandState,
          mode: 'notification',
          active_notification: nextNotif,
          notification_queue: queue.slice(-4),
        };
        return previewIslandState;
      }
    ),

  dismissIslandNotification: (notificationId?: string | null, collapseAfter = false) =>
    call<DynamicIslandState>(
      'dismiss_island_notification',
      { notificationId: notificationId ?? null, collapseAfter },
      () => {
        const queue = [...(previewIslandState.notification_queue ?? [])];
        let nextActive = previewIslandState.active_notification;
        if (!notificationId || nextActive?.id === notificationId) {
          nextActive = queue.pop();
        } else {
          const filtered = queue.filter((n) => n.id !== notificationId);
          queue.length = 0;
          queue.push(...filtered);
        }
        let nextMode: DynamicIslandMode = previewIslandState.mode;
        if (!nextActive) {
          if (collapseAfter) {
            previewSuspendedMode = null;
            nextMode = 'compact';
          } else if (previewIslandState.mode === 'notification') {
            const restored = previewSuspendedMode;
            previewSuspendedMode = null;
            nextMode =
              restored === 'expanded' || restored === 'interactive'
                ? restored
                : previewIslandState.media.has_session && previewIslandState.media.is_playing
                ? 'media'
                : 'compact';
          }
        }
        previewIslandState = {
          ...previewIslandState,
          active_notification: nextActive,
          notification_queue: queue,
          mode: nextMode,
        };
        return previewIslandState;
      }
    ),

  updateIslandMedia: (media: MediaSessionInfo) =>
    call<DynamicIslandState>('update_island_media', { media }, () => {
      previewIslandState = { ...previewIslandState, media };
      return previewIslandState;
    }),

  /** Real shuffle / repeat through the Windows media session (if the source app supports it). */
  setMediaShuffleRepeat: (
    action: 'shuffle_on' | 'shuffle_off' | 'repeat_none' | 'repeat_track' | 'repeat_list'
  ) =>
    call<DynamicIslandState>('control_media_session', { action }, () => {
      const media = { ...previewIslandState.media };
      if (action.startsWith('shuffle_')) media.shuffle_active = action === 'shuffle_on';
      else media.repeat_mode = action.replace('repeat_', '') as 'none' | 'track' | 'list';
      previewIslandState = { ...previewIslandState, media };
      return previewIslandState;
    }),

  controlMediaSession: (action: 'play' | 'pause' | 'toggle' | 'next' | 'previous') =>
    call<DynamicIslandState>('control_media_session', { action }, () => {
      if (action === 'toggle') {
        previewIslandState = {
          ...previewIslandState,
          media: { ...previewIslandState.media, is_playing: !previewIslandState.media.is_playing },
        };
      }
      return previewIslandState;
    }),

  seekMediaSession: (positionSeconds: number) =>
    call<DynamicIslandState>('seek_media_session', { positionSeconds }, () => {
      const clamped = Math.max(
        0,
        Math.min(
          previewIslandState.media.duration_precise_seconds ??
            previewIslandState.media.duration_seconds,
          positionSeconds
        )
      );
      previewIslandState = {
        ...previewIslandState,
        media: {
          ...previewIslandState.media,
          position_seconds: clamped,
          progress_seconds: Math.round(clamped),
        },
      };
      return previewIslandState;
    }),

  setIslandQuickPopoverOpen: (open: boolean) =>
    call<void>('set_island_quick_popover_open', { open }, () => undefined),

  setIslandLayoutBounds: (width: number, height: number) =>
    call<void>('set_island_layout_bounds', { width, height }, () => undefined),

  setIslandHitRegions: (payload: {
    stateHint: 'idle' | 'hover' | 'expanded' | 'closing';
    notch: boolean;
    animating: boolean;
    popoverHeight: number | null;
    regions: RoundedHitRect[];
  }) => call<void>('set_island_hit_regions', payload, () => undefined),

  getIslandWindowDiagnostics: () =>
    call<DynamicWindowDiagnostics | null>('get_island_window_diagnostics', undefined, () => null),

  revealIslandWindow: () =>
    call<void>('reveal_island_window', undefined, () => undefined),

  /** The overlay finished its exit animation: the backend may now close the window. */
  finishIslandExit: (generation: number) =>
    call<void>('finish_island_exit', { generation }, () => undefined),

  /** The overlay finished its fullscreen exit animation: the backend may now hide the window. */
  finishFullscreenHide: (generation: number) =>
    call<void>('finish_fullscreen_hide', { generation }, () => undefined),

  /** Full-size cover of the playing track as image bytes; empty when there is none better. */
  getHiresArtwork: (trackId: string) =>
    call<ArrayBuffer>('get_hires_artwork', { trackId }, () => new ArrayBuffer(0)),

  selectMediaSession: (sessionId: string | null) =>
    call<DynamicIslandState>('select_media_session', { sessionId }, () => {
      previewIslandState = {
        ...previewIslandState,
        media: { ...previewIslandState.media, selected_session_id: sessionId },
      };
      return previewIslandState;
    }),

  reportBrowserMedia: (context: BrowserMediaContext | null) =>
    call<DynamicIslandState>('report_browser_media', { context }, () => {
      previewIslandState = {
        ...previewIslandState,
        media: { ...previewIslandState.media, browser_context: context },
      };
      return previewIslandState;
    }),

  openShelfItem: (path: string, reveal: boolean) =>
    call<void>('open_shelf_item', { path, reveal }, () => undefined),

  openStudioSection: (section: string, tab?: string) =>
    call<void>('open_studio_section', { section, tab }, () => {
      if (typeof window !== 'undefined') {
        window.dispatchEvent(
          new CustomEvent('wintheme:navigate', { detail: { section, tab } })
        );
      }
    }),

  /** Temporary dismiss: hide the overlay natively for `durationMs` (authoritative deadline in Rust). */
  islandHideTemporarily: (durationMs: number) =>
    call<number>('island_hide_temporarily', { durationMs }, () => 0),

  /** Manual restore before the deadline; false when nothing was hidden. */
  islandRestoreTemporary: () => call<boolean>('island_restore_temporary', undefined, () => false),

  /** Smart Island input: resting footprint (DIPs), notch silhouette, user interaction. */
  reportIslandFootprint: (
    width: number,
    height: number,
    compactWidth: number,
    notch: boolean,
    interacting: boolean
  ) =>
    call<void>(
      'report_island_footprint',
      { width, height, compactWidth, notch, interacting },
      () => undefined
    ),

  getSmartIslandStatus: () =>
    call<SmartIslandStatus | null>('get_smart_island_status', undefined, () => null),

  /** Glides the island back to its default spot and keeps it there for the app in front. */
  recenterSmartIsland: () => call<boolean>('recenter_smart_island', undefined, () => false),

  sampleIslandBackdrop: () =>
    call<{
      luminance: number;
      color: [number, number, number];
      contrast: number;
      palette_grid?: [number, number, number][];
      valid: boolean;
    }>(
      'sample_island_backdrop',
      undefined,
      () => ({ luminance: 0.22, color: [11, 18, 32], contrast: 0, valid: false })
    ),

  getIslandBackdropMetrics: () =>
    call<{
      backend: 'idle' | 'dxgi' | 'gdi_seed' | 'gdi_fallback';
      active: boolean;
      overlayVisible: boolean;
      framesCaptured: number;
      framesDelivered: number;
      framesSuperseded: number;
      framesSkippedUnchanged: number;
      framesSkippedOutsideDirty: number;
      recoveryRestarts: number;
      queueDepth: number;
      lastCaptureUs: number;
      avgCaptureUs: number;
      dxgiFramesCaptured: number;
      dxgiCachedCrops: number;
      gdiSeedFrames: number;
      gdiFallbackFrames: number;
      lastDxgiCaptureUs: number;
      avgDxgiCaptureUs: number;
      lastGdiCaptureUs: number;
      avgGdiCaptureUs: number;
      lastAcquireWaitUs: number;
      lastSeq: number;
      targetWidth: number;
      targetHeight: number;
      outWidth: number;
      outHeight: number;
    } | null>('get_island_backdrop_metrics', undefined, () => null),

  setAudioSpectrumSubscribed: (subscribed: boolean) =>
    call<void>('set_audio_spectrum_subscribed', { subscribed }, () => undefined),

  getIslandCursorPos: () =>
    call<[number, number] | null>('get_island_cursor_pos', undefined, () => null),

  listDisplayBounds: () =>
    call<DisplayBounds[]>('list_display_bounds', undefined, () => [
      { index: 0, x: 0, y: 0, width: 2560, height: 1440, is_primary: true },
    ]),

  setSystemVolume: (percent: number) =>
    call<SystemTelemetry>('set_system_volume', { percent }, () => {
      previewIslandState = {
        ...previewIslandState,
        telemetry: { ...previewIslandState.telemetry, volume_percent: percent },
      };
      return previewIslandState.telemetry;
    }),

  setSystemMute: (muted: boolean) =>
    call<SystemTelemetry>('set_system_mute', { muted }, () => {
      previewIslandState = {
        ...previewIslandState,
        telemetry: { ...previewIslandState.telemetry, muted },
      };
      return previewIslandState.telemetry;
    }),

  setSystemBrightness: (percent: number) =>
    call<SystemTelemetry>('set_system_brightness', { percent }, () => {
      previewIslandState = {
        ...previewIslandState,
        telemetry: { ...previewIslandState.telemetry, brightness_percent: percent },
      };
      return previewIslandState.telemetry;
    }),

  getLiveTelemetry: () =>
    call<SystemTelemetry>('get_live_telemetry', undefined, () => ({
      ...previewIslandState.telemetry,
    })),

  launchAppShortcut: (target: string) =>
    call<void>('launch_app_shortcut', { target }, () => undefined),

  discoverInstalledApps: () =>
    call<InstalledAppShortcut[]>('discover_installed_apps', undefined, () => [
      { id: 'builtin:explorer.exe', name: 'File Explorer', target: 'explorer.exe', source: 'builtin' },
      { id: 'builtin:wt.exe', name: 'Windows Terminal', target: 'wt.exe', source: 'builtin' },
      { id: 'builtin:notepad.exe', name: 'Notepad', target: 'notepad.exe', source: 'builtin' },
      { id: 'builtin:ms-settings:', name: 'Windows Settings', target: 'ms-settings:', source: 'builtin' },
      { id: 'builtin:taskmgr.exe', name: 'Task Manager', target: 'taskmgr.exe', source: 'builtin' },
    ]),

  resolveAppIdentities: (targets: string[]) =>
    call<InstalledAppShortcut[]>('resolve_app_identities', { targets }, () => []),

  searchWorkspace: (request: SearchQueryRequest) =>
    call<SearchQueryResponse>('search_workspace', { request }, () => ({
      requestId: request.requestId,
      query: request.query,
      elapsedMs: 1,
      cancelled: false,
      results: [],
      indexStats: {
        indexedFiles: 0,
        indexedFolders: 0,
        indexedApps: 0,
        indexing: false,
        windowsSearchAvailable: false,
        roots: [],
      },
    })),

  executeSearchAction: (resultId: string, actionId: string) =>
    call<void>('execute_search_action', { resultId, actionId }, () => undefined),

  getSearchIndexStats: () =>
    call<SearchIndexStats>('get_search_index_stats', undefined, () => ({
      indexedFiles: 0,
      indexedFolders: 0,
      indexedApps: 0,
      indexing: false,
      windowsSearchAvailable: false,
      roots: [],
    })),

  addSearchIndexedRoot: (path: string) =>
    call<IndexedRootConfig[]>('add_search_indexed_root', { path }, () => []),

  setSearchIndexedRootEnabled: (path: string, enabled: boolean) =>
    call<IndexedRootConfig[]>('set_search_indexed_root_enabled', { path, enabled }, () => []),

  removeSearchIndexedRoot: (path: string) =>
    call<IndexedRootConfig[]>('remove_search_indexed_root', { path }, () => []),

  refreshSearchIndex: () =>
    call<SearchIndexStats>('refresh_search_index', undefined, () => ({
      indexedFiles: 0,
      indexedFolders: 0,
      indexedApps: 0,
      indexing: false,
      windowsSearchAvailable: false,
      roots: [],
    })),

  setMicMute: (muted: boolean) =>
    call<SystemTelemetry>('set_mic_mute', { muted }, () => {
      previewIslandState = {
        ...previewIslandState,
        telemetry: { ...previewIslandState.telemetry, mic_active: !muted },
      };
      return previewIslandState.telemetry;
    }),

  lockWorkstation: () =>
    call<void>('lock_workstation', undefined, () => undefined),

  triggerScreenshot: (mode?: 'snip' | 'screen'): Promise<ScreenshotOutcome> =>
    isTauriRuntime()
      ? invoke<ScreenshotOutcome>('trigger_screenshot', { mode: mode ?? null })
      : Promise.reject(new Error('Screenshot capture requires the Windows desktop app')),

  readClipboardText: () =>
    call<string>('read_clipboard_text', undefined, () => ''),

  writeClipboardText: (text: string) =>
    call<void>('write_clipboard_text', { text }, () => undefined),

  writeClipboardImage: (imagePath?: string, imageDataUrl?: string) =>
    call<void>(
      'write_clipboard_image',
      { imagePath: imagePath ?? null, imageDataUrl: imageDataUrl ?? null },
      () => undefined
    ),

  /** Current clipboard as text, copied files, or bitmap image (native Win32 clipboard). */
  readClipboardEntry: () =>
    call<{
      kind: 'text' | 'files' | 'image';
      text: string;
      files: string[];
      image_data_url?: string;
      image_path?: string;
      image_width?: number;
      image_height?: number;
    } | null>('read_clipboard_entry', undefined, () => null),

  /** Full-screen warm-white "flashlight" window on the island's monitor. */
  setScreenLight: (on: boolean) => call<boolean>('set_screen_light', { on }, () => on),
  /** "Pin full screen": opens / closes the fullscreen music player window. */
  setMediaFullscreen: (on: boolean) => call<boolean>('set_media_fullscreen', { on }, () => on),
  /** The player starts to fade out: what is behind it is about to be seen again. */
  mediaFullscreenLeaving: () => call<void>('media_fullscreen_leaving', undefined, () => undefined),

  /** Friendly names of the default Windows playback / recording devices. */
  getAudioDevices: () =>
    call<{ output: string | null; input: string | null }>('get_audio_devices', undefined, () => ({
      output: 'Speakers (Realtek Audio)',
      input: 'Microphone Array (Realtek Audio)',
    })),

  getSystemMonitorSnapshot: () =>
    call<SystemMonitorSnapshot>('get_system_monitor_snapshot', undefined, () => ({
      cpu_percent: previewIslandState.telemetry.cpu_usage_percent,
      ram_percent: previewIslandState.telemetry.memory_usage_percent,
      gpu_percent: null,
      gpu_temp_c: null,
      disk_bytes_per_sec: 0,
      net_bytes_per_sec: 0,
      processes: [],
    })),

  terminateProcessGroup: (pids: number[], key: string) =>
    call<number>('terminate_process_group', { pids, key }, () => 0),

  openTaskManager: () => call<void>('open_task_manager', undefined, () => undefined),

  getScreenTimeReport: () =>
    call<ScreenTimeReport>('get_screen_time_report', undefined, () => ({
      today_key: new Date().toISOString().slice(0, 10),
      today_total_foreground_secs: 0,
      week_total_foreground_secs: 0,
      days: [],
      week_apps: [],
    })),

  clearScreenTimeData: () => call<void>('clear_screen_time_data', undefined, () => undefined),

  getQuickControlsSnapshot: () =>
    call<QuickControlsSnapshot>('get_quick_controls_snapshot', undefined, () => ({
      volume_percent: previewIslandState.telemetry.volume_percent,
      muted: previewIslandState.telemetry.muted,
      mic_muted: !previewIslandState.telemetry.mic_active,
      mic_volume_percent: 100,
      brightness_percent: previewIslandState.telemetry.brightness_percent ?? 80,
      brightness_supported: previewIslandState.telemetry.brightness_supported ?? true,
      output_devices: [
        { id: 'default', name: 'Speakers (Realtek Audio)', is_default: true },
      ],
      input_devices: [
        { id: 'default-mic', name: 'Microphone Array', is_default: true },
      ],
      bluetooth_on: null,
      wifi_on: null,
      airplane_mode: false,
      energy_saver: false,
      live_captions: false,
      night_light: null,
      dark_mode: true,
    })),

  setDefaultAudioOutputDevice: (deviceId: string) =>
    call<void>('set_default_audio_output_device', { deviceId }, () => undefined),

  setDefaultAudioInputDevice: (deviceId: string) =>
    call<void>('set_default_audio_input_device', { deviceId }, () => undefined),

  setMicVolume: (percent: number) =>
    call<number>('set_mic_volume', { percent }, () => percent),

  getAudioMixerSessions: () =>
    call<AudioMixerSession[]>('get_audio_mixer_sessions', undefined, () => []),

  setAudioSessionVolume: (payload: {
    sessionId: string;
    volumePercent?: number;
    muted?: boolean;
  }) => call<void>('set_audio_session_volume', payload, () => undefined),

  listWifiNetworks: (triggerScan = false) =>
    call<WifiNetworksResponse>('list_wifi_networks', { triggerScan }, () => ({
      wifi_on: true,
      connected_ssid: null,
      networks: [],
    })),

  connectWifiNetwork: (payload: {
    ssid: string;
    password?: string;
    authLabel?: string;
  }) => call<void>('connect_wifi_network', payload, () => undefined),

  disconnectWifiNetwork: () =>
    call<void>('disconnect_wifi_network', undefined, () => undefined),

  listBluetoothDevices: (scan = false) =>
    call<BluetoothDevicesResponse>('list_bluetooth_devices', { scan }, () => ({
      bluetooth_on: true,
      devices: [],
    })),

  connectBluetoothDevice: (address: string, connect: boolean) =>
    call<boolean>('connect_bluetooth_device', { address, connect }, () => connect),

  toggleBluetoothRadio: () => call<boolean | null>('toggle_bluetooth_radio', undefined, () => null),

  toggleWifiRadio: () => call<boolean | null>('toggle_wifi_radio', undefined, () => null),

  toggleNightLight: () => call<boolean | null>('toggle_night_light', undefined, () => null),

  toggleLiveCaptions: () => call<boolean>('toggle_live_captions', undefined, () => false),

  toggleEnergySaver: () => call<boolean>('toggle_energy_saver', undefined, () => false),

  openWindowsSettingsPage: (page: string) =>
    call<void>('open_windows_settings_page', { page }, () => undefined),

  setTrayLanguage: (locale: string) =>
    call<void>('set_tray_language', { locale }, () => undefined),

  takePendingTrayQuickSettings: () =>
    call<boolean>('take_pending_tray_quick_settings', undefined, () => false),

  setIslandInputFocus: (active: boolean) =>
    call<void>('set_island_input_focus', { active }, () => undefined),

  getPlaybackQueue: () =>
    call<PlaybackQueueSnapshot>('get_playback_queue', undefined, emptyQueueSnapshot),

  pickAudioTargets: (pickFolder: boolean) =>
    call<string[]>('pick_audio_targets', { pickFolder }, () => []),

  queueAddPaths: (
    paths: string[],
    target: QueueInsertTarget,
    contextLabel?: string | null,
    allowDuplicates = false
  ) =>
    call<PlaybackQueueSnapshot>(
      'queue_add_paths',
      { paths, target, contextLabel: contextLabel ?? null, allowDuplicates },
      emptyQueueSnapshot
    ),

  queuePlayNow: (trackId: string) =>
    call<PlaybackQueueSnapshot>('queue_play_now', { trackId }, emptyQueueSnapshot),

  queueRemove: (section: QueueSection, trackId: string) =>
    call<PlaybackQueueSnapshot>('queue_remove', { section, trackId }, emptyQueueSnapshot),

  queueClear: (includeContext = false) =>
    call<PlaybackQueueSnapshot>('queue_clear', { includeContext }, emptyQueueSnapshot),

  queueReorder: (section: QueueSection, fromIndex: number, toIndex: number) =>
    call<PlaybackQueueSnapshot>(
      'queue_reorder',
      { section, fromIndex, toIndex },
      emptyQueueSnapshot
    ),

  queueTransport: (
    action:
      | 'play'
      | 'pause'
      | 'toggle'
      | 'next'
      | 'previous'
      | 'shuffle'
      | 'repeat'
      | 'seek',
    positionSeconds?: number
  ) =>
    call<PlaybackQueueSnapshot>(
      'queue_transport',
      { action, positionSeconds: positionSeconds ?? null },
      emptyQueueSnapshot
    ),

  queueRefreshAvailability: () =>
    call<PlaybackQueueSnapshot>('queue_refresh_availability', undefined, emptyQueueSnapshot),

  getQueueTrackArtwork: (trackId: string) =>
    call<string | null>('get_queue_track_artwork', { trackId }, () => null),

  getSpotifyAuthStatus: () =>
    call<SpotifyAuthStatus>('get_spotify_auth_status', undefined, () => ({
      configured_client_id: false,
      connected: false,
      has_playback_scope: false,
      availability: 'disconnected',
      redirect_uri: 'http://127.0.0.1:43821/callback',
    })),

  configureSpotifyClient: (clientId: string) =>
    call<SpotifyAuthStatus>('configure_spotify_client', { clientId }, () => ({
      configured_client_id: Boolean(clientId.trim()),
      connected: false,
      has_playback_scope: false,
      availability: 'disconnected',
      redirect_uri: 'http://127.0.0.1:43821/callback',
    })),

  connectSpotifyOAuth: () =>
    call<SpotifyAuthStatus>('connect_spotify_oauth', undefined, () => ({
      configured_client_id: false,
      connected: false,
      has_playback_scope: false,
      availability: 'disconnected',
      redirect_uri: 'http://127.0.0.1:43821/callback',
    })),

  disconnectSpotifyOAuth: () =>
    call<SpotifyAuthStatus>('disconnect_spotify_oauth', undefined, () => ({
      configured_client_id: false,
      connected: false,
      has_playback_scope: false,
      availability: 'disconnected',
      redirect_uri: 'http://127.0.0.1:43821/callback',
    })),

  refreshExternalQueue: () =>
    call<PlaybackQueueSnapshot>('refresh_external_queue', undefined, emptyQueueSnapshot),

  getNotificationCenterSnapshot: () =>
    call<NotificationCenterSnapshot>('get_notification_center_snapshot', undefined, () => ({
      notifications: [],
      unreadCount: 0,
      listener: {
        state: 'package_identity_required',
        hasPackageIdentity: false,
        permissionGranted: false,
        receivedCount: 0,
        activeWindowsCount: 0,
        preferences: {
          privacyHidePreviews: false,
          retentionMaxRecords: 200,
          retentionMaxDays: 14,
          excludedAppIds: [],
        },
      },
    })),

  getNotificationListenerStatus: () =>
    call<NotificationListenerSnapshot>('get_notification_listener_status', undefined, () => ({
      state: 'package_identity_required',
      hasPackageIdentity: false,
      permissionGranted: false,
      receivedCount: 0,
      activeWindowsCount: 0,
      preferences: {
        privacyHidePreviews: false,
        retentionMaxRecords: 200,
        retentionMaxDays: 14,
        excludedAppIds: [],
      },
    })),

  requestNotificationAccess: () =>
    call<NotificationListenerSnapshot>('request_notification_access', undefined, () => ({
      state: 'package_identity_required',
      hasPackageIdentity: false,
      permissionGranted: false,
      receivedCount: 0,
      activeWindowsCount: 0,
      preferences: {
        privacyHidePreviews: false,
        retentionMaxRecords: 200,
        retentionMaxDays: 14,
        excludedAppIds: [],
      },
    })),

  startNotificationListener: () =>
    call<NotificationListenerSnapshot>('start_notification_listener', undefined, () => ({
      state: 'package_identity_required',
      hasPackageIdentity: false,
      permissionGranted: false,
      receivedCount: 0,
      activeWindowsCount: 0,
      preferences: {
        privacyHidePreviews: false,
        retentionMaxRecords: 200,
        retentionMaxDays: 14,
        excludedAppIds: [],
      },
    })),

  stopNotificationListener: () =>
    call<NotificationListenerSnapshot>('stop_notification_listener', undefined, () => ({
      state: 'stopped',
      hasPackageIdentity: false,
      permissionGranted: false,
      receivedCount: 0,
      activeWindowsCount: 0,
      preferences: {
        privacyHidePreviews: false,
        retentionMaxRecords: 200,
        retentionMaxDays: 14,
        excludedAppIds: [],
      },
    })),

  markNotificationRead: (id: string, read = true) =>
    call<void>('mark_notification_read', { id, read }, () => undefined),

  markAllNotificationsRead: () =>
    call<void>('mark_all_notifications_read', undefined, () => undefined),

  dismissNotificationRecord: (id: string, removeFromWindows = true) =>
    call<void>('dismiss_notification_record', { id, removeFromWindows }, () => undefined),

  clearNotificationGroup: (groupKey: string) =>
    call<void>('clear_notification_group', { groupKey }, () => undefined),

  clearAllNotifications: () =>
    call<void>('clear_all_notifications', undefined, () => undefined),

  openNotificationSource: (id: string) =>
    call<void>('open_notification_source', { id }, () => undefined),

  updateNotificationPreferences: (preferences: NotificationPreferences) =>
    call<NotificationPreferences>('update_notification_preferences', { preferences }, () => preferences),

  onNotificationCenterChanged: async (
    handler: (snapshot: NotificationCenterSnapshot) => void,
  ): Promise<UnlistenFn> => {
    if (!isTauriRuntime()) return () => undefined;
    return listen<NotificationCenterSnapshot>('notifications:center-updated', (ev) => {
      handler(ev.payload);
    });
  },

  onNotificationListenerStatusChanged: async (
    handler: (snapshot: NotificationListenerSnapshot) => void,
  ): Promise<UnlistenFn> => {
    if (!isTauriRuntime()) return () => undefined;
    return listen<NotificationListenerSnapshot>('notifications:listener-status', (ev) => {
      handler(ev.payload);
    });
  },

  // ── Universal Music Importer / Music Library ────────────────────────────────
  musicImportDetect: (input: string) =>
    call<DetectedResource>('music_import_detect', { input }, desktopOnly),

  musicImportPrepare: (jobId: string, input: string) =>
    call<ImportPreview>('music_import_prepare', { jobId, input }, desktopOnly),

  /** `title` names a pasted song list; real playlists keep the name their service gave them. */
  musicImportCommit: (jobId: string, title?: string) =>
    call<ImportedPlaylist>('music_import_commit', { jobId, title: title ?? null }, desktopOnly),

  musicImportCancel: (jobId: string) =>
    call<boolean>('music_import_cancel', { jobId }, () => false),

  musicImportSettings: () =>
    call<MusicImportSettings>('music_import_settings', undefined, desktopOnly),

  musicImportSetYoutubeKey: (apiKey: string | null) =>
    call<MusicImportSettings>('music_import_set_youtube_key', { apiKey }, desktopOnly),

  musicImportSetSoundcloudCredentials: (clientId: string | null, clientSecret: string | null) =>
    call<MusicImportSettings>(
      'music_import_set_soundcloud_credentials',
      { clientId, clientSecret },
      desktopOnly
    ),

  musicImportAccountPlaylists: (provider: MusicProviderKind) =>
    call<AccountPlaylist[]>('music_import_account_playlists', { provider }, () => []),

  /** Opens the provider's page for creating app credentials (fixed address per provider). */
  musicImportOpenSetup: (provider: MusicProviderKind) =>
    call<void>('music_import_open_setup', { provider }, () => undefined),

  musicImportReadShortcut: (path: string) =>
    call<string>('music_import_read_shortcut', { path }, desktopOnly),

  musicLibraryList: (query: LibraryQuery) =>
    call<ImportedPlaylist[]>('music_library_list', { query }, () => []),

  musicLibraryTracks: (playlistId: string, offset: number, limit: number) =>
    call<ImportedTrack[]>('music_library_tracks', { playlistId, offset, limit }, () => []),

  musicLibraryDelete: (playlistId: string) =>
    call<boolean>('music_library_delete', { playlistId }, () => false),

  musicLibraryOpen: (playlistId: string, trackId?: string | null) =>
    call<void>('music_library_open', { playlistId, trackId: trackId ?? null }, desktopOnly),

  onMusicImportProgress: async (handler: (progress: ImportProgress) => void): Promise<UnlistenFn> => {
    if (!isTauriRuntime()) return () => undefined;
    return listen<ImportProgress>('music-import:progress', (ev) => handler(ev.payload));
  },

  onMusicLibraryChanged: async (handler: () => void): Promise<UnlistenFn> => {
    if (!isTauriRuntime()) return () => undefined;
    return listen('music-library:changed', () => handler());
  },
};
