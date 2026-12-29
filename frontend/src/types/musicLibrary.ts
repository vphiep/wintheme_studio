/** Mirrors `services/music_import/model.rs` (snake_case IPC payloads). */
import type { SpotifyAuthStatus } from './liquidGlass';

export type MusicProviderKind = 'youtube' | 'spotify' | 'soundcloud';

export type ResourceKind = 'playlist' | 'track_list' | 'track' | 'album' | 'profile' | 'mix' | 'personal_list';

export type AccessState = 'ready' | 'needs_sign_in' | 'needs_reconsent' | 'not_configured';

export interface ProviderAccess {
  state: AccessState;
  message?: string | null;
}

export interface DetectedResource {
  provider: MusicProviderKind;
  provider_name: string;
  kind: ResourceKind;
  resource_id: string;
  canonical_url: string;
  importable: boolean;
  access: ProviderAccess;
  /** Songs in a pasted list (`track_list` only). */
  track_count?: number | null;
}

export type TrackAvailability =
  'available' | 'preview' | 'region_restricted' | 'private' | 'deleted' | 'unavailable';

/** A playlist in the signed-in user's own library at the provider, offered for import. */
export interface AccountPlaylist {
  id: string;
  title: string;
  owner?: string | null;
  artwork_url?: string | null;
  total_tracks?: number | null;
  source_url: string;
}

export interface ImportedPlaylist {
  id: string;
  provider: MusicProviderKind;
  provider_resource_id: string;
  source_url: string;
  title: string;
  description?: string | null;
  artwork_url?: string | null;
  owner?: string | null;
  total_tracks: number;
  available_tracks: number;
  imported_at: string;
  last_synced_at: string;
}

export interface ImportedTrack {
  id: string;
  provider: MusicProviderKind;
  provider_resource_id: string;
  source_url: string;
  title: string;
  artist: string;
  album?: string | null;
  artwork_url?: string | null;
  duration_ms?: number | null;
  availability: TrackAvailability;
  position: number;
}

export interface ImportStats {
  fetched: number;
  available: number;
  unavailable: number;
  duplicates_skipped: number;
  skipped_without_id: number;
  truncated: boolean;
}

export type ImportWarning = 'partial' | 'duplicates' | 'truncated' | 'count_mismatch';

export interface ImportPreview {
  job_id: string;
  playlist: ImportedPlaylist;
  existing_playlist_id?: string | null;
  tracks_sample: ImportedTrack[];
  stats: ImportStats;
  warnings: ImportWarning[];
}

export type ImportPhase = 'resolving' | 'metadata' | 'tracks' | 'enriching' | 'ready';

export interface ImportProgress {
  job_id: string;
  phase: ImportPhase;
  fetched: number;
  total?: number | null;
}

export type ImportErrorCode =
  | 'invalid_url'
  | 'unsupported_url'
  | 'unsupported_resource'
  | 'not_configured'
  | 'auth_required'
  | 'auth_expired'
  | 'not_found'
  | 'access_denied'
  | 'rate_limited'
  | 'quota_exceeded'
  | 'network'
  | 'provider'
  | 'empty_playlist'
  | 'cancelled'
  | 'blocked'
  | 'storage'
  | 'job_not_found';

export interface ImportErrorPayload {
  code: ImportErrorCode;
  message: string;
  provider?: MusicProviderKind | null;
  retry_after_secs?: number | null;
}

export interface ProviderCapabilities {
  provider: MusicProviderKind;
  import_public_playlists: boolean;
  import_private_playlists: boolean;
  requires_user_sign_in: boolean;
  max_tracks_per_import: number;
  open_in_provider: boolean;
  in_app_playback: boolean;
  limitations: string[];
}

export interface ProviderOverview {
  provider: MusicProviderKind;
  display_name: string;
  access: ProviderAccess;
  capabilities: ProviderCapabilities;
}

export type CredentialSource = 'user' | 'built_in' | 'none';

export interface CredentialInfo {
  configured: boolean;
  source: CredentialSource;
}

export interface MusicImportSettings {
  providers: ProviderOverview[];
  credentials: { youtube: CredentialInfo; soundcloud: CredentialInfo };
  spotify: SpotifyAuthStatus;
}

export type LibrarySort = 'recently_imported' | 'recently_synced' | 'title' | 'track_count';

export interface LibraryQuery {
  search?: string | null;
  provider?: MusicProviderKind | null;
  sort?: LibrarySort;
}
