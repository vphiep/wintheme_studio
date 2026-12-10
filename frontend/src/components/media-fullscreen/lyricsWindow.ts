/** Lines shown before and after the active line in the fullscreen player. */
export const LYRICS_CONTEXT_LINES = 3;

export interface LyricsWindowLine {
  /** Index into the synced lines. */
  index: number;
  /** Distance from the active line: negative before it, 0 for the active line. */
  offset: number;
}

/**
 * The slice of synced lyrics the fullscreen player shows: the active line plus `context` lines on
 * each side. Before the first line starts (`activeIndex < 0`) the upcoming lines are shown with the
 * first one in the centre slot, dimmed like the others (offset 1).
 */
export function lyricsWindow(count: number, activeIndex: number, context = LYRICS_CONTEXT_LINES): LyricsWindowLine[] {
  if (count <= 0) return [];
  const ctx = Math.max(0, Math.floor(context));
  const waiting = activeIndex < 0;
  const centre = waiting ? 0 : Math.min(activeIndex, count - 1);
  const from = Math.max(0, centre - ctx);
  const to = Math.min(count - 1, centre + ctx);
  const out: LyricsWindowLine[] = [];
  for (let i = from; i <= to; i++) {
    out.push({ index: i, offset: waiting ? i + 1 : i - centre });
  }
  return out;
}
