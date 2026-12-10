/**
 * Backdrop of the fullscreen player, independent of the theme:
 * - `ambient`: the original look, the artwork blown up into a soft colour wash;
 * - `artwork`: the artwork itself fills the screen, blurred as much as the user picks.
 */
export type FullscreenBackdrop = 'ambient' | 'artwork';
export const FULLSCREEN_BACKDROPS: FullscreenBackdrop[] = ['ambient', 'artwork'];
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

/** How the backdrop image is drawn. */
export function backdropLook(backdrop: FullscreenBackdrop, blurPx: number, dimmed: boolean): BackdropLook {
  if (backdrop === 'ambient') {
    // The original wash, unchanged.
    return { opacity: dimmed ? 0.42 : 0.55, scale: 1.25, filter: 'blur(90px) saturate(1.5)' };
  }
  const blur = clampBackdropBlur(blurPx);
  // A blur fades the image edges towards transparent: grow the image just enough to push that
  // soft rim off screen (none needed for a sharp image).
  return {
    opacity: 0.92,
    scale: 1 + Math.min(0.12, blur * 0.0022),
    filter: `${blur > 0 ? `blur(${blur}px) ` : ''}saturate(1.25) brightness(0.62)`,
  };
}
