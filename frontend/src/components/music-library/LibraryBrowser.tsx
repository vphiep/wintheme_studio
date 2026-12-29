import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ExternalLink, Loader2, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { useI18n } from '../../localization';
import { formatDurationMs, isTrackList, MUSIC_PROVIDERS, PROVIDER_NAME } from '../../media/musicLibraryHelpers';
import { tauriClient } from '../../services/tauriClient';
import { useMusicLibraryStore } from '../../stores/useMusicLibraryStore';
import type {
  ImportedPlaylist,
  ImportedTrack,
  LibrarySort,
  MusicProviderKind,
} from '../../types/musicLibrary';
import { StudioButton, StudioSection, StudioSelect } from '../studio/StudioPrimitives';
import { Artwork, AvailabilityTag, ProviderBadge, useCountLabel } from './shared';

const PAGE = 100;
const SORTS: LibrarySort[] = ['recently_imported', 'recently_synced', 'title', 'track_count'];

function PlaylistDetail({ playlist, onClose }: { playlist: ImportedPlaylist; onClose: () => void }) {
  const { t, formatDate } = useI18n();
  const countLabel = useCountLabel();
  const sync = useMusicLibraryStore((s) => s.sync[playlist.id]);
  const resync = useMusicLibraryStore((s) => s.resyncPlaylist);
  const cancelResync = useMusicLibraryStore((s) => s.cancelResync);
  const deletePlaylist = useMusicLibraryStore((s) => s.deletePlaylist);
  const [tracks, setTracks] = useState<ImportedTrack[]>([]);
  const [loading, setLoading] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [openError, setOpenError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const loadPage = async (offset: number) => {
    const req = ++reqRef.current;
    setLoading(true);
    try {
      const page = await tauriClient.musicLibraryTracks(playlist.id, offset, PAGE);
      if (req !== reqRef.current) return;
      setTracks((prev) => (offset === 0 ? page : [...prev, ...page]));
    } finally {
      if (req === reqRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    setTracks([]);
    setConfirmDelete(false);
    setOpenError(null);
    void loadPage(0);
    // Reload when the playlist is re-synced.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playlist.id, playlist.last_synced_at]);

  const open = (trackId?: string) => {
    setOpenError(null);
    tauriClient
      .musicLibraryOpen(playlist.id, trackId)
      .catch((err: { message?: string }) => setOpenError(err?.message ?? String(err)));
  };

  const provider = PROVIDER_NAME[playlist.provider];
  const syncing = Boolean(sync && !sync.error);
  // Made from pasted song links: no playlist page behind it, and no artist names.
  const list = isTrackList(playlist);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 4 }}
      transition={{ duration: 0.16 }}
      className="overflow-hidden rounded-xl border border-[var(--border-default)] bg-[var(--app-bg)]"
    >
      <div className="flex flex-wrap items-start gap-3 border-b border-[var(--border-subtle)] p-3">
        <Artwork url={playlist.artwork_url} size="lg" />
        <div className="min-w-0 flex-1 space-y-1">
          <ProviderBadge provider={playlist.provider} />
          <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
            {playlist.title || t('library:detail.untitled')}
          </h3>
          <p className="truncate text-[11px] text-[var(--text-secondary)]">
            {playlist.owner ? `${t('library:library.by', { owner: playlist.owner })} · ` : ''}
            {countLabel('library:library.tracks', playlist.total_tracks)}
            {playlist.total_tracks > playlist.available_tracks &&
              ` · ${t('library:library.unavailable', { count: playlist.total_tracks - playlist.available_tracks })}`}
          </p>
          <p className="text-[10.5px] text-[var(--text-muted)]">
            {t('library:detail.importedOn', {
              date: formatDate(playlist.imported_at),
            })}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {!list && (
            <StudioButton size="sm" onClick={() => open()}>
              <ExternalLink className="h-3 w-3" />
              {t('library:detail.open', { provider })}
            </StudioButton>
          )}
          {list ? null : syncing ? (
            <StudioButton size="sm" variant="ghost" onClick={() => void cancelResync(playlist.id)}>
              <Loader2 className="h-3 w-3 animate-spin" />
              {t('library:detail.resyncing')}
              {sync?.progress?.total ? ` ${sync.progress.fetched}/${sync.progress.total}` : ''}
              <X className="h-3 w-3" />
            </StudioButton>
          ) : (
            <StudioButton size="sm" variant="ghost" onClick={() => void resync(playlist)}>
              <RefreshCw className="h-3 w-3" />
              {t('library:detail.resync')}
            </StudioButton>
          )}
          <StudioButton
            size="sm"
            variant="ghost"
            aria-expanded={confirmDelete}
            onClick={() => setConfirmDelete((v) => !v)}
          >
            <Trash2 className="h-3 w-3" />
            {t('library:detail.delete')}
          </StudioButton>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('library:detail.close')}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {confirmDelete && (
        <div
          role="alertdialog"
          aria-label={t('library:detail.confirmDelete')}
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-2)] px-3 py-2 text-[11px] text-[var(--text-secondary)]"
        >
          {t('library:detail.confirmDelete')}
          <span className="flex items-center gap-1.5">
            <StudioButton size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
              {t('library:detail.confirmDeleteNo')}
            </StudioButton>
            <StudioButton
              size="sm"
              className="hover:!bg-rose-500/20 hover:!text-rose-200"
              onClick={() => void deletePlaylist(playlist.id)}
            >
              {t('library:detail.confirmDeleteYes')}
            </StudioButton>
          </span>
        </div>
      )}

      {(sync?.error || openError) && (
        <p className="flex items-start gap-1.5 border-b border-[var(--border-subtle)] px-3 py-2 text-[11px] text-amber-200/90">
          <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
          {sync?.error ? `${t('library:detail.syncFailed')}: ${sync.error.message}` : openError}
        </p>
      )}

      <p className="border-b border-[var(--border-subtle)] px-3 py-2 text-[10.5px] text-[var(--text-muted)]">
        {t('library:detail.playbackNote', { provider })}
      </p>

      <div className="max-h-[420px] overflow-y-auto px-1.5 py-1">
        {tracks.map((track) => {
          const dim = track.availability !== 'available' && track.availability !== 'preview';
          return (
            <button
              key={track.id}
              type="button"
              disabled={!track.source_url}
              onClick={() => open(track.id)}
              title={track.source_url ? t('library:detail.open', { provider }) : undefined}
              className={`group flex w-full items-center gap-2.5 rounded-md px-1.5 py-1.5 text-left text-xs transition hover:bg-[var(--hover-bg)] disabled:cursor-default disabled:hover:bg-transparent ${
                dim ? 'opacity-55' : ''
              }`}
            >
              <span className="w-7 shrink-0 text-right font-tabular text-[10.5px] text-[var(--text-muted)]">
                {track.position + 1}
              </span>
              <Artwork url={track.artwork_url} size="sm" rounded="rounded-md" />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-[var(--text-primary)]">
                  {track.title || t(`library:availability.${track.availability}`)}
                </span>
                {(track.artist || !list) && (
                  <span className="block truncate text-[11px] text-[var(--text-secondary)]">
                    {track.artist || t('library:detail.unknownArtist')}
                    {track.album ? ` · ${track.album}` : ''}
                  </span>
                )}
              </span>
              {track.title && <AvailabilityTag availability={track.availability} />}
              <span className="w-10 shrink-0 text-right font-tabular text-[10.5px] text-[var(--text-muted)]">
                {formatDurationMs(track.duration_ms)}
              </span>
              <ExternalLink className="h-3 w-3 shrink-0 text-[var(--text-muted)] opacity-0 transition group-hover:opacity-100" />
            </button>
          );
        })}
        {loading && (
          <div className="flex justify-center py-3 text-[var(--text-muted)]">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        )}
      </div>
      {!loading && tracks.length < playlist.total_tracks && tracks.length > 0 && (
        <div className="border-t border-[var(--border-subtle)] p-2 text-center">
          <StudioButton size="sm" variant="ghost" onClick={() => void loadPage(tracks.length)}>
            {t('library:detail.loadMore')} ({tracks.length}/{playlist.total_tracks})
          </StudioButton>
        </div>
      )}
    </motion.div>
  );
}

export function LibraryBrowser() {
  const { t, formatRelativeTime } = useI18n();
  const countLabel = useCountLabel();
  const playlists = useMusicLibraryStore((s) => s.playlists);
  const listLoading = useMusicLibraryStore((s) => s.listLoading);
  const listError = useMusicLibraryStore((s) => s.listError);
  const search = useMusicLibraryStore((s) => s.search);
  const providerFilter = useMusicLibraryStore((s) => s.providerFilter);
  const sort = useMusicLibraryStore((s) => s.sort);
  const selectedId = useMusicLibraryStore((s) => s.selectedId);
  const syncMap = useMusicLibraryStore((s) => s.sync);
  const setSearch = useMusicLibraryStore((s) => s.setSearch);
  const setProviderFilter = useMusicLibraryStore((s) => s.setProviderFilter);
  const setSort = useMusicLibraryStore((s) => s.setSort);
  const select = useMusicLibraryStore((s) => s.select);
  const loadPlaylists = useMusicLibraryStore((s) => s.loadPlaylists);
  const searchTimer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    },
    [],
  );

  const onSearch = (value: string) => {
    setSearch(value);
    if (searchTimer.current !== null) window.clearTimeout(searchTimer.current);
    searchTimer.current = window.setTimeout(() => void loadPlaylists(), 220);
  };

  const selected = playlists.find((p) => p.id === selectedId) ?? null;
  const filtered = Boolean(search.trim()) || providerFilter !== 'all';
  const now = Date.now();

  return (
    <StudioSection
      title={t('library:library.title')}
      description={countLabel('library:library.count', playlists.length)}
      right={listLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin text-[var(--text-muted)]" /> : null}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex h-8 min-w-[220px] flex-1 items-center gap-2 rounded-lg border border-[var(--border-default)] bg-[var(--surface-2)] px-2.5 focus-within:border-white/50">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="search"
              value={search}
              onChange={(e) => onSearch(e.target.value)}
              placeholder={t('library:library.search')}
              aria-label={t('library:library.search')}
              className="h-full w-full bg-transparent text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
          </label>
          <div className="w-40">
            <StudioSelect
              value={providerFilter}
              aria-label={t('library:library.allProviders')}
              onChange={(e) => setProviderFilter(e.target.value as MusicProviderKind | 'all')}
            >
              <option value="all">{t('library:library.allProviders')}</option>
              {MUSIC_PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_NAME[p]}
                </option>
              ))}
            </StudioSelect>
          </div>
          <div className="w-44">
            <StudioSelect value={sort} onChange={(e) => setSort(e.target.value as LibrarySort)}>
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t(`library:library.sort.${s}`)}
                </option>
              ))}
            </StudioSelect>
          </div>
        </div>

        {listError && <p className="text-[11px] text-amber-200/90">{t('library:library.loadError')}</p>}

        <AnimatePresence initial={false} mode="wait">
          {selected && <PlaylistDetail key={selected.id} playlist={selected} onClose={() => select(null)} />}
        </AnimatePresence>

        {playlists.length === 0 && !listLoading ? (
          <p className="py-6 text-center text-xs text-[var(--text-muted)]">
            {filtered ? t('library:library.noResults') : t('library:library.empty')}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
            {playlists.map((p) => {
              const active = p.id === selectedId;
              const syncing = syncMap[p.id] && !syncMap[p.id].error;
              const syncedAgo = (new Date(p.last_synced_at).getTime() - now) / 1000;
              return (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => select(active ? null : p.id)}
                  aria-pressed={active}
                  className={`group rounded-xl border p-2 text-left transition ${
                    active
                      ? 'border-white/60 bg-[var(--surface-2)]'
                      : 'border-[var(--border-subtle)] bg-[var(--app-bg)] hover:border-[var(--border-default)] hover:bg-[var(--surface-2)]'
                  }`}
                >
                  <div className="relative">
                    <Artwork url={p.artwork_url} size="fill" />
                    {syncing && (
                      <span className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 backdrop-blur">
                        <Loader2 className="h-3 w-3 animate-spin text-white" />
                      </span>
                    )}
                  </div>
                  <p className="mt-2 truncate text-xs font-medium text-[var(--text-primary)]">
                    {p.title || t('library:detail.untitled')}
                  </p>
                  <div className="mt-0.5 flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-secondary)]">
                    <span className="truncate">{countLabel('library:library.tracks', p.total_tracks)}</span>
                    <ProviderBadge provider={p.provider} />
                  </div>
                  <p className="mt-0.5 truncate text-[10px] text-[var(--text-muted)]">
                    {Number.isFinite(syncedAgo)
                      ? t('library:library.synced', {
                          when: formatRelativeTime(syncedAgo),
                        })
                      : ''}
                  </p>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </StudioSection>
  );
}
