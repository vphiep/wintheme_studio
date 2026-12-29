import type { FullscreenView } from './fullscreenViews.tsx';

/**
 * Layout of the fullscreen player when the 3D lighting is on.
 *
 * "Showcase" views (artwork hero, radial studio, and any view with the lyrics column open) put
 * the player card, the lyrics and the 3D visualizer side by side as ONE centred composition: a
 * CSS grid whose last track is an empty, fixed-size "stage" cell. The lighting canvas is placed
 * over that cell with the same CSS sizes, so card and visualizer always sit together in the
 * middle of the screen (the earlier layout pinned the card to the left edge and the visualizer
 * to the right edge, leaving a wide empty band between them).
 *
 * The other views keep their own placement: the glass card is one wide card with the light
 * glowing behind its glass, the compact bar has the light above it, the lyrics card a halo
 * around the words, and the vinyl deck a stage on its right.
 */
export type ShowcaseLayout = 'none' | 'solo' | 'split';

/*
 * Sizes are in `cqw` / `cqh`: hundredths of the player's own frame, which is the whole screen in
 * use and a smaller picture of it (of any shape) in the Personalization Studio.
 */

interface ShowcaseSizes {
  /** Content tracks before the stage: the player card (and the lyrics in split). */
  columns: string[];
  gap: string;
  /** Side of the square stage cell: the visible size of the 3D object, not of its canvas. */
  stage: string;
}

export const SHOWCASE: Record<Exclude<ShowcaseLayout, 'none'>, ShowcaseSizes> = {
  solo: { columns: ['min(30cqw, 540px)'], gap: 'clamp(56px, 7cqw, 150px)', stage: 'min(38cqh, 21cqw)' },
  split: {
    columns: ['min(25cqw, 440px)', 'min(30cqw, 560px)'],
    gap: 'clamp(40px, 4cqw, 88px)',
    stage: 'min(30cqh, 17cqw)',
  },
};

/** The lighting canvas is this much larger than the stage cell: the visualizer draws its object
 *  at roughly a third of the canvas, so the object itself fills the cell and its glow has room. */
const STAGE_BLEED = 2.8;
/** `main` has 96px top / 112px bottom padding: its centre line sits 8px above the screen's. */
const CENTRE_Y = 'calc(50% - 8px)';

export function showcaseLayout(view: FullscreenView, split: boolean, lightingVisible: boolean): ShowcaseLayout {
  if (!lightingVisible) return 'none';
  if (view === 'vinyl_deck' || view === 'glass_card' || view === 'lyrics_card') return 'none';
  if (split) return 'split';
  return view === 'compact_bar' ? 'none' : 'solo';
}

export function showcaseGridTemplate(layout: Exclude<ShowcaseLayout, 'none'>): string {
  const s = SHOWCASE[layout];
  return [...s.columns, s.stage].join(' ');
}

export interface LightingStage {
  /** Box of the lighting canvas (CSS lengths, relative to the screen). */
  box: { left: string; top: string; width: string; height: string };
  maskImage: string;
  mirror: boolean;
  opacityScale: number;
  /** Orb mode: centre the orb on its stage. Full-screen stages keep the island's off-centre orb
   *  (right of the glass card / lyrics, not behind them). */
  centredOrb: boolean;
}

/** Soft circular edge so a placed 3D stage fades out without slicing through the geometry. */
const SOFT_STAGE_MASK = 'radial-gradient(closest-side, #000 62%, rgba(0,0,0,0.78) 84%, transparent 100%)';
/** Lyrics card: words stay legible in the middle, light blooms around the perimeter. */
const LYRICS_HALO_MASK =
  'radial-gradient(ellipse 42% 48% at 50% 48%, rgba(0,0,0,0.22) 0%, rgba(0,0,0,0.58) 52%, rgba(0,0,0,0.92) 82%, transparent 100%)';
/** Glass card: the light may glow behind the card (softened, the glass blurs it) and runs at
 *  full strength around it. */
const GLASS_CARD_MASK =
  'radial-gradient(ellipse 70% 62% at 50% 50%, rgba(0,0,0,0.45) 0%, rgba(0,0,0,0.7) 60%, #000 100%)';

const FULL_SCREEN = { left: '0%', top: '0%', width: '100%', height: '100%' };

/** Percent insets → box (keeps the CSS transition between layouts in one property set). */
const inset = (left: number, right: number, top: number, bottom: number) => ({
  left: `${left}%`,
  top: `${top}%`,
  width: `${100 - left - right}%`,
  height: `${100 - top - bottom}%`,
});

export function lightingStage(view: FullscreenView, split: boolean, layout: ShowcaseLayout): LightingStage {
  if (layout !== 'none') {
    const s = SHOWCASE[layout];
    const total = `(${[...s.columns, s.stage].join(' + ')} + ${s.columns.length} * ${s.gap})`;
    const cellLeft = `(50% + ${total} / 2 - ${s.stage})`;
    const bleed = (STAGE_BLEED - 1) / 2;
    return {
      box: {
        left: `calc(${cellLeft} - ${s.stage} * ${bleed})`,
        top: `calc(${CENTRE_Y} - ${s.stage} * ${STAGE_BLEED / 2})`,
        width: `calc(${s.stage} * ${STAGE_BLEED})`,
        height: `calc(${s.stage} * ${STAGE_BLEED})`,
      },
      maskImage: SOFT_STAGE_MASK,
      mirror: false,
      opacityScale: layout === 'split' ? 0.9 : 1,
      centredOrb: true,
    };
  }
  switch (view) {
    case 'glass_card':
      return { box: FULL_SCREEN, maskImage: GLASS_CARD_MASK, mirror: false, opacityScale: 1, centredOrb: false };
    case 'lyrics_card':
      return { box: FULL_SCREEN, maskImage: LYRICS_HALO_MASK, mirror: false, opacityScale: 0.72, centredOrb: false };
    case 'vinyl_deck':
      return {
        box: split ? inset(64, 3, 9, 16) : inset(62, 4, 10, 18),
        maskImage: SOFT_STAGE_MASK,
        mirror: false,
        opacityScale: split ? 0.72 : 0.9,
        centredOrb: true,
      };
    case 'compact_bar':
      // The bar sits low in the middle; the visualizer floats above it.
      return { box: inset(14, 14, 3, 49), maskImage: SOFT_STAGE_MASK, mirror: false, opacityScale: 1, centredOrb: true };
    default:
      // Only reached without a showcase (lighting hidden): a neutral centred stage.
      return { box: inset(25, 25, 10, 14), maskImage: SOFT_STAGE_MASK, mirror: false, opacityScale: 1, centredOrb: true };
  }
}

/** The big cover is drawn this much smaller in the `hole` scene: it floats in the black. */
export const HOLE_COVER_SCALE = 0.66;

/** Centre x, y and half height (or radius), in clip space: -1..1 with y up. */
export type ScreenDisc = [number, number, number];

/**
 * Where the black hole opens: around the cover where that is the middle of the picture, around
 * the record of the vinyl deck, rising behind the card otherwise.
 */
export function holePlace(
  view: FullscreenView | null,
  cover: ScreenDisc,
  card: [number, number, number, number] | undefined
): ScreenDisc {
  if (view === 'vinyl_deck') return [cover[0], cover[1], 0.8];
  if (view === 'glass_card') return [card?.[0] ?? 0, card?.[1] ?? 0, 0.52];
  if (view === 'lyrics_card') return [0, 0.08, 0.4];
  if (view === 'compact_bar') return [card?.[0] ?? 0, card ? card[1] + card[3] + 0.27 : 0.25, 0.35];
  return [cover[0], cover[1], Math.max(0.34, Math.min(0.5, cover[2] * 1.42))];
}
