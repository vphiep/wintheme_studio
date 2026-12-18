/**
 * localStorage key and shared layout constants of the island's music views (compact bar,
 * lyrics card, vinyl deck…). Kept free of React / UI imports so DynamicIsland can lazy-load
 * `DynamicIslandPlayer` and `VinylDeckView` without pulling them into the idle Island bundle.
 */
export const MUSIC_VIEW_STORAGE_KEY = 'wintheme.island.musicView.v1';

export type MusicViewMode =
  | 'compact_pill'
  | 'compact_bar'
  | 'lyrics_card'
  | 'radial_studio'
  | 'vinyl_deck'
  | 'artwork_hero';

/** Order the view toggle cycles through. */
export const MUSIC_VIEW_ORDER: MusicViewMode[] = [
  'compact_pill',
  'compact_bar',
  'lyrics_card',
  'radial_studio',
  'vinyl_deck',
  'artwork_hero',
];

export function nextMusicViewMode(mode: MusicViewMode): MusicViewMode {
  const i = MUSIC_VIEW_ORDER.indexOf(mode);
  return MUSIC_VIEW_ORDER[(i + 1) % MUSIC_VIEW_ORDER.length];
}

export const VINYL_DECK_SIZE = { width: 680, height: 236 } as const;
