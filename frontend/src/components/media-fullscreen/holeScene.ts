import * as THREE from 'three';
import { EYE, REACH, SHADOW, TURN, aimToAngle, grainTexture, lightPaths } from './blackHole';
import { Builder, COMMON, HISTORY, random, type SharedUniforms, type VizScene } from './sceneKit';

const f = (v: number) => v.toFixed(6);

/**
 * A black hole with a glowing disc, the cover floating in its shadow. Every pixel is a light ray
 * followed around the hole (`blackHole.ts`): up to three times through the disc, which gives the
 * arch over the top, the arc below and the thin photon ring, then out to the sky, whose stars
 * and dust are bent as well.
 *
 * The disc plays the music: a sound lights it up at the inner edge and travels outwards, low
 * notes on the far side (the arch) and high ones on the near side; loud bands make it billow.
 * Kicks run through disc and space as waves, snares light flares close to the hole.
 */
export function buildHole(shared: SharedUniforms, detail: number): VizScene {
  const b = new Builder(shared, 40);
  // The disc has a thickness: it is drawn as this many sheets, one above the other.
  const sheets = detail < 0.9 ? 3 : 5;

  const paths = lightPaths(768, 512);
  const half = new Uint16Array(paths.data.length);
  paths.data.forEach((v, i) => (half[i] = THREE.DataUtils.toHalfFloat(v)));
  const pathTexture = new THREE.DataTexture(half, paths.width, paths.height, THREE.RGFormat, THREE.HalfFloatType);
  pathTexture.minFilter = pathTexture.magFilter = THREE.LinearFilter;

  const grain = new THREE.DataTexture(grainTexture(256, 512, random(4711)), 256, 512, THREE.RGBAFormat, THREE.UnsignedByteType);
  grain.wrapS = grain.wrapT = THREE.RepeatWrapping;
  grain.magFilter = THREE.LinearFilter;
  grain.minFilter = THREE.LinearMipmapLinearFilter;
  grain.generateMipmaps = true;
  pathTexture.needsUpdate = grain.needsUpdate = true;
  b.own(pathTexture);
  b.own(grain);

  b.backdrop(
    /* glsl */ `
    ${COMMON}
    ${HISTORY}
    uniform sampler2D uPaths;
    uniform sampler2D uGrain;
    varying vec2 vP;

    const float SHADOW = ${f(SHADOW)};
    const float EYE = ${f(EYE)};
    const float INNER = 2.55;
    const float OUTER = 13.5;

    // (1 / distance from the hole, total bend) of the ray aimed at b, after going round by a.
    vec2 path(float b, float a) {
      float t = pow(abs(b - SHADOW) / (b > SHADOW ? ${f(REACH - SHADOW)} : SHADOW), 1.0 / 3.0);
      return textureLod(uPaths, vec2(0.5 + 0.5 * (b > SHADOW ? t : -t), a / ${f(TURN)}), 0.0).rg;
    }

    // Gas of the disc: streaks sheared by its rotation (the inside turns faster). Two copies take
    // turns, so they never wind up into a blur.
    vec4 gas(float r, float a, float sheet, float lod) {
      const float PERIOD = 5.0;
      float spin = 1.25 * pow(INNER / r, 1.5);
      float t = uTravel * 0.62 / PERIOD;
      float t1 = fract(t), t2 = fract(t + 0.5);
      float y = log(r) * 1.7 + sheet * 0.23;
      a += sheet * 1.3;
      vec2 s1 = vec2((a - spin * (t1 - 0.5) * PERIOD) / TAU * 2.0, y + hash1(floor(t)) );
      vec2 s2 = vec2((a - spin * (t2 - 0.5) * PERIOD) / TAU * 2.0, y + hash1(floor(t + 0.5) + 31.0));
      const vec2 FINE = vec2(2.0, 3.0);
      vec4 g1 = mix(textureLod(uGrain, s1, lod), textureLod(uGrain, s1 * FINE + 0.37, lod + 0.6), vec4(0.42, 0.0, 0.5, 0.0));
      vec4 g2 = mix(textureLod(uGrain, s2, lod), textureLod(uGrain, s2 * FINE + 0.37, lod + 0.6), vec4(0.42, 0.0, 0.5, 0.0));
      return mix(g1, g2, abs(t1 * 2.0 - 1.0));
    }

    float stars(vec3 d, float cells, float share, float size) {
      vec3 q = d * cells;
      vec3 id = floor(q);
      float h = hash2(id.xy + id.z * 17.3);
      if (h > share) return 0.0;
      vec3 o = fract(q) - 0.5 - (vec3(hash2(id.yz + 3.1), hash2(id.zx + 5.7), hash2(id.xy + 9.2)) - 0.5) * 0.6;
      float glint = 0.55 + 0.45 * sin(uTime * (0.7 + 2.0 * fract(h * 91.0)) + h * 700.0) + uHat * 1.3 * step(0.6, fract(h * 517.0));
      float s = size * (0.5 + 0.9 * fract(h * 239.0));
      return smoothstep(s, s * 0.15, length(o)) * glint * (0.3 + 1.2 * pow(fract(h * 77.0), 3.0));
    }

    // Far sky: dust in the cover's colours and stars.
    vec3 sky(vec3 d) {
      vec2 uv = d.xy / (1.0 + abs(d.z));
      vec2 warp = textureLod(uGrain, uv * 0.35 + vec2(uTime * 0.0011, 0.2), 1.0).ag - 0.5;
      float dust = textureLod(uGrain, uv * vec2(0.55, 0.40) + warp * 0.28 + vec2(0.31, uTime * 0.0009), 1.0).a;
      float veil = textureLod(uGrain, uv * vec2(1.3, 0.8) - warp * 0.4, 1.0).a;
      float cloud = smoothstep(0.48, 1.0, dust) * (0.35 + 0.65 * veil);
      vec3 c = mix(uPal[1], uPal[2], smoothstep(0.35, 0.7, veil + d.x * 0.35)) * cloud * cloud * 0.055;
      c += uPal[3] * smoothstep(0.55, 1.0, 1.0 - dust) * veil * 0.016;
      c *= 0.55 + uDrive * 0.45 + uLevel * 0.35;
      float n = stars(d, 31.0, 0.30, 0.050) * 1.7 + stars(d.zxy, 73.0, 0.30, 0.075) * 0.6;
      return c + mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.84, 0.70), fract(dust * 7.0)) * n * 0.75;
    }

    void main() {
      vec2 q = vP - uHole.xy * vec2(uAspect, 1.0);
      // The kick makes the hole swell.
      float size = uHole.z * (1.0 + uBeat * 0.045 * uMove);
      float l = length(q);
      vec2 dir = q / max(l, 1e-4);
      // Every kick is a wave in space itself: what lies behind it is shifted outwards and back.
      float away = l / size;
      float quake = waves(away - 0.9, 3.4, 0.42, 0.55) * uMove;
      l *= 1.0 - quake * 0.050 * smoothstep(0.9, 1.6, away);

      float alpha = atan(l / size * ${f(Math.tan(aimToAngle(SHADOW)))});
      float b = EYE * sin(alpha) * ${f(1 / Math.sqrt(1 - 1 / EYE))};
      float pixel = max(fwidth(b), 1e-4);
      vec3 toEye = vec3(0.0, 0.0, 1.0);
      vec3 side = vec3(dir, 0.0);

      // The disc's axis: seen from a little above, leaning; the tune rocks it slowly.
      float sway = (uMelody - 0.45) * uMove;
      float lift = 0.112 + 0.022 * sin(uTime * 0.11) + sway * 0.09;
      float lean = 0.165 + 0.045 * sin(uTime * 0.083 + 1.0) + sway * 0.12;
      vec3 axis = vec3(-sin(lean) * cos(lift), cos(lean) * cos(lift), sin(lift));
      vec3 e1 = normalize(toEye - axis * axis.z);
      vec3 e2 = cross(axis, e1);
      float across = dot(axis, side);
      float steep = sqrt(axis.z * axis.z + across * across);
      float first = atan(-axis.z, across);
      if (first < 0.0) first += PI;

      // Where the ray meets the disc's plane, and how fast that changes from pixel to pixel: the
      // gas is read from a coarser copy where its streaks are thinner than a pixel.
      vec3 turns = first + vec3(0.0, PI, TAU);
      vec3 meets = vec3(path(b, turns.x).r, path(b, turns.y).r, path(b, min(turns.z, ${f(TURN - 0.02)})).r);
      vec3 lods = clamp(log2(870.0 * fwidth(meets) / max(abs(meets), 0.01)) - 0.2, 0.0, 5.0);

      vec3 light = vec3(0.0);
      float clear_ = 1.0;
      for (int n = 0; n < 3; n++) {
        float turn = turns[n];
        if (turn > ${f(TURN - 0.2)} || clear_ < 0.02) break;
        float u0 = meets[n];
        if (u0 < 1.0 / (OUTER * 1.45) || u0 > 1.0 / (INNER * 0.70)) continue;
        float r0 = 1.0 / u0;
        float lod = lods[n];
        // The disc is a drumhead: loud bands and kicks lift it, and the bulges travel outwards.
        vec3 mid = cos(turn) * toEye + sin(turn) * side;
        float facing = 0.5 + 0.5 * dot(mid, e1) / max(length(vec2(dot(mid, e1), dot(mid, e2))), 1e-3);
        float since = 2.5 + max(0.0, r0 - INNER) * 3.2 - uScroll;
        float swell = -0.25;
        for (int k = 0; k < 6; k++) {
          swell += past(0.07 + facing * 0.84 + (mod(float(k), 2.0) - 0.5) * 0.10, since + (float(k / 2) - 1.0) * 1.5) / 6.0;
        }
        swell = (swell * 0.060 + waves(r0 - INNER, 8.5, 1.1, 0.9) * 0.100) * r0 * uMove * smoothstep(INNER, INNER + 2.5, r0);
        for (int j = 0; j < ${sheets}; j++) {
          // Through the thickness of the disc, front to back.
          float h = ((float(j) + 0.5) / ${sheets}.0 * 2.0 - 1.0) * 1.7;
          float thick = r0 * 0.034 + 0.03;
          float bow = asin(clamp((h * thick + swell) / (r0 * steep), -0.80, 0.80));
          float a = turn + bow;
          float u = path(b, a).r;
          if (u < 1.0 / OUTER || u > 1.0 / (INNER * 0.96)) continue;
          float r = 1.0 / u;
          vec3 at = cos(a) * toEye + sin(a) * side;
          float x = dot(at, e1), y = dot(at, e2);
          float around = atan(y, x);
          float out_ = (r - INNER) / (OUTER - INNER);

          // What was heard a moment ago, further out the longer ago it was.
          vec4 g = gas(r, around, float(j), lod);
          float ago = 1.0 + max(0.0, (r - INNER) * 3.2 + (g.g - 0.5) * 7.0 * min(1.0, out_ * 5.0)) - uScroll;
          float band = 0.5 + 0.5 * x / max(length(vec2(x, y)), 1e-3);
          float e = past(0.04 + band * 0.90, ago);
          float wave = waves(r - INNER, 8.5, 0.95, 0.9);

          float streaks = g.r * 0.60 + g.b * 0.40;
          float body = smoothstep(0.36, 0.72, streaks) * smoothstep(0.05, 0.65, g.g);
          // Billows: the disc swells where the music is loud and frays towards its rim.
          float height = (0.42 + 0.75 * g.g + (e * 0.85 + wave * 0.8) * uMove * smoothstep(0.0, 0.12, out_)) * thick;
          float z = r * steep * sin(bow) - swell;
          float dens = exp(-(z * z) / (height * height));
          dens *= smoothstep(INNER * 0.96, INNER + 0.55, r);
          dens *= 1.0 - smoothstep(0.18 + 0.62 * g.g, 1.0, out_);
          dens *= mix(0.16, 1.0, body);

          float heat = pow(INNER / r, 1.15);
          // The side turning towards us is brighter and bluer (Doppler), softened a little.
          float toward = dot(cross(axis, at), toEye) * sqrt(0.5 / (r - 1.0));
          float beam = pow(1.0 / max(0.35, 1.0 - toward), 1.7);
          // Hot spots carried around close to the hole, lit by the snare.
          float spot = pow(0.5 + 0.5 * cos(around * 2.0 - uTravel * 2.1 + r * 0.9), 10.0) * exp(-pow((r - 3.9) * 0.9, 2.0));

          float power = (0.03 + 1.9 * body * body * body) * (0.10 + 2.4 * heat * heat * heat);
          power *= 0.20 + e * 1.60 + wave * 3.4 + uDrive * 0.20;
          power += (spot * uSnare * 3.0 + heat * heat * heat * uBeat * 0.9) * (0.3 + body);
          power *= beam;

          vec3 cool = mix(uPal[1], uPal[0], smoothstep(0.10, 0.42, heat + (g.g - 0.5) * 0.25));
          cool = mix(cool, uPal[2], 0.30 * smoothstep(0.35, 0.75, out_) * g.a);
          // Glowing hot: towards white, but never without a trace of the cover's colour.
          vec3 white = mix(vec3(1.0), cool / max(max(cool.r, cool.g), max(cool.b, 1e-3)), 0.40);
          vec3 c = mix(cool, white, clamp(smoothstep(0.55, 1.05, heat) * 0.30 * body + power * 0.05, 0.0, 0.7));
          float cover_ = 1.0 - exp(-dens * (0.55 + 1.7 * body) * 4.2 / ${sheets}.0);
          light += clear_ * cover_ * c * power;
          clear_ *= 1.0 - cover_ * 0.94;
        }
      }

      // Light that circled the hole: the thin ring at the edge of the shadow.
      float rim = b - SHADOW;
      float ring = exp(-pow((rim - 0.035) / max(0.030, pixel * 1.1), 2.0));
      light += clear_ * mix(uPal[0], vec3(1.0), 0.6) * ring * (0.30 + uLevel * 0.4 + uBeat * 1.6);

      if (rim > -pixel) {
        // Bent a little less than it should be: stars stay points instead of long dashes.
        float a = PI - alpha + path(b, 0.0).g * mix(0.85, 0.12, smoothstep(SHADOW, 7.0, b));
        vec3 d = cos(a) * toEye + sin(a) * side;
        light += clear_ * sky(d) * smoothstep(-pixel, pixel, rim);
      }
      // A faint halo further out, split into colours; it opens with the tune and the kick.
      vec3 halo = (vec3(4.42, 4.55, 4.68) + uBeat * 0.35 - b) / (0.17 + 0.10 * uMid);
      light += exp(-halo * halo) * mix(vec3(0.5), uPal[3], 0.55) * (0.012 + 0.050 * uMid + 0.045 * uBeat) * clear_;
      // Glow of the disc in the space around it.
      light += uPal[0] * exp(-max(0.0, b - SHADOW) * 0.42) * step(0.0, rim) * (0.006 + 0.014 * uLevel + 0.030 * uBeat);

      gl_FragColor = vec4(light, 1.0);
    }`,
    { uPaths: { value: pathTexture }, uGrain: { value: grain } }
  );

  return { scene: b.scene, camera: b.camera, bloom: 0.5, quiet: 0.80, samples: 0, resolution: 1, depth: false, rows: 30, dispose: b.dispose };
}
