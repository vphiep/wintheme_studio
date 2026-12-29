import { formatTrackDuration } from './queueHelpers.ts';
import type {
  ImportErrorCode,
  ImportErrorPayload,
  ImportProgress,
  MusicProviderKind,
  TrackAvailability,
} from '../types/musicLibrary.ts';

export const MUSIC_PROVIDERS: MusicProviderKind[] = ['youtube', 'spotify', 'soundcloud'];

/** Brand dot colours only — surfaces keep the Studio's monochrome Liquid Glass styling. */
export const PROVIDER_ACCENT: Record<MusicProviderKind, string> = {
  youtube: '#FF0033',
  spotify: '#1DB954',
  soundcloud: '#FF5500',
};

export const PROVIDER_NAME: Record<MusicProviderKind, string> = {
  youtube: 'YouTube',
  spotify: 'Spotify',
  soundcloud: 'SoundCloud',
};

const IMPORT_CODES: ReadonlySet<string> = new Set<ImportErrorCode>([
  'invalid_url',
  'unsupported_url',
  'unsupported_resource',
  'not_configured',
  'auth_required',
  'auth_expired',
  'not_found',
  'access_denied',
  'rate_limited',
  'quota_exceeded',
  'network',
  'provider',
  'empty_playlist',
  'cancelled',
  'blocked',
  'storage',
  'job_not_found',
]);

/**
 * Normalises anything thrown across IPC into an import error. Import commands reject with
 * `{ code, message }`; generic app errors use upper-case codes (`VALIDATION_ERROR`).
 */
export function toImportError(err: unknown): ImportErrorPayload {
  if (err && typeof err === 'object' && 'message' in err) {
    const raw = err as {
      code?: unknown;
      message?: unknown;
      provider?: unknown;
      retry_after_secs?: unknown;
    };
    const message = typeof raw.message === 'string' && raw.message ? raw.message : 'Something went wrong';
    const code =
      typeof raw.code === 'string' && IMPORT_CODES.has(raw.code)
        ? (raw.code as ImportErrorCode)
        : raw.code === 'VALIDATION_ERROR'
          ? 'invalid_url'
          : 'provider';
    const provider =
      typeof raw.provider === 'string' && (MUSIC_PROVIDERS as string[]).includes(raw.provider)
        ? (raw.provider as MusicProviderKind)
        : null;
    const retry = typeof raw.retry_after_secs === 'number' ? raw.retry_after_secs : null;
    return { code, message, provider, retry_after_secs: retry };
  }
  if (typeof err === 'string' && err) return { code: 'provider', message: err };
  return { code: 'provider', message: 'Something went wrong' };
}

export type ImportErrorAction = 'sign_in' | 'credentials' | 'retry' | 'edit_link' | 'none';

/** The one button an error state should offer. */
export function errorAction(error: ImportErrorPayload): ImportErrorAction {
  switch (error.code) {
    case 'auth_required':
      return 'sign_in';
    case 'auth_expired':
      return error.provider === 'spotify' ? 'sign_in' : 'credentials';
    case 'not_configured':
      return 'credentials';
    case 'network':
    case 'rate_limited':
    case 'provider':
    case 'storage':
    case 'job_not_found':
      return 'retry';
    case 'invalid_url':
    case 'unsupported_url':
    case 'unsupported_resource':
    case 'not_found':
    case 'empty_playlist':
      return 'edit_link';
    default:
      return 'none';
  }
}

/** 0..1, or null when the provider hasn't reported a total yet (indeterminate bar). */
export function progressRatio(progress: ImportProgress | null | undefined): number | null {
  if (!progress) return null;
  if (progress.phase === 'ready') return 1;
  const total = progress.total ?? 0;
  if (total <= 0) return null;
  return Math.max(0, Math.min(1, progress.fetched / total));
}

export function formatDurationMs(ms?: number | null): string {
  return formatTrackDuration(ms ? ms / 1000 : null);
}

export function isPlayable(availability: TrackAvailability): boolean {
  return availability === 'available' || availability === 'preview';
}

/** Total playlist length from known durations (unknown durations are skipped, not guessed). */
export function totalKnownDurationMs(tracks: Array<{ duration_ms?: number | null }>): number {
  return tracks.reduce((sum, t) => sum + (t.duration_ms && t.duration_ms > 0 ? t.duration_ms : 0), 0);
}

export function newJobId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  const bytes = new Uint8Array(16);
  c?.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

const SPOTIFY_SONG =
  /^(?:https?:\/\/(?:open|play)\.spotify\.com\/(?:intl-[a-z-]+\/)?|spotify:)(?:track|episode)[/:]([A-Za-z0-9]{22})/i;
const SPOTIFY_PLAYLIST = /^(?:https?:\/\/(?:open|play)\.spotify\.com\/\S*|spotify:)playlist[/:]/i;

/** Songs per pasted list (`MAX_LISTED_TRACKS` in the backend). */
export const MAX_LISTED_TRACKS = 500;

/**
 * What pasted or dropped text puts in the import box: every link when several songs were copied
 * in Spotify (Ctrl+A, Ctrl+C in a playlist), otherwise the first link.
 */
export function pastedImportText(text: string | null | undefined): string {
  const tokens = (text ?? '').split(/[\s<>"]+/);
  const songs = tokens.filter((token) => SPOTIFY_SONG.test(token));
  const different = new Set(songs.map((song) => SPOTIFY_SONG.exec(song)?.[1]));
  if (different.size < 2 || tokens.some((token) => SPOTIFY_PLAYLIST.test(token))) {
    return firstMeaningfulText(text);
  }
  // One line: a text input drops line breaks, which would glue the links together.
  return songs.join(' ');
}

/** Library entries made from a pasted song list have no playlist page to open or sync with. */
export function isTrackList(playlist: { provider_resource_id: string }): boolean {
  return playlist.provider_resource_id.startsWith('tracks-');
}

/**
 * Playlists Spotify makes itself (editorial and personal mixes) start like this. It is a habit,
 * not a documented rule, so it only decides which hint is shown.
 */
export function looksSpotifyMade(detected: { provider: string; kind: string; resource_id: string }): boolean {
  return (
    detected.provider === 'spotify' &&
    detected.kind === 'playlist' &&
    detected.resource_id.startsWith('37i9dQZF1')
  );
}

/** First non-empty line of pasted/dropped text (clipboard often carries title + URL lines). */
export function firstMeaningfulText(text: string | null | undefined): string {
  if (!text) return '';
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const link = lines.find((l) => /^(https?:\/\/|spotify:)/i.test(l));
  return (link ?? lines[0] ?? '').slice(0, 2048);
}
