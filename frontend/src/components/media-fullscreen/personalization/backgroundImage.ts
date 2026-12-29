import type { ArtworkPalette } from '../artworkPalette';
import { IMAGE_KEY } from './storage';

/* The user's own background picture. One for the whole player, kept beside the looks (it is far
 * larger than all of them together, and is left out of exported profiles). */

const MAX_EDGE = 1920;
/** Browsers give a page about 5 MB of storage in all. */
const MAX_CHARS = 2_600_000;

export function readBackgroundImage(): string | null {
  try {
    const saved = window.localStorage.getItem(IMAGE_KEY);
    return saved?.startsWith('data:image/') ? saved : null;
  } catch {
    return null;
  }
}

/** Shrinks the picture to screen size and stores it. Null when it is no picture or does not fit. */
export async function storeBackgroundImage(file: Blob): Promise<string | null> {
  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const k = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * k));
    canvas.height = Math.max(1, Math.round(bitmap.height * k));
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.86, 0.72, 0.55]) {
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length > MAX_CHARS) continue;
      window.localStorage.setItem(IMAGE_KEY, url);
      return url;
    }
  } catch {
    // Not a picture the browser can read, or the storage is full.
  } finally {
    bitmap?.close();
  }
  return null;
}

export function removeBackgroundImage(): void {
  try {
    window.localStorage.removeItem(IMAGE_KEY);
  } catch {
    // Nothing was stored then.
  }
}

/** A small picture made of the four colours: stands in for the cover where colours are chosen by hand. */
export function palettePicture(palette: ArtworkPalette): string {
  const c = document.createElement('canvas');
  c.width = c.height = 96;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = `rgb(${palette[0].join(' ')})`;
  ctx.fillRect(0, 0, 96, 96);
  const spots = [[84, 18, 62], [14, 82, 58], [82, 86, 50]];
  spots.forEach(([x, y, r], i) => {
    const [red, green, blue] = palette[i + 1];
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, `rgba(${red}, ${green}, ${blue}, 1)`);
    g.addColorStop(1, `rgba(${red}, ${green}, ${blue}, 0)`);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 96, 96);
  });
  return c.toDataURL('image/png');
}
