/** Order of the music controls in every island music view (see `MusicControlRow`). */
export const MUSIC_CONTROL_SLOTS = ['like', 'shuffle', 'previous', 'play', 'next', 'repeat', 'pin'] as const;
export type MusicControlSlot = (typeof MUSIC_CONTROL_SLOTS)[number];
