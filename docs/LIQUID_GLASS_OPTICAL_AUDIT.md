# Liquid Glass optical audit and reconstruction

Status: engine, material families, Glass Test Lab and the Dynamic Island are done. The rest of the
rollout (quick-settings popover, other floating panels) waits for the lab's visual sign-off, as
the plan asks. Runtime checks over the real desktop and runtime CPU/GPU numbers for the new build
are **not done yet** (see §8–§10).

## 1. Root causes

| # | Cause | Where |
|---|-------|-------|
| R1 | **CSS `backdrop-filter` cannot see the desktop.** The island is a transparent WebView2 window (`transparent(true)`). Chromium's backdrop root is the WebView's own content, which is empty there. Every `backdrop-filter` layer on the overlay therefore blurs nothing, and the "glass" is only what the layers paint. | `src-tauri/src/windows/dynamic_window_manager.rs:1267`; `DynamicIslandGlass.tsx` base backdrop and lens-ring layers |
| R2 | **Painted layers stack into a muddy slab.** Without a real backdrop, the fallback paints a body gradient (alpha 0.06–0.78), a tint pool, a "spatial backdrop" (4×2 *average* colours from the GDI probe, blurred into a smudge), an inner shadow, a white reflection sheet (9–22 %) and the ambient wash. Each one is semi-opaque, and together they read as cloudy grey or charcoal. | `LiquidGlassOptics.ts` `resolveLiquidGlassOptics` (`bodyAlpha`); `DynamicIslandGlass.tsx` body SVG, spatial mesh, `GlassReflection`, ambient interior |
| R3 | **The defaults chose the opaque path.** The island's default material is `dark`, which raises opacity (`×1.24 + 0.06`). The `frosted-slate` theme never used the live lens (`usesLiveLens: false`), so it always got the CSS fallback. | `src-tauri/src/models/liquid_glass.rs:515`; `LiquidGlassOptics.ts` `applyVariantToGlassSettings`; `islandThemes.ts` |
| R4 | **Blur ran in gamma (sRGB) space.** The SVG filters (`color-interpolation-filters: sRGB`), the 2D canvas and the first shader all averaged gamma-encoded values. Averaging a white glyph with black that way gives a grey much darker than physical frost, so blurred glass goes dark and muddy. | SVG lens filters in `DynamicIslandGlass.tsx`; previous shader |
| R5 | **Effects were applied twice.** The variant was applied in `materialConfigFromSettings` and again in variant branches of the lens parameters. The white `GlassReflection` sheet and the ambient wash were drawn on top of the lens. | `DynamicIslandGlass.tsx` (`materialConfig` feeding the lens) |
| R6 | **Four variant tables that disagree.** `GLASS_MATERIAL_PRESETS`, `GLASS_MATERIALS`, `LIQUID_GLASS_VARIANTS` and `applyVariantToGlassSettings` each define their own numbers. | `LiquidGlassEngine.ts`, `materials.ts`, `liquid-glass.tokens.ts`, `LiquidGlassOptics.ts` |
| R7 | **The floating popover has the same problem as R1.** The quick-settings popover ("Control Center") floats in the transparent island window and uses CSS `backdrop-filter`. | `QuickLightingPopover.tsx` ~L376 |

Answers to the eight questions:

1. **What the blur operates on.**
   - CSS blur: only the WebView's own content, never the desktop.
   - Live lens: the real desktop, captured natively.
2. **Whether the window is truly transparent.** Yes for the island; the main studio window is opaque.
3. **Stacked backgrounds.** Yes, in the fallback path (R2).
4. **Double filters.** Yes (R5).
5. **An unwanted dark overlay.** Yes: the `dark` default (R3) and the body gradient (R2).
6. **Wrong colour space.** Yes (R4).
7. **Blur destroying detail.** Yes. The CSS path blurred an average-colour mesh, which has no detail to keep.
8. **Inconsistent values.** Yes (R6).

## 2. Architecture: before and after

**Before.** Each surface had its own CSS/SVG stack. The island could also stream the desktop into
a 2D canvas, frosted by CSS filters, with the SVG body still painted on top. The `rAF` capture
loop woke the main thread on every display frame.

**After.** All Liquid Glass surfaces are drawn by one WebGL2 renderer from a real background
texture:

```
background input ──► sRGB texture (+mips) ──► LiquidGlassLensRenderer (1 context, N surfaces)
  • island: native desktop capture            transmission → refraction → reflection → adaptation
  • lab: canvas or the same native capture          ▲
                                       resolveLensParams(cfg, family, env)  ◄── GLASS_FAMILY_OPTICS
```

- **`liquidGlassLens.ts`** is the central optical definition:
  - the `GlassFamily` type and `GLASS_FAMILY_OPTICS`;
  - `glassFamilyFor`;
  - `resolveLensParams`;
  - the outline SDF;
  - the shared spill and label styles.
- **`LiquidGlassLensRenderer.ts`** is the single shader. Each surface reads its own `texRect` of
  the texture into its own viewport. It rebuilds itself after a lost context, and it draws only
  on demand.
- **The island** gets its parameters from the family, without the variant's scaling (fixes R5).
  When the lens is on, the CSS/SVG glass layers and `GlassReflection` are switched off. The
  ambient wash is reduced to an additive (`screen`) hint.
- **Three.js** is unchanged and stays limited to the audio visualizer.

## 3. Background input strategy

- **Method.** GDI `StretchBlt | CAPTUREBLT` of only the surface's rectangle plus a 16 px margin.
  The island window is excluded with `WDA_EXCLUDEFROMCAPTURE`.
- **Pacing.** Frames are paced by events:
  - 30 fps while the desktop behind changes;
  - backing off to about 4 fps when nothing changes;
  - unchanged frames are dropped in Rust by hash, so only an 8-byte header crosses IPC.
- **Timer instead of `rAF`.** The loop now uses a timer, not `requestAnimationFrame`. On a 200 Hz
  screen the old loop woke the overlay about 200 times a second just to skip most of those frames.
- **No full-screen or monitor-wide capture**, and no persistent full-screen loop.

Alternatives considered:

- **DWM system backdrops (Mica, Acrylic)** apply to a whole window. They cannot follow the
  island's morphing outline, refract, or vary per surface, and they are unreliable on transparent
  layered windows.
- **Windows.Graphics.Capture and DXGI duplication** capture whole monitors or windows. That means
  more GPU memory and the full-screen cost the brief rules out.

**Glass Test Lab "Desktop (live)" source.** The new command `capture_lab_backdrop` runs the same
`capture_rect` behind the studio window, with the main window excluded from capture while the
source is on. `release_lab_backdrop` restores it when the source is turned off or the page is left.

## 4. Shader and material changes

- **Linear light.** The background is uploaded as `SRGB8_ALPHA8`. The hardware decodes it, so
  mips, blur taps, scatter and tint run in linear light, and the result is encoded back to sRGB
  (fixes R4). Lighting is composited in sRGB, like the rest of the UI.
- **Transmission.**
  - A gaussian frost from mip-prefiltered taps: 8, 12 or 16 taps depending on sigma.
  - Diffuse scatter: light gathered from a wide area, not a white coat.
  - An environment tint: the glass takes on the backdrop's own hue at its own brightness.
  - A saturation lift that eases off over already-colourful backdrops.
- **Refraction.** A convex squircle bevel driven by the outline's SDF. The pull is shape-aware,
  zero in the middle and strongest at the rim, never folds past the bevel, and is capped to a
  quarter of the short side. The colour split exists only in the bevel.
- **Reflection.** All of these follow the outline and the light direction (which steers a little
  toward the cursor):
  - a top reflection;
  - a thin inner dark band;
  - a fresnel lift tinted by the environment;
  - a fine rim line;
  - a bottom caustic;
  - an edge shine about 1 px wide.
- **Adaptation.** The legibility veil scales with measured local brightness: it dims bright
  backdrops for light labels and lifts dark ones for dark labels. Its maximum is about 35 % for
  Clear, as the HIG recommends. It is thinner over the bevel so the rim keeps showing the scene.
  Reduce Transparency gives a near-opaque surface with no bend.
- **Families.** Each family has its own optics, not just a blur radius:

  | | Clear | Regular | Frosted |
  |---|---|---|---|
  | Frost σ (default) | 1.2 px | 4 px | 10 px |
  | Diffuse scatter | 0 | 0.10 | 0.32 |
  | Pull (share of bevel) | 0.82 | 0.62 | 0.30 |
  | Environment tint | 0.04 | 0.10 | 0.14 |
  | Veil base dark / max | 0.02 / 0.35 | 0.06 / 0.28 | 0.08 / 0.30 |
  | Edge shine / rim | 0.9 / 0.5 | 0.75 / 0.42 | 0.5 / 0.34 |
  | Grain | 0 | 0.004 | 0.014 |

  - **Variant mapping:** `dark`, `light`, `clear`, `thin` and `ultra-thin` map to Clear; `regular`
    maps to Regular; `thick` maps to Frosted.
  - **Themes:** frosted themes use Frosted, through the lens. Matte themes stay opaque by design.

## 5. Files

New:

- `frontend/src/design-system/liquid-glass/liquidGlassLens.ts`
- `frontend/src/design-system/liquid-glass/liquidGlassLens.test.ts` (14 tests)
- `frontend/src/design-system/liquid-glass/LiquidGlassLensRenderer.ts`
- `frontend/src/components/dynamic-island/useLiquidGlassLensGL.ts`
- `frontend/src/pages/GlassLabPage.tsx`
- `docs/LIQUID_GLASS_OPTICAL_AUDIT.md` and `docs/liquid-glass-audit/*.png`

Modified:

- `DynamicIslandGlass.tsx`: lens wiring, family, no double layers, spill and label shadow.
- `useLiveBackdropLens.ts`: timer pacing, `wantsFreshFrame`, scale option.
- `src-tauri/src/commands/island.rs` and `src-tauri/src/lib.rs`: `capture_lab_backdrop` and
  `release_lab_backdrop`.
- Navigation: `App.tsx`, `layouts/Sidebar.tsx`, `types/settings.ts`, `stores/useAppStore.ts`,
  `localization/locales/*/common.json`.

## 6–7. Glass Test Lab: light and dark side by side

All screenshots are 1:1 crops of the lab drawn in Chromium, the same engine as WebView2. Each row
is a material family: Clear, Regular, Frosted. Each row has dark glass on the left and light glass
on the right, a pill and a panel each: 12 surfaces, one WebGL2 context.

- `liquid-glass-audit/lab-colorful.png`: colourful wallpaper.
- `liquid-glass-audit/lab-light-ui.png`: a light app UI, the case in the reference image.
- `liquid-glass-audit/lab-dark-ui.png`: a dark app UI.
- `liquid-glass-audit/lab-swatches.png`: solid colours, white to black and the hues.
- `liquid-glass-audit/lab-contrast.png`: stripes, checkerboard and bold type.

## 8. Runtime over the real desktop: not verified yet

A release build of the app was running on the test machine. The app is single-instance, so the
debug build could not start next to it. The island code compiles and passes its tests, and the
Rust side builds (`cargo build`). The island's look on the real desktop and the lab's "Desktop
(live)" source still have to be checked on Windows.

## 9. Performance

**Measured in the lab** (Chromium, this machine, DPR 1.25, `gl.finish`-style sync with `readPixels`):

- Glass for all 12 surfaces (~400k fragments): **5.8 ms GPU** per frame, after cutting the frost
  from 72 to 8–16 fetches per pixel. It was ~36 ms before that cut.
- One compact island (≈360×44) is about 25k fragments, roughly 1/16 of that load. CPU submit for
  12 surfaces: 0.2 ms.
- The lab's own synthetic background (2D canvas gradients plus an 851×750 sRGB upload with mips)
  costs ~24 ms per frame while "moving background" is on. That is a cost of the test scene, not of
  the glass. The island uploads only its own small rectangle.

**Baseline of the release build that was running** (built 09:04, with the previous lens and its
`rAF` loop), over 15 s:

| Process | CPU |
|---|---|
| WebView2 GPU process | 25 % of one core |
| Renderer | 16 % of one core |
| Rust | 4.7 % of one core |
| Total | about 48 % of one core (6 % of 8 cores) |

GPU engine utilisation was about 8 %.

**Not measured yet:** runtime numbers for the new build (timer loop, cheaper frost).

## 10. Remaining limitations

- **Rollout steps 3–6 are not done:**
  - the quick-settings popover and the other floating panels in the island window still use the
    CSS path (R7);
  - the four legacy variant tables (R6) still feed the CSS surfaces of the studio window, which
    sits over its own content, where CSS blur is valid.

  Moving the popover onto the lens needs:
  - a per-surface key in the capture command (today's frame hash is global);
  - one shared WebGL context for both surfaces.

  The renderer already supports this (`viewport` and `texRect`).
- **Dark glass over a white page reads as light grey.** That is the HIG legibility dimming at work.
  In adaptive mode the island switches to light glass over light backdrops, so the grey shows only
  when dark glass is forced.
- **Clear glass over very busy backdrops loses label contrast.** As the HIG says, Clear is meant
  for rich but calm backgrounds.
- **The capture is GDI.** Protected (DRM) video behind the island comes back black, and the lens
  shows it black.
