import type { AudioSpectrumFrame } from '../../../types/liquidGlass';

/** Resting glow while music plays, so the colour reads even between beats. */
const FLOOR = 0.24;
const ATTACK_MS = 45;
const RELEASE_MS = 320;
/** Without audio analysis (visualizer off, or a quiet passage) the edge breathes slowly. */
const BREATH_PERIOD_MS = 2600;
const BREATH_DEPTH = 0.16;

/**
 * How strongly the edge should glow (0..1). Media playback decides whether it glows at all (the
 * audio analysis alone flickers in quiet passages); bass and beats set the intensity.
 */
export function musicGlowTarget(
  frame: AudioSpectrumFrame | undefined,
  mediaPlaying: boolean,
  nowMs = 0,
): number {
  if (!mediaPlaying) return 0;
  if (!frame || !frame.playing || frame.amplitude < 0.01) {
    const phase = (nowMs % BREATH_PERIOD_MS) / BREATH_PERIOD_MS;
    return FLOOR + BREATH_DEPTH * (0.5 - 0.5 * Math.cos(phase * 2 * Math.PI));
  }
  const low = Math.max(frame.bass, frame.sub_bass ?? 0);
  const punch = Math.max(frame.beat, frame.transient ?? 0);
  const drive = low * 0.55 + punch * 0.6 + frame.amplitude * 0.25;
  return Math.min(1, FLOOR + Math.max(0, drive) * (1 - FLOOR));
}

/**
 * One envelope step towards `target`: a fast attack on the beat, a slower release, independent of
 * the frame rate.
 */
export function stepMusicGlow(level: number, target: number, dtMs: number): number {
  const tau = target > level ? ATTACK_MS : RELEASE_MS;
  const k = 1 - Math.exp(-Math.max(0, Math.min(dtMs, 250)) / tau);
  return level + (target - level) * k;
}

/** Themes whose solid black body makes the glow the star: full strength there, softer on glass. */
export function musicGlowStrength(themeId: string | null | undefined): number {
  return themeId === 'obsidian-matte' || themeId === 'minimal-ink' ? 1 : 0.6;
}

/**
 * The artwork's colour, lifted so it still glows on a black island: dark or greyish artwork
 * would otherwise give a dark, invisible edge. Keeps the hue; non-hex input is returned as is.
 */
export function glowColorFromArtwork(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
    else if (max === g) h = ((b - r) / d + 2) / 6;
    else h = ((r - g) / d + 4) / 6;
  }
  const s0 = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  // Nearly grey artwork stays a soft white glow rather than an invented hue.
  const s = s0 < 0.08 ? s0 : Math.max(s0, 0.6);
  const lift = Math.min(0.72, Math.max(l, 0.58));
  const c = (1 - Math.abs(2 * lift - 1)) * s;
  const x = c * (1 - Math.abs(((h * 6) % 2) - 1));
  const mm = lift - c / 2;
  const [r1, g1, b1] =
    h < 1 / 6
      ? [c, x, 0]
      : h < 2 / 6
        ? [x, c, 0]
        : h < 3 / 6
          ? [0, c, x]
          : h < 4 / 6
            ? [0, x, c]
            : h < 5 / 6
              ? [x, 0, c]
              : [c, 0, x];
  const to = (v: number) =>
    Math.round((v + mm) * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${to(r1)}${to(g1)}${to(b1)}`.toUpperCase();
}
