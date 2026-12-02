# Technical Feasibility & Windows 11 API Analysis

> **Target Platform:** Windows 11 (22H2 / 23H2 / 24H2 / 25H2; verified on Build 26200)  
> **Core Principle:** Use documented public Windows APIs and safe, reversible user-scope (`HKCU`) Registry keys wherever possible. Never silently patch protected OS binaries (`imageres.dll`, `shell32.dll`, `explorer.exe`, `uxtheme.dll`).

---

## 1. Capability & API Matrix

| Feature Domain | Specific Capability | Native Support | Mechanism / Windows API / Registry Path | Limitations & Notes |
|---|---|---|---|---|
| **System Info** | Windows build & edition detection | Full | `RtlGetVersion` (`ntdll`) / `HKLM\SOFTWARE\Microsoft\Windows NT\CurrentVersion` (`CurrentBuild`, `DisplayVersion`, `EditionID`) | Read-only. Avoids manifest-version spoofing of `GetVersionExW`. |
| **Window Appearance** | App / System Dark & Light Mode | Full | `HKCU\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize` -> `AppsUseLightTheme`, `SystemUsesLightTheme` (DWORD `0` or `1`) + `SendMessageTimeoutW(HWND_BROADCAST, WM_SETTINGCHANGE, 0, "ImmersiveColorSet")` | Native, instant, reversible. |
| **Window Appearance** | System Transparency (Mica/Acrylic toggle) | Full | `HKCU\...\Themes\Personalize` -> `EnableTransparency` (DWORD `0` or `1`) + `WM_SETTINGCHANGE` | Controls OS-wide Acrylic/Mica toggle. |
| **Window Appearance** | Accent Color & Titlebar/Taskbar Colorization | Full | `HKCU\Software\Microsoft\Windows\DWM` (`AccentColor`, `ColorizationColor`, `ColorPrevalence`, `EnableWindowColorization`) & `Personalize` (`ColorPrevalence`, `AccentColorMenu`, `AccentPalette`) + `WM_DWMCOLORIZATIONCOLORCHANGED` / `WM_SETTINGCHANGE` | `DWM\AccentColor` uses `0xAABBGGRR` (`ABGR`) byte order; `AccentPalette` is a 32-byte (8 x RGBA) binary ramp. |
| **Window Appearance** | App Window Backdrop (Mica / Acrylic / Dark Titlebar) | Full (Own Windows) | `DwmSetWindowAttribute` (`dwmapi.dll`): `DWMWA_USE_IMMERSIVE_DARK_MODE (20)`, `DWMWA_SYSTEMBACKDROP_TYPE (38)`, `DWMWA_WINDOW_CORNER_PREFERENCE (33)` | **Limitation:** `DwmSetWindowAttribute` only applies to HWNDs owned by the calling process. Global non-client chrome styling across other apps requires DWM registry keys or third-party hooks. |
| **Window Appearance** | Visual Effects (Animations, Shadows, Font Smoothing) | Full | `SystemParametersInfoW` (`SPI_SETUIEFFECTS`, `SPI_SETDROPSHADOW`, `SPI_SETANIMATION`, `SPI_SETDRAGFULLWINDOWS`, `SPI_SETFONTSMOOTHING`) + `HKCU\Control Panel\Desktop\UserPreferencesMask` | Supported public API; requires `SPIF_UPDATEINIFILE | SPIF_SENDCHANGE`. |
| **Taskbar** | Alignment (Left / Center) | Full | `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced` -> `TaskbarAl` (`0` = Left, `1` = Center) + `WM_SETTINGCHANGE` | Native Windows 11 setting. |
| **Taskbar** | Widgets / Task View / Search Box | Full | `TaskbarDa` (Widgets), `ShowTaskViewButton`, `SearchboxTaskbarMode` (`0`=Hide, `1`=Icon, `2`=Box, `3`=Icon+Label) in `Explorer\Advanced` and `Search` | Note: Some Copilot/Widgets keys vary slightly between 23H2 and 24H2; version-gated. |
| **Taskbar** | Auto-hide Taskbar | Partial | `HKCU\...\Explorer\StuckRects3` -> `Settings` binary blob byte `[8]` bit `0x01` + `SHAppBarMessage` (`ABM_GETSTATE` / `ABM_SETSTATE` where supported) | `StuckRects3` is an undocumented binary struct; modifying it requires exact length validation, full binary backup, and Explorer shell refresh (`WM_SETTINGCHANGE` or user-confirmed Explorer restart). |
| **Taskbar** | Multi-Monitor Taskbar Behavior | Full | `MMTaskbarEnabled` (`0`/`1`), `MMTaskbarMode` (`0`=All, `1`=Main+WhereOpen, `2`=WhereOpen) in `Explorer\Advanced` | Native Windows 11 settings. |
| **Taskbar** | Icon Size (`TaskbarSi`) | Unsupported (22H2+) | `TaskbarSi` was deprecated/ignored in Windows 11 22H2–24H2 native XAML taskbar | Requires **Windhawk** (*Taskbar height and icon size*) or **StartAllBack** / **ExplorerPatcher**. |
| **Taskbar** | Full Acrylic / Clear / Floating Pill Taskbar | Unsupported Natively | Native taskbar (`Shell_TrayWnd`) encapsulates XAML/DirectComposition visual trees and rejects external `DwmSetWindowAttribute` calls | Requires **TranslucentTB** (clear/blur/acrylic) or **Windhawk** (*Windows 11 Taskbar Styler*). |
| **Start Menu** | Layout Density (More Pins / Default / More Recs) | Full | `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\Advanced` -> `Start_Layout` (`0`=Default, `1`=More pins, `2`=More recommendations) | Native Windows 11 setting (22H2+). |
| **Start Menu** | Recommendations / Tracking / Account Badges | Full | `Start_TrackDocs`, `Start_TrackProgs`, `Start_IrisRecommendations`, `Start_AccountNotifications` | Some enterprise policies in `HKLM\...\PolicyManager` can override `HKCU`. |
| **Start Menu** | Custom Glass / Translucent / Classic Start Layout | Unsupported Natively | XAML Start Menu (`StartMenuExperienceHost.exe`) is a sandboxed UWP/WinUI shell process | Requires **Windhawk** (*Windows 11 Start Menu Styler*) or **StartAllBack** / **Start11**. |
| **Wallpaper** | Static & Per-Monitor Wallpaper | Full | `IDesktopWallpaper` COM interface (`shobjidl_core`): `GetMonitorDevicePathCount`, `GetMonitorDevicePathAt`, `SetWallpaper`, `SetPosition` (`DWPOS_FILL`, `FIT`, `STRETCH`, `TILE`, `CENTER`, `SPAN`) | Official, multi-monitor aware, zero Explorer restart needed. Fallback: `SystemParametersInfoW(SPI_SETDESKWALLPAPER)`. |
| **Wallpaper** | Slideshow Wallpaper | Full | `IDesktopWallpaper::SetSlideshow` (`IShellItemArray`) & `SetSlideshowOptions` | Supports interval & shuffle flags natively. |
| **Icons** | Desktop Built-in Icons Visibility | Full | `HKCU\Software\Microsoft\Windows\CurrentVersion\Explorer\HideDesktopIcons\NewStartPanel` (`{20D04FE0-...}` This PC, `{645FF040-...}` Recycle Bin, `{59031a47-...}` User, etc.) + `SHChangeNotify` | Safe, instant on desktop refresh. |
| **Icons** | Custom CLSID Desktop & Folder Icons | Full | `HKCU\Software\Classes\CLSID\{GUID}\DefaultIcon` (overrides `HKLM` per-user without touching system DLLs!) & `desktop.ini` (`[.ShellClassInfo] IconResource=...`) + `SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, ...)` | **Safe alternative** to patching `imageres.dll` / `shell32.dll`. Fully reversible per user! |
| **Icons** | System-Wide Shell DLL Icon Replacement | Prohibited by Default | Patching `imageres.dll` / `shell32.dll` / `mun` resources | Blocked by Windows Resource Protection (SFC/DISM) and reverted by Windows Update. Not performed by WinTheme Studio. |

---

## 2. Third-Party Integration Strategy & Conflict Matrix

WinTheme Studio treats third-party shell customizers as **optional external adapters** rather than injecting code into `explorer.exe` itself. On startup and before applying advanced Taskbar/Start presets, `ThirdPartyService` probes running processes, registry keys, and install paths:

| Tool | Role | Detection Method | Compatibility Rule |
|---|---|---|---|
| **Windhawk** | Modular C++ shell mods (*Taskbar Styler*, *Start Menu Styler*, *Translucent Windows*) | `%ProgramFiles%\Windhawk`, `HKLM\SOFTWARE\Windhawk`, running `windhawk.exe` | **Recommended** for advanced XAML glassmorphism (like floating/frosted Start & Taskbar). Supports exporting/importing JSON mod settings safely if user opts in. |
| **TranslucentTB** | Stock taskbar clear/blur/acrylic | `TranslucentTB.exe` process / Store Appx package `28017CharlesMilette.TranslucentTB` | **Conflict:** Cannot run alongside Windhawk *Taskbar Styler*, *StartAllBack*, or *ExplorerPatcher*. |
| **StartAllBack** | Commercial Win7/10 shell replacement | `HKCU\Software\StartIsBack` / `StartAllBackCfg.exe` | **Conflict:** Incompatible with *ExplorerPatcher*, *TranslucentTB*, and Windhawk taskbar/start mods. |
| **ExplorerPatcher** | Open-source legacy taskbar/switcher | `HKCU\Software\ExplorerPatcher` / `ep_dwm.exe` | **Conflict:** Incompatible with *StartAllBack*, *TranslucentTB*, and Windhawk taskbar mods. |
| **SecureUxTheme** | Signed `.msstyles` visual style loader | `ThemeTool` / `SecureUxTheme` registry & service markers | Required only if a user wants custom `.msstyles` Aero/Win32 window frames; WinTheme Studio never installs kernel/DLL hooks silently. |

### Conflict Guardrail Behavior
1. WinTheme Studio detects active shell customizers and displays them on the **Dashboard** and **Taskbar / Start Menu** capability headers.
2. Features unavailable natively are clearly tagged **`Requires Windhawk / TranslucentTB`** (never faked as native).
3. If conflicting tools are detected simultaneously (e.g., `TranslucentTB` + `StartAllBack`), WinTheme Studio blocks conflicting preset writes and displays a diagnostic warning.

---

## 3. Windows Version Feature Gating

Before executing any mutation, `WindowsService::probe_system_info()` queries the exact Windows build number:
- **Build `< 22000`**: Unsupported OS warning (Windows 10 or older — WinTheme Studio targets Windows 11).
- **Build `22000–22620` (21H2)**: Baseline Windows 11; `Start_Layout` unavailable (added in 22H2 `22621`).
- **Build `22621–22631` (22H2 / 23H2)**: Full native support for `TaskbarAl`, `Start_Layout`, `IDesktopWallpaper`, `DwmSetWindowAttribute` (`SYSTEMBACKDROP_TYPE`).
- **Build `>= 26100` (24H2 / 25H2, e.g. `26200`)**: Full support for 24H2 shell policies; `TaskbarSi` explicitly marked deprecated/unsupported natively; `TaskbarDa` (Widgets) may return `ERROR_ACCESS_DENIED (5)` and is skipped non-fatally.

---

## 4. Media Session (GSMTC) & WASAPI Audio Loopback Limitations

- **GSMTC (`GlobalSystemMediaTransportControlsSessionManager`):**
  - Supports track title, artist, album title, thumbnail artwork, playback status, and `TryPlayAsync` / `TryPauseAsync` / `TrySkipNextAsync` / `TrySkipPreviousAsync`.
  - **Limitation:** Metadata richness and timeline progress depend on what the source app (Spotify, Chrome/Edge, Media Player, VLC) publishes to Windows Media Controls; some desktop apps omit timeline duration or artwork.
- **WASAPI Loopback (`IAudioClient` + `AUDCLNT_STREAMFLAGS_LOOPBACK`):**
  - Captures the default render endpoint's mixed output stream purely locally in memory (`512`-point Hann-windowed radix-2 FFT + EMA smoothing) without storing or transmitting audio.
  - **Limitation:** Reacts to overall system output mix rather than isolated per-app stems, and can be disabled independently via `audio_visualization_enabled` while keeping GSMTC media controls active.
