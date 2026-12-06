/**
 * Lyrics lookup through LRCLIB (https://lrclib.net) — free, keyless, returns time-synced LRC.
 * Only the track title / artist / album / duration are sent, and only when the user opens the
 * Lyrics panel. Results are cached per window for the session.
 */

export interface LyricLine {
  time: number;
  text: string;
}

export interface LyricsResult {
  synced: LyricLine[] | null;
  plain: string[] | null;
  instrumental: boolean;
}

export interface LyricsQuery {
  title: string;
  artist: string;
  album?: string;
  durationSeconds?: number;
}

interface LrclibRecord {
  trackName?: string;
  artistName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

const API = 'https://lrclib.net/api';
const TIMEOUT_MS = 8000;
const cache = new Map<string, Promise<LyricsResult | null>>();

/** Parses `[mm:ss.xx] text` lines (multiple timestamps per line supported). */
export function parseLrc(lrc: string): LyricLine[] {
  const out: LyricLine[] = [];
  const stamp = /\[(\d{1,2}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;
  for (const raw of lrc.split(/\r?\n/)) {
    const times: number[] = [];
    let match: RegExpExecArray | null;
    stamp.lastIndex = 0;
    while ((match = stamp.exec(raw)) !== null) {
      times.push(Number(match[1]) * 60 + Number(match[2].replace(':', '.')));
    }
    if (times.length === 0) continue;
    const text = raw.replace(stamp, '').trim();
    for (const time of times) out.push({ time, text });
  }
  return out.sort((a, b) => a.time - b.time);
}

/** Strips decorations streaming services add to titles so the lookup matches. */
export function cleanTitle(title: string): string {
  return title
    .replace(/\s*[([](?:official|lyric|lyrics|audio|video|mv|m\/v|visualizer|hd|4k)[^)\]]*[)\]]/gi, '')
    .replace(/\s*[([]\s*(?:feat\.?|ft\.?|with)\s[^)\]]*[)\]]/gi, '')
    .replace(/\s+-\s+(?:remaster(?:ed)?|live)\b.*$/i, '')
    .trim();
}

export function cleanArtist(artist: string): string {
  return artist
    .replace(/\s*-\s*Topic$/i, '')
    .split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*/i)[0]
    .trim();
}

function toResult(rec: LrclibRecord): LyricsResult {
  const synced = rec.syncedLyrics ? parseLrc(rec.syncedLyrics) : null;
  const plain = rec.plainLyrics ? rec.plainLyrics.split(/\r?\n/) : null;
  return {
    synced: synced && synced.length > 0 ? synced : null,
    plain,
    instrumental: Boolean(rec.instrumental),
  };
}

async function getJson<T>(url: string): Promise<T | null> {
  const ctrl = new AbortController();
  const timer = window.setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`LRCLIB ${res.status}`);
    return (await res.json()) as T;
  } finally {
    window.clearTimeout(timer);
  }
}

async function lookup(q: LyricsQuery): Promise<LyricsResult | null> {
  const track = cleanTitle(q.title);
  const artist = cleanArtist(q.artist);
  if (!track) return null;

  // 1) Exact signature match (fast, cached by LRCLIB) when we know the duration.
  if (artist && q.durationSeconds && q.durationSeconds > 0) {
    const params = new URLSearchParams({
      track_name: track,
      artist_name: artist,
      duration: String(Math.round(q.durationSeconds)),
    });
    if (q.album) params.set('album_name', q.album);
    const exact = await getJson<LrclibRecord>(`${API}/get?${params}`);
    if (exact && (exact.syncedLyrics || exact.plainLyrics || exact.instrumental)) {
      return toResult(exact);
    }
  }

  // 2) Fuzzy search; prefer synced lyrics with the closest duration.
  const params = new URLSearchParams({ track_name: track });
  if (artist) params.set('artist_name', artist);
  const hits = (await getJson<LrclibRecord[]>(`${API}/search?${params}`)) ?? [];
  if (hits.length === 0) return null;
  const dur = q.durationSeconds ?? 0;
  const score = (r: LrclibRecord) =>
    (r.syncedLyrics ? 0 : 1000) + (dur > 0 && r.duration ? Math.abs(r.duration - dur) : 0);
  const best = [...hits].sort((a, b) => score(a) - score(b))[0];
  return toResult(best);
}

export function fetchLyrics(q: LyricsQuery): Promise<LyricsResult | null> {
  const key = `${q.title}\u0000${q.artist}\u0000${Math.round(q.durationSeconds ?? 0)}`;
  let pending = cache.get(key);
  if (!pending) {
    pending = lookup(q);
    cache.set(key, pending);
    // Don't cache transient failures (offline / timeout) — allow a retry next time.
    pending.catch(() => cache.delete(key));
  }
  return pending;
}
