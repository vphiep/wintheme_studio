# LiquidGlassMaterial Engine v1.0 — Architectural Decisions

## 1. Existing Infrastructure Audit & Reuse

Before implementing v1.0, the existing workspace was audited:
- **Motion System (`frontend/src/animations/`):** `spring-presets.ts`, `motion-tokens.ts`, `motion-variants.ts`, `reduced-motion.ts`, `motion-provider.ts` already provide a unified Framer Motion spring engine (`GENTLE`, `SMOOTH`, `SNAPPY`, `BOUNCY`, `HEAVY`) and `prefers-reduced-motion` + Windows `SPI_GETCLIENTAREAANIMATION` awareness. **Decision:** Reuse and extend this Motion engine with explicit shared tokens for `entrance`, `exit`, `hover`, `press`, `expansion`, `collapse`, `drag`, and `focus`; keep `LiquidGlassEngine` strictly stateless/material-only.
- **State & Persistence (`frontend/src/stores/useAppStore.ts`, `src-tauri/src/storage/database.rs`):** Zustand manages app state and persists `LiquidGlassWorkspace` into SQLite (`app_settings`). **Decision:** Store centralized `LiquidGlassThemeState` in Zustand (with `localStorage` persistence + Tauri workspace sync) and expose it via `LiquidGlassProvider` so there is zero duplicate theme state.
- **Three.js Boundary:** `frontend/src/components/dynamic-island/visualizer/` uses Three.js strictly for 3D audio-reactive shaders inside Dynamic Island. **Decision:** Zero Three.js code inside `LiquidGlassMaterial Engine`; all UI glass rendering uses CSS + hardware-composited DOM transforms.

---

## 2. Seven-Layer CSS Glass Rendering Pipeline

`LiquidGlassEngine.resolveMaterial()` computes deterministic style descriptors representing 7 optical layers while keeping DOM depth minimal (2 nested layers inside `GlassSurface` instead of 7 extra wrapper `<div>`s):

1. **Base Translucent Surface:** Low-opacity adaptive `backgroundColor` (`0.04–0.44` depending on preset & appearance) preventing opaque dark/light blocks.
2. **Background Blur & Color Processing:** `backdrop-filter: blur(...) saturate(...) brightness(...)` (capped/adjusted by `performanceQuality`: `low`, `balanced`, `high`, `ultra`).
3. **Tint Layer:** Subtle radial/linear tint gradient driven by `tint` (or wallpaper/accent adaptive color).
4. **Specular Highlight:** Multi-stop diagonal gradient (`rgba(255,255,255, ...)`) scaled by `reflectionIntensity` & `highlightIntensity`.
5. **Edge Reflection:** High-contrast 1px outer border (`borderOpacity`) + 1px inset top/bottom bevel rim (`inset 0 1px 1px ...`).
6. **Inner Shadow / Depth Bevel:** Subtle inset depth shadow scaled by `depth` & `highlightIntensity`.
7. **Outer Ambient Shadow:** Soft, non-muddy elevation shadow scaled by `shadowIntensity` & `depth`.

---

## 3. Windows 11 Composition Strategy (Honest Capability Separation)

| Layer | Mechanism | Scope | Limitations |
|---|---|---|---|
| **In-WebView Backdrop Blur** | CSS `backdrop-filter: blur() saturate() brightness()` | Everything rendered inside the same Tauri WebView2 window (`Liquid Glass Playground`, `DesktopShellRoot`, Studio UI) | Does **not** blur external Windows desktop windows behind a transparent WebView2 HWND on its own. |
| **Native Window Transparency** | Tauri `transparent(true)`, `decorations(false)`, `shadow(false)` + WebView2 `transparent` root | Floating overlay windows (`dynamic-island`) | Transparent WebView2 alone has no desktop blur behind it. |
| **Native Windows Desktop Blur** | Windows 11 DWM `DwmSetWindowAttribute(DWMWA_SYSTEMBACKDROP_TYPE, DWMSBT_TRANSIENTWINDOW)` (Acrylic) or `DWMSBT_MAINWINDOW` (Mica) + DPI-scaled `SetWindowRgn(CreateRoundRectRgn)` + `DWMWA_COLOR_NONE` | Standalone floating windows over the Windows 11 desktop (`win32.rs`) | Requires Windows 11 Build 22621+; `SetWindowRgn` clips to physical pixel coordinates and does not support soft CSS-blur drop shadows outside the region. |

---

## 4. Performance & Reduced-Motion Strategy

- Never animate `backdrop-filter` blur radius continuously during hover/drag/press (causes GPU texture reallocation and frame drops).
- Motion animates GPU-friendly `transform` and `opacity` only.
- Quality profiles (`low`, `balanced`, `high`, `ultra`) scale blur radius, disable extra specular/bevel layers on `low`, and honor OS `SPI_GETCLIENTAREAANIMATION` + `prefers-reduced-motion`.
