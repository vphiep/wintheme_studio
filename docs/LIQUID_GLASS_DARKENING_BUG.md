# Liquid Glass becomes darker when another application is open — root cause & fix

## Symptom

Over the Windows desktop the island's glass looked clear. With a browser, File Explorer or almost
any other app open, the same glass looked darker, muddier, more opaque — with no setting changed.

## Root cause

The glass **material** was resolved from the brightness of whatever was behind the island. The
desktop wallpaper under the top-centre of the screen is usually mid/dark; an app's title bar, tab
strip or toolbar there is usually near-white. So opening an app swapped the material.

| # | Where | What it did | Effect over a bright app |
|---|-------|-------------|--------------------------|
| 1 | `LiquidGlassLensRenderer.ts` adaptation step, fed by `resolveLensParams` (`adaptation` defaulted to 1) | `veil = veilBase + smoothstep(0.3, 0.85, backdropLightness) * veilMax` (clear: veilMax 0.35) | Dark veil 2 % → **37 %** (WebGL path, the default) |
| 2 | `resolveLiquidGlassOptics` live CSS path | `brightness(0.98 − lum × 0.3)` | Backdrop dimmed by up to **30 %** (fallback without WebGL2) |
| 3 | `resolveLiquidGlassOptics` painted CSS paths | `bodyAlpha += lum × 0.08` | Body up to 8 points more opaque |
| 4 | `useLiveBackdropLens` | 4 failed captures in a row (~130 ms: UAC prompt, lock screen, display change) stopped the lens **for good** | The denser CSS fallback stayed until restart |

Measured in the Glass Test Lab with the "Desktop vs applications" scene (same Clear/Dark island,
default settings, backdrop lightness measured from the pixels under each island):

| Environment | Backdrop L | Veil before | Veil after |
|---|---|---|---|
| Windows desktop | 0.35 | 2.8 % | 2.0 % |
| Browser (bright) | 0.97 | **37.0 %** | 2.0 % |
| Browser (dark) | 0.17 | 2.0 % | 2.0 % |
| File Explorer | 0.99 | **37.0 %** | 2.0 % |
| Colorful app | 0.54 | 16.4 % | 2.0 % |
| Neutral app | 0.59 | 21.3 % | 2.0 % |

Screenshots: `liquid-glass-audit/apps-before-adaptive-veil.jpg` (before: grey, muddy pills over the
browser and Explorer) and `liquid-glass-audit/apps-after-constant-material.jpg` (after: the same
glass everywhere).

### Ruled out

* **DWM inactive fallback.** The island window has no DWM system backdrop (Mica is applied to the
  main window only, `apply_window_backdrop`); it is a transparent WebView2 window. There is no
  Acrylic/Mica that could fall back to a solid colour when inactive.
* **Window activation.** The overlay is `WS_EX_NOACTIVATE`; the only `blur` handler
  (`DynamicIsland.tsx`) clears hover state. Nothing in the glass reads focus or activation.
* **Foreground-app detection.** Smart Island (`island:smart-placement`) changes position, compact
  size and auto-hide only; no material parameter depends on the foreground app.
* **Surface polarity** for the default material (`dark`) is fixed; the backdrop cannot flip it.
  (With the non-default `auto` materials — regular/thin/… — and "Adapt to desktop backdrop" on,
  the island still switches to light glass over a backdrop brighter than 0.54. That is a
  documented, tested opt-in behaviour and was left as is.)

So the change was caused by backdrop acquisition feeding the **material**, not by DWM, WebView2
compositing or foreground detection.

## Fix (material contract)

* **Material** (family, blur, saturation, body opacity, dimming veil) depends only on the user's
  settings. It is resolved against a fixed reference backdrop.
* **Environment** (the captured backdrop) is what the glass shows: refraction, tint, rim light,
  and the label colours of the adaptive typography system.
* **Window lifecycle** (activation, focus) touches neither.

Changes:

* `liquidGlassLens.ts`: the backdrop-driven veil (`adaptation`) is off by default; opt-in for lab
  experiments only. Added `lensVeilAmount` (the shader's veil, in TS), `backdropLightness`, and the
  `GlassRenderDiagnostics` type.
* `LiquidGlassOptics.ts`: body alpha and the live-path `brightness` use `MATERIAL_REF_LUM` (0.22)
  instead of the measured luminance; the foreground contrast model gets the veil actually applied.
* `useLiveBackdropLens.ts`: a run of failed captures now backs off to a 2 s retry and recovers;
  only "not supported" (old Windows) stops the lens permanently.
* `useLiquidGlassLensGL.ts`: measures each captured frame's lightness (256 samples) for
  diagnostics.
* `DynamicIslandGlass.tsx`: diagnostics. `window.__winthemeGlassDiagnostics()` in the overlay
  returns the full `GlassRenderDiagnostics`; with `localStorage['wintheme:glass-debug'] = '1'`
  every change of the resolved material is logged. `data-glass-render-path` /
  `data-glass-family` on the lens canvas.
* `GlassLabPage.tsx`: "Desktop vs applications (same material)" scene — the default island over a
  desktop, a bright and a dark browser, File Explorer, a colourful and a neutral app, each with its
  measured backdrop, applied veil, blur, saturation and render path. "Background brightness
  adaptation" now defaults to 0.

No Rust change: the native window setup was not involved.

## Tests

* `liquidGlassLens.test.ts`: *material identity: the same material is veiled the same over the
  desktop and over apps* (all families × polarities, desktop / browser / Explorer / dark app) and
  *the backdrop-driven veil exists only when explicitly opted in*. The two older adaptive-veil tests
  now opt in explicitly.
* `LiquidGlassOptics.test.ts`: two assertions encoded the bug ("bright backdrop → denser body",
  "bright scenes are dimmed more"). They now assert the new contract: equal body alpha and equal
  brightness over bright and dark backdrops, brightness ≥ 0.9.

## Performance

No new GPU work. Per captured frame: one 256-pixel lightness sample (< 0.05 ms). In the failure
state: one capture attempt every 2 s instead of none.

---

# Adaptive typography: smooth foreground transitions

## Audit

* **Where the target comes from.** `useIslandBackdrop` polls the native perimeter probe
  (`sample_around`) every 420 ms and publishes a new probe only on a real change (luminance
  > 0.025, colour > 9, grid cell > 12). The probe → `resolveLiquidGlassOptics` →
  `resolveGlassAppearance` picks the ink (`foregroundScheme`) and all semantic tokens. The live
  lens capture does not feed the labels. Smart Island's foreground-app detection does not either.
* **Why it jumped.** The tokens were spread as CSS variables into the island container's inline
  `style` (and `color` was a literal). Every probe change re-rendered and replaced them in one
  frame. There was no transition anywhere on these variables; WebGL and CSS paths share the same
  container, so both jumped the same way.
* **Boundary flapping.** The ink decision had no memory: a backdrop near the boundary (a mid-grey
  title bar, a video near the top) could flip it on each probe step.
* **Alt+Tab.** A switch reaches the labels at most once per probe tick (420 ms), so intermediate
  windows produce at most one intermediate target; with the controller below that becomes a
  small bend in the motion, not a flash. Not yet observed on the real desktop (see Verification).

## Design

* **Resolver** (`foregroundContrast.ts`): still deterministic, no animation. New optional
  `previousScheme` gives hysteresis: the other ink must offer `SCHEME_HYSTERESIS` (1.3×) the
  contrast to take over, and only while the current ink still has ≥ 3:1. Clearly bright or dark
  apps switch at once. The band is about ±0.04 of backdrop luminance around the boundary.
* **Transition controller** (`foregroundTransition.ts`, DOM-free): all tokens on one clock, OKLab
  interpolation, alpha linear, a critically damped spring per channel. `retarget` continues from
  the colour on screen with its velocity, so the latest target always wins and an interrupted
  transition bends toward it. ~98 % of the way in 260 ms; the mid-grey zone (30–70 %) is crossed
  in ~70 ms.
* **Hook** (`useForegroundTransition.ts`): writes the variables onto the element with
  `style.setProperty` inside one rAF loop that runs only while colours move. No React render per
  frame. The island's `style` prop no longer sets these variables; `color` is
  `var(--foreground-primary)`. Reduced motion: instant.
* The material (opacity, tint, blur, refraction) is untouched by any of this.

## Frames (real browser, the controller as shipped)

`liquid-glass-audit/foreground-transition-frames.jpg`: desktop → bright browser (0 ms) → dark app
(110 ms, mid-transition) → Explorer for 30 ms (300 ms) → dark app (330 ms). Each tile: frame time,
the primary ink over that moment's backdrop, and the contrast ratio. Continuous retarget at
110 ms, a barely visible bend for the 30 ms Explorer flash, settled at 672 ms. The only stretch
under 4.5:1 is the first ~85 ms after the backdrop itself changed (the ink cannot know earlier).

## Tests

`foregroundTransition.test.ts` (8): colour parsing; monotone OKLab mix; no jump on retarget and
exact settle; semantic roles on one clock; interruption continuity; rapid alternation never
overshoots either ink and the last target wins; reduced-motion instant; scheme hysteresis near
the boundary while clear cases still switch.
