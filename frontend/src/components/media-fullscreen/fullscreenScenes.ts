import * as THREE from 'three';
import type { FullscreenVisualizerMode, SilkStyle } from './fullscreenVisualizerPresets';
import { buildHole } from './holeScene';
import { buildSatin } from './satinScene';
import { Builder, COMMON, HISTORY, bands, polylines, random, type SharedUniforms, type VizScene } from './sceneKit';

/*
 * The scenes of the fullscreen visualizer. Each one adds light on black (additive blending, HDR
 * linear colour); `FullscreenVisualizerEngine` adds the bloom, tone mapping and the quiet zone
 * behind the player's text, and puts the result over the backdrop with a `screen` blend.
 *
 * All motion happens in the shaders: the CPU only updates uniforms, plus one row of the spectrum
 * history 18 to 30 times a second (`satin` also moves a small cloth simulation). Each scene answers the music on four levels: single bands move
 * its parts, drum hits send waves and sparks through it, the tune steers its shape and colour,
 * and the build-up of the song sets its pace.
 */

export type SceneMode = Exclude<FullscreenVisualizerMode, 'studio_sync'>;

// ---------------------------------------------------------------------------------- silk

const SILK_SHEETS = 3;
const silkGlsl = (sheets: number) => /* glsl */ `
  uniform vec4 uCut;   // set by the user: width, depth, distance of the ribbons, shine
  // A point of ribbon s: x along the screen (-1..1), k across the ribbon (-0.5..0.5).
  vec3 silk(float x, float k, float s) {
    float t = uTravel;
    float ph = s * 2.35;
    float ax = sqrt(x * x + 0.012);                 // |x| without a kink in the middle
    float e = spec(0.04 + (1.0 - min(1.0, ax)) * 0.72);
    float y = 0.40 * sin(x * 1.9 + t * 0.46 + ph) + 0.20 * sin(x * 3.6 - t * 0.33 + ph * 1.7) + (s - ${((sheets - 1) / 2).toFixed(1)}) * 0.30 * uCut.z;
    // The tune lifts the middle, every kick throws a wave outwards along the cloth.
    y += (uMelody - 0.45) * 0.62 * exp(-ax * ax * 1.6) * uMove;
    y += waves(ax, 1.25, 0.13, 0.7) * 0.30 * uMove * sin(ph * 2.0 + 1.1);
    float z = 0.75 * cos(x * 1.5 - t * 0.27 + ph) * uCut.y;
    float turn = x * 2.4 + t * 0.38 + ph + 0.9 * sin(x * 1.6 - t * 0.21 + ph);
    float width = 0.62 + 0.26 * sin(x * 1.2 + ph + t * 0.17) + e * 0.90 * uMove + uBass * 0.24;
    width *= uCut.x;
    // Ripples run outwards along the threads, as strong as the band they pass.
    float ripple = sin(ax * 17.0 - t * 5.2 + k * 5.0 + ph) * (0.010 + e * 0.10 * uMove);
    return vec3(x * 2.35 * uAspect, (y + ripple) * 1.25 + cos(turn) * k * width, z + sin(turn) * k * width * mix(0.4, 1.0, min(uCut.y, 1.0)));
  }
`;

function buildSilk(shared: SharedUniforms, detail: number, count: number | null): VizScene {
  const sheets = count ?? SILK_SHEETS;
  const SILK_GLSL = silkGlsl(sheets);
  const cut = { value: new THREE.Vector4(1, 1, 1, 1) };
  const b = new Builder({ ...shared, uCut: cut }, 40);
  b.camera.position.set(0, 0, 4.6);

  // Thin cloth: almost nothing face-on, bright where it folds away from the eye.
  const cloth = new THREE.InstancedBufferGeometry();
  const plane = new THREE.PlaneGeometry(2, 1, 160, 14);
  cloth.index = plane.index;
  cloth.setAttribute('position', plane.getAttribute('position'));
  cloth.setAttribute('aSheet', new THREE.InstancedBufferAttribute(Float32Array.from({ length: sheets }, (_, i) => i), 1));
  cloth.instanceCount = sheets;
  b.add(
    new THREE.Mesh(
      cloth,
      b.material(
        /* glsl */ `
        ${COMMON}
        ${SILK_GLSL}
        attribute float aSheet;
        varying vec3 vN; varying vec3 vV; varying vec3 vC;
        void main() {
          float x = position.x, k = position.y;
          vec3 p = silk(x, k, aSheet);
          vec3 dx = silk(x + 0.01, k, aSheet) - p;
          vec3 dk = silk(x, k + 0.05, aSheet) - p;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vN = normalMatrix * cross(dx, dk);
          vV = -mv.xyz;
          vC = pal(x * 0.22 + k * 0.30 + aSheet * 0.29 + uTime * 0.012 + uMelody * 0.10) * (0.45 + uLevel * 0.8 + uBeat * 0.55);
          gl_Position = projectionMatrix * mv;
        }`,
        /* glsl */ `
        uniform vec4 uCut;
        varying vec3 vN; varying vec3 vV; varying vec3 vC;
        void main() {
          float facing = abs(dot(normalize(vN), normalize(vV)));
          float rim = pow(1.0 - facing, 3.0);
          float sheen = pow(facing, 24.0) * 0.10;
          gl_FragColor = vec4(vC * (0.020 + (rim * 0.42 + sheen) * uCut.w), 1.0);
        }`,
        { side: THREE.DoubleSide }
      )
    )
  );
  plane.dispose();

  const threads = Math.round(40 * detail);
  b.add(
    new THREE.LineSegments(
      polylines(threads * sheets, 240),
      b.material(
        /* glsl */ `
        ${COMMON}
        ${SILK_GLSL}
        varying vec3 vC;
        void main() {
          float s = floor(position.y / ${threads}.0);
          float k = (position.y - s * ${threads}.0) / ${threads - 1}.0;
          float x = position.x * 2.0 - 1.0;
          float r = hash1(position.y + 3.0);
          vec4 mv = modelViewMatrix * vec4(silk(x, k - 0.5, s), 1.0);
          float e = spec(0.04 + (1.0 - abs(x)) * 0.72);
          // Sparks of light running along single threads.
          float run = fract(x * 0.5 * sign(r - 0.5) - uTravel * (0.10 + r * 0.16) + r * 7.0);
          float spark = pow(run, 26.0) * (0.4 + uTreble * 1.6 + uHat * 2.0 + uSnare * 4.0);
          float hit = waves(abs(x), 1.25, 0.10, 0.7);
          float hem = smoothstep(0.0, 0.10, k) * smoothstep(1.0, 0.90, k);
          float near = smoothstep(6.2, 3.4, -mv.z);
          vec3 c = pal(x * 0.22 + k * 0.30 + s * 0.29 + uTime * 0.012 + uMelody * 0.10);
          vC = c * (0.09 + e * 0.85 + hit * 0.75) * mix(2.4, 0.8, hem) * mix(0.25, 1.35, near);
          vC += mix(c, vec3(1.0), 0.55) * spark * near * uCut.w;
          gl_Position = projectionMatrix * mv;
        }`,
        `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`
      )
    ),
    1
  );
  return {
    scene: b.scene, camera: b.camera, bloom: 0.9, quiet: 0.62, samples: 4, resolution: 1, depth: false, rows: 18,
    tune: (t) => void cut.value.set(t.width, t.depth, t.spread, t.sheen),
    dispose: b.dispose,
  };
}

// -------------------------------------------------------------------------------- nebula

function buildNebula(shared: SharedUniforms, detail: number): VizScene {
  const b = new Builder(shared, 38);
  b.camera.position.set(0, 0, 6);

  // Atmosphere: a thin bright limb around the planet and a wide soft halo.
  b.backdrop(/* glsl */ `
    ${COMMON}
    varying vec2 vP;
    void main() {
      vec2 d = vP - uFocus.xy * vec2(uAspect, 1.0);
      float R = uFocus.z * 1.52 * (1.0 + uBeat * 0.09);
      float r = length(d);
      float a = atan(d.y, d.x);
      vec3 c = pal(0.5 + 0.5 * sin(a + uTime * 0.11) * 0.5 + uTime * 0.01 + uMelody * 0.22);
      float out_ = max(0.0, r - R);
      float halo = exp(-out_ * 5.5) * 0.17 + exp(-out_ * 1.7) * 0.055;
      float limb = exp(-abs(r - R) * 34.0) * 0.20;
      float lit = 0.55 + 0.45 * sin(a * 1.0 - uTime * 0.17);
      // Every kick sheds a shell of light.
      float shell = waves(out_ / R, 2.1, 0.13, 0.42) * smoothstep(0.98, 1.05, r / R);
      vec3 light = c * (halo * smoothstep(R * 0.55, R, r) * (0.45 + uLevel * 0.8 + uBeat * 1.5) + limb * lit * (0.5 + uDrive * 0.4 + uBeat * 1.6));
      gl_FragColor = vec4(light + c * shell * 0.13, 1.0);
    }`);

  const count = Math.round(21000 * detail);
  const rnd = random(20260);
  const seed = new Float32Array(count * 3);
  const kind = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const disk = i % 100 >= 40;
    if (disk) {
      // Radius (dense inside), arm angle, thickness.
      seed[i * 3] = Math.pow(rnd(), 1.7);
      const arm = Math.floor(rnd() * 3) / 3;
      const spread = (rnd() + rnd() + rnd() - 1.5) / 1.5;
      seed[i * 3 + 1] = arm + spread * 0.17;
      seed[i * 3 + 2] = (rnd() + rnd() - 1) * 0.5;
    } else {
      // Even points on a sphere.
      const z = rnd() * 2 - 1;
      const a = rnd() * Math.PI * 2;
      const q = Math.sqrt(1 - z * z);
      seed[i * 3] = q * Math.cos(a);
      seed[i * 3 + 1] = z;
      seed[i * 3 + 2] = q * Math.sin(a);
    }
    kind[i * 2] = disk ? 1 : 0;
    kind[i * 2 + 1] = rnd();
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(seed, 3));
  geo.setAttribute('aKind', new THREE.BufferAttribute(kind, 2));
  b.add(
    new THREE.Points(
      geo,
      b.material(
        /* glsl */ `
        ${COMMON}
        ${HISTORY}
        uniform float uPixels;
        attribute vec2 aKind;
        varying vec3 vC;
        // Each axis only depends on the other two: swirls without ever clumping.
        vec3 swirl(vec3 p, float t) {
          return vec3(sin(p.y * 2.3 + t) + cos(p.z * 1.9 - t * 0.7), sin(p.z * 2.1 + t * 0.8) + cos(p.x * 2.5 + t * 0.5), sin(p.x * 1.8 - t * 0.6) + cos(p.y * 2.2 + t * 0.9));
        }
        void main() {
          float rnd = aKind.y;
          float unit = 6.0 * tan(radians(19.0));           // half height of the view at z = 0
          float R = uFocus.z * unit * 1.52;
          vec3 p; float glow; vec3 c; float big = 1.0;
          if (aKind.x < 0.5) {
            // Planet: every patch of the surface belongs to a band and erupts with it.
            float a = uTravel * 0.10;
            vec3 n = position;
            n.xz = mat2(cos(a), -sin(a), sin(a), cos(a)) * n.xz;
            float storm = 0.6 + uMid * 0.9;
            vec3 w = n + 0.16 * storm * swirl(n * 1.3, uTravel * 0.35);
            w += 0.07 * storm * swirl(w * 3.1, uTravel * 0.5);
            float patch_ = 0.5 + 0.25 * sin(n.x * 3.1 + n.y * 2.3) + 0.25 * sin(n.z * 3.7 - n.y * 2.9 + 1.7);
            float e = spec(patch_);
            float loose = smoothstep(0.30, 1.0, rnd);
            float lift = 1.0 + uBeat * 0.10 + e * (0.05 + 0.44 * loose * loose) * uMove;
            c = pal(n.y * 0.28 + w.x * 0.16 + uTime * 0.015 + uMelody * 0.22);
            glow = 0.16 + e * 1.25 + uBeat * 0.25;
            // One grain in seven flies off with a kick, a few more with the snare.
            float id = fract(rnd * 57.0);
            if (id < 0.14) {
              vec2 wave = uWaves[int(id / 0.035)];
              float far = 1.0 - exp(-wave.x * 1.7);
              lift += wave.y * far * (0.7 + 1.5 * fract(rnd * 311.0));
              float spark = wave.y * exp(-wave.x * 2.3);
              glow += spark * 2.6;
              big += spark * 0.9;
            } else if (id > 0.93) {
              lift += uSnare * (0.10 + 0.55 * fract(rnd * 173.0));
              glow += uSnare * 2.2;
            }
            p = normalize(w) * mix(length(w), 1.0, 0.72) * R * lift;
          } else {
            // Galaxy disk: three spiral arms, inner parts turning faster. Sound leaves the planet and
            // travels outwards, so a melody or a drum fill can be seen crossing the disk.
            float r = position.x;
            float reach = 1.28 + r * 3.6;
            float turn = position.y * TAU + reach * 1.5;
            float ang = turn - uTravel * 0.42 / (0.55 + reach * 0.35);
            float band = 0.5 - 0.5 * cos(ang);
            float e = past(0.03 + band * 0.92, 1.0 + r * 34.0 - uScroll);
            float wave = waves(reach - 1.1, 3.4, 0.30, 0.9);
            float y = position.z * (0.08 + r * 0.22) * (0.7 + e * 1.3) + sin(ang * 3.0 + uTravel * 1.4 + reach * 2.0) * 0.03;
            y += (e * 0.46 * (0.35 + 0.65 * rnd) * smoothstep(0.0, 0.12, r) + wave * 0.30) * uMove;
            p = vec3(cos(ang) * reach, y, sin(ang) * reach) * R * (1.0 + uBeat * 0.02);
            // Tilt towards the viewer and lean sideways; the tune rocks it.
            float sway = (uMelody - 0.45) * uMove;
            float t1 = 0.36 + sway * 0.16, t2 = -0.30 + sway * 0.34;
            float s1 = sin(t1), c1 = cos(t1), s2 = sin(t2), c2 = cos(t2);
            p.yz = mat2(c1, s1, -s1, c1) * p.yz;
            p.xy = mat2(c2, s2, -s2, c2) * p.xy;
            c = mix(pal(r * 0.75 + 0.06 * sin(ang) + uTime * 0.015 + uMelody * 0.15), vec3(1.0), exp(-r * 9.0) * 0.28);
            glow = (0.13 + e * 0.95 + wave * 1.25) * mix(0.42, 1.0, smoothstep(0.0, 0.22, r)) * smoothstep(1.0, 0.55, r) * mix(1.0, 0.55, smoothstep(0.0, 1.0, r));
            big += e * 0.45 + wave * 0.45;
          }
          p.xy += uFocus.xy * vec2(uAspect, 1.0) * unit;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = -mv.z;
          // Depth of field: near and far particles open into soft discs of the same total light.
          float blur = abs(dist - 5.7) * 0.55;
          float size = (0.0052 + 0.006 * rnd * rnd * rnd) * big * (1.0 + blur * 1.6) * 6.0 / dist;
          gl_PointSize = clamp(size * uPixels, 1.4, 60.0);
          float twinkle = 0.65 + 0.35 * sin(uTime * (1.0 + rnd * 3.0) + rnd * 40.0) + (uTreble * 0.8 + uHat * 2.4) * step(0.90, rnd);
          // Larger grains share the same light: they swell without burning out.
          vC = c * glow / big * twinkle * (0.75 + uLevel * 0.45 + uDrive * 0.35) * 1.15 / (1.0 + blur * blur * 2.4);
          gl_Position = projectionMatrix * mv;
          if (dist < 0.4) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
        }`,
        /* glsl */ `
        varying vec3 vC;
        void main() {
          vec2 q = gl_PointCoord * 2.0 - 1.0;
          float r2 = dot(q, q);
          if (r2 > 1.0) discard;
          float a = 1.0 - r2;
          gl_FragColor = vec4(vC * a * a, 1.0);
        }`
      )
    )
  );
  return { scene: b.scene, camera: b.camera, bloom: 0.85, quiet: 0.66, samples: 0, resolution: 1, depth: false, rows: 30, dispose: b.dispose };
}

// ------------------------------------------------------------------------------- horizon

const RIDGES = 84;
const HORIZON_GLSL = /* glsl */ `
  // Height of the landscape at u (-1..1 across), n rows behind the front.
  float ridge(float u, float n) {
    float a = abs(u);
    float e = pastSoft((a - 0.05) * 1.05, n);
    float id = uHead - n;
    float relief = noise(vec2(u * 9.0 + 40.0, id * 0.17)) * 0.6 + noise(vec2(u * 24.0 + 9.0, id * 0.31)) * 0.25;
    float valley = smoothstep(0.03, 0.26, a);
    float front = min(1.0, n + uScroll);
    return valley * front * (relief * 0.40 + e * (0.45 + relief * 1.9) * 1.9 * (0.4 + 0.6 * uMove) + waves(n / 84.0, 0.95, 0.045, 0.9) * 0.55);
  }
  vec3 ground(float u, float n) {
    return vec3(u * 13.0, ridge(u, n) - 1.12, 2.2 - (n + uScroll) * 0.31);
  }
  vec3 heightColour(float h, float u, float n) {
    vec3 c = pal(0.10 + h * 0.23 + abs(u) * 0.12 + uTime * 0.01);
    return mix(c, vec3(1.0), smoothstep(1.2, 2.6, h) * 0.5);
  }
`;

function buildHorizon(shared: SharedUniforms, detail: number): VizScene {
  const b = new Builder(shared, 42);
  b.camera.position.set(0, 0.42, 5);
  b.camera.lookAt(0, 0.95, -8);
  const columns = Math.round(190 * detail);

  // Aurora curtains and a few stars above the ridge line.
  b.backdrop(/* glsl */ `
    ${COMMON}
    varying vec2 vP;
    float curtain(vec2 p, float seed, out float along) {
      float t = uTime * 0.09 + seed * 9.0;
      float base = -0.10 + seed * 0.20 + (uMelody - 0.45) * 0.22 * uMove + 0.13 * sin(p.x * 1.3 + t * 1.7 + seed * 4.0) + 0.07 * sin(p.x * 2.9 - t * 1.1);
      along = p.x * 0.5 + seed + t * 0.2;
      float h = p.y - base;
      float rays = noise(vec2(p.x * 5.0 + sin(p.x * 2.0 + t) * 1.2, t * 2.4 + seed * 7.0));
      rays = 0.12 + 0.88 * rays * rays * (0.85 + 0.3 * noise(vec2(p.x * 14.0, t * 3.0 + seed)));
      float e = spec(0.05 + abs(p.x) / uAspect * 0.8);
      float tall = 0.09 + 0.20 * rays + e * 0.46 * uMove + uBeat * 0.05;
      return smoothstep(-0.07, 0.04, h) * exp(-max(h, 0.0) / tall) * rays * (0.12 + e * 1.15 + uBeat * 0.22);
    }
    void main() {
      vec3 c = vec3(0.0);
      for (int i = 0; i < 3; i++) {
        float along;
        float v = curtain(vP, float(i) * 0.5, along);
        c += pal(along * 0.45 + vP.y * 0.22 + uMelody * 0.18) * v * 0.62;
      }
      // Glow where sky and ground meet.
      c += pal(uTime * 0.012 + 0.25) * exp(-abs(vP.y + 0.20) * 7.0) * (0.04 + uDrive * 0.05 + uBeat * 0.30);
      vec2 g = vP * 21.0;
      vec2 id = floor(g);
      float h = hash2(id);
      vec2 o = fract(g) - 0.5 - (vec2(hash2(id + 7.1), hash2(id + 3.7)) - 0.5) * 0.7;
      float star = smoothstep(0.022 + 0.035 * hash2(id + 1.9), 0.0, length(o)) * step(0.80, h) * smoothstep(-0.1, 0.45, vP.y);
      c += star * (0.25 + 0.5 * (0.5 + 0.5 * sin(uTime * (1.0 + h * 2.0) + h * 90.0)) + uHat * 1.6 + uSnare * 1.2);
      gl_FragColor = vec4(c, 1.0);
    }`);

  // Dark ground: hides the ridges behind it, with a hint of colour on the slopes.
  const surface = new THREE.BufferGeometry();
  const verts = new Float32Array((columns + 1) * RIDGES * 3);
  const tris = new Uint32Array(columns * (RIDGES - 1) * 6);
  let n = 0;
  for (let r = 0; r < RIDGES; r++) {
    for (let i = 0; i <= columns; i++) {
      const v = r * (columns + 1) + i;
      verts[v * 3] = i / columns;
      verts[v * 3 + 1] = r;
      if (i < columns && r < RIDGES - 1) {
        const up = v + columns + 1;
        tris.set([v, v + 1, up, v + 1, up + 1, up], n);
        n += 6;
      }
    }
  }
  surface.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  surface.setIndex(new THREE.BufferAttribute(tris, 1));
  b.add(
    new THREE.Mesh(
      surface,
      b.material(
        /* glsl */ `
        ${COMMON}
        ${HISTORY}
        ${HORIZON_GLSL}
        varying vec3 vC;
        void main() {
          float u = position.x * 2.0 - 1.0;
          vec3 p = ground(u, position.y);
          float h = p.y + 1.12;
          float far = position.y / ${RIDGES}.0;
          vC = heightColour(h, u, position.y) * smoothstep(0.1, 2.2, h) * 0.16 * (1.0 - far * 0.6);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
        `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`,
        {
          blending: THREE.NoBlending,
          depthTest: true,
          depthWrite: true,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: 1.5,
          polygonOffsetUnits: 4,
        }
      )
    )
  );
  b.add(
    new THREE.LineSegments(
      polylines(RIDGES, columns),
      b.material(
        /* glsl */ `
        ${COMMON}
        ${HISTORY}
        ${HORIZON_GLSL}
        varying vec3 vC;
        void main() {
          float u = position.x * 2.0 - 1.0;
          vec3 p = ground(u, position.y);
          float h = p.y + 1.12;
          float far = (position.y + uScroll) / ${RIDGES}.0;
          float light = 0.11 + smoothstep(0.1, 1.8, h) * 1.7;
          float edge = smoothstep(1.0, 0.72, far) * smoothstep(0.0, 1.5, position.y + uScroll);
          float hit = waves(position.y / 84.0, 0.95, 0.05, 0.9);
          vC = heightColour(h, u, position.y) * light * edge * mix(1.15, 0.55, far) * (0.9 + hit * 2.6);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
        `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`,
        { depthTest: true }
      )
    ),
    1
  );
  return { scene: b.scene, camera: b.camera, bloom: 0.75, quiet: 0.6, samples: 4, resolution: 1, depth: true, rows: 18, paced: true, dispose: b.dispose };
}

// ---------------------------------------------------------------------------------- warp

const WARP_RINGS = 60;
const WARP_DEPTH = 34;
const WARP_GLSL = /* glsl */ `
  // The tunnel bends slowly; its mouth always opens behind the cover.
  vec4 throughTunnel(vec3 p) {
    float deep = clamp(-p.z / ${WARP_DEPTH}.0, 0.0, 1.0);
    float t = uTravel * 0.16;
    // The tune steers the far end.
    p.xy += vec2(0.8, 1.6) * (uMelody - 0.45) * uMove * deep * deep * 1.6;
    p.xy += vec2(sin(t + deep * 2.4) - sin(t + 2.4), cos(t * 0.8 + deep * 2.0) - cos(t * 0.8 + 2.0)) * (1.0 - deep) * deep * 4.0;
    vec4 clip = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    clip.xy += uFocus.xy * clip.w;
    return clip;
  }
`;

function buildWarp(shared: SharedUniforms, detail: number): VizScene {
  const b = new Builder(shared, 62);
  b.camera.position.set(0, 0, 2);

  // Light pouring out from behind the cover.
  b.backdrop(/* glsl */ `
    ${COMMON}
    varying vec2 vP;
    void main() {
      vec2 d = vP - uFocus.xy * vec2(uAspect, 1.0);
      float r = length(d);
      vec2 dir = d / max(r, 1e-4);
      float rays = noise(dir * 5.0 + uTime * 0.12) * 0.6 + noise(dir * 13.0 - uTime * 0.2) * 0.4;
      rays = pow(rays, 2.2) * 2.4;
      float core = exp(-max(0.0, r - uFocus.z) * 3.6);
      vec3 c = pal(0.12 * dir.x + 0.1 * dir.y + r * 0.35 - uTime * 0.03 + uMelody * 0.15);
      core *= 1.0 + waves(max(0.0, r - uFocus.z), 1.5, 0.16, 0.5) * 2.4;
      gl_FragColor = vec4(c * core * (0.10 + 0.20 * rays) * (0.35 + uLevel * 0.9 + uBeat * 1.5), 1.0);
    }`);

  b.add(
    new THREE.Mesh(
      bands(WARP_RINGS, Math.round(180 * detail)),
      b.material(
        /* glsl */ `
        ${COMMON}
        ${HISTORY}
        ${WARP_GLSL}
        varying vec3 vC;
        void main() {
          float z = fract(position.y / ${WARP_RINGS}.0 + uTravel * 0.085);     // 0 far, 1 at the eye
          float near = z * z;
          float a = position.x * TAU;
          float side = 0.5 - 0.5 * cos(a);                                        // mirrored spectrum
          // A sound starts deep in the tunnel and rushes out along the rings.
          float when = (1.0 - near) * 2.0 + near * 9.0 - uScroll;
          float e = pastSoft(0.03 + side * 0.92, when);
          float ring = position.y + floor(position.y / ${WARP_RINGS}.0 + uTravel * 0.085) * 13.0;
          float r = 2.45 * (1.0 + 0.05 * sin(a * 3.0 + uTravel * 0.5 + z * 6.0) - e * 0.24 * uMove);
          float spin = a - PI * 0.5 + (hash1(ring) - 0.5) * 0.5 + z * 0.8;
          // Each ring is a few open arcs of light, wider where its band is loud.
          float arcs = smoothstep(-0.25, 0.5, sin(a * (2.0 + floor(hash1(ring + 5.0) * 3.0)) + hash1(ring + 9.0) * TAU + uTravel * (hash1(ring + 2.0) - 0.5)));
          float half_ = 0.010 + e * 0.080 + uBeat * 0.014;
          vec3 p = vec3(cos(spin) * r, sin(spin) * r, -(1.0 - z) * ${WARP_DEPTH}.0 + 1.6 + position.z * half_);
          float fade = smoothstep(0.02, 0.45, z) * smoothstep(1.0, 0.93, z);
          float hit = waves(z, 1.5, 0.12, 0.8);
          vec3 c = pal(z * 0.9 + side * 0.18 - uTime * 0.03);
          vC = (c * (0.10 + e * 3.4) + mix(c, vec3(1.0), 0.3) * hit * 1.3) * fade * mix(0.10, 1.0, arcs);
          gl_Position = throughTunnel(p);
        }`,
        `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`,
        { side: THREE.DoubleSide }
      )
    )
  );

  // Star streaks, longer the louder it gets.
  b.add(
    new THREE.LineSegments(
      polylines(Math.round(620 * detail), 1),
      b.material(
        /* glsl */ `
        ${COMMON}
        ${WARP_GLSL}
        varying vec3 vC;
        void main() {
          float id = position.y;
          float r1 = hash1(id + 1.7), r2 = hash1(id + 91.3), r3 = hash1(id + 417.9);
          float z = fract(r1 + uTravel * (0.10 + r3 * 0.16));
          float len = (0.008 + 0.04 * uLevel + 0.10 * uBeat + 0.05 * uSnare) * (0.4 + r3);
          float zz = max(0.0, z - (1.0 - position.x) * len);
          float a = r2 * TAU + uTravel * 0.03;
          float r = 0.75 + 3.6 * r3 + r1 * 0.8;
          vec3 p = vec3(cos(a) * r, sin(a) * r, -(1.0 - zz) * ${WARP_DEPTH}.0 + 1.6);
          float fade = smoothstep(0.05, 0.5, z) * smoothstep(1.0, 0.95, z);
          vec3 c = mix(pal(r1 + uTime * 0.01), vec3(1.0), 0.35 + 0.3 * r2);
          vC = c * position.x * fade * (0.28 + uTreble * 0.6 + uHat * 0.8 + uSnare * 1.6 + uBeat * 0.6);
          gl_Position = throughTunnel(p);
        }`,
        `varying vec3 vC; void main() { gl_FragColor = vec4(vC, 1.0); }`
      )
    ),
    1
  );
  return { scene: b.scene, camera: b.camera, bloom: 0.95, quiet: 0.66, samples: 4, resolution: 1, depth: false, rows: 24, dispose: b.dispose };
}

// ---------------------------------------------------------------------------------- aura

function buildAura(shared: SharedUniforms): VizScene {
  const b = new Builder(shared, 40);
  b.backdrop(/* glsl */ `
    ${COMMON}
    varying vec2 vP;
    void main() {
      vec2 half_ = vec2(uAspect, 1.0);
      vec2 gap = half_ - abs(vP);
      // Distance to the frame, blended where two edges meet: corners stay round, no crease.
      float k = 13.0;
      float d = max(0.0, -log(exp(-gap.x * k) + exp(-gap.y * k)) / k + 0.003);
      vec2 dir = vP / half_;
      float a = atan(dir.y, dir.x);
      float t = uTime * 0.5;

      // Colours drift around the frame; whole turns only, so there is no seam.
      float flow = 0.16 * sin(a + t * 0.42) + 0.12 * sin(2.0 * a - t * 0.31 + 1.3) + 0.07 * sin(3.0 * a + t * 0.53);
      vec3 c1 = pal(flow + a / TAU + t * 0.035 + uMelody * 0.20);
      vec3 c2 = pal(flow * 1.5 - a / TAU + 0.35 - t * 0.028);

      float side = abs(sin(a));
      float e = specSoft(0.05 + 0.82 * side);
      float swell = 0.5 + 0.3 * sin(2.0 * a + t * 0.9) + 0.2 * sin(3.0 * a - t * 1.3);
      float wide = 0.020 + 0.032 * swell + (0.075 * e + 0.050 * uBeat) * uMove;
      // The tune is a brighter stretch that climbs the two sides.
      float tune = exp(-pow((dir.y - (uMelody * 2.0 - 0.9)) * 2.6, 2.0)) * smoothstep(0.35, 0.9, abs(dir.x));
      // Slow liquid bulges, only near the frame: further in they would read as rays.
      float liquid = d + 0.022 * sin(6.0 * a + t * 1.7) * (0.3 + e) * exp(-d * 6.0);

      float power = 0.38 + uLevel * 0.55 + uDrive * 0.2 + uBeat * 0.55 + (e * 0.8 + tune * uMid * 0.9) * exp(-d * 5.0);
      vec3 c = c1 * (exp(-liquid / (wide * 0.42)) * 1.7 + exp(-liquid / wide) * 0.36) * power * smoothstep(0.75, 0.25, d);
      c += c2 * exp(-d * 6.0) * 0.07 * power;
      c += mix(c1, vec3(1.0), 0.22) * exp(-d / 0.008) * (0.30 + 1.2 * e + 0.6 * uBeat + 0.8 * uSnare);
      c += c2 * waves(d, 0.80, 0.075, 0.34) * 0.24;
      gl_FragColor = vec4(c, 1.0);
    }`);
  return { scene: b.scene, camera: b.camera, bloom: 0.06, quiet: 0.35, samples: 0, resolution: 0.6, depth: false, rows: 18, dispose: b.dispose };
}

/** `ribbons`: number of ribbons in the two silk scenes, null for the design's own. */
export function buildScene(
  mode: SceneMode,
  silk: SilkStyle,
  shared: SharedUniforms,
  detail: number,
  ribbons: number | null = null
): VizScene {
  switch (mode) {
    case 'satin':
      return buildSatin(shared, detail, silk, ribbons);
    case 'nebula':
      return buildNebula(shared, detail);
    case 'horizon':
      return buildHorizon(shared, detail);
    case 'warp':
      return buildWarp(shared, detail);
    case 'aura':
      return buildAura(shared);
    case 'hole':
      return buildHole(shared, detail);
    default:
      return buildSilk(shared, detail, ribbons);
  }
}
