import { useEffect, useMemo, useState } from 'react';
import { tauriClient } from '../services/tauriClient';
import type { MediaSessionInfo } from '../types/liquidGlass';
import { upscaleImage } from './artworkUpscale';

/**
 * Sharp covers for the playing track. Windows only hands out small thumbnails (100-300 px); the
 * backend finds the same cover at full size (`services/hires_artwork.rs`), and when there is none
 * the thumbnail is enlarged with an edge-preserving filter. Results are blob URLs, one per track,
 * so the full-size image is not re-sent with every island state.
 */

/** Below this short side a thumbnail looks soft on the big player surfaces. */
const SHARP_PX = 480;
const UPSCALE_TO_PX = 640;
const MAX_KEPT = 6;

const kept = new Map<string, string | null>();
const pending = new Map<string, Promise<string | null>>();

function keep(key: string, url: string | null): void {
  kept.set(key, url);
  while (kept.size > MAX_KEPT) {
    const [oldest, oldUrl] = kept.entries().next().value as [string, string | null];
    kept.delete(oldest);
    // The image may still be fading out on screen: free it well after that.
    if (oldUrl) window.setTimeout(() => URL.revokeObjectURL(oldUrl), 5000);
  }
}

async function decoded(src: string): Promise<HTMLImageElement | null> {
  const img = new Image();
  img.src = src;
  try {
    await img.decode();
    return img;
  } catch {
    return null;
  }
}

async function findSharp(trackId: string, thumbnail: string | undefined, isLogo: boolean): Promise<string | null> {
  const bytes = await tauriClient.getHiresArtwork(trackId).catch(() => null);
  if (bytes && bytes.byteLength > 0) {
    const url = URL.createObjectURL(new Blob([bytes]));
    // Decoded before it is shown: the cover sharpens in place instead of blinking.
    if (await decoded(url)) return url;
    URL.revokeObjectURL(url);
  }
  if (!thumbnail || isLogo) return null;
  const img = await decoded(thumbnail);
  if (!img || Math.min(img.naturalWidth, img.naturalHeight) >= SHARP_PX) return null;
  const blob = await upscaleImage(img, UPSCALE_TO_PX);
  return blob ? URL.createObjectURL(blob) : null;
}

/** Same thumbnail, same key: covers that arrive after the title are looked up again. */
const keyOf = (trackId: string, thumbnail: string | undefined) =>
  `${trackId}#${thumbnail?.length ?? 0}#${thumbnail?.slice(-24) ?? ''}`;

/** `media` with its cover replaced by the sharp one as soon as it is known. */
export function useSharpMedia<T extends MediaSessionInfo | null | undefined>(media: T, enabled = true): T {
  const trackId = (media?.has_session && media.track_id) || '';
  const thumbnail = media?.artwork_data_url;
  const isLogo = Boolean(media?.artwork_is_browser_fallback);
  const key = trackId ? keyOf(trackId, thumbnail) : '';
  const [, refresh] = useState(0);

  useEffect(() => {
    if (!enabled || !key || kept.has(key)) return;
    let live = true;
    let job = pending.get(key);
    if (!job) {
      job = findSharp(trackId, thumbnail, isLogo)
        .catch(() => null)
        .then((url) => {
          keep(key, url);
          pending.delete(key);
          return url;
        });
      pending.set(key, job);
    }
    void job.then((url) => {
      if (live && url) refresh((n) => n + 1);
    });
    return () => {
      live = false;
    };
    // `key` covers the track and its thumbnail.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, key]);

  const sharp = enabled ? kept.get(key) : null;
  return useMemo(
    () => (media && sharp ? { ...media, artwork_data_url: sharp, artwork_is_browser_fallback: false } : media),
    [media, sharp]
  );
}
