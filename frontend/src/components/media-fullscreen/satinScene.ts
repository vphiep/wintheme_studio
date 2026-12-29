import * as THREE from 'three';
import { Builder, COMMON, random, type SharedUniforms, type VizScene } from './sceneKit';
import type { SilkStyle } from './fullscreenVisualizerPresets';
import { SILK_LOOKS, withRibbons } from './silkLooks';
import { CLOTH_U, CLOTH_V, SilkCloth, SilkWind } from './silkMotion';
import type { VizTuning } from './vizTuning';

/*
 * Silk drifting through space. The cloth itself (its course, weight and folds) is simulated in
 * `silkMotion.ts`; this file turns its coarse grid into a smooth surface and lights it like woven
 * satin: a sheer weave that gets denser where it turns away from the eye, highlights that stretch
 * across the threads and slide with every fold, and warp and weft in two colours of the cover, so
 * the hue shifts with the angle like shot silk. How the five styles differ is in `silkLooks.ts`.
 */

const WEAVE = 512;
const WEAVE_ALONG = 128;

/**
 * The threads as a repeating texture, across (x) and along (y) the cloth: single threads (r),
 * strands (g) and slubs (b), all around a middle grey. Mip levels blend threads that are finer
 * than the pixels into an even tone, so nothing shimmers in the distance.
 */
function weave(anisotropy: number): THREE.DataTexture {
  const rnd = random(90125);
  const data = new Uint8Array(WEAVE * WEAVE_ALONG * 4);
  [
    { every: 2, along: 10, channel: 0 },
    { every: 5, along: 6, channel: 1 },
    { every: 17, along: 4, channel: 2 },
  ].forEach(({ every, along, channel }) => {
    const lines = Math.round(WEAVE / every);
    const grid = Float32Array.from({ length: lines * along }, () => rnd());
    const at = (line: number, row: number) => grid[(row % along) * lines + (line % lines)];
    const ease = (f: number) => f * f * (3 - 2 * f);
    for (let y = 0; y < WEAVE_ALONG; y++) {
      const v = (y / WEAVE_ALONG) * along;
      const row = Math.floor(v);
      const fy = ease(v - row);
      for (let x = 0; x < WEAVE; x++) {
        const u = (x / WEAVE) * lines;
        const line = Math.floor(u);
        const fx = ease(u - line);
        const a = at(line, row) * (1 - fx) + at(line + 1, row) * fx;
        const b = at(line, row + 1) * (1 - fx) + at(line + 1, row + 1) * fx;
        data[(y * WEAVE + x) * 4 + channel] = Math.round((a * (1 - fy) + b * fy) * 255);
      }
    }
  });
  const texture = new THREE.DataTexture(data, WEAVE, WEAVE_ALONG, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

const SURFACE = /* glsl */ `
  uniform sampler2D uCloth;
  // Cubic B-spline weights and their slopes: the surface and its normals have no corners.
  vec4 weigh(float f) {
    float g = 1.0 - f, f2 = f * f, f3 = f2 * f;
    return vec4(g * g * g, 3.0 * f3 - 6.0 * f2 + 4.0, -3.0 * f3 + 3.0 * f2 + 3.0 * f + 1.0, f3) / 6.0;
  }
  vec4 slope(float f) {
    float g = 1.0 - f;
    return vec4(-g * g, 3.0 * f * f - 4.0 * f, -3.0 * f * f + 2.0 * f + 1.0, f * f) * 0.5;
  }
  // Ribbon r at u (0..1 along) and k (-0.5..0.5 across): place, slopes, strength of the gust.
  vec4 cloth(float u, float k, float r, out vec3 pu, out vec3 pk) {
    float x = u * ${CLOTH_U - 1}.0, y = (k + 0.5) * ${CLOTH_V - 1}.0;
    float ix = min(floor(x), ${CLOTH_U - 2}.0), iy = min(floor(y), ${CLOTH_V - 2}.0);
    vec4 wx = weigh(x - ix), wy = weigh(y - iy), sx = slope(x - ix), sy = slope(y - iy);
    vec4 p = vec4(0.0);
    pu = pk = vec3(0.0);
    for (int j = 0; j < 4; j++) {
      int row = clamp(int(iy) + j - 1, 0, ${CLOTH_V - 1}) + int(r) * ${CLOTH_V};
      vec4 q = vec4(0.0), s = vec4(0.0);
      for (int i = 0; i < 4; i++) {
        vec4 c = texelFetch(uCloth, ivec2(clamp(int(ix) + i - 1, 0, ${CLOTH_U - 1}), row), 0);
        q += c * wx[i];
        s += c * sx[i];
      }
      p += q * wy[j];
      pu += s.xyz * wy[j];
      pk += q.xyz * sy[j];
    }
    pu *= ${CLOTH_U - 1}.0;
    pk *= ${CLOTH_V - 1}.0;
    return p;
  }
  // Pleats: soft folds running along the cloth, deeper where it is gathered. Height, slopes.
  vec3 pleats(float u, float k, float r, float drift) {
    float m = 0.0, mu = 0.0, mk = 0.0;
    vec4 f = vec4(1.6, 2.7, 4.3, 6.1), a = vec4(0.020, 0.0125, 0.0062, 0.0030);
    vec4 b = vec4(5.0, 8.0, 11.0, 15.0), w = vec4(0.9, 1.1, 0.8, 0.6), s = vec4(0.31, -0.42, 0.55, -0.37);
    for (int i = 0; i < 4; i++) {
      float at = u * b[i] + drift * s[i] + r * (2.1 + float(i));
      float ph = TAU * f[i] * k + w[i] * sin(at) + r * 1.7 + float(i) * 2.4;
      m += a[i] * sin(ph);
      mk += a[i] * cos(ph) * TAU * f[i];
      mu += a[i] * cos(ph) * w[i] * cos(at) * b[i];
    }
    return vec3(m, mu, mk);
  }
`;

/** The numbers of a `SilkLook`, as the shaders read them. */
const LOOK = /* glsl */ `
  uniform vec4 uBody;    // weave, thin, threads, streaks
  uniform vec4 uTrim;    // hem, rim, folds, fall
  uniform vec4 uLight;   // glow, sheen, mesh, focus
  uniform vec4 uDye;     // pale, keep, lead, shot
  uniform vec4 uHue;     // span, cross, wash, pleat
  uniform vec4 uFine;    // cords, spark, white of the hems, veil
`;

const DYE = /* glsl */ `
  const vec3 GREY = vec3(0.30, 0.50, 0.20);
  // Dyed cloth, not neon: a little of its strongest channel is given back as grey.
  // Dull covers may be asked for more than they have, vivid ones never.
  vec3 dye(vec3 c, float keep) {
    float top = max(c.r, max(c.g, c.b)), vivid = (top - min(c.r, min(c.g, c.b))) / max(top, 1e-3);
    return max(vec3(0.0), mix(vec3(dot(c, GREY)), c, mix(keep, min(keep, 0.92), vivid)));
  }
`;

const VERT = /* glsl */ `
  ${COMMON}
  ${SURFACE}
  ${LOOK}
  uniform float uDrift;
  attribute vec4 aLook;   // index, softness, gain, hue
  attribute vec2 aMake;   // kind of ends, filaments
  varying vec3 vP; varying vec3 vPu; varying vec3 vPk;
  varying vec2 vAt; varying float vGust;
  flat varying vec4 vLook; flat varying vec2 vMake;
  flat varying vec3 vKeyDye; flat varying vec3 vLowDye; flat varying vec3 vSparkDye;
  ${DYE}
  void main() {
    float u = position.x + 0.5, k = position.y;
    vec3 pu, pk;
    vec4 c = cloth(u, k, aLook.x, pu, pk);
    vec3 p = c.xyz;
    vec3 n = cross(pu, pk);
    n /= max(length(n), 1e-4);
    float wide = length(pk);
    float deep = mix(1.5, 0.75, smoothstep(0.35, 1.1, wide)) * (0.75 + 0.35 * sin(u * 7.0 + uDrift * 0.23 + aLook.x)) * uHue.w;
    if (aMake.x > 0.5) {
      // A scarf narrows to its tips: to a thin tail at the far end, less where it was held.
      float a = smoothstep(0.0, 0.20, u), b = smoothstep(1.0, 0.62, u);
      float taper = aMake.x > 1.5 ? mix(0.55, 1.0, a) * mix(0.10, 1.0, b) : mix(0.12, 1.0, a * b);
      // Free hems flutter in small waves of their own.
      float ruffle = aMake.x > 1.5 ? 0.030 * abs(k) * (sin(u * 31.0 + uDrift * 1.1 + k * 3.0) + 0.6 * sin(u * 53.0 - uDrift * 1.7)) : 0.0;
      p -= pk * k * (1.0 - taper);
      pk *= taper;
      p += normalize(pk) * ruffle * sign(k) + n * ruffle * 1.5;
      deep *= taper;
    }
    vec3 h = pleats(u, k, aLook.x, uDrift) * deep;
    p += n * h.x;
    pu += n * h.y;
    pk += n * h.z;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    vP = mv.xyz;
    vPu = normalMatrix * pu;
    vPk = normalMatrix * pk;
    vAt = vec2(u, k);
    vGust = c.w;
    vLook = aLook;
    vMake = aMake;
    vKeyDye = mix(vec3(1.0), dye(pal(aLook.w + 0.05), 0.7), 0.30);
    vLowDye = dye(pal(aLook.w + 0.52), 0.8);
    vSparkDye = dye(pal(aLook.w + 0.5), 0.92) * uFine.y;
    gl_Position = projectionMatrix * mv;
  }
`;

const FRAG = /* glsl */ `
  ${COMMON}
  ${LOOK}
  uniform sampler2D uWeave;
  uniform float uEye;
  uniform vec4 uSilk;    // swell, sway, shimmer, pulse of the drums
  uniform vec3 uKey;     // place of the main light (view space)
  varying vec3 vP; varying vec3 vPu; varying vec3 vPk;
  varying vec2 vAt; varying float vGust;
  flat varying vec4 vLook; flat varying vec2 vMake;
  flat varying vec3 vKeyDye; flat varying vec3 vLowDye; flat varying vec3 vSparkDye;
  ${DYE}

  // Ward's highlight for a surface combed in one direction: narrow along the threads (a),
  // wide across them (b).
  float combed(vec3 N, vec3 T, vec3 B, vec3 L, vec3 V, float a, float b) {
    float nl = dot(N, L), nv = max(dot(N, V), 0.06);
    if (nl <= 0.0) return 0.0;
    vec3 H = normalize(L + V);
    float nh = max(dot(N, H), 0.05), th = dot(T, H) / a, bh = dot(B, H) / b;
    return exp(-(th * th + bh * bh) / (nh * nh)) * sqrt(nl / nv) / (4.0 * PI * a * b);
  }

  // Thin lines running along the cloth, n of them, each wandering a little by itself.
  float filaments(float k, float u, float n, float px, float thick, float seed) {
    float x = (k + 0.5) * n, line = 0.0;
    float cell = floor(x);
    for (float i = -1.0; i <= 1.0; i++) {
      float id = cell + i;
      if (id < 0.0 || id >= n) continue;
      float h = hash1(id * 3.7 + seed);
      float at = id + 0.5 + 0.38 * sin(u * (2.0 + 3.0 * h) + h * 40.0);
      float w = thick * (0.6 + 0.9 * h);
      line += (1.0 - smoothstep(w * 0.4, w + 1.0, abs(x - at) / (n * px))) * (0.25 + 0.75 * hash1(id * 9.1 + seed)) * (0.55 + 0.45 * sin(u * 5.0 * (1.0 + h) + h * 90.0));
    }
    return line * min(1.0, 0.16 / (n * px));
  }

  void main() {
    float r = vLook.x;
    float u = vAt.x, k = vAt.y;
    float soft = clamp(vLook.y + uLight.w * abs(-vP.z - uEye), 0.0, 1.0);
    float sharp = (1.0 - soft) * (1.0 - soft);
    vec3 V = normalize(-vP);
    vec3 T = normalize(vPu);
    vec3 N = cross(vPu, vPk);
    N /= max(length(N), 1e-5);
    float side = dot(N, V) < 0.0 ? -1.0 : 1.0;
    N *= side;
    vec3 B = normalize(cross(N, T));
    float hem = 0.5 - abs(k);
    float px = max(fwidth(k), 1e-5);

    vec3 threads = texture(uWeave, vec2(k * 1.15 + r * 0.37, u * 0.9 + r * 0.21)).rgb - 0.5;
    threads *= uBody.z * sharp;
    float s1 = threads.b, s2 = threads.g, s3 = threads.r;
    float grain = s1 * 0.08 + s2 * 0.15 + s3 * 0.30;
    // Threads are round and never quite parallel: they tilt the light a little.
    N = normalize(N + B * (s1 * 0.05 + s2 * 0.07 + s3 * 0.10));
    vec3 Tt = normalize(T + N * (s1 * 0.05 + s2 * 0.08));

    float face = clamp(dot(N, V), 0.0, 1.0);

    // Bundles: the cloth parts into strands, dense here, open there, each of its own colour.
    float bundle = 1.0, lot = 0.0;
    if (uBody.w > 0.0) {
      vec3 q = texture(uWeave, vec2(k * 0.27 + r * 0.31, u * 0.30 + r * 0.17)).rgb;
      vec3 w = texture(uWeave, vec2(k * 0.55 + r * 0.13, u * 0.42 + r * 0.47)).rgb;
      float m = q.b * 0.42 + q.g * 0.26 + w.b * 0.20 + w.g * 0.12;
      bundle = mix(1.0, 0.03 + 4.0 * pow(smoothstep(0.40, 0.76, m), 1.8), uBody.w);
      lot = (texture(uWeave, vec2(k * 0.33 + r * 0.23 + 0.4, u * 0.12 + 0.3)).b - 0.5) * uBody.w;
      lot = mix(lot, 0.55 * (hash1(floor((k + 0.5) * 15.0) * 5.3 + 2.0) - 0.5), vMake.y);
    }

    // Shot silk: one colour along, another across. Looking along the cloth shows more of the weft.
    float across = 0.5 + 0.5 * vP.x / (-vP.z) * uEye / uAspect;   // 0..1, left to right
    float place = vLook.w + u * uHue.x + k * uHue.y + across * uHue.z + lot * 1.7 + 0.03 * sin(uTime * 0.05 + r);
    vec3 lead = uPal[0];   // the cover's strongest colour runs through all of it
    vec3 warp = dye(mix(pal(place), lead, uDye.z), uDye.y);
    vec3 weft = dye(mix(pal(place + uDye.w), lead, uDye.z), uDye.y);
    float shot = clamp(pow(1.0 - face, 1.4) * 0.85 + (side < 0.0 ? 0.32 : 0.0) + grain * 0.35, 0.0, 1.0);
    vec3 base = mix(warp, weft, shot);
    base = mix(base, vec3(max(base.r, max(base.g, base.b))), uDye.x * (1.0 - 0.8 * smoothstep(0.08, 0.30, abs(lot))));
    // Pale covers would weave a white sheet that swallows its own shine.
    base *= min(1.0, sqrt(0.42 / dot(base, GREY)));

    // Sheer weave: the flatter it is seen, the more threads lie behind one pixel.
    float rim = smoothstep(0.0, 0.10 + 0.5 * soft, face);
    float layers = 1.0 / max(face, uBody.y);
    // It is also woven closer towards the hems.
    float gather = (1.6 * exp(-hem * 22.0) + 0.7 * exp(-hem * 7.0)) * (1.0 - soft) * uTrim.y;
    float cords = (0.5 + 0.5 * sin(k * TAU * 78.0)) * smoothstep(0.42, 0.16, px * 78.0) * sharp;
    float weave = uBody.x * (1.0 + grain * 1.1) * bundle * (1.0 + uFine.x * 1.6 * (cords - 0.3));
    float fall = mix(1.0, 0.05 + 1.9 * exp(-(0.5 - k) * 3.6), uTrim.w);
    weave *= fall * (1.0 + gather * min(1.0, fall));
    if (uLight.z > 0.0) {
      // Gauze: ribs across the cloth and threads along it, as long as they can be told apart.
      float pu = max(fwidth(u), 1e-6);
      float ribs = (0.5 + 0.5 * sin(u * TAU * 540.0)) * smoothstep(0.42, 0.16, pu * 540.0) * sharp;
      weave *= 1.0 + uLight.z * (ribs * (0.6 + 0.8 * cords) + cords * 0.5 - 0.5);
    }
    float cover = 1.0 - pow(1.0 - clamp(weave, 0.0, 0.6), layers);
    cover *= mix(1.0, rim, 0.35 + 0.65 * soft);
    if (vMake.y > 0.0) cover = mix(cover, 0.75 * filaments(k, u, 15.0, px, 0.9, r), vMake.y);

    // Light: a key that wanders with the tune, one from behind that shines through, a low fill.
    vec3 toKey = uKey - vP;
    vec3 L1 = normalize(toKey);
    float pool = 2.1 / (0.55 + dot(toKey, toKey));
    vec3 L2 = normalize(vec3(0.55, 0.62, -0.62));
    vec3 L3 = normalize(vec3(-0.75, -0.45, 0.40));
    float lit = 0.5 + 0.5 * dot(N, L1);
    float through = pow(clamp(0.5 - 0.5 * dot(N, L2), 0.0, 1.0), 2.0);
    float glow = (0.48 + 0.22 * uSilk.x + 0.20 * uDrive + 1.05 * uSilk.w + 0.6 * vGust) * uLight.x;
    // Light that comes through dyed cloth is deeper than light that bounces off it.
    vec3 dyed = base / max(max(base.r, base.g), max(base.b, 1e-3));
    vec3 c = base * mix(dyed, vec3(1.0), 0.15 + 0.55 * lit * lit * min(pool, 1.0)) * (0.11 + 1.55 * lit * lit * pool + 1.05 * through) * glow * (1.0 + grain * 0.8);

    // The second light stays low on the right and lends the cloth another colour there.
    vec3 toSpark = vec3((0.52 + 0.12 * sin(uTime * 0.11)) * uAspect, -0.12, 0.55 - uEye) - vP;
    float near = 1.0 / (0.35 + dot(toSpark, toSpark));
    float met = 0.5 + 0.5 * abs(dot(N, normalize(toSpark)));
    vec3 spark = vSparkDye * near * met * met * glow;
    c += spark * mix(base, vec3(1.0), 0.5);

    // Sheen: wide and soft over the cloth, with a tighter core that glitters along the threads.
    float play = (0.70 + 0.6 * uSilk.z + 2.8 * uSilk.w + 1.6 * vGust) * uLight.y * mix(1.0, bundle * 0.7, uBody.w);
    float wideSheen = combed(N, Tt, B, L1, V, 0.34, 0.85);
    float core = combed(N, Tt, B, L1, V, 0.13, 0.42);
    float low = combed(N, Tt, B, L3, V, 0.26, 0.70);
    // Mother-of-pearl: the reflection drifts between a cool and a rosy white with the angle.
    float film = 0.5 + 0.5 * cos(TAU * (face * 1.6 + u * 0.9 + k * 0.4));
    vec3 pearl = mix(vKeyDye, weft, 0.35) * mix(vec3(0.84, 0.96, 1.16), vec3(1.16, 0.93, 0.90), film);
    vec3 shine = pearl * (wideSheen * 0.72 + core * 0.34 * (1.0 + grain * 2.2) * sharp) * pool * play + vLowDye * low * 0.22 * play;

    // Hem: the weave is doubled there and catches a thin line of light.
    float line = 1.0 - smoothstep(0.0, 1.0, abs(hem - 1.2 * px) / (1.3 * px));
    line *= sharp * smoothstep(0.03, 0.006, px) * uTrim.x * (1.0 - vMake.y);
    line *= mix(1.0, smoothstep(-0.5, 0.5, k), uTrim.w);
    if (uTrim.z > 0.0) line += filaments(k, u, 6.0, px, 0.35, r + 20.0) * sharp * uTrim.z * fall;
    float edge = smoothstep(0.0, 0.012 + 0.32 * soft, hem);

    float ends = smoothstep(0.0, 0.10, u) * smoothstep(1.0, 0.90, u);
    if (vMake.x > 1.5) {
      // Cut ends: a little uneven, and as bright as the hems.
      float cut = 0.012 + 0.010 * sin(k * 19.0 + 1.0) + 0.006 * sin(k * 47.0);
      float d = (u - cut) / max(fwidth(u), 1e-6);
      ends = smoothstep(0.0, 1.5, d) * smoothstep(1.0, 0.72, u);
      line += (1.0 - smoothstep(0.0, 1.5, abs(d - 2.0))) * uTrim.x;
      cover *= 1.0 + 3.0 * exp(-(u - cut) * 55.0);
    } else if (vMake.x > 0.5) {
      ends = smoothstep(0.0, 0.16, u) * smoothstep(1.0, 0.80, u);
    }

    vec3 light = c * cover * 1.5 + shine * (0.16 + 0.84 * cover) * mix(1.0, cover * 3.0, max(vMake.y, uTrim.w));
    light += mix(base, vec3(1.0), uFine.z) * line * (0.05 + 0.40 * lit * pool + 0.45 * through) * glow;
    light += spark * line * 0.3;
    float a = edge * ends;
    // Space swallows what is far away.
    float haze = exp(-max(0.0, -vP.z - 3.2) * 0.22);
    gl_FragColor = vec4(light * vLook.z * a * haze, cover * a * uFine.w);
  }
`;

/** Eye to the middle of the scene: half the screen's height is one unit there. */
const FOV = 36;
const EYE = 1 / Math.tan((FOV / 2) * (Math.PI / 180));

export function buildSatin(shared: SharedUniforms, detail: number, style: SilkStyle, howMany: number | null): VizScene {
  const look = SILK_LOOKS[style];
  const b = new Builder(shared, FOV);
  b.camera.position.set(0, 0, EYE);

  const wind = new SilkWind(look.pace);
  const { dust } = look;
  const ribbons = withRibbons(look.ribbons, howMany);
  const cloth = new SilkCloth(ribbons);
  const points = new THREE.DataTexture(cloth.points, CLOTH_U, CLOTH_V * ribbons.length, THREE.RGBAFormat, THREE.FloatType);
  points.minFilter = points.magFilter = THREE.NearestFilter;
  b.own(points);
  const threads = weave(4);
  b.own(threads);

  const own: SharedUniforms = {
    uCloth: { value: points },
    uDrift: { value: wind.drift },
    uSilk: { value: new THREE.Vector4() },
    uWeave: { value: threads },
    uKey: { value: new THREE.Vector3(-0.4, 0.75, 0.55) },
    uEye: { value: EYE },
    uBody: { value: new THREE.Vector4(look.weave, look.thin, look.threads, look.streaks) },
    uTrim: { value: new THREE.Vector4(look.hem, look.rim, look.folds, look.fall) },
    uLight: { value: new THREE.Vector4(look.glow, look.sheen, look.mesh, look.focus) },
    uDye: { value: new THREE.Vector4(look.pale, look.keep, look.lead, look.shot) },
    uHue: { value: new THREE.Vector4(look.span, look.cross, look.wash, look.pleat) },
    uFine: { value: new THREE.Vector4(look.cords, look.spark, look.white, look.veil) },
    uAir: { value: look.air },
    uDust: { value: new THREE.Vector3(dust.size, dust.stray, dust.light) },
  };

  // Air: a faint glow in the depth, so the cloth floats in a room instead of on black.
  if (look.air > 0) {
    b.backdrop(
      /* glsl */ `
      ${COMMON}
      uniform float uAir;
      varying vec2 vP;
      void main() {
        vec2 p = (vP - vec2(0.35 * uAspect * sin(uTime * 0.05), 0.15)) * vec2(0.7, 1.0);
        vec2 q = vP - vec2(-0.55 * uAspect, -0.55 + 0.1 * sin(uTime * 0.07));
        vec3 c = mix(pal(0.62), uPal[0], 0.6) * exp(-dot(p, p) * 0.9) * 0.012;
        c += mix(pal(0.25), uPal[0], 0.4) * exp(-dot(q, q) * 1.4) * 0.010;
        c *= c / max(max(c.r, c.g), max(c.b, 1e-6));   // deep, not grey
        // A grey cover would light the room like fog.
        float top = max(c.r, max(c.g, c.b));
        c *= 0.35 + 0.65 * (top - min(c.r, min(c.g, c.b))) / max(top, 1e-6);
        gl_FragColor = vec4(c * (0.7 + 0.5 * uDrive) * uAir, 1.0);
      }`,
      own
    );
  }

  const sheet = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(1, 1, Math.round(230 * Math.min(1, detail)), Math.round(32 * Math.min(1, detail)));
  sheet.index = plane.index;
  sheet.setAttribute('position', plane.getAttribute('position'));
  sheet.setAttribute('aLook', new THREE.InstancedBufferAttribute(Float32Array.from(ribbons.flatMap((r, i) => [i, r.soft, r.gain, r.hue])), 4));
  sheet.setAttribute('aMake', new THREE.InstancedBufferAttribute(Float32Array.from(ribbons.flatMap((r) => [r.loose, r.strings])), 2));
  sheet.instanceCount = ribbons.length;
  b.add(
    new THREE.Mesh(
      sheet,
      b.material(VERT, FRAG, {
        uniforms: own,
        side: THREE.DoubleSide,
        // Light already weighted by the cloth's cover: near cloth veils what is behind it.
        blending: THREE.CustomBlending,
        blendEquation: THREE.AddEquation,
        blendSrc: THREE.OneFactor,
        blendDst: THREE.OneMinusSrcAlphaFactor,
      })
    )
  );
  plane.dispose();

  // Lint and dust in the light. Some of it drifts with the air, some clings to the cloth.
  const count = Math.round(dust.count * detail);
  if (count > 0) {
    const rnd = random(4711);
    const motes = new THREE.BufferGeometry();
    motes.setAttribute('position', new THREE.BufferAttribute(Float32Array.from({ length: count * 3 }, () => rnd()), 3));
    // Seed; ribbon it clings to (-1: none); whether it is a light of its own.
    motes.setAttribute(
      'aMote',
      new THREE.BufferAttribute(
        Float32Array.from(
          Array.from({ length: count }, () => [rnd(), rnd() < dust.cling ? Math.floor(rnd() * ribbons.length) : -1, rnd() < dust.lamps ? 1 : 0]).flat()
        ),
        3
      )
    );
    b.add(
      new THREE.Points(
        motes,
        b.material(
          /* glsl */ `
          ${COMMON}
          ${SURFACE}
          uniform float uDrift; uniform vec4 uSilk; uniform float uPixels; uniform vec3 uDust;
          attribute vec3 aMote;
          varying vec3 vC; varying float vLamp;
          void main() {
            float seed = aMote.x, lamp = aMote.z;
            vec3 q, p;
            float edge = 1.0;
            if (aMote.y < 0.0) {
              q = fract(position + vec3(uDrift * (0.010 + 0.016 * seed), uDrift * 0.006 * (seed - 0.4), 0.0));
              p = (q - 0.5) * vec3(3.4 * uAspect, 3.0, 3.6);
              edge = smoothstep(0.0, 0.12, q.x) * smoothstep(1.0, 0.88, q.x) * smoothstep(0.0, 0.12, q.y) * smoothstep(1.0, 0.88, q.y);
            } else {
              // Two clouds per ribbon, carried along by it and thinning out sideways.
              float cloud = floor(position.z * 2.0);
              float off = position.x - 0.5;
              float at = fract(hash1(aMote.y * 3.1 + cloud * 7.7) + uDrift * 0.006 + off * (0.02 + 0.5 * off * off));
              vec3 pu, pk;
              p = cloth(at, position.y - 0.5, aMote.y, pu, pk).xyz;
              vec3 away = vec3(hash1(seed * 91.0), hash1(seed * 57.0 + 3.0), hash1(seed * 33.0 + 7.0)) - 0.5;
              p += away * (0.25 + 5.0 * dot(away, away)) * uDust.y * 2.4;
              edge = smoothstep(0.0, 0.08, at) * smoothstep(1.0, 0.92, at);
            }
            p.xy += 0.04 * vec2(sin(uDrift * 0.6 + seed * 40.0), cos(uDrift * 0.5 + seed * 60.0));
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            float blur = abs(-mv.z - ${EYE.toFixed(3)});
            float size = (0.0026 + 0.003 * seed * seed) * uDust.x * mix(1.0 + blur * 2.6, 16.0, lamp) * 3.0 / max(-mv.z, 0.5);
            gl_PointSize = clamp(size * uPixels, 1.5, 120.0);
            float glint = pow(0.5 + 0.5 * sin(uDrift * (0.8 + seed * 1.4) + seed * 90.0), 3.0);
            float light = mix((0.03 + glint * (0.16 + 0.6 * uSilk.z)) / (1.0 + blur * blur * 6.0), 0.25 + 0.35 * glint + 0.9 * uSilk.w, lamp);
            vC = mix(pal(seed), vec3(1.0), 0.35 * (1.0 - lamp)) * edge * light * uDust.z;
            vLamp = lamp;
            gl_Position = projectionMatrix * mv;
          }`,
          /* glsl */ `
          varying vec3 vC; varying float vLamp;
          void main() {
            vec2 q = gl_PointCoord * 2.0 - 1.0;
            float d = dot(q, q), a = max(0.0, 1.0 - d);
            // A lamp is a small hot core in a wide halo.
            vec3 c = vC * mix(a * a, a * a * (0.08 / (0.08 + d) + 0.0008 / (0.0008 + d * d)), vLamp);
            gl_FragColor = vec4(c + vLamp * vec3(0.4) * length(vC) * 0.0002 / (0.0002 + d * d) * a, 1.0);
          }`,
          { uniforms: own }
        )
      ),
      1
    );
  }

  const key = own.uKey.value as THREE.Vector3;
  return {
    scene: b.scene,
    camera: b.camera,
    bloom: look.bloom,
    quiet: look.quiet,
    samples: 4,
    resolution: 1,
    depth: false,
    rows: 18,
    tune(t: VizTuning) {
      wind.smooth = t.smooth;
      wind.speed = t.speed;
      cloth.make = t;
      (own.uLight.value as THREE.Vector4).y = look.sheen * t.sheen;
      (own.uFine.value as THREE.Vector4).y = look.spark * t.sheen;
    },
    update(music, dt) {
      wind.step(music, dt);
      cloth.aspect = shared.uAspect.value as number;
      const focus = shared.uFocus.value as THREE.Vector3;
      cloth.step(dt, wind, music, [focus.x * cloth.aspect, focus.y]);
      points.needsUpdate = true;
      own.uDrift.value = wind.drift;
      (own.uSilk.value as THREE.Vector4).set(wind.swell, wind.sway, wind.shimmer, wind.pulse);
      // The light swings slowly from side to side and leans with the tune.
      const swing = wind.drift * 0.13;
      key.set((0.75 * Math.sin(swing) + (wind.tune - 0.5) * 0.7) * cloth.aspect * 0.6, 0.85 + 0.25 * Math.sin(swing * 0.6), 1.15 + 0.25 * Math.cos(swing * 0.7) - EYE);
    },
    dispose: b.dispose,
  };
}
