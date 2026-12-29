/**
 * Backdrop of the fullscreen player, independent of the theme:
 * - `ambient`: the original look, the artwork blown up into a soft colour wash;
 * - `fluid`: the artwork melted into broad, slowly folding bands of its own colours;
 * - `artwork`: the artwork itself fills the screen, blurred as much as the user picks.
 */
export type FullscreenBackdrop = 'ambient' | 'fluid' | 'artwork';
export const FULLSCREEN_BACKDROPS: FullscreenBackdrop[] = ['ambient', 'fluid', 'artwork'];
export const FULLSCREEN_BACKDROP_KEY = 'wintheme.fullscreenPlayer.backdrop.v1';
export const FULLSCREEN_BACKDROP_BLUR_KEY = 'wintheme.fullscreenPlayer.backdropBlur.v1';

export const BACKDROP_BLUR_MIN = 0;
export const BACKDROP_BLUR_MAX = 60;
export const BACKDROP_BLUR_DEFAULT = 24;

export const isFullscreenBackdrop = (v: unknown): v is FullscreenBackdrop =>
  FULLSCREEN_BACKDROPS.includes(v as FullscreenBackdrop);

export function parseBackdrop(saved: string | null): FullscreenBackdrop {
  return isFullscreenBackdrop(saved) ? saved : 'ambient';
}

export function clampBackdropBlur(v: number): number {
  if (!Number.isFinite(v)) return BACKDROP_BLUR_DEFAULT;
  return Math.round(Math.min(BACKDROP_BLUR_MAX, Math.max(BACKDROP_BLUR_MIN, v)));
}

export function parseBackdropBlur(saved: string | null): number {
  if (saved === null || saved.trim() === '') return BACKDROP_BLUR_DEFAULT;
  return clampBackdropBlur(Number(saved));
}

export interface BackdropLook {
  opacity: number;
  scale: number;
  filter: string;
}

/** Shade between the backdrop and the player: keeps white text readable on any cover. */
export function backdropShade(backdrop: FullscreenBackdrop | 'gradient' | 'plain' | 'image'): string {
  switch (backdrop) {
    case 'plain':
      return 'none';
    case 'gradient':
    case 'fluid':
      // Colour is the point here: only the bars along the top and bottom edge get shade.
      return 'linear-gradient(180deg, rgba(5,5,10,0.34) 0%, rgba(5,5,10,0.06) 20%, rgba(5,5,10,0.08) 66%, rgba(5,5,10,0.42) 100%)';
    case 'image':
    case 'artwork':
      return 'radial-gradient(130% 100% at 50% 45%, rgba(5,5,10,0.12) 0%, rgba(5,5,10,0.42) 60%, rgba(5,5,10,0.78) 100%)';
    default:
      return 'radial-gradient(120% 90% at 30% 40%, transparent 0%, rgba(5,5,8,0.55) 55%, rgba(5,5,8,0.92) 100%)';
  }
}

/** The ambient wash, in CSS pixels of the full screen (drawn by `AmbientWash`). */
export const AMBIENT_WASH = { blurPx: 90, saturate: 1.5 };

/** How the backdrop image is drawn (`fluid` draws its own canvas and only falls back to this). */
export function backdropLook(
  backdrop: FullscreenBackdrop | 'image',
  blurPx: number,
  dimmed: boolean,
  /** Factor on the picture's saturation. */
  saturation = 1
): BackdropLook {
  if (backdrop !== 'artwork' && backdrop !== 'image') {
    // The original wash, unchanged.
    return { opacity: dimmed ? 0.42 : 0.55, scale: 1.25, filter: `blur(${AMBIENT_WASH.blurPx}px) saturate(${AMBIENT_WASH.saturate})` };
  }
  const blur = clampBackdropBlur(blurPx);
  // A blur fades the image edges towards transparent: grow the image just enough to push that
  // soft rim off screen (none needed for a sharp image).
  return {
    opacity: 0.92,
    scale: 1 + Math.min(0.12, blur * 0.0022),
    filter: `${blur > 0 ? `blur(${blur}px) ` : ''}saturate(${1.25 * saturation}) brightness(0.62)`,
  };
}
