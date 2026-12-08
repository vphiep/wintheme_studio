import { invoke } from '@tauri-apps/api/core';
import type {
  AppPreferences,
  AuditLogEntry,
  BackupRecord,
  CurrentAppearanceSnapshot,
  MonitorWallpaperInfo,
  SystemDiagnostics,
} from '../types/settings';
import type {
  BrowserMediaContext,
  DisplayBounds,
  DynamicIslandConfig,
  DynamicIslandMode,
  DynamicIslandState,
  InstalledAppShortcut,
  LiquidGlassWorkspace,
  MediaSessionInfo,
  SystemTelemetry,
} from '../types/liquidGlass';
import type {
  IconsConfig,
  StartMenuConfig,
  TaskbarConfig,
  ThemeApplyPlan,
  ThemeMode,
  ThemeRecord,
  WallpaperMode,
} from '../types/theme';

export function isTauriRuntime(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

// Browser-only preview state used exclusively when viewing Vite outside the Tauri shell.
let previewAppearance: CurrentAppearanceSnapshot = {
  app_mode: 'dark',
  system_mode: 'dark',
  accent_color: '#00E5FF',
  transparency_enabled: true,
  colorize_titlebars: true,
  colorize_taskbar: false,
  window_corners: 'rounded',
  wallpaper_mode: 'fill',
  taskbar: {
    alignment: 'center',
    transparency: true,
    auto_hide: false,
    search_mode: 'icon_only',
    show_widgets: false,
    show_task_view: true,
    multi_monitor_mode: 'all',
  },
  start_menu: {
    layout: 'more_pins',
    show_recommendations: false,
  },
  icons: {
    show_this_pc: true,
    show_recycle_bin: true,
    show_user_files: false,
    show_network: false,
    show_control_panel: false,
    overrides: {},
  },
};

let previewThemes: ThemeRecord[] = [
  {
    id: 'cyberpunk-neon',
    package_dir: 'themes/cyberpunk',
    is_builtin: true,
    is_active: true,
    last_applied_at: new Date().toISOString(),
    manifest: {
      schema_version: '1.0.0',
      id: 'cyberpunk-neon',
      name: 'Cyberpunk Neon',
      version: '1.0.0',
      author: 'WinTheme Studio',
      description:
        'High-contrast obsidian glass surfaces accented with electric cyan highlights and centered minimalist taskbar.',
      category: 'Cyberpunk',
      tags: ['dark', 'cyan', 'neon', 'glassmorphism'],
      compatibility: { min_windows_build: 22621, recommended_third_party: ['windhawk'] },
      appearance: {
        mode: 'dark',
        system_mode: 'dark',
        accent_color: '#00E5FF',
        colorize_titlebars: true,
        colorize_taskbar: false,
        transparency: true,
        window_corners: 'rounded',
        wallpaper_mode: 'fill',
      },
      taskbar: {
        alignment: 'center',
        transparency: true,
        auto_hide: false,
        search_mode: 'icon_only',
        show_widgets: false,
        show_task_view: true,
        multi_monitor_mode: 'all',
      },
      start_menu: { layout: 'more_pins', show_recommendations: false },
    },
  },
  {
    id: 'obsidian-glass',
    package_dir: 'themes/obsidian-glass',
    is_builtin: true,
    is_active: false,
    manifest: {
      schema_version: '1.0.0',
      id: 'obsidian-glass',
      name: 'Obsidian Glass',
      version: '1.0.0',
      author: 'WinTheme Studio',
      description:
        'Ultra-clean monochrome slate-blue and obsidian frosted glass aesthetic with zero visual clutter.',
      category: 'Glassmorphism',
      tags: ['obsidian', 'slate', 'frosted', 'minimal'],
      compatibility: { min_windows_build: 22621, recommended_third_party: ['translucenttb'] },
      appearance: {
        mode: 'dark',
        system_mode: 'dark',
        accent_color: '#60A5FA',
        colorize_titlebars: false,
        colorize_taskbar: false,
        transparency: true,
        window_corners: 'rounded',
        wallpaper_mode: 'fill',
      },
      taskbar: {
        alignment: 'center',
        transparency: true,
        auto_hide: false,
        search_mode: 'icon_only',
        show_widgets: false,
        show_task_view: false,
        multi_monitor_mode: 'main_and_open',
      },
      start_menu: { layout: 'more_pins', show_recommendations: false },
    },
  },
  {
    id: 'minimalist-arctic',
    package_dir: 'themes/minimalist',
    is_builtin: true,
    is_active: false,
    manifest: {
      schema_version: '1.0.0',
      id: 'minimalist-arctic',
      name: 'Minimalist Arctic',
      version: '1.0.0',
      author: 'WinTheme Studio',
      description:
        'Crisp daylight Windows 11 layout with subtle steel-blue accents and left-aligned productivity taskbar.',
      category: 'Minimalist',
      tags: ['light', 'clean', 'productivity', 'arctic'],
      compatibility: { min_windows_build: 22000, recommended_third_party: [] },
      appearance: {
        mode: 'light',
        system_mode: 'light',
        accent_color: '#0078D4',
        colorize_titlebars: false,
        colorize_taskbar: false,
        transparency: true,
        window_corners: 'rounded',
        wallpaper_mode: 'fill',
      },
      taskbar: {
        alignment: 'left',
        transparency: true,
        auto_hide: false,
        search_mode: 'search_box',
        show_widgets: true,
        show_task_view: true,
        multi_monitor_mode: 'all',
      },
      start_menu: { layout: 'default', show_recommendations: true },
    },
  },
];

let previewBackups: BackupRecord[] = [
  {
    id: 'baseline-preview',
    label: 'Initial Windows 11 Baseline',
    scope: 'full',
    is_baseline: true,
    created_at: new Date().toISOString(),
    snapshot: { ...previewAppearance, accent_color: '#0078D4' },
  },
];

let previewAuditLogs: AuditLogEntry[] = [
  {
    id: 1,
    action: 'capture_baseline',
    target: 'baseline-preview',
    status: 'success',
    details: 'Captured initial Windows 11 appearance baseline',
    backup_id: 'baseline-preview',
    created_at: new Date().toISOString(),
  },
];

let previewPrefs: AppPreferences = {
  auto_backup_before_apply: true,
  confirm_risky_operations: true,
  live_preview_enabled: true,
  third_party_warnings_enabled: true,
  start_with_windows: false,
  start_minimized: false,
  minimize_to_tray: true,
  close_to_tray: true,
  show_tray_icon: true,
};

let previewWorkspace: LiquidGlassWorkspace = {
  active_material: 'regular',
  adaptive_wallpaper_tint: true,
  island: {
    enabled: true,
    overlay_window_open: false,
    material: 'dark',
    monitor_index: 0,
    anchor: 'center',
    top_offset_px: 12,
    auto_collapse_seconds: 3,
    respect_fullscreen: true,
    audio_visualization_enabled: true,
    visualization_fps: 30,
    system_hud_enabled: true,
    hide_windows_osd: false,
    appearance_mode: 'adaptive',
    enable_hover_expansion: true,
    hover_delay_ms: 240,
    notification_duration_ms: 4500,
    animation_speed: 1.0,
    idle_width: 264,
    idle_height: 40,
    expanded_width: 476,
    expanded_height: 316,
    corner_radius: 26,
    auto_activity_switching: true,
    default_media_presentation: 'compact_pill',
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
  dock: {
    enabled: true,
    material: 'thin',
    position: 'bottom',
    icon_size: 46,
    icon_spacing: 10,
    magnification_scale: 1.45,
    auto_hide: false,
    monitor_index: 0,
    shortcuts: [
      { id: 'explorer', label: 'Explorer', target: 'explorer.exe', accent: '#38BDF8', icon_key: 'folder' },
      { id: 'terminal', label: 'Terminal', target: 'wt.exe', accent: '#34D399', icon_key: 'terminal' },
      { id: 'notepad', label: 'Notes', target: 'notepad.exe', accent: '#FBBF24', icon_key: 'notes' },
      { id: 'settings', label: 'Settings', target: 'ms-settings:', accent: '#60A5FA', icon_key: 'settings' },
      { id: 'taskmgr', label: 'Activity', target: 'taskmgr.exe', accent: '#A78BFA', icon_key: 'activity' },
    ],
  },
  widgets: [
    {
      id: 'widget-clock',
      kind: 'clock',
      title: 'Clock',
      enabled: true,
      material: 'thin',
      x: 32,
      y: 78,
      width: 270,
      height: 152,
    },
    {
      id: 'widget-calendar',
      kind: 'calendar',
      title: 'Calendar',
      enabled: true,
      material: 'regular',
      x: 32,
      y: 250,
      width: 270,
      height: 244,
    },
    {
      id: 'widget-system',
      kind: 'system',
      title: 'System Monitor',
      enabled: true,
      material: 'regular',
      x: 322,
      y: 78,
      width: 288,
      height: 176,
    },
  ],
};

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

export const tauriClient = {
  getSystemDiagnostics: () =>
    call<SystemDiagnostics>('get_system_diagnostics', undefined, () => ({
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
      third_party_tools: [
        {
          id: 'windhawk',
          name: 'Windhawk',
          installed: false,
          running: false,
          role: 'Modular XAML Taskbar & Start Menu Styler',
          conflicts_with: ['translucenttb', 'startallback', 'explorerpatcher'],
        },
        {
          id: 'translucenttb',
          name: 'TranslucentTB',
          installed: false,
          running: false,
          role: 'Stock Taskbar Clear / Acrylic Transparency',
          conflicts_with: ['windhawk', 'startallback', 'explorerpatcher'],
        },
        {
          id: 'startallback',
          name: 'StartAllBack',
          installed: false,
          running: false,
          role: 'Classic Taskbar & Start Menu Replacement',
          conflicts_with: ['explorerpatcher', 'translucenttb'],
        },
        {
          id: 'explorerpatcher',
          name: 'ExplorerPatcher',
          installed: false,
          running: false,
          role: 'Legacy Shell & Taskbar Patcher',
          conflicts_with: ['startallback', 'translucenttb'],
        },
      ],
      conflicts: [],
      active_theme_id: previewThemes.find((t) => t.is_active)?.id,
      has_baseline_backup: previewBackups.some((b) => b.is_baseline),
    })),

  listThemes: () => call<ThemeRecord[]>('list_themes', undefined, () => [...previewThemes]),

  previewTheme: (themeId: string) =>
    call<ThemeApplyPlan>('preview_theme', { themeId }, () => {
      const target = previewThemes.find((t) => t.id === themeId)!;
      return {
        theme_id: target.id,
        theme_name: target.manifest.name,
        changes: [
          {
            domain: 'Appearance',
            setting: 'App Mode',
            current_value: previewAppearance.app_mode,
            target_value: target.manifest.appearance.mode,
            native_supported: true,
          },
          {
            domain: 'Appearance',
            setting: 'Accent Color',
            current_value: previewAppearance.accent_color,
            target_value: target.manifest.appearance.accent_color,
            native_supported: true,
          },
          {
            domain: 'Taskbar',
            setting: 'Alignment',
            current_value: previewAppearance.taskbar.alignment,
            target_value: target.manifest.taskbar?.alignment ?? 'center',
            native_supported: true,
          },
        ],
        warnings:
          target.manifest.compatibility.recommended_third_party.length > 0
            ? [
                `Optional glassmorphism enhancements rely on: ${target.manifest.compatibility.recommended_third_party.join(', ')}`,
              ]
            : [],
        requires_confirmation: false,
      };
    }),

  applyTheme: (themeId: string) =>
    call<ThemeRecord>('apply_theme', { themeId }, () => {
      const target = previewThemes.find((t) => t.id === themeId)!;
      previewThemes = previewThemes.map((t) => ({
        ...t,
        is_active: t.id === themeId,
        last_applied_at: t.id === themeId ? new Date().toISOString() : t.last_applied_at,
      }));
      previewAppearance = {
        ...previewAppearance,
        app_mode: target.manifest.appearance.mode,
        system_mode: target.manifest.appearance.system_mode ?? target.manifest.appearance.mode,
        accent_color: target.manifest.appearance.accent_color,
        transparency_enabled: target.manifest.appearance.transparency,
        colorize_titlebars: target.manifest.appearance.colorize_titlebars,
        colorize_taskbar: target.manifest.appearance.colorize_taskbar,
        taskbar: target.manifest.taskbar ?? previewAppearance.taskbar,
        start_menu: target.manifest.start_menu ?? previewAppearance.start_menu,
      };
      previewAuditLogs = [
        {
          id: previewAuditLogs.length + 1,
          action: 'apply_theme',
          target: themeId,
          status: 'success',
          details: `Applied theme '${target.manifest.name}' (Preview Mode)`,
          created_at: new Date().toISOString(),
        },
        ...previewAuditLogs,
      ];
      return previewThemes.find((t) => t.id === themeId)!;
    }),

  getCurrentAppearance: () =>
    call<CurrentAppearanceSnapshot>('get_current_appearance', undefined, () => ({
      ...previewAppearance,
    })),

  updateAppearance: (payload: {
    app_mode: ThemeMode;
    system_mode: ThemeMode;
    accent_color: string;
    transparency_enabled: boolean;
    colorize_titlebars: boolean;
    colorize_taskbar: boolean;
  }) =>
    call<CurrentAppearanceSnapshot>('update_appearance', { payload }, () => {
      previewAppearance = { ...previewAppearance, ...payload };
      return { ...previewAppearance };
    }),

  updateTaskbar: (config: TaskbarConfig) =>
    call<{ config: TaskbarConfig; warnings: string[] }>('update_taskbar', { config }, () => {
      previewAppearance = { ...previewAppearance, taskbar: config };
      return { config, warnings: [] };
    }),

  updateStartMenu: (config: StartMenuConfig) =>
    call<StartMenuConfig>('update_start_menu', { config }, () => {
      previewAppearance = { ...previewAppearance, start_menu: config };
      return config;
    }),

  listMonitors: () =>
    call<MonitorWallpaperInfo[]>('list_monitors', undefined, () => [
      {
        monitor_id: '\\\\?\\DISPLAY#PRIMARY',
        device_name: 'Display 1 (Primary)',
        wallpaper_path: previewAppearance.wallpaper_path,
        width: 2560,
        height: 1440,
        is_primary: true,
      },
    ]),

  pickWallpaperFile: () =>
    call<string | null>('pick_wallpaper_file', undefined, () => null),

  setWallpaper: (path: string, monitorId: string | undefined, mode: WallpaperMode) =>
    call<MonitorWallpaperInfo[]>('set_wallpaper', { path, monitorId, mode }, () => {
      previewAppearance = { ...previewAppearance, wallpaper_path: path, wallpaper_mode: mode };
      return [
        {
          monitor_id: '\\\\?\\DISPLAY#PRIMARY',
          device_name: 'Display 1 (Primary)',
          wallpaper_path: path,
          width: 2560,
          height: 1440,
          is_primary: true,
        },
      ];
    }),

  updateDesktopIcons: (icons: IconsConfig) =>
    call<IconsConfig>('update_desktop_icons', { icons }, () => {
      previewAppearance = { ...previewAppearance, icons };
      return icons;
    }),

  listBackups: () => call<BackupRecord[]>('list_backups', undefined, () => [...previewBackups]),

  createBackup: (label: string) =>
    call<BackupRecord>('create_backup', { label }, () => {
      const rec: BackupRecord = {
        id: `snap-${Date.now()}`,
        label,
        scope: 'manual',
        is_baseline: false,
        created_at: new Date().toISOString(),
        snapshot: { ...previewAppearance },
      };
      previewBackups = [rec, ...previewBackups];
      return rec;
    }),

  restoreBackup: (backupId: string) =>
    call<CurrentAppearanceSnapshot>('restore_backup', { backupId }, () => {
      const found = previewBackups.find((b) => b.id === backupId);
      if (found) {
        previewAppearance = { ...found.snapshot };
      }
      return { ...previewAppearance };
    }),

  restoreWindowsDefaults: () =>
    call<CurrentAppearanceSnapshot>('restore_windows_defaults', undefined, () => {
      previewAppearance = {
        ...previewAppearance,
        app_mode: 'dark',
        system_mode: 'dark',
        accent_color: '#0078D4',
        transparency_enabled: true,
        colorize_titlebars: false,
        colorize_taskbar: false,
        taskbar: {
          alignment: 'center',
          transparency: true,
          auto_hide: false,
          search_mode: 'icon_only',
          show_widgets: true,
          show_task_view: true,
          multi_monitor_mode: 'all',
        },
      };
      return { ...previewAppearance };
    }),

  listAuditLogs: () =>
    call<AuditLogEntry[]>('list_audit_logs', undefined, () => [...previewAuditLogs]),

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

  getIslandState: () =>
    call<DynamicIslandState>('get_island_state', undefined, () => ({ ...previewIslandState })),

  setIslandMode: (mode: DynamicIslandMode) =>
    call<DynamicIslandState>('set_island_mode', { mode }, () => {
      previewIslandState = { ...previewIslandState, mode };
      return previewIslandState;
    }),

  updateIslandConfig: (config: DynamicIslandConfig) =>
    call<DynamicIslandState>('update_island_config', { config }, () => {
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

  dismissIslandNotification: (notificationId?: string | null) =>
    call<DynamicIslandState>(
      'dismiss_island_notification',
      { notificationId: notificationId ?? null },
      () => {
        const queue = [...(previewIslandState.notification_queue ?? [])];
        const nextActive = queue.pop();
        previewIslandState = {
          ...previewIslandState,
          active_notification: nextActive,
          notification_queue: queue,
          mode: nextActive
            ? 'notification'
            : previewIslandState.media.has_session && previewIslandState.media.is_playing
            ? 'media'
            : 'compact',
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

  revealIslandWindow: () =>
    call<void>('reveal_island_window', undefined, () => undefined),

  /** The overlay finished its exit animation: the backend may now close the window. */
  finishIslandExit: (generation: number) =>
    call<void>('finish_island_exit', { generation }, () => undefined),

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

  getIslandCursorPos: () =>
    call<[number, number] | null>('get_island_cursor_pos', undefined, () => null),

  listDisplayBounds: () =>
    call<DisplayBounds[]>('list_display_bounds', undefined, () => [
      { index: 0, x: 0, y: 0, width: 2560, height: 1440, is_primary: true },
    ]),

  launchDesktopShell: (monitorIndex = 0) =>
    call<boolean>('launch_desktop_shell', { monitorIndex }, () => true),

  closeDesktopShell: () =>
    call<boolean>('close_desktop_shell', undefined, () => false),

  getDesktopShellStatus: () =>
    call<boolean>('get_desktop_shell_status', undefined, () => false),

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
      { name: 'File Explorer', target: 'explorer.exe' },
      { name: 'Windows Terminal', target: 'wt.exe' },
      { name: 'Notepad', target: 'notepad.exe' },
      { name: 'Windows Settings', target: 'ms-settings:' },
      { name: 'Task Manager', target: 'taskmgr.exe' },
    ]),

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

  triggerScreenshot: () =>
    call<void>('trigger_screenshot', undefined, () => undefined),

  readClipboardText: () =>
    call<string>('read_clipboard_text', undefined, () => ''),

  writeClipboardText: (text: string) =>
    call<void>('write_clipboard_text', { text }, () => undefined),

  /** Current clipboard as text or a copied file list (native Win32 clipboard). */
  readClipboardEntry: () =>
    call<{ kind: 'text' | 'files'; text: string; files: string[] } | null>(
      'read_clipboard_entry',
      undefined,
      () => null
    ),

  /** Full-screen warm-white "flashlight" window on the island's monitor. */
  setScreenLight: (on: boolean) => call<boolean>('set_screen_light', { on }, () => on),

  /** Friendly names of the default Windows playback / recording devices. */
  getAudioDevices: () =>
    call<{ output: string | null; input: string | null }>('get_audio_devices', undefined, () => ({
      output: 'Speakers (Realtek Audio)',
      input: 'Microphone Array (Realtek Audio)',
    })),

  /** Lower-case executable names of running processes (for dock running indicators). */
  getRunningProcesses: () =>
    call<string[]>('get_running_processes', undefined, () => ['explorer.exe']),

  setTrayLanguage: (locale: string) =>
    call<void>('set_tray_language', { locale }, () => undefined),

  takePendingTrayQuickSettings: () =>
    call<boolean>('take_pending_tray_quick_settings', undefined, () => false),
};
