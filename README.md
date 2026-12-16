# WinTheme Studio – Liquid Glass Desktop

A native Windows 10/11 desktop customization suite and Dynamic Island / MacBook Notch overlay built with **Rust**, **Tauri 2**, **Windows-rs**, **SQLite**, **React**, **TypeScript**, **Tailwind CSS**, **Framer Motion**, and **Three.js**.

---

## Key Features

### 1. Dynamic Island & Adaptive Notch Overlay
- **Three Visual Silhouettes (`Appearance Mode`)**: Seamlessly switch between **MacBook Notch**, **iPhone Dynamic Island**, or **Adaptive Mode** (minimal flush-top notch at rest; morphs into an interactive Liquid Glass Dynamic Island during media playback, notifications, or live activities).
- **Deterministic Central State Architecture**: Unified `IslandController`, `ActivityManager`, and `PriorityResolver` managing presentation states (`MINIMAL`, `COMPACT`, `EXPANDED`), hover/leave timing (`120 ms` / `400 ms`), pinning, overlay suspension, and non-destructive restoration.
- **Shared Liquid Glass Engine & Audio Visualizers**: Real-time refraction, specular rim lighting, theme presets (`Liquid Glass`, `Obsidian Matte`, `Frosted Slate`, `Minimal Ink`, etc.), and Three.js / WebGL audio-reactive visualizers with idle resource conservation.
- **Smart Island Positioning & Fullscreen Awareness**: Automatically detects active foreground windows and fullscreen applications (`respect_fullscreen`), moves or compacts cleanly, and provides a one-click recenter beacon.

### 2. Multi-Session Media Player & Browser Media Bridge
- **Windows GSMTC Integration**: Live metadata, album/video artwork, timeline seeking, Play/Pause/Next/Previous, session switching, and session pinning across native players (Spotify, Apple Music, VLC, etc.) and browsers.
- **Content-Aware Layouts**: Automatically adapts between Music (`Compact Pill`, `Compact Player`, `Lyrics Card`, `Radial Studio`, `Vinyl Deck`, `Artwork Hero`), Movie/Video, and Livestream cards.
- **Website Branding & Companion Extension**: Built-in crisp site logos for popular platforms (Netflix, YouTube, YouTube Music, Twitch, Disney+, Prime Video, Spotify Web, SoundCloud) plus an optional MV3 browser extension (`browser-extension/`) for exact favicons and multi-tab tracking on Chrome, Brave, and Edge.

### 3. Native Windows Integration & Productivity Hub
- **Unified App & System Search**: Discovers Start Menu shortcuts, Registry applications, UWP/MSIX packages with native PNG icon extraction/caching, local files/folders, and curated Windows Settings URIs.
- **Native Windows Notification Listener & Notification Center**: Receives real Windows notifications via WinRT `UserNotificationListener` (backed by Sparse MSIX Package Identity), persists grouped history locally in SQLite, and synchronizes dismissals bi-directionally.
- **Integrated Utilities Dock**: Widgets overview, Calendar with daily reminders, To-do checklist with minute-accurate scheduled Island notifications, Clipboard history, File Shelf drag-and-drop, Timer & Stopwatch, Sleep Schedule alerts, Screen Time tracker, Audio Check, System Monitor, and Quick Controls.
- **Studio Control Center**: Clean settings interface with Basic and Advanced configuration modes and full **English (`en-US`)** and **Vietnamese (`vi-VN`)** localization.

---

## Requirements

- **OS**: Windows 10 (build `19041` or later for Sparse MSIX features) or Windows 11 (primary target)
- **Rust**: `1.77+` (`cargo`, `rustfmt`)
- **Node.js** & **`pnpm`**
- **Microsoft Edge WebView2 Runtime** (preinstalled on Windows 11)
- **Optional (for Windows Notification Listener)**: Windows SDK tools (`MakeAppx.exe`, `SignTool.exe`) for Sparse MSIX dev certificate packing/registration

---

## Quick Start

The easiest way to build and run WinTheme Studio is via [`start.ps1`](start.ps1) in the repository root:

```powershell
# Debug mode (starts Vite dev server + builds & runs debug exe with hot reload)
.\start.ps1

# Release mode (builds frontend\dist, embeds assets into standalone release exe, and runs it)
.\start.ps1 -Release

# Build release exe without launching
.\start.ps1 -Release -NoRun

# Run existing release exe without rebuilding
.\start.ps1 -Release -SkipBuild
```

Alternative build runner via [`studio.ps1`](studio.ps1):

```powershell
powershell -ExecutionPolicy Bypass -File .\studio.ps1 build -Launch
powershell -ExecutionPolicy Bypass -File .\studio.ps1 dev
```

---

## Optional Platform Integrations

### 1. Native Windows Notification Listener (Sparse MSIX Identity)

Reading notifications from other Windows apps via `UserNotificationListener` requires Windows Package Identity. WinTheme Studio uses a lightweight **Sparse MSIX** identity package (never committing PFX private keys) managed by [`scripts/SparsePackage.ps1`](scripts/SparsePackage.ps1):

```powershell
# 1. Generate and trust a local development certificate
.\scripts\SparsePackage.ps1 -Action dev-cert -TrustDevCert

# 2. Pack and sign the Sparse Identity MSIX
.\scripts\SparsePackage.ps1 -Action pack -SigningMode dev

# 3. Register package identity pointing to your build output directory
.\scripts\SparsePackage.ps1 -Action register -ExternalLocation "D:\Projects\WinTheme Studio\src-tauri\target\release"

# 4. Inspect current registration & trust status
.\scripts\SparsePackage.ps1 -Action status
```

Without Package Identity, WinTheme Studio launches normally in unpackaged mode with Notification Listener safely disabled and all other features active.

### 2. Browser Media Bridge Extension (Chrome / Brave / Edge)

To receive rich `<video>` metadata, background tab state, and arbitrary website favicons:

1. Open `brave://extensions`, `chrome://extensions`, or `edge://extensions`, enable **Developer mode**, and load unpacked from `browser-extension/`.
2. Copy the 32-character Extension ID and register the Native Messaging Host:

```powershell
.\scripts\Register-BrowserBridge.ps1 -ExtensionId "<YOUR_EXTENSION_ID>"
```

See [browser-extension/README.md](browser-extension/README.md) for details.

---

## Testing & Verification

```powershell
# Frontend unit & state machine tests (Node native test runner)
node --experimental-strip-types --test "frontend/src/**/*.test.ts"

# Frontend TypeScript check & production build
npm --prefix frontend run typecheck
npm --prefix frontend run build

# Rust backend checks & unit tests
cargo check --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml
```

---

## Project Structure

```text
├── frontend/               # React + TypeScript + Tailwind + Three.js UI & Island overlay
│   └── src/
│       ├── animations/     # Motion tokens, springs, entrance choreography
│       ├── components/     # Dynamic Island, Notch views, Liquid Glass primitives, Studio UI
│       ├── design-system/  # LiquidGlassMaterial engine & ambient color extraction
│       ├── localization/   # en-US & vi-VN translation bundles
│       ├── media/          # MediaTypeClassifier, site branding, playback timeline, queue
│       ├── pages/          # Control Center pages (Home, Appearance, Lighting, Media, Behavior, Preferences)
│       ├── services/       # Typed Tauri IPC client
│       └── stores/         # Zustand application, queue & notification stores
├── src-tauri/              # Rust + Tauri 2 backend & Windows OS integration
│   ├── packaging/          # Sparse MSIX identity manifest & scripts
│   └── src/
│       ├── commands/       # Tauri IPC command handlers
│       ├── models/         # Typed Rust domain models
│       ├── platform/       # Win32, GSMTC, DWM, Shell, Registry, MSIX, Search & Notification APIs
│       ├── services/       # IslandService, NotificationManager, AppIdentity/Icon, Search, Queue
│       └── windows/        # DynamicWindowManager, tray manager, fullscreen overlay host
├── browser-extension/      # Optional MV3 extension & Node native messaging host
├── scripts/                # Build, Sparse MSIX & Browser Bridge PowerShell helpers
└── docs/                   # Architecture, design system & Windows API documentation
```

---

## Documentation

- [Liquid Glass Design System & Dynamic Island](docs/LIQUID_GLASS_DESIGN_SYSTEM.md)
- [Liquid Glass Engine Architecture](docs/LIQUID_GLASS_ENGINE_ARCHITECTURE.md)
- [System Architecture](docs/ARCHITECTURE.md)
- [Technical Feasibility & Windows 11 APIs](docs/FEASIBILITY_AND_WINDOWS_APIS.md)
- [Windows Notification Listener](docs/WINDOWS_NOTIFICATION_LISTENER.md)
- [Universal Music Importer & Music Library](docs/MUSIC_IMPORT.md)
- [Theme Package Schema (`theme.json`)](docs/THEME_SCHEMA.md)
- [Development Roadmap](docs/ROADMAP.md)
