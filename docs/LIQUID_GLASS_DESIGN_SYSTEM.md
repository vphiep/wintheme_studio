# WinTheme Studio — Liquid Glass Design System & Architecture

## 1. Visual Language

Inspired by Apple iOS, iPadOS, and macOS Liquid Glass:
- **6 Core Glass Variants:** `ultra-thin`, `thin`, `regular`, `thick`, `dark`, `light`.
- **Optical Properties:** Translucent background tint, `backdrop-filter` blur + saturation boost (`saturate(160%–185%)`), 1px hairline specular top/edge highlights, soft ambient elevation shadow, and adaptive contrast for dark and light wallpapers.
- **Centralized Tokens (`frontend/src/design-system/tokens.ts`):**
  - `glass.background`, `glass.blur`, `glass.opacity`, `glass.border`, `glass.shadow`, `glass.highlight`, `glass.radius`
  - `motion.duration`, `motion.easing`, `motion.spring`

## 2. Dynamic Island Architecture

- **Dedicated Overlay Window (`dynamic-island`):** Frameless, transparent, `alwaysOnTop`, `skipTaskbar`, non-focus-stealing floating Tauri 2 window positioned horizontally centered at the top of the active/configured monitor.
- **6 Operational States:**
  1. `compact` — Minimal pill showing active status / time / indicator.
  2. `expanded` — Rich floating Liquid Glass panel.
  3. `interactive` — Quick toggles & controls (volume, focus/theme mode, quick actions).
  4. `notification` — Spring expansion on incoming notification with auto-collapse timer.
  5. `media` — Artwork, track metadata, playback controls, and progress bar.
  6. `system_status` — Battery, volume, network, and microphone status.
- **Motion:** GPU-composited transforms/opacity + spring-driven dimension transitions; respects Windows reduced-motion (`SPI_GETCLIENTAREAANIMATION` / `prefers-reduced-motion`).

## 3. Native Windows vs Custom Overlay Separation

- **Native Windows 11 Layer:** Dark/Light mode, accent colorization, transparency toggle, `TaskbarAl`, `Start_Layout`, `IDesktopWallpaper`, desktop icon visibility — strictly through allowlisted `HKCU` Registry + Win32/COM APIs.
- **Liquid Glass Desktop Layer:** Dynamic Island, Floating Glass Dock, and Glass Widgets are implemented as purpose-built translucent Tauri overlay windows (`DwmSetWindowAttribute` / WebView2 composition), never through unsupported hooks into `Shell_TrayWnd` or `StartMenuExperienceHost.exe`.

## 4. Actual Rendering Capabilities & Limitations

- **CSS `backdrop-filter` + Multi-Stop Specular Gradients (`LiquidGlassSurface`):**
  - Inside WebView2 windows (`DesktopShellRoot`, Studio pages), `backdrop-filter: blur(20px–42px) saturate(165%–190%) brightness(1.05–1.10)` blurs real underlying HTML layers and wallpapers. Note that CSS gradients + `backdrop-filter` provide Gaussian blur, color saturation, and specular highlights — not physical ray-traced index-of-refraction (IOR) lens distortion.
- **Standalone Floating Desktop Overlay (`dynamic-island`):**
  - On Windows 11, a transparent WebView2 window does not blur the OS desktop via CSS `backdrop-filter` alone. WinTheme Studio pairs WebView2 transparency with **Windows 11 DWM Acrylic (`DWMSBT_TRANSIENTWINDOW`) + DPI-scaled `SetWindowRgn(CreateRoundRectRgn)` + `DWMWA_COLOR_NONE`** in `win32.rs` / `island_window.rs` so only the exact rounded capsule blurs the desktop behind it without rectangular artifacts.
- **Three.js WebGL Audio Visualizer (`AudioVisualizerEngine`):**
  - Uses a transparent `WebGLRenderer` (`alpha: true`, `premultipliedAlpha: false`) rendered beneath the Dynamic Island typography & artwork, driven by local 512-point radix-2 FFT WASAPI loopback frames (`amplitude`, `peak`, `bass`, `mid`, `treble`, `beat`, `24` spectrum bands). Includes automatic `webglcontextlost` handling, hardware quality profile recommendations, and pause-when-hidden optimization.
