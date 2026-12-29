import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardPaste,
  Link2,
  Loader2,
  LogIn,
  QrCode,
  RotateCcw,
  Settings2,
  X,
} from 'lucide-react';
import { useI18n } from '../../localization';
import {
  errorAction,
  firstMeaningfulText,
  formatDurationMs,
  isTrackList,
  looksSpotifyMade,
  MAX_LISTED_TRACKS,
  pastedImportText,
  PROVIDER_NAME,
  progressRatio,
  totalKnownDurationMs,
} from '../../media/musicLibraryHelpers';
import { isTauriRuntime, tauriClient } from '../../services/tauriClient';
import { useMusicLibraryStore } from '../../stores/useMusicLibraryStore';
import type { ImportedTrack } from '../../types/musicLibrary';
import { StudioButton, StudioSection } from '../studio/StudioPrimitives';
import { Artwork, AvailabilityTag, ProviderBadge, useCountLabel } from './shared';
import { QrScannerDialog } from './QrScannerDialog';

const DETECT_DEBOUNCE_MS = 300;

/** `titleOnly`: from a pasted song list, where no song comes with its artist. */
function TrackRow({ track, index, titleOnly }: { track: ImportedTrack; index: number; titleOnly: boolean }) {
  const { t } = useI18n();
  const dim = track.availability !== 'available' && track.availability !== 'preview';
  return (
    <div className={`flex items-center gap-2.5 py-1.5 text-xs ${dim ? 'opacity-55' : ''}`}>
      <span className="w-6 shrink-0 text-right font-tabular text-[10.5px] text-[var(--text-muted)]">
        {index + 1}
      </span>
      <Artwork url={track.artwork_url} size="sm" rounded="rounded-md" />
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium text-[var(--text-primary)]">
          {track.title || t(`library:availability.${track.availability}`)}
        </p>
        {(track.artist || !titleOnly) && (
          <p className="truncate text-[11px] text-[var(--text-secondary)]">
            {track.artist || t('library:detail.unknownArtist')}
            {track.album ? ` · ${track.album}` : ''}
          </p>
        )}
      </div>
      {track.title && <AvailabilityTag availability={track.availability} />}
      <span className="w-10 shrink-0 text-right font-tabular text-[10.5px] text-[var(--text-muted)]">
        {formatDurationMs(track.duration_ms)}
      </span>
    </div>
  );
}

export function ImportPanel({ onOpenCredentials }: { onOpenCredentials: () => void }) {
  const { t, formatDate } = useI18n();
  const countLabel = useCountLabel();
  const flow = useMusicLibraryStore((s) => s.flow);
  const spotifyConnecting = useMusicLibraryStore((s) => s.spotifyConnecting);
  const setInput = useMusicLibraryStore((s) => s.setInput);
  const detect = useMusicLibraryStore((s) => s.detect);
  const startImport = useMusicLibraryStore((s) => s.startImport);
  const cancelImport = useMusicLibraryStore((s) => s.cancelImport);
  const confirmImport = useMusicLibraryStore((s) => s.confirmImport);
  const resetImport = useMusicLibraryStore((s) => s.resetImport);
  const connectSpotify = useMusicLibraryStore((s) => s.connectSpotify);
  const [scanOpen, setScanOpen] = useState(false);
  const [dropActive, setDropActive] = useState(false);
  const debounceRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [listName, setListName] = useState('');

  const busy = flow.status === 'loading' || flow.status === 'saving';
  const detected = flow.detected;
  const ready = detected?.importable && detected.access.state === 'ready';

  const applyInput = (value: string, immediate: boolean) => {
    setInput(value);
    if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    if (!value.trim()) return;
    if (immediate) void detect(value);
    else debounceRef.current = window.setTimeout(() => void detect(value), DETECT_DEBOUNCE_MS);
  };

  useEffect(
    () => () => {
      if (debounceRef.current !== null) window.clearTimeout(debounceRef.current);
    },
    [],
  );

  // Dropped Internet shortcuts (.url) — WebView2 file drops arrive through Tauri, not HTML5 DnD.
  useEffect(() => {
    if (!isTauriRuntime()) return;
    const pending = getCurrentWebview().onDragDropEvent((ev) => {
      const payload = ev.payload;
      if (payload.type === 'enter' || payload.type === 'over') setDropActive(true);
      else if (payload.type === 'leave') setDropActive(false);
      else if (payload.type === 'drop') {
        setDropActive(false);
        const shortcut = payload.paths.find((p) => p.toLowerCase().endsWith('.url'));
        if (!shortcut || useMusicLibraryStore.getState().flow.status === 'loading') return;
        void tauriClient
          .musicImportReadShortcut(shortcut)
          .then((url) => applyInput(url, true))
          .catch(() => undefined);
      }
    });
    return () => {
      void pending.then((fn) => fn()).catch(() => undefined);
    };
    // applyInput only touches stable store actions.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pasteFromClipboard = async () => {
    try {
      const text = pastedImportText(await navigator.clipboard.readText());
      if (text) applyInput(text, true);
    } catch {
      inputRef.current?.focus();
    }
  };

  const ratio = progressRatio(flow.progress);
  const preview = flow.preview;
  const error = flow.error;
  const action = error ? errorAction(error) : 'none';
  const list = preview !== null && isTrackList(preview.playlist);
  const defaultListName = t('library:import.listDefaultName', {
    date: formatDate(new Date(), { day: 'numeric', month: 'numeric', year: 'numeric' }),
  });

  // A list already in the library keeps its name; a new one starts empty (the default shows).
  useEffect(() => {
    setListName(preview?.existing_playlist_id && isTrackList(preview.playlist) ? preview.playlist.title : '');
  }, [preview]);

  const save = () => void confirmImport(list ? listName.trim() || defaultListName : undefined);

  const detectionLine = () => {
    if (flow.status === 'detecting') {
      return (
        <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
          <Loader2 className="h-3 w-3 animate-spin" />
          {t('library:import.detecting')}
        </span>
      );
    }
    if (!detected || flow.status === 'error') return null;
    const provider = PROVIDER_NAME[detected.provider];
    if (looksSpotifyMade(detected)) {
      return (
        <div className="flex flex-wrap items-center gap-2">
          <ProviderBadge provider={detected.provider} label={t('library:import.detected', { provider })} />
          <span className="text-[11px] text-[var(--text-secondary)]">{t('library:import.spotifyMadeHint')}</span>
        </div>
      );
    }
    const label =
      detected.kind === 'track_list'
        ? t('library:import.detectedList', { provider, count: detected.track_count ?? 0 })
        : detected.importable
          ? t('library:import.detected', { provider })
          : t(`library:import.detectedKind.${detected.kind}`, { provider });
    return (
      <div className="flex flex-wrap items-center gap-2">
        <ProviderBadge provider={detected.provider} label={label} />
        {!detected.importable && detected.access.message && (
          <span className="text-[11px] text-[var(--text-secondary)]">{detected.access.message}</span>
        )}
        {detected.importable && detected.access.state !== 'ready' && (
          <>
            <span className="text-[11px] text-[var(--text-secondary)]">{detected.access.message}</span>
            {(detected.access.state === 'needs_sign_in' || detected.access.state === 'needs_reconsent') &&
            detected.provider === 'spotify' ? (
              <StudioButton size="sm" disabled={spotifyConnecting} onClick={() => void connectSpotify()}>
                {spotifyConnecting ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <LogIn className="h-3 w-3" />
                )}
                {spotifyConnecting
                  ? t('library:import.signingIn')
                  : detected.access.state === 'needs_reconsent'
                    ? t('library:import.reconsent')
                    : t('library:import.signIn', { provider })}
              </StudioButton>
            ) : detected.access.state === 'not_configured' ? (
              <StudioButton size="sm" onClick={onOpenCredentials}>
                <Settings2 className="h-3 w-3" />
                {t('library:import.addCredentials')}
              </StudioButton>
            ) : null}
          </>
        )}
      </div>
    );
  };

  return (
    <StudioSection title={t('library:import.title')} description={t('library:import.description')}>
      <div className="space-y-3">
        <div
          className={`flex flex-wrap items-center gap-2 rounded-lg border p-1.5 transition ${
            dropActive
              ? 'border-white/60 bg-[var(--surface-2)]'
              : 'border-[var(--border-subtle)] bg-[var(--app-bg)]'
          }`}
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes('text/uri-list') ||
              e.dataTransfer.types.includes('text/plain')
            ) {
              e.preventDefault();
              setDropActive(true);
            }
          }}
          onDragLeave={() => setDropActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDropActive(false);
            const text = pastedImportText(
              e.dataTransfer.getData('text/uri-list') || e.dataTransfer.getData('text/plain'),
            );
            if (text && !busy) applyInput(text, true);
          }}
        >
          <Link2 className="ml-1.5 h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            type="text"
            inputMode="url"
            spellCheck={false}
            autoComplete="off"
            value={flow.input}
            disabled={busy}
            placeholder={dropActive ? t('library:import.dropHint') : t('library:import.placeholder')}
            aria-label={t('library:import.placeholder')}
            onChange={(e) => applyInput(e.target.value, false)}
            onPaste={(e) => {
              const text = pastedImportText(e.clipboardData.getData('text'));
              if (text) {
                e.preventDefault();
                applyInput(text, true);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && ready && !busy) void startImport();
              if (e.key === 'Escape' && flow.input) resetImport();
            }}
            className="h-8 min-w-[220px] flex-1 bg-transparent px-1 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] disabled:opacity-60"
          />
          {flow.input && !busy && (
            <button
              type="button"
              onClick={resetImport}
              aria-label={t('library:import.clear')}
              className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <StudioButton size="sm" variant="ghost" disabled={busy} onClick={() => void pasteFromClipboard()}>
            <ClipboardPaste className="h-3.5 w-3.5" />
            {t('library:import.paste')}
          </StudioButton>
          <StudioButton size="sm" variant="ghost" disabled={busy} onClick={() => setScanOpen(true)}>
            <QrCode className="h-3.5 w-3.5" />
            {t('library:import.scan')}
          </StudioButton>
          <StudioButton
            size="sm"
            variant="primary"
            disabled={!ready || busy || flow.status === 'preview'}
            onClick={() => void startImport()}
          >
            {t('library:import.load')}
          </StudioButton>
        </div>

        {detectionLine()}

        <AnimatePresence initial={false}>
          {flow.status === 'loading' && (
            <motion.div
              key="loading"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-3"
            >
              <div className="flex items-center justify-between gap-3 text-[11px]">
                <span className="inline-flex items-center gap-1.5 text-[var(--text-secondary)]">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  {t(`library:import.phase.${flow.progress?.phase ?? 'metadata'}`)}
                  {flow.progress && flow.progress.fetched > 0 && (
                    <span className="font-tabular text-[var(--text-muted)]">
                      {flow.progress.total
                        ? t('library:import.progressCount', {
                            fetched: flow.progress.fetched,
                            total: flow.progress.total,
                          })
                        : t('library:import.progressCountOpen', {
                            fetched: flow.progress.fetched,
                          })}
                    </span>
                  )}
                </span>
                <StudioButton size="sm" variant="ghost" onClick={() => void cancelImport()}>
                  {t('library:import.cancel')}
                </StudioButton>
              </div>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--surface-3)]">
                {ratio === null ? (
                  <div className="h-full w-1/3 motion-safe:animate-[library-indeterminate_1.2s_ease-in-out_infinite] rounded-full bg-white/60" />
                ) : (
                  <div
                    className="h-full rounded-full bg-white transition-[width] duration-300"
                    style={{ width: `${Math.round(ratio * 100)}%` }}
                  />
                )}
              </div>
            </motion.div>
          )}

          {error && flow.status === 'error' && (
            <motion.div
              key="error"
              initial={{ opacity: 0, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              role="alert"
              className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-amber-400/25 bg-amber-400/[0.06] p-3"
            >
              <div className="flex min-w-0 items-start gap-2 text-[11.5px]">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
                <div className="min-w-0">
                  <p className="text-[var(--text-primary)]">{error.message}</p>
                  {action === 'edit_link' && (
                    <p className="mt-0.5 text-[var(--text-secondary)]">{t('library:import.editLink')}</p>
                  )}
                  {error.retry_after_secs ? (
                    <p className="mt-0.5 text-[var(--text-secondary)]">
                      {t('library:import.rateLimitedIn', {
                        seconds: error.retry_after_secs,
                      })}
                    </p>
                  ) : null}
                </div>
              </div>
              {action === 'sign_in' && error.provider === 'spotify' && (
                <StudioButton size="sm" disabled={spotifyConnecting} onClick={() => void connectSpotify()}>
                  {spotifyConnecting ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <LogIn className="h-3 w-3" />
                  )}
                  {t('library:import.signIn', { provider: 'Spotify' })}
                </StudioButton>
              )}
              {action === 'credentials' && (
                <StudioButton size="sm" onClick={onOpenCredentials}>
                  <Settings2 className="h-3 w-3" />
                  {t('library:import.addCredentials')}
                </StudioButton>
              )}
              {action === 'retry' && (
                <StudioButton size="sm" onClick={() => void startImport()}>
                  <RotateCcw className="h-3 w-3" />
                  {t('library:import.retry')}
                </StudioButton>
              )}
            </motion.div>
          )}

          {preview && (flow.status === 'preview' || flow.status === 'saving') && (
            <motion.div
              key="preview"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="overflow-hidden rounded-lg border border-[var(--border-default)] bg-[var(--app-bg)]"
            >
              <div className="flex flex-wrap items-start gap-3 p-3">
                <Artwork url={preview.playlist.artwork_url} size="lg" />
                <div className="min-w-0 flex-1 space-y-1">
                  <ProviderBadge provider={preview.playlist.provider} />
                  {list ? (
                    <input
                      type="text"
                      value={listName}
                      maxLength={300}
                      disabled={flow.status === 'saving'}
                      placeholder={defaultListName}
                      aria-label={t('library:import.listName')}
                      onChange={(e) => setListName(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && flow.status === 'preview') save();
                      }}
                      className="block h-8 w-full max-w-sm rounded-md border border-[var(--border-default)] bg-[var(--surface-2)] px-2 text-sm font-semibold text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-white/50"
                    />
                  ) : (
                    <h3 className="truncate text-sm font-semibold text-[var(--text-primary)]">
                      {preview.playlist.title || t('library:detail.untitled')}
                    </h3>
                  )}
                  {preview.playlist.owner && (
                    <p className="truncate text-[11px] text-[var(--text-secondary)]">
                      {t('library:library.by', {
                        owner: preview.playlist.owner,
                      })}
                    </p>
                  )}
                  <p className="text-[11px] text-[var(--text-secondary)]">
                    {countLabel('library:import.summary', preview.playlist.total_tracks)}
                    {preview.stats.unavailable > 0 &&
                      ` · ${t('library:import.summaryUnavailable', { count: preview.stats.unavailable })}`}
                    {totalKnownDurationMs(preview.tracks_sample) > 0 &&
                      preview.tracks_sample.length === preview.playlist.total_tracks &&
                      ` · ${t('library:import.summaryDuration', {
                        duration: formatDurationMs(totalKnownDurationMs(preview.tracks_sample)),
                      })}`}
                  </p>
                  {list && (
                    <p className="text-[11px] text-[var(--text-muted)]">{t('library:import.listNote')}</p>
                  )}
                  {preview.existing_playlist_id && (
                    <p className="text-[11px] text-[var(--text-muted)]">
                      {t('library:import.alreadyInLibrary')}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <StudioButton
                    size="sm"
                    variant="ghost"
                    disabled={flow.status === 'saving'}
                    onClick={() => void cancelImport()}
                  >
                    {t('library:import.cancel')}
                  </StudioButton>
                  <StudioButton
                    size="sm"
                    variant="primary"
                    disabled={flow.status === 'saving'}
                    onClick={save}
                  >
                    {flow.status === 'saving' ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <CheckCircle2 className="h-3 w-3" />
                    )}
                    {flow.status === 'saving'
                      ? t('library:import.saving')
                      : preview.existing_playlist_id
                        ? t('library:import.confirmUpdate')
                        : t('library:import.confirmNew')}
                  </StudioButton>
                </div>
              </div>

              {preview.warnings.length > 0 && (
                <ul className="space-y-1 border-t border-[var(--border-subtle)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
                  {preview.warnings.map((w) => (
                    <li key={w} className="flex gap-1.5">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0 text-amber-300/80" />
                      {t(`library:import.warnings.${w}`, {
                        count: preview.stats.duplicates_skipped,
                        max: list ? MAX_LISTED_TRACKS : 10000,
                      })}
                    </li>
                  ))}
                </ul>
              )}

              <div className="max-h-72 overflow-y-auto border-t border-[var(--border-subtle)] px-3 py-1">
                {preview.tracks_sample.map((track, i) => (
                  <TrackRow key={track.id} track={track} index={i} titleOnly={list} />
                ))}
              </div>
              {preview.tracks_sample.length < preview.playlist.total_tracks && (
                <p className="border-t border-[var(--border-subtle)] px-3 py-2 text-[10.5px] text-[var(--text-muted)]">
                  {t('library:import.previewShowing', {
                    shown: preview.tracks_sample.length,
                    total: preview.playlist.total_tracks,
                  })}
                </p>
              )}
            </motion.div>
          )}

          {flow.status === 'idle' && flow.savedPlaylistId && (
            <motion.p
              key="saved"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
              {t('library:import.saved')}
            </motion.p>
          )}
        </AnimatePresence>
      </div>

      {scanOpen && (
        <QrScannerDialog
          onClose={() => setScanOpen(false)}
          onResult={(text) => {
            setScanOpen(false);
            applyInput(firstMeaningfulText(text), true);
          }}
        />
      )}
    </StudioSection>
  );
}
