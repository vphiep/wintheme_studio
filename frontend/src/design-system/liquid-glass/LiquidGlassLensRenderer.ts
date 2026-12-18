/**
 * LiquidGlassLensRenderer — draws Liquid Glass in one WebGL2 fragment shader from a real
 * background input: the desktop pixels captured behind the island (useLiveBackdropLens), or a
 * canvas in the Glass Test Lab. One context can draw many surfaces: each samples its own
 * rectangle of the background texture (`texRect`) into its own viewport of the canvas.
 *
 * Four optical layers, per pixel:
 * 1. Transmission — the backdrop is sampled from an sRGB texture, so the hardware decodes it and
 *    every filter, mip level, blur tap and mix runs in LINEAR light. (Averaging gamma-encoded
 *    values is what made blurred glass look muddy and dark: a white glyph on black blurs to a
 *    grey far darker than real frosted glass shows.) The family's diffuse scatter gathers light
 *    from a wide area; the glass takes on a little of the backdrop's own average colour.
 * 2. Refraction — the signed distance to the outline gives a rounded bevel; through it the scene
 *    is pulled in along a convex squircle profile, squeezed into the rim and split slightly by
 *    colour. The middle stays undistorted.
 * 3. Reflection — top reflection, a thin dark band just inside the rim, a fresnel lift on the
 *    bevel, a rim light, a caustic gathered in the bottom of the bevel and a white shine on the
 *    very edge, all following the outline and the light direction (composited in sRGB, the way
 *    the rest of the UI is).
 * 4. Adaptation — a legibility veil only as strong as the measured backdrop brightness needs
 *    (HIG), and a saturation lift that eases off over already-colourful backdrops.
 *
 * Draws on demand only (a new frame, a size change, new parameters); nothing runs at rest.
 * If WebGL2 is missing `ok` is false and the caller keeps its CSS look; a lost context is
 * rebuilt when the browser restores it (`onRestored` asks the owner for a new frame).
 */

import type { LensParams, LensShape } from './liquidGlassLens.ts';

const VERTEX = `#version 300 es
in vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }
`;

const FRAGMENT = `#version 300 es
precision highp float;
uniform sampler2D uBack;   // sRGB texture: samples come back in linear light
uniform vec2 uSize;        // surface, CSS px
uniform float uDpr;
uniform vec2 uOrigin;      // bottom-left of the surface's viewport, device px
uniform float uMargin;     // captured room around the surface, CSS px
uniform vec2 uTexPx;       // texture size in texels
uniform vec4 uTexRect;     // the surface + margin inside the texture: u0, v0, du, dv
uniform vec4 uIsland;      // cx, cy, hx, hy
uniform vec4 uNotch;
uniform vec4 uRadii;       // island r, notch r, attach, notch fillet
uniform float uBlur, uBevel, uPull, uDisp, uSat, uBright;
uniform float uScatter, uEnvTint, uGrain;
uniform vec3 uVeil;
uniform vec3 uVeilK;       // base, max, mode (1 dims bright, -1 lifts dark)
uniform vec4 uAmbient;     // rgb, mix
uniform vec2 uLight;
uniform vec2 uPointer;     // normalized cursor 0..1 inside the glass
uniform float uPointerMix; // 0..1 smooth hover engagement
uniform float uShine, uRim, uSpec, uInner, uCaustic;
uniform float uReveal;     // material reveal 0..1 (entrance)
uniform float uHasBack;
uniform float uMask;       // 1: alpha = antialiased coverage of the outline; 0: opaque (CSS clips)
out vec4 o;

float box(vec2 p, vec4 b, float r) {
  r = min(r, min(b.z, b.w));
  vec2 q = abs(p - b.xy) - b.zw + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float melt(float a, float b, float k) {
  float h = clamp(0.5 + 0.5 * (a - b) / k, 0.0, 1.0);
  return mix(a, b, h) - k * h * (1.0 - h);
}
// The outline: the floating pill, or the notch melted into the screen's top edge (its ears).
float shape(vec2 p) {
  float island = box(p, uIsland, uRadii.x);
  if (uRadii.z <= 0.0) return island;
  float strip = box(p, vec4(uIsland.x, -50.0, uIsland.z, 50.0), 0.0);
  float notch = melt(box(p, uNotch, uRadii.y), strip, max(uRadii.w, 1.0));
  return mix(island, notch, uRadii.z);
}
vec3 toLin(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), c));
}
vec3 toSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
// CSS px of the surface -> texture uv (the rect covers the surface plus the margin).
vec2 uvOf(vec2 p) {
  vec2 t = (p + uMargin) / (uSize + 2.0 * uMargin);
  vec2 half_ = vec2(0.5) / uTexPx;
  return clamp(uTexRect.xy + t * uTexRect.zw, uTexRect.xy + half_, uTexRect.xy + uTexRect.zw - half_);
}
float texPerCss() { return uTexPx.x * uTexRect.z / (uSize.x + 2.0 * uMargin); }
vec3 back(vec2 p, float lod) { return textureLod(uBack, uvOf(p), lod).rgb; }
vec3 split3(vec2 p, vec2 bend, float k, float lod) {
  // The colour split only exists in the bevel: elsewhere one fetch, not three.
  if (k < 0.002) return back(p + bend, lod);
  return vec3(back(p + bend * (1.0 + k), lod).r, back(p + bend, lod).g, back(p + bend * (1.0 - k), lod).b);
}
// Frost: gaussian of deviation sigma (CSS px), taps on a golden-angle spiral out to 2.5
// deviations, each from a mip about as wide as the gap between taps (smooth while it moves).
// The mip prefilters, so a light frost needs few taps: 8 / 12 / 16 by sigma.
vec3 frost(vec2 p, vec2 bend, float sigma, float k) {
  if (sigma < 0.35) return split3(p, bend, k, 0.0);
  int taps = sigma < 1.5 ? 8 : (sigma < 5.0 ? 12 : 16);
  float ft = float(taps);
  float lod = max(log2(sigma * texPerCss() * 2.5 / sqrt(ft)) - 0.25, 0.0);
  vec3 sum = vec3(0.0);
  float total = 0.0;
  for (int i = 0; i < 16; i++) {
    if (i >= taps) break;
    float f = float(i) + 0.5;
    float r = sqrt(f / ft) * 2.5 * sigma;
    float a = f * 2.39996323;
    float w = exp(-0.5 * r * r / (sigma * sigma));
    sum += split3(p + r * vec2(cos(a), sin(a)), bend, k, lod) * w;
    total += w;
  }
  return sum / total;
}
float hash(vec2 q) {
  vec3 p3 = fract(vec3(q.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

void main() {
  vec2 fc = gl_FragCoord.xy - uOrigin;
  vec2 p = vec2(fc.x, uSize.y * uDpr - fc.y) / uDpr;
  float sd = shape(p);
  float d = min(sd, 0.0);
  vec2 e = vec2(0.5, 0.0);
  vec2 n = vec2(shape(p + e.xy) - shape(p - e.xy), shape(p + e.yx) - shape(p - e.yx));
  n = length(n) > 1e-5 ? normalize(n) : vec2(0.0, -1.0);
  float rv = clamp(uReveal, 0.0, 1.0);

  // --- Refraction: convex squircle bezel y(u) = (1 - u^4)^(1/4), flat across the labels,
  // sweeping into the rim; the scene is pulled inward there.
  float B = max(uBevel, 1.0);
  float u = 1.0 - clamp(-d / B, 0.0, 1.0);
  float sqSlope = (u * u * u) / pow(max(1.0 - 0.55 * u * u * u * u, 0.2), 0.75);
  float prof = clamp(sqSlope / 1.81986, 0.0, 1.0);
  vec2 bend = -n * uPull * prof * rv;
  float sigma = uBlur * mix(1.0, 0.28, prof) * rv;
  float dispEdge = uDisp * pow(prof, 0.85) * rv;

  // --- Transmission (linear light).
  float tpc = texPerCss();
  float envLod = max(log2(max(uSize.x, uSize.y) * tpc), 0.0);
  float wideLod = max(log2(min(uSize.x, uSize.y) * tpc * 0.6), 0.0);
  vec3 env = textureLod(uBack, uvOf(uSize * 0.5), envLod).rgb;
  vec3 lin;
  if (uHasBack > 0.5) {
    lin = frost(p, bend, sigma, dispEdge);
    // Diffuse transmission: light scattered from a wide area, lifted a touch (no white coat).
    vec3 wide = textureLod(uBack, uvOf(p + bend), wideLod).rgb;
    lin = mix(lin, wide * 1.06 + 0.004, uScatter * mix(1.0, 0.55, prof) * rv);
  } else {
    lin = toLin(uVeil);
  }
  // Environment tint: gentle backdrop hue reflection without amplifying saturated blues into cyan.
  float envL = max(luma(env), 1e-3);
  vec3 envHue = clamp(env / envL, 0.55, 1.55);
  lin = mix(lin, lin * envHue, uEnvTint * rv);
  // Saturation lift eases off over a backdrop that is already colourful; condenses cleanly with uReveal.
  vec3 envS = toSrgb(env);
  float envSat = (max(envS.r, max(envS.g, envS.b)) - min(envS.r, min(envS.g, envS.b))) /
                 max(max(envS.r, max(envS.g, envS.b)), 1e-3);
  float sat = mix(uSat, 1.0 + (uSat - 1.0) * 0.35, smoothstep(0.3, 0.75, envSat));
  float effSat = mix(1.0, sat, rv);
  float effBright = mix(1.0, uBright, rv);
  lin = max(mix(vec3(luma(lin)), lin, effSat), 0.0) * effBright;
  // Non-uniform ambient illumination: concentrate subtle environmental color along the curved
  // bevel and lit rim so neutral glass retains a clear core while tinted glass keeps body depth.
  float litAmb = max(dot(n, uLight), 0.0);
  float bodyFloor = mix(0.35, 0.65, smoothstep(0.08, 0.18, uAmbient.a));
  float envSpatial = mix(bodyFloor, 1.0, pow(prof, 0.75) * 0.72 + litAmb * 0.28);
  lin = mix(lin, toLin(uAmbient.rgb), uAmbient.a * envSpatial * rv);
  vec3 col = toSrgb(lin);

  // --- Adaptation: legibility veil only as strong as the backdrop here needs.
  float lm = toSrgb(vec3(luma(textureLod(uBack, uvOf(p), wideLod + 0.5).rgb))).r;
  float need = uVeilK.z > 0.0 ? smoothstep(0.3, 0.85, lm) : smoothstep(0.7, 0.15, lm);
  // Thinner over the bevel, so the rim keeps showing the bent scene (glass, not a painted slab).
  col = mix(col, uVeil, clamp(uVeilK.x + need * uVeilK.y, 0.0, 1.0) * (1.0 - 0.55 * prof) * rv);

  // --- Reflection. The light steers subtly toward a hovering cursor.
  vec2 pDir = uPointer - vec2(0.5);
  float pDirLen = length(pDir);
  float steer = uPointerMix * smoothstep(0.03, 0.16, pDirLen) * 0.45;
  vec2 effLight = pDirLen > 1e-4 ? normalize(mix(uLight, pDir / pDirLen, steer)) : uLight;
  float facing = dot(n, effLight);
  float lit = max(facing, 0.0);
  float away = max(-facing, 0.0);
  float down = max(n.y, 0.0);

  float top = (1.0 - smoothstep(0.0, 0.6, p.y / max(uSize.y, 1.0))) * 0.07 * uSpec * rv;
  vec2 pNorm = p / max(uSize, vec2(1.0));
  float aspect = max(uSize.y / max(uSize.x, 1.0), 0.2);
  vec2 gDelta = (pNorm - uPointer) * vec2(1.0, aspect * 1.4);
  float glare = exp(-dot(gDelta, gDelta) * 14.0) * 0.12 * uSpec * clamp(uPointerMix, 0.0, 1.0) * rv;
  col = mix(col, vec3(1.0), clamp(top + glare, 0.0, 0.26));
  // Thin dark band just inside the rim, and a faint ring deeper in the bevel.
  float innerBand = smoothstep(-B * 0.2, -B * 0.03, d);
  col *= 1.0 - innerBand * (0.28 + 0.65 * lit) * uInner * 0.62 * rv;
  float hx = (d + B * 0.45) / (B * 0.26);
  col *= 1.0 - exp(-hx * hx) * (0.22 + 0.55 * away + 0.25 * lit) * uInner * 0.32 * rv;
  // Fresnel: the grazing bevel reflects crisp silver-white with subtle environmental pickup.
  col = mix(col, mix(vec3(1.0), toSrgb(env) * 1.05, 0.22), pow(prof, 2.6) * 0.14 * uSpec * rv);
  // Rim light: a fine line just inside the contour, on the lit and the far side.
  float rimLine = 1.0 - smoothstep(0.0, 1.55, abs(d + 1.75));
  col += vec3(rimLine * (lit * lit * 0.85 + away * away * 0.5) * uRim * rv);
  // Caustic: neutral silver-white light gathered at the lower meniscus.
  col += vec3(1.0, 1.0, 1.0) * smoothstep(0.32, 0.95, prof) * down * uCaustic * rv;
  // Bezel shine: a hairline right at the lip, brightest facing / opposite the light.
  float along = -d / 1.25;
  if (along < 1.0) col = mix(col, vec3(1.0), uShine * (0.3 + 0.6 * pow(abs(facing), 1.2)) * (1.0 - pow(along, 1.5)) * rv);

  // Frost grain (and a dither that keeps smooth blurs free of banding).
  col += (hash(gl_FragCoord.xy) - 0.5) * (uGrain * rv + 1.0 / 255.0);

  float alpha = uMask > 0.5 ? clamp(0.5 - sd * uDpr, 0.0, 1.0) : 1.0;
  o = vec4(clamp(col, 0.0, 1.0) * alpha, alpha);
}
`;

const UNIFORMS = [
  'uBack', 'uSize', 'uDpr', 'uOrigin', 'uMargin', 'uTexPx', 'uTexRect', 'uIsland', 'uNotch',
  'uRadii', 'uBlur', 'uBevel', 'uPull', 'uDisp', 'uSat', 'uBright', 'uScatter', 'uEnvTint',
  'uGrain', 'uVeil', 'uVeilK', 'uAmbient', 'uLight', 'uPointer', 'uPointerMix', 'uShine', 'uRim',
  'uSpec', 'uInner', 'uCaustic', 'uReveal', 'uHasBack', 'uMask',
] as const;

export interface LensDrawOptions {
  width: number;
  height: number;
  dpr: number;
  margin: number;
  shape: LensShape;
  params: LensParams;
  reveal: number;
  pointer?: { x: number; y: number; mix: number };
  /**
   * Draw into part of a shared canvas (device px from its top-left) instead of sizing the canvas
   * to the surface. Use with `beginFrame`.
   */
  viewport?: { x: number; y: number };
  /** Where the surface + margin lies in the texture (0..1, top-left origin). Default: all of it. */
  texRect?: { x: number; y: number; w: number; h: number };
  /** Antialiased alpha outside the outline (when no CSS clip-path cuts the canvas). */
  mask?: boolean;
}

export class LiquidGlassLensRenderer {
  readonly ok: boolean;
  /** Called when the WebGL2 context is lost so the owner can fall back without blanking the glass. */
  onContextLost: (() => void) | null = null;
  /** Called after a lost context was rebuilt: the owner uploads a frame and draws again. */
  onRestored: (() => void) | null = null;
  private gl: WebGL2RenderingContext | null = null;
  private program: WebGLProgram | null = null;
  private texture: WebGLTexture | null = null;
  private vao: WebGLVertexArrayObject | null = null;
  private buffer: WebGLBuffer | null = null;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private texW = 0;
  private texH = 0;
  private hasBack = false;
  private lost = false;

  constructor(private readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      antialias: false,
      premultipliedAlpha: true,
      preserveDrawingBuffer: false,
      powerPreference: 'low-power',
    });
    this.gl = gl;
    if (gl) {
      canvas.addEventListener('webglcontextlost', this.onLost);
      canvas.addEventListener('webglcontextrestored', this.onRestore);
    }
    this.ok = !!gl && this.build();
  }

  /** Program, geometry and texture; run again after a context restore. */
  private build(): boolean {
    const gl = this.gl;
    if (!gl) return false;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type);
      if (!s) return null;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        console.warn('[liquid-glass lens] shader:', gl.getShaderInfoLog(s));
        gl.deleteShader(s);
        return null;
      }
      return s;
    };
    const vs = compile(gl.VERTEX_SHADER, VERTEX);
    const fs = compile(gl.FRAGMENT_SHADER, FRAGMENT);
    if (!vs || !fs) return false;
    const program = gl.createProgram();
    if (!program) return false;
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      console.warn('[liquid-glass lens] link:', gl.getProgramInfoLog(program));
      return false;
    }
    this.program = program;
    gl.useProgram(program);

    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const a = gl.getAttribLocation(program, 'a');
    gl.enableVertexAttribArray(a);
    gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);

    this.loc = {};
    for (const name of UNIFORMS) this.loc[name] = gl.getUniformLocation(program, name);

    this.texture = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.uniform1i(this.loc.uBack, 0);
    this.texW = 0;
    this.texH = 0;
    this.hasBack = false;
    return true;
  }

  private onLost = (e: Event) => {
    e.preventDefault();
    this.lost = true;
    this.onContextLost?.();
  };

  private onRestore = () => {
    this.lost = false;
    if (this.build()) this.onRestored?.();
  };

  /** True while the renderer can draw (context alive). */
  get usable(): boolean {
    return this.ok && !this.lost && !!this.gl && !!this.program;
  }

  /** True once at least one backdrop frame has been uploaded to the GPU texture. */
  get hasBackdrop(): boolean {
    return this.hasBack;
  }

  /** New background pixels (8-bit sRGB RGBA, top row first). */
  upload(pixels: Uint8Array, width: number, height: number): void {
    const gl = this.gl;
    if (!this.usable || !gl || width < 1 || height < 1) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (width !== this.texW || height !== this.texH) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      this.texW = width;
      this.texH = height;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    this.hasBack = true;
  }

  /** New background from a canvas / image / video (the Glass Test Lab), no CPU readback. */
  uploadSource(source: TexImageSource, width: number, height: number): void {
    const gl = this.gl;
    if (!this.usable || !gl || width < 1 || height < 1) return;
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    if (width !== this.texW || height !== this.texH) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.SRGB8_ALPHA8, width, height, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
      this.texW = width;
      this.texH = height;
    } else {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, source);
    }
    gl.generateMipmap(gl.TEXTURE_2D);
    this.hasBack = true;
  }

  /** Sizes and clears a shared canvas before drawing several surfaces into it. */
  beginFrame(widthPx: number, heightPx: number): void {
    const gl = this.gl;
    if (!this.usable || !gl) return;
    const w = Math.max(1, Math.round(widthPx));
    const h = Math.max(1, Math.round(heightPx));
    if (this.canvas.width !== w) this.canvas.width = w;
    if (this.canvas.height !== h) this.canvas.height = h;
    gl.disable(gl.SCISSOR_TEST);
    gl.viewport(0, 0, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
  }

  draw(opts: LensDrawOptions): void {
    const gl = this.gl;
    if (!this.usable || !gl) return;
    const { width, height, dpr, shape, params: p } = opts;
    const bw = Math.max(1, Math.round(width * dpr));
    const bh = Math.max(1, Math.round(height * dpr));
    let ox = 0;
    let oy = 0;
    if (opts.viewport) {
      ox = Math.round(opts.viewport.x);
      oy = this.canvas.height - Math.round(opts.viewport.y) - bh;
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(ox, oy, bw, bh);
      gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    } else {
      if (this.canvas.width !== bw) this.canvas.width = bw;
      if (this.canvas.height !== bh) this.canvas.height = bh;
      gl.disable(gl.SCISSOR_TEST);
      gl.viewport(0, 0, bw, bh);
    }
    gl.useProgram(this.program);
    gl.bindVertexArray(this.vao);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texture);
    const L = this.loc;
    const tr = opts.texRect ?? { x: 0, y: 0, w: 1, h: 1 };
    gl.uniform2f(L.uSize, width, height);
    gl.uniform1f(L.uDpr, bw / Math.max(1, width));
    gl.uniform2f(L.uOrigin, ox, oy);
    gl.uniform1f(L.uMargin, opts.margin);
    gl.uniform2f(L.uTexPx, Math.max(1, this.texW), Math.max(1, this.texH));
    gl.uniform4f(L.uTexRect, tr.x, tr.y, tr.w, tr.h);
    gl.uniform4f(L.uIsland, shape.island.cx, shape.island.cy, shape.island.hx, shape.island.hy);
    gl.uniform4f(L.uNotch, shape.notch.cx, shape.notch.cy, shape.notch.hx, shape.notch.hy);
    gl.uniform4f(L.uRadii, shape.island.r, shape.notch.r, shape.attach, shape.notchFillet);
    gl.uniform1f(L.uBlur, p.blurPx);
    gl.uniform1f(L.uBevel, p.bevelPx);
    gl.uniform1f(L.uPull, p.pullPx);
    gl.uniform1f(L.uDisp, p.dispersion);
    gl.uniform1f(L.uSat, p.saturation);
    gl.uniform1f(L.uBright, p.brightness);
    gl.uniform1f(L.uScatter, p.scatter);
    gl.uniform1f(L.uEnvTint, p.envTint);
    gl.uniform1f(L.uGrain, p.grain);
    gl.uniform3f(L.uVeil, p.veil[0], p.veil[1], p.veil[2]);
    gl.uniform3f(L.uVeilK, p.veilBase, p.veilMax, p.veilMode);
    gl.uniform4f(L.uAmbient, p.ambient[0], p.ambient[1], p.ambient[2], p.ambientMix);
    gl.uniform2f(L.uLight, p.light[0], p.light[1]);
    gl.uniform2f(L.uPointer, opts.pointer?.x ?? 0.5, opts.pointer?.y ?? 0.3);
    gl.uniform1f(L.uPointerMix, Math.max(0, Math.min(1, opts.pointer?.mix ?? 0)));
    gl.uniform1f(L.uShine, p.shine);
    gl.uniform1f(L.uRim, p.rimIntensity);
    gl.uniform1f(L.uSpec, p.specular);
    gl.uniform1f(L.uInner, p.innerShadow);
    gl.uniform1f(L.uCaustic, p.caustic);
    gl.uniform1f(L.uReveal, Math.max(0, Math.min(1, opts.reveal)));
    gl.uniform1f(L.uHasBack, this.hasBack ? 1 : 0);
    gl.uniform1f(L.uMask, opts.mask ? 1 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose(options?: { releaseContext?: boolean }): void {
    const gl = this.gl;
    const canvas = this.canvas;
    canvas.removeEventListener('webglcontextlost', this.onLost);
    canvas.removeEventListener('webglcontextrestored', this.onRestore);
    this.onContextLost = null;
    this.onRestored = null;
    if (!gl) return;
    if (this.texture) gl.deleteTexture(this.texture);
    if (this.program) gl.deleteProgram(this.program);
    if (this.vao) gl.deleteVertexArray(this.vao);
    if (this.buffer) gl.deleteBuffer(this.buffer);
    this.texture = null;
    this.program = null;
    this.vao = null;
    this.buffer = null;
    this.hasBack = false;
    this.gl = null;

    if (options?.releaseContext) {
      // Wait one microtask so React StrictMode dev double-invocations (where the canvas remains
      // connected in the DOM) are untouched, while true modal/surface unmounts immediately free
      // the ANGLE/WebGL2 drawing buffer and avoid accumulating ~25 MB per open/close cycle.
      queueMicrotask(() => {
        if (canvas.isConnected) return;
        try {
          canvas.width = 0;
          canvas.height = 0;
          const ext = gl.getExtension('WEBGL_lose_context') as
            | { loseContext?: () => void }
            | null;
          ext?.loseContext?.();
        } catch {
          // Ignore if context is already lost
        }
      });
    }
    // Otherwise the context is NOT lost on purpose: persistent canvases (such as Dynamic Island)
    // hand the same context back when the lens toggles on again.
  }
}
