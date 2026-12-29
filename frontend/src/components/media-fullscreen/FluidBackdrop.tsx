import { useEffect, useRef } from 'react';
import { FramePacer } from '../../animations/framePacing';

/**
 * "Fluid" backdrop: the cover itself, melted into broad bands of colour that fold and drift
 * slowly over the whole screen (the look of Apple Music's full-screen player).
 *
 * How: the cover is shrunk and blurred into a tiny texture, then a fragment shader samples it
 * through bent, twisted coordinates. No palette is invented: every colour, and roughly where it
 * sits, comes from the artwork. One texture-light pass at reduced resolution and 30 fps.
 */

const TEXTURE_PX = 64;
/** Rendered at this share of the screen: the picture is smooth, the browser enlarges it. */
const RENDER_SCALE = 0.5;
const MAX_WIDTH = 1280;
const FRAME_MS = 1000 / 30;
const CROSSFADE_S = 1.8;

const VERT = `attribute vec2 p; varying vec2 v; void main() { v = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FRAG = `
precision highp float;
varying vec2 v;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform float uMix;
uniform float uTime;
uniform float uAspect;
uniform vec2 uSize;
uniform float uVivid;

mat2 rot(float a) { float s = sin(a), c = cos(a); return mat2(c, -s, s, c); }

// Winds the space around a point, strongest in its centre: folds colours into lobes.
vec2 twist(vec2 p, vec2 c, float radius, float angle) {
  vec2 d = p - c;
  float k = max(0.0, 1.0 - length(d) / radius);
  return c + rot(angle * k * k) * d;
}

vec2 flow(vec2 p, float t, float seed) {
  p = rot(t * 0.035 + seed) * p;
  p += 0.22 * vec2(sin(p.y * 2.1 + t * 0.21 + seed * 3.0), cos(p.x * 1.7 - t * 0.17 + seed));
  p = twist(p, 0.42 * vec2(sin(t * 0.11 + seed), cos(t * 0.13 + seed * 2.0)), 1.15, 2.7);
  p = twist(p, 0.55 * vec2(cos(t * 0.09 + seed * 4.0), sin(t * 0.07 - seed)), 0.95, -2.3);
  p += 0.09 * vec2(sin(p.y * 3.7 - t * 0.19), sin(p.x * 3.3 + t * 0.15));
  return p;
}

vec3 cover(vec2 uv) { return mix(texture2D(uFrom, uv).rgb, texture2D(uTo, uv).rgb, uMix); }
// Mirrored repeat (plain WebGL 1 only wraps power-of-two textures, and this never shows a seam).
vec2 fold(vec2 p) { return abs(fract(p * 0.5 + 0.25) * 2.0 - 1.0); }

float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }

void main() {
  vec2 p = (v - 0.5) * vec2(uAspect, 1.0);
  float t = uTime;
  vec2 a = flow(p, t, 0.0);
  vec2 b = flow(p * 0.8 + 0.3, t * 0.8 + 20.0, 2.1);
  vec3 ca = cover(fold(a * 0.78));
  vec3 cb = cover(fold(b * 0.9 + 0.4));
  // Two sheets of colour sliding over each other along a soft moving border.
  float border = sin(a.x * 2.3 + b.y * 1.9 + t * 0.12) + 0.6 * sin(b.x * 3.1 - t * 0.1);
  float over = smoothstep(-0.12, 0.30, border);
  vec3 c = mix(ca, cb, over);
  // The upper sheet throws a soft shadow onto the lower one and catches light on its rim.
  c *= 1.0 - 0.30 * (1.0 - over) * smoothstep(-0.95, -0.10, border);
  c *= 1.0 + 0.22 * over * (1.0 - smoothstep(0.25, 0.80, border));

  // Light and shade along the folds, so the bands read as a surface.
  float fold1 = sin(a.x * 3.0 - a.y * 2.2 + t * 0.09);
  c *= 0.92 + 0.18 * fold1;

  // Vivid, but never so bright that white text gets lost.
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = max(vec3(0.0), mix(vec3(l), c, 1.32 * uVivid));
  l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c *= 1.0 / (1.0 + 0.85 * smoothstep(0.32, 1.0, l));
  // Fine grain hides 8-bit banding in the long gradients.
  c += (hash(v * uSize + fract(t)) - 0.5) / 160.0;
  gl_FragColor = vec4(c, 1.0);
}`;

/** The cover as a small, soft, opaque texture source. */
function softCover(img: CanvasImageSource): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = c.height = TEXTURE_PX;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#0b0b10';
  ctx.fillRect(0, 0, TEXTURE_PX, TEXTURE_PX);
  // Drawn past its edges: a blur would otherwise pull the empty surroundings in.
  ctx.filter = 'blur(3.6px) saturate(1.3) contrast(1.12)';
  ctx.drawImage(img, -8, -8, TEXTURE_PX + 16, TEXTURE_PX + 16);
  const pixels = ctx.getImageData(0, 0, TEXTURE_PX, TEXTURE_PX);
  tintGreys(pixels.data);
  ctx.putImageData(pixels, 0, 0);
  return c;
}

/**
 * White and grey parts of a cover would melt into dull grey bands. They take on a light shade of
 * the cover's own vivid colour instead; black-and-white covers stay black and white.
 */
export function tintGreys(data: Uint8ClampedArray) {
  const sum = [0, 0, 0];
  let weight = 0;
  for (let i = 0; i < data.length; i += 4) {
    const top = Math.max(data[i], data[i + 1], data[i + 2]);
    const chroma = (top - Math.min(data[i], data[i + 1], data[i + 2])) / 255;
    const w = chroma ** 3;
    for (let k = 0; k < 3; k++) sum[k] += data[i + k] * w;
    weight += w;
  }
  const peak = Math.max(...sum);
  if (weight / (data.length / 4) < 1e-4 || peak <= 0) return;
  const tint = sum.map((v) => 0.38 + 0.62 * (v / peak));
  for (let i = 0; i < data.length; i += 4) {
    const top = Math.max(data[i], data[i + 1], data[i + 2], 1);
    const saturation = (top - Math.min(data[i], data[i + 1], data[i + 2])) / top;
    const k = Math.min(1, Math.max(0, (0.45 - saturation) / 0.35));
    for (let j = 0; j < 3; j++) data[i + j] *= 1 - k + k * tint[j];
  }
}

class FluidRenderer {
  private gl: WebGLRenderingContext;
  private program: WebGLProgram;
  private buffer: WebGLBuffer | null;
  private textures: [WebGLTexture, WebGLTexture];
  private at: Record<string, WebGLUniformLocation | null>;
  private mix = 1;
  private hasCover = false;
  private time = 40 + Math.random() * 200;
  private pacer = new FramePacer();
  private last = 0;
  private speed = 1;
  private pace = 1;
  private vivid = 1;
  private moving = true;
  private running = false;
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
    });
    if (!gl) throw new Error('WebGL unavailable');
    this.gl = gl;
    const compile = (type: number, src: string) => {
      const s = gl.createShader(type)!;
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
      return s;
    };
    const program = gl.createProgram()!;
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERT));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error('link');
    this.program = program;
    gl.useProgram(program);
    // One oversized triangle covers the screen without a diagonal seam.
    this.buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(program, 'p');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.at = Object.fromEntries(
      ['uFrom', 'uTo', 'uMix', 'uTime', 'uAspect', 'uSize', 'uVivid'].map((n) => [n, gl.getUniformLocation(program, n)])
    );
    const texture = () => {
      const t = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, t);
      for (const [k, val] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ]) {
        gl.texParameteri(gl.TEXTURE_2D, k, val);
      }
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([11, 11, 16, 255]));
      return t;
    };
    this.textures = [texture(), texture()];
    gl.uniform1i(this.at.uFrom, 0);
    gl.uniform1i(this.at.uTo, 1);
  }

  setCover(img: CanvasImageSource) {
    const { gl } = this;
    // The cover on screen becomes the one to fade from. Mid-fade it jumps to its end, which the
    // slow motion hides.
    if (this.hasCover) this.textures.reverse();
    gl.bindTexture(gl.TEXTURE_2D, this.textures[1]);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, softCover(img));
    this.mix = this.hasCover ? 0 : 1;
    this.hasCover = true;
    this.wake();
  }

  resize(width: number, height: number) {
    const k = Math.min(RENDER_SCALE, MAX_WIDTH / Math.max(1, width));
    this.canvas.width = Math.max(2, Math.round(width * k));
    this.canvas.height = Math.max(2, Math.round(height * k));
    this.draw();
  }

  /** How fast it drifts and how strong its colours are; 1 and 1 is the design. */
  setCharacter(pace: number, vivid: number) {
    if (pace === this.pace && vivid === this.vivid) return;
    this.pace = pace;
    this.vivid = vivid;
    this.wake();
    this.draw();
  }

  /** `moving`: drift while music plays; it glides to a stop on pause, then costs nothing. */
  setMoving(moving: boolean) {
    this.moving = moving;
    this.wake();
  }

  setRunning(running: boolean) {
    this.running = running;
    if (running) this.wake();
    else this.pacer.cancel();
  }

  private wake() {
    if (!this.running || this.pacer.pending) return;
    this.last = performance.now();
    this.pacer.request(this.tick);
  }

  private tick = (now: number) => {
    const ms = Math.max(0, now - this.last);
    this.pacer.requestTick(this.tick, now, FRAME_MS);
    this.last = now;
    const dt = Math.min(0.1, ms / 1000);
    this.speed += ((this.moving ? 1 : 0) - this.speed) * Math.min(1, dt * 1.6);
    this.time += dt * this.speed * this.pace;
    this.mix = Math.min(1, this.mix + dt / CROSSFADE_S);
    this.draw();
    if ((this.pace === 0 || (!this.moving && this.speed < 0.02)) && this.mix >= 1) this.pacer.cancel();
  };

  private draw() {
    const { gl, at, canvas } = this;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[0]);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.textures[1]);
    const m = this.mix;
    gl.uniform1f(at.uMix, m * m * (3 - 2 * m));
    gl.uniform1f(at.uTime, this.time);
    gl.uniform1f(at.uAspect, canvas.width / canvas.height);
    gl.uniform2f(at.uSize, canvas.width, canvas.height);
    gl.uniform1f(at.uVivid, this.vivid);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  dispose() {
    this.setRunning(false);
    const { gl } = this;
    this.textures.forEach((t) => gl.deleteTexture(t));
    gl.deleteBuffer(this.buffer);
    gl.deleteProgram(this.program);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

interface FluidBackdropProps {
  src: string | undefined;
  isPlaying: boolean;
  /** Player hidden behind another full-screen app: stop drawing. */
  suspended: boolean;
  reducedMotion: boolean;
  pace?: number;
  vivid?: number;
  /** WebGL is not available: the caller shows the plain backdrop instead. */
  onUnavailable: () => void;
}

export function FluidBackdrop({ src, isPlaying, suspended, reducedMotion, pace = 1, vivid = 1, onUnavailable }: FluidBackdropProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const rendererRef = useRef<FluidRenderer | null>(null);
  const failRef = useRef(onUnavailable);
  failRef.current = onUnavailable;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    // A canvas of its own per mount: a disposed context cannot be used again.
    const canvas = document.createElement('canvas');
    canvas.className = 'block h-full w-full';
    host.appendChild(canvas);
    let renderer: FluidRenderer;
    try {
      renderer = new FluidRenderer(canvas);
    } catch {
      canvas.remove();
      failRef.current();
      return;
    }
    rendererRef.current = renderer;
    const onLost = (e: Event) => {
      e.preventDefault();
      if (rendererRef.current === renderer) failRef.current();
    };
    canvas.addEventListener('webglcontextlost', onLost);
    const fit = () => renderer.resize(host.clientWidth, host.clientHeight);
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(host);
    return () => {
      rendererRef.current = null;
      canvas.removeEventListener('webglcontextlost', onLost);
      ro.disconnect();
      renderer.dispose();
      canvas.remove();
    };
  }, []);

  useEffect(() => {
    if (!src) return;
    let live = true;
    const img = new Image();
    img.onload = () => {
      if (live) rendererRef.current?.setCover(img);
    };
    img.src = src;
    return () => {
      live = false;
    };
  }, [src]);

  useEffect(() => rendererRef.current?.setCharacter(pace, vivid), [pace, vivid]);
  useEffect(() => rendererRef.current?.setMoving(isPlaying && !reducedMotion), [isPlaying, reducedMotion]);
  useEffect(() => rendererRef.current?.setRunning(!suspended), [suspended]);

  return <div ref={hostRef} aria-hidden data-fs-fluid className="pointer-events-none absolute inset-0" />;
}
