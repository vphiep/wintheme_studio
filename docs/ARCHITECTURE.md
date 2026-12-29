# WinTheme Studio — System Architecture (Liquid Glass Edition)

## 1. Module Structure

```text
src-tauri/src/
  main.rs                 # Entrypoint -> wintheme_studio_lib::run()
  lib.rs                  # Tauri Builder, window lifecycle, command & event setup
  errors/mod.rs           # Typed AppError + IPC ErrorPayload
  models/
    theme.rs              # ThemeManifest, ThemeRecord, ThemeApplyPlan
    settings.rs           # SystemDiagnostics, BackupRecord, AuditLogEntry
    liquid_glass.rs       # GlassMaterialConfig, DynamicIslandConfig/State, DockConfig, WidgetConfig
  security/
    mod.rs                # Static HKCU Registry Allowlist + Theme Package Security Scanner
  storage/
    database.rs           # SQLite persistence (themes, backups, audit_logs, glass/island/widget state)
    filesystem.rs         # Safe path containment & theme directory validation
  platform/
    registry.rs           # Allowlisted HKCU & read-only HKLM Win32 Registry access
    displays.rs           # EnumDisplayMonitors + IDesktopWallpaper monitor geometry & DPI
    win32.rs              # Windows build probe, DwmSetWindowAttribute, WM_SETTINGCHANGE, reduced motion
    telemetry.rs          # Battery (GetSystemPowerStatus), network & system status snapshot
    audio_viz.rs          # WASAPI loopback capture, FFT, bands, beat & tone detection
    spectrum_buffer.rs    # Audio frames to the pages through WebView2 shared memory
    media_session.rs      # GSMTC sessions: metadata, artwork, playback state
  windows/
    island_window.rs      # Dedicated floating Dynamic Island WebviewWindow lifecycle & monitor placement
    media_fullscreen.rs   # Fullscreen music player window: open/close, stepping aside, what it covers
    fullscreen_frame.rs   # Keeps that window exactly on its screen (resolution, DPI, unplugged screens)
  events/
    mod.rs                # Typed Tauri event emitters (island, telemetry, theme)
  services/
    theme_service.rs      # Theme sync, diff planning, atomic apply
    backup_service.rs     # First-run baseline, pre-mutation snapshots, rollback
    island_service.rs     # Dynamic Island state machine, notifications & window positioning
  commands/
    theme.rs, appearance.rs, taskbar.rs, wallpaper.rs, icons.rs, backup.rs, system.rs, island.rs

frontend/src/
  design-system/          # tokens.ts, materials.ts
  components/
    animations/           # Unified Motion Engine (presets, MotionSurface)
    glass/                # GlassPanel, GlassButton, GlassToggle, GlassBadge, GlassModal
    island/               # DynamicIsland (all 6 states) + DynamicIslandOverlay window root
    dock/                 # Floating Glass Dock with cursor magnification & running indicators
    widgets/              # Interactive Glass Widgets (Clock, System Perf, Battery, Quick Settings, Media)
    panels/               # LiveDesktopPreview, ThemePlanModal, SafetyBanner
  stores/                 # Zustand centralized state + Tauri event synchronization
  services/               # Typed Tauri IPC client + standalone browser preview fallback
  pages/                  # Dashboard, Liquid Glass Studio, Dynamic Island, Glass Dock, Widgets, Themes, Taskbar, Start Menu, Appearance, Wallpapers, Icons, Settings
  layouts/                # AppShell, TitleBar, Sidebar
```

## 2. Native Core and Web UI

The native side owns what Windows owns; the pages own everything that is drawn.

| Native (Rust / Win32) | WebView2 (React, Three.js) |
| --- | --- |
| Window lifecycle, screens, DPI, focus, stacking | Fullscreen player, Personalization Studio, layout editor |
| Audio capture, FFT, bands, beat | Visualizers (WebGL2), backgrounds, Liquid Glass |
| GSMTC sessions, global shortcuts | Controls: show the state, send commands |

**Audio frames** do not travel as events. `spectrum_buffer.rs` writes each frame, with its capture
time, into one of two slots of a WebView2 shared buffer; `frontend/src/media/spectrumShared.ts` reads
the latest complete one at the start of a drawn frame. The layout is written down once per side and
both are checked against `spectrumShared.golden.json`. Without shared buffers (older WebView2 runtime)
the frames fall back to the `audio:spectrum` event. Tauri events carry metadata and state only.

**The fullscreen player's frame** is corrected in `WM_WINDOWPOSCHANGING`, before Windows applies it, so
a wrong size is never drawn. While the player hides the Studio window, that window gets no audio frames.
