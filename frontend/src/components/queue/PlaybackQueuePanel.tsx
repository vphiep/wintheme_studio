import { useEffect, useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Disc3,
  ExternalLink,
  FolderPlus,
  GripVertical,
  History,
  Info,
  Link2,
  Link2Off,
  ListMusic,
  ListPlus,
  Loader2,
  Pause,
  Play,
  Plus,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import { getCurrentWebview } from '@tauri-apps/api/webview';
import { useI18n } from '../../localization';
import { computeVirtualWindow, formatTrackDuration, isQueueSupportedPath } from '../../media/queueHelpers';
import { isTauriRuntime, tauriClient } from '../../services/tauriClient';
import { useQueueArtwork, useQueueStore } from '../../stores/useQueueStore';
import type { QueueSection, QueueTrack, SpotifyAuthStatus } from '../../types/liquidGlass';

interface PlaybackQueuePanelProps {
  density?: 'studio' | 'island';
  accentHex?: string;
  onActivity?: () => void;
}

const STUDIO_ROW_H = 54;
const ISLAND_ROW_H = 46;

function TrackThumb({
  track,
  sizeClass,
  accentHex,
  playing = false,
}: {
  track: QueueTrack;
  sizeClass: string;
  accentHex: string;
  playing?: boolean;
}) {
  const artwork = useQueueArtwork(track, Boolean(track.artwork_key));
  return (
    <div
      className={`relative shrink-0 overflow-hidden rounded-xl border border-white/15 bg-white/8 ${sizeClass}`}
    >
      {artwork ? (
        <img src={artwork} alt={track.title} className="h-full w-full object-cover" loading="lazy" />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center"
          style={{
            background: `linear-gradient(140deg, ${accentHex}40, rgba(255,255,255,0.06))`,
          }}
        >
          <Disc3
            className={`h-4 w-4 opacity-80 ${playing ? 'animate-spin' : ''}`}
            style={{ animationDuration: '6s' }}
          />
        </div>
      )}
    </div>
  );
}

interface QueueTrackRowProps {
  track: QueueTrack;
  index: number;
  total: number;
  accentHex: string;
  compact: boolean;
  reorderable?: boolean;
  isDragTarget?: boolean;
  onDragStart?: (idx: number) => void;
  onDragOver?: (idx: number) => void;
  onDrop?: (idx: number) => void;
  onDragEnd?: () => void;
  onPlayNow?: () => void;
  onMoveStep?: (delta: -1 | 1) => void;
  onQueueAction?: (mode: 'next' | 'queue') => void;
  onRemove?: () => void;
}

function QueueTrackRow({
  track,
  index,
  total,
  accentHex,
  compact,
  reorderable = false,
  isDragTarget = false,
  onDragStart,
  onDragOver,
  onDrop,
  onDragEnd,
  onPlayNow,
  onMoveStep,
  onQueueAction,
  onRemove,
}: QueueTrackRowProps) {
  const { t } = useI18n();
  const canPlayDirect = Boolean(track.file_path) && track.available;

  return (
    <div
      data-queue-row={track.id}
      draggable={reorderable}
      onDragStart={(e) => {
        if (!reorderable) return;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(index));
        onDragStart?.(index);
      }}
      onDragOver={(e) => {
        if (!reorderable) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        onDragOver?.(index);
      }}
      onDrop={(e) => {
        if (!reorderable) return;
        e.preventDefault();
        onDrop?.(index);
      }}
      onDragEnd={onDragEnd}
      style={{ height: compact ? ISLAND_ROW_H - 4 : STUDIO_ROW_H - 6 }}
      className={`group flex items-center gap-2.5 rounded-xl border px-2 transition ${
        isDragTarget
          ? 'border-sky-400/70 bg-sky-400/15'
          : 'border-white/10 bg-white/[0.04] hover:border-white/20 hover:bg-white/[0.08]'
      } ${!track.available ? 'opacity-65' : ''}`}
    >
      {reorderable && (
        <span
          className="cursor-grab text-white/35 transition group-hover:text-white/75 active:cursor-grabbing"
          title={t('media:queue.dragHint')}
        >
          <GripVertical className="h-3.5 w-3.5" />
        </span>
      )}

      <TrackThumb
        track={track}
        sizeClass={compact ? 'h-8 w-8' : 'h-9 w-9'}
        accentHex={accentHex}
      />

      <button
        type="button"
        disabled={!canPlayDirect}
        onClick={(e) => {
          e.stopPropagation();
          onPlayNow?.();
        }}
        onPointerDown={(e) => e.stopPropagation()}
        title={
          canPlayDirect
            ? t('media:queue.playNow')
            : track.available
            ? `${track.title} · ${track.source_label}`
            : t('media:queue.unavailableFile')
        }
        className="min-w-0 flex-1 text-left disabled:cursor-default"
      >
        <div className="flex items-center gap-1.5">
          <p className="truncate text-[11.5px] font-semibold leading-tight text-white">
            {track.title}
          </p>
          {!track.available && (
            <span className="inline-flex shrink-0 items-center gap-0.5 rounded bg-amber-500/20 px-1 py-0.5 text-[9px] font-medium text-amber-300">
              <AlertTriangle className="h-2.5 w-2.5" />
              {t('media:queue.unavailableFile')}
            </span>
          )}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-white/60">
          <span className="truncate">{track.artist || t('media:studioTabs.unknownAlbum')}</span>
          <span aria-hidden className="opacity-45">
            ·
          </span>
          <span className="shrink-0 rounded bg-white/8 px-1 py-0 text-[9px] text-white/75">
            {track.source_label}
          </span>
        </div>
      </button>

      <span className="shrink-0 font-tabular text-[10px] text-white/55">
        {formatTrackDuration(track.duration_seconds)}
      </span>

      <div className="flex shrink-0 items-center gap-0.5 opacity-85 transition group-hover:opacity-100">
        {reorderable && onMoveStep && (
          <>
            <button
              type="button"
              disabled={index === 0}
              onClick={(e) => {
                e.stopPropagation();
                onMoveStep(-1);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label="Move up"
              className="hidden h-6 w-6 items-center justify-center rounded-full text-white/65 hover:bg-white/14 hover:text-white disabled:opacity-25 group-hover:flex"
            >
              <ArrowUp className="h-3 w-3" />
            </button>
            <button
              type="button"
              disabled={index >= total - 1}
              onClick={(e) => {
                e.stopPropagation();
                onMoveStep(1);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              aria-label="Move down"
              className="hidden h-6 w-6 items-center justify-center rounded-full text-white/65 hover:bg-white/14 hover:text-white disabled:opacity-25 group-hover:flex"
            >
              <ArrowDown className="h-3 w-3" />
            </button>
          </>
        )}

        {onQueueAction && canPlayDirect && (
          <>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onQueueAction('next');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('media:queue.playNext')}
              aria-label={t('media:queue.playNext')}
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/70 hover:bg-white/14 hover:text-white"
            >
              <Plus className="h-3 w-3" />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onQueueAction('queue');
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('media:queue.addToQueue')}
              aria-label={t('media:queue.addToQueue')}
              className="flex h-6 w-6 items-center justify-center rounded-full text-white/70 hover:bg-white/14 hover:text-white"
            >
              <ListPlus className="h-3 w-3" />
            </button>
          </>
        )}

        {onRemove && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('media:queue.remove')}
            aria-label={t('media:queue.remove')}
            className="flex h-6 w-6 items-center justify-center rounded-full text-white/55 hover:bg-rose-500/20 hover:text-rose-200"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Windowed virtual section container: stays O(visible rows) cleanly even with 500 queued tracks.
 */
function VirtualQueueList({
  tracks,
  compact,
  maxViewportHeight,
  renderRow,
}: {
  tracks: QueueTrack[];
  compact: boolean;
  maxViewportHeight: number;
  renderRow: (track: QueueTrack, index: number) => JSX.Element;
}) {
  const rowH = compact ? ISLAND_ROW_H : STUDIO_ROW_H;
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollTop, setScrollTop] = useState(0);

  if (tracks.length <= 24) {
    return (
      <div className="space-y-1.5">
        {tracks.map((track, i) => renderRow(track, i))}
      </div>
    );
  }

  const win = computeVirtualWindow(tracks.length, rowH, scrollTop, maxViewportHeight, 4);
  const visible = tracks.slice(win.start, win.end);

  return (
    <div
      ref={scrollRef}
      onScroll={(e) => setScrollTop(e.currentTarget.scrollTop)}
      style={{ maxHeight: maxViewportHeight }}
      className="overflow-y-auto pr-1"
    >
      <div style={{ height: win.totalHeight, position: 'relative' }}>
        <div
          className="space-y-1.5"
          style={{ position: 'absolute', left: 0, right: 0, top: win.offsetTop }}
        >
          {visible.map((track, offset) => renderRow(track, win.start + offset))}
        </div>
      </div>
    </div>
  );
}

function SpotifyProviderCard({
  status,
  compact,
  busy,
  onSaveClientId,
  onConnect,
  onDisconnect,
  onRefresh,
  onActivity,
}: {
  status: SpotifyAuthStatus;
  compact: boolean;
  busy: boolean;
  onSaveClientId: (id: string) => void;
  onConnect: () => void;
  onDisconnect: () => void;
  onRefresh: () => void;
  onActivity?: () => void;
}) {
  const { t } = useI18n();
  const [clientIdDraft, setClientIdDraft] = useState('');
  const [copiedUri, setCopiedUri] = useState(false);

  const isLoading = status.availability === 'loading' || status.availability === 'authenticating';
  const accentGreen = '#1DB954';

  return (
    <div
      data-spotify-provider-card
      className="space-y-2 rounded-2xl border border-white/12 bg-white/[0.04] p-2.5 text-[11px]"
      onClick={(e) => {
        e.stopPropagation();
        onActivity?.();
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span
            className="inline-flex h-2 w-2 shrink-0 rounded-full"
            style={{
              backgroundColor: status.connected ? accentGreen : 'rgba(255,255,255,0.35)',
              boxShadow: status.connected ? `0 0 8px ${accentGreen}` : undefined,
            }}
          />
          <span className="font-semibold text-white">{t('media:queue.spotifyTitle')}</span>
          {status.connected && (
            <span className="truncate rounded-full bg-emerald-500/15 px-2 py-0.5 text-[10px] font-medium text-emerald-300">
              {t('media:queue.spotifyConnected', {
                name: status.account_name ? ` · ${status.account_name}` : '',
              })}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {status.connected ? (
            <>
              <button
                type="button"
                data-spotify-refresh
                disabled={busy}
                onClick={() => onRefresh()}
                onPointerDown={(e) => e.stopPropagation()}
                title={t('media:queue.spotifyRefresh')}
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-white/20 disabled:opacity-45"
              >
                {busy || isLoading ? (
                  <Loader2 className="h-3 w-3 animate-spin" />
                ) : (
                  <RefreshCw className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                data-spotify-disconnect
                disabled={busy}
                onClick={() => onDisconnect()}
                onPointerDown={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[10px] text-white/75 hover:bg-rose-500/20 hover:text-rose-200 disabled:opacity-45"
              >
                <Link2Off className="h-3 w-3" />
                {!compact && <span>{t('media:queue.spotifyDisconnect')}</span>}
              </button>
            </>
          ) : compact ? (
            status.configured_client_id ? (
              <button
                type="button"
                data-spotify-connect
                disabled={busy}
                onClick={() => onConnect()}
                onPointerDown={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 rounded-full bg-[#1DB954] px-2.5 py-0.5 text-[10px] font-semibold text-slate-950 hover:brightness-110 disabled:opacity-50"
              >
                {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />}
                <span>{t('media:queue.spotifyConnect')}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void tauriClient.openStudioSection('media', 'queue')}
                onPointerDown={(e) => e.stopPropagation()}
                className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2.5 py-0.5 text-[10px] font-medium text-white hover:bg-white/20"
              >
                <ExternalLink className="h-3 w-3" />
                <span>{t('media:queue.spotifyConnect')}</span>
              </button>
            )
          ) : null}
        </div>
      </div>

      {status.status_message && (
        <p className="text-[10.5px] leading-snug text-white/70">{status.status_message}</p>
      )}

      {!compact && !status.connected && (
        <div className="space-y-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {/* A developer Client ID compiled into this build needs no user setup. */}
            {status.client_id_source !== 'built_in' && (
              <>
            <input
              type="text"
              value={clientIdDraft}
              onChange={(e) => setClientIdDraft(e.target.value)}
              onPointerDown={(e) => e.stopPropagation()}
              placeholder={
                status.client_id_preview
                  ? `Client ID: ${status.client_id_preview}`
                  : t('media:queue.spotifyClientIdPlaceholder')
              }
              className="min-w-[200px] flex-1 rounded-xl border border-white/15 bg-black/25 px-2.5 py-1 text-[11px] text-white placeholder-white/40 outline-none focus:border-white/35"
            />
            {clientIdDraft.trim().length > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  onSaveClientId(clientIdDraft.trim());
                  setClientIdDraft('');
                }}
                className="rounded-xl border border-white/15 bg-white/12 px-2.5 py-1 text-[10.5px] font-semibold text-white hover:bg-white/20 disabled:opacity-45"
              >
                {t('media:queue.spotifySaveId')}
              </button>
            )}
              </>
            )}
            <button
              type="button"
              data-spotify-connect
              disabled={busy || (!status.configured_client_id && clientIdDraft.trim().length === 0)}
              onClick={() => {
                if (clientIdDraft.trim().length > 0) {
                  onSaveClientId(clientIdDraft.trim());
                  setClientIdDraft('');
                }
                onConnect();
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-[#1DB954] px-3 py-1 text-[11px] font-semibold text-slate-950 shadow transition hover:brightness-110 disabled:opacity-45"
            >
              {busy || isLoading ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Link2 className="h-3.5 w-3.5" />
              )}
              <span>
                {status.availability === 'authenticating'
                  ? t('media:queue.spotifyConnecting')
                  : t('media:queue.spotifyConnect')}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/20 px-2.5 py-1.5 text-[10px] text-white/65">
            <div className="min-w-0 truncate">
              <span className="mr-1 font-medium text-white/80">
                {t('media:queue.spotifyRedirectLabel')}
              </span>
              <code className="font-mono text-emerald-300/90">{status.redirect_uri}</code>
            </div>
            <button
              type="button"
              onClick={() => {
                void navigator.clipboard?.writeText(status.redirect_uri);
                setCopiedUri(true);
                window.setTimeout(() => setCopiedUri(false), 1600);
              }}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-white/10 px-2 py-0.5 text-[9.5px] text-white/85 hover:bg-white/20"
            >
              {copiedUri ? <Check className="h-2.5 w-2.5 text-emerald-300" /> : <Copy className="h-2.5 w-2.5" />}
              <span>{copiedUri ? t('media:queue.spotifyCopied') : 'Copy'}</span>
            </button>
          </div>
          <p className="text-[10px] text-white/50">{t('media:queue.spotifySetupHint')}</p>
        </div>
      )}
    </div>
  );
}

export function PlaybackQueuePanel({
  density = 'studio',
  accentHex = '#38BDF8',
  onActivity,
}: PlaybackQueuePanelProps) {
  const { t } = useI18n();
  const compact = density === 'island';
  const queue = useQueueStore((s) => s.queue);
  const error = useQueueStore((s) => s.error);
  const init = useQueueStore((s) => s.init);
  const pickAndAdd = useQueueStore((s) => s.pickAndAdd);
  const addPaths = useQueueStore((s) => s.addPaths);
  const playNow = useQueueStore((s) => s.playNow);
  const remove = useQueueStore((s) => s.remove);
  const clear = useQueueStore((s) => s.clear);
  const reorder = useQueueStore((s) => s.reorder);
  const transport = useQueueStore((s) => s.transport);
  const refreshAvailability = useQueueStore((s) => s.refreshAvailability);
  const configureSpotifyClient = useQueueStore((s) => s.configureSpotifyClient);
  const connectSpotify = useQueueStore((s) => s.connectSpotify);
  const disconnectSpotify = useQueueStore((s) => s.disconnectSpotify);
  const refreshExternalQueue = useQueueStore((s) => s.refreshExternalQueue);
  const spotifyBusy = useQueueStore((s) => s.spotifyBusy);
  const clearError = useQueueStore((s) => s.clearError);
  const [spotifySetupOpen, setSpotifySetupOpen] = useState(false);

  const [islandTab, setIslandTab] = useState<'up_next' | 'recent'>('up_next');
  const [dragState, setDragState] = useState<{
    section: QueueSection;
    from: number;
    over: number;
  } | null>(null);
  const [dropActive, setDropActive] = useState(false);

  useEffect(() => {
    void init();
  }, [init]);

  // Allow dragging local audio files or .m3u playlists directly onto Studio's Queue Panel.
  useEffect(() => {
    if (compact || !isTauriRuntime()) return;
    const pending = getCurrentWebview().onDragDropEvent((ev) => {
      const payload = ev.payload;
      if (payload.type === 'enter' || payload.type === 'over') {
        setDropActive(true);
      } else if (payload.type === 'leave') {
        setDropActive(false);
      } else if (payload.type === 'drop') {
        setDropActive(false);
        const audioPaths = payload.paths.filter((p) => isQueueSupportedPath(p));
        if (audioPaths.length > 0) {
          void addPaths(audioPaths, 'queue');
        }
      }
    });
    return () => {
      void pending.then((fn) => fn()).catch(() => undefined);
    };
  }, [compact, addPaths]);

  const current = queue?.current ?? null;
  const nextInQueue = queue?.next_in_queue ?? [];
  const nextFromContext = queue?.next_from_context ?? [];
  const recentlyPlayed = queue?.recently_played ?? [];
  const caps = queue?.capabilities;
  const activeSource = queue?.active_source ?? 'idle';
  const queueOrigin =
    caps?.queue_source_kind ??
    (activeSource === 'external' ? 'external_queue_unavailable' : 'internal_queue');
  const isExternalMode = activeSource === 'external';
  const isExternalQueueReady = isExternalMode && queueOrigin === 'external_queue';
  const spotifyStatus = queue?.spotify_status ?? null;
  const shuffle = queue?.shuffle ?? false;
  const repeat = queue?.repeat ?? 'none';

  const handleReorderDrop = (section: QueueSection, toIndex: number) => {
    if (!dragState || dragState.section !== section) return;
    if (dragState.from !== toIndex) {
      onActivity?.();
      void reorder(section, dragState.from, toIndex);
    }
    setDragState(null);
  };

  const handleHtmlDrop = (e: DragEvent<HTMLDivElement>) => {
    const files = Array.from(e.dataTransfer?.files ?? []) as Array<File & { path?: string }>;
    const paths = files.map((f) => f.path).filter((p): p is string => Boolean(p && isQueueSupportedPath(p)));
    if (paths.length > 0) {
      e.preventDefault();
      void addPaths(paths, 'queue');
    }
  };

  const renderSectionTracks = (section: QueueSection, items: QueueTrack[], readOnly = false) => (
    <VirtualQueueList
      tracks={items}
      compact={compact}
      maxViewportHeight={compact ? 148 : 260}
      renderRow={(track, index) => (
        <QueueTrackRow
          key={track.id}
          track={track}
          index={index}
          total={items.length}
          accentHex={accentHex}
          compact={compact}
          reorderable={!readOnly}
          isDragTarget={!readOnly && dragState?.section === section && dragState.over === index}
          onDragStart={(from) => !readOnly && setDragState({ section, from, over: from })}
          onDragOver={(over) =>
            !readOnly &&
            setDragState((prev) => (prev && prev.section === section ? { ...prev, over } : prev))
          }
          onDrop={(to) => !readOnly && handleReorderDrop(section, to)}
          onDragEnd={() => setDragState(null)}
          onPlayNow={
            readOnly
              ? undefined
              : () => {
                  onActivity?.();
                  void playNow(track.id);
                }
          }
          onMoveStep={
            readOnly
              ? undefined
              : (delta) => {
                  onActivity?.();
                  void reorder(section, index, index + delta);
                }
          }
          onRemove={
            readOnly
              ? undefined
              : () => {
                  onActivity?.();
                  void remove(section, track.id);
                }
          }
        />
      )}
    />
  );

  const transportBar = (
    <div className="flex items-center gap-1">
      <button
        type="button"
        disabled={caps ? !caps.can_shuffle : false}
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          void transport('shuffle');
        }}
        onPointerDown={(e) => e.stopPropagation()}
        title={t('media:controls.shuffle')}
        aria-pressed={shuffle}
        className={`flex h-7 w-7 items-center justify-center rounded-full transition disabled:opacity-30 ${
          shuffle ? 'bg-white/22 text-white' : 'text-white/70 hover:bg-white/12 hover:text-white'
        }`}
      >
        <Shuffle className="h-3.5 w-3.5" style={shuffle ? { color: accentHex } : undefined} />
      </button>
      <button
        type="button"
        disabled={caps ? !caps.can_skip_previous : true}
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          void transport('previous');
        }}
        onPointerDown={(e) => e.stopPropagation()}
        title={t('media:controls.previous')}
        className="flex h-7 w-7 items-center justify-center rounded-full text-white/80 transition hover:bg-white/12 hover:text-white disabled:opacity-30"
      >
        <SkipBack className="h-3.5 w-3.5 fill-current" />
      </button>
      <button
        type="button"
        disabled={caps ? !caps.can_play_pause : true}
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          void transport('toggle');
        }}
        onPointerDown={(e) => e.stopPropagation()}
        title={queue?.is_playing ? t('media:controls.pause') : t('media:controls.play')}
        className="flex h-8 w-8 items-center justify-center rounded-full bg-white text-slate-950 shadow transition hover:brightness-110 disabled:opacity-35"
        style={accentHex ? { backgroundColor: accentHex } : undefined}
      >
        {queue?.is_playing ? (
          <Pause className="h-3.5 w-3.5 fill-current" />
        ) : (
          <Play className="h-3.5 w-3.5 translate-x-[0.5px] fill-current" />
        )}
      </button>
      <button
        type="button"
        disabled={caps ? !caps.can_skip_next : true}
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          void transport('next');
        }}
        onPointerDown={(e) => e.stopPropagation()}
        title={t('media:controls.next')}
        className="flex h-7 w-7 items-center justify-center rounded-full text-white/80 transition hover:bg-white/12 hover:text-white disabled:opacity-30"
      >
        <SkipForward className="h-3.5 w-3.5 fill-current" />
      </button>
      <button
        type="button"
        disabled={caps ? !caps.can_repeat : false}
        onClick={(e) => {
          e.stopPropagation();
          onActivity?.();
          void transport('repeat');
        }}
        onPointerDown={(e) => e.stopPropagation()}
        title={t(`media:controls.repeat_${repeat}`)}
        aria-pressed={repeat !== 'none'}
        className={`flex h-7 w-7 items-center justify-center rounded-full transition disabled:opacity-30 ${
          repeat !== 'none'
            ? 'bg-white/22 text-white'
            : 'text-white/70 hover:bg-white/12 hover:text-white'
        }`}
      >
        {repeat === 'track' ? (
          <Repeat1 className="h-3.5 w-3.5" style={{ color: accentHex }} />
        ) : (
          <Repeat
            className="h-3.5 w-3.5"
            style={repeat !== 'none' ? { color: accentHex } : undefined}
          />
        )}
      </button>
    </div>
  );

  return (
    <div
      data-queue-panel={density}
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes('Files')) {
          e.preventDefault();
          setDropActive(true);
        }
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={handleHtmlDrop}
      onClick={(e) => {
        e.stopPropagation();
        onActivity?.();
      }}
      className={`flex h-full min-h-0 flex-col ${
        compact ? 'px-4 pb-2.5 pt-3 gap-2' : 'gap-4'
      } ${dropActive ? 'ring-1 ring-sky-400/60 rounded-2xl' : ''}`}
    >
      {/* Top Bar */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ListMusic className="h-4 w-4" style={{ color: accentHex }} />
          <span className={compact ? 'text-[12.5px] font-bold' : 'text-sm font-semibold'}>
            {t('media:queue.title')}
          </span>
          {activeSource !== 'idle' && (
            <span
              data-queue-source-badge={queueOrigin}
              className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${
                isExternalQueueReady
                  ? 'border-[#1DB954]/40 bg-[#1DB954]/15 text-emerald-200'
                  : 'border-white/12 bg-white/8 text-white/80'
              }`}
            >
              {isExternalQueueReady
                ? t('media:queue.spotifyQueueBadge')
                : activeSource === 'external'
                ? t('media:queue.externalBadge', {
                    app: caps?.external_app_name ?? 'External',
                  })
                : t('media:queue.internalBadge')}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {!compact && spotifyStatus && (
            <button
              type="button"
              data-spotify-toggle-setup
              onClick={(e) => {
                e.stopPropagation();
                setSpotifySetupOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10.5px] font-medium transition ${
                spotifyStatus.connected
                  ? 'border-[#1DB954]/35 bg-[#1DB954]/15 text-emerald-200 hover:bg-[#1DB954]/25'
                  : 'border-white/12 bg-white/[0.06] text-white/80 hover:bg-white/15'
              }`}
            >
              <Link2 className="h-3 w-3" />
              <span>Spotify</span>
            </button>
          )}
          <button
            type="button"
            data-queue-add-files
            onClick={(e) => {
              e.stopPropagation();
              onActivity?.();
              void pickAndAdd(false, current ? 'queue' : 'play_now');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 rounded-full border border-white/15 bg-white/10 px-2.5 py-1 text-[10.5px] font-semibold text-white transition hover:bg-white/20"
          >
            <Plus className="h-3 w-3" />
            <span>{t('media:queue.addFiles')}</span>
          </button>
          <button
            type="button"
            data-queue-add-folder
            onClick={(e) => {
              e.stopPropagation();
              onActivity?.();
              void pickAndAdd(true, current ? 'context' : 'play_now');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10.5px] font-medium text-white/85 transition hover:bg-white/15"
          >
            <FolderPlus className="h-3 w-3" />
            <span>{t('media:queue.addFolder')}</span>
          </button>
          {!compact && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void refreshAvailability();
              }}
              title={t('media:queue.refreshFiles')}
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/12 bg-white/[0.06] text-white/75 hover:bg-white/15 hover:text-white"
            >
              <RefreshCw className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>

      {(error || queue?.last_error) && (
        <div className="flex shrink-0 items-center justify-between gap-2 rounded-xl border border-rose-400/30 bg-rose-500/12 px-3 py-1.5 text-[11px] text-rose-200">
          <span className="truncate">{error || queue?.last_error}</span>
          <button type="button" onClick={clearError} className="shrink-0 opacity-75 hover:opacity-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Currently Playing */}
      <div className="shrink-0 rounded-2xl border border-white/14 bg-white/[0.06] p-2.5 backdrop-blur-md">
        <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-white/55">
          <span>{t('media:queue.nowPlaying')}</span>
          <span>
            {current
              ? queue?.is_playing
                ? t('media:playingStatus')
                : t('media:pausedStatus')
              : t('media:standby')}
          </span>
        </div>

        {current ? (
          <div className="flex items-center justify-between gap-3">
            <div className="flex min-w-0 items-center gap-2.5">
              <TrackThumb
                track={current}
                sizeClass={compact ? 'h-10 w-10' : 'h-11 w-11'}
                accentHex={accentHex}
                playing={Boolean(queue?.is_playing)}
              />
              <div className="min-w-0">
                <p className="truncate text-[12.5px] font-bold text-white">{current.title}</p>
                <p className="truncate text-[10.5px] text-white/65">
                  {current.artist}
                  {current.album ? ` · ${current.album}` : ''}
                </p>
              </div>
            </div>
            {transportBar}
          </div>
        ) : (
          <p className="py-1 text-[11px] text-white/60">{t('media:queue.emptyCurrent')}</p>
        )}

        {isExternalMode && (caps?.external_limitation_note || spotifyStatus) && (
          <div className="mt-2 space-y-2">
            {caps?.external_limitation_note && (
              <div className="flex items-start justify-between gap-2 rounded-xl border border-sky-400/20 bg-sky-400/10 px-2.5 py-1.5 text-[10.5px] text-sky-100/85">
                <div className="flex items-start gap-1.5">
                  <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-sky-300" />
                  <span>{caps.external_limitation_note}</span>
                </div>
                {isExternalQueueReady && (
                  <button
                    type="button"
                    data-spotify-refresh
                    disabled={spotifyBusy}
                    onClick={() => void refreshExternalQueue()}
                    title={t('media:queue.spotifyRefresh')}
                    className="shrink-0 rounded-full bg-white/10 p-1 text-white/80 hover:bg-white/20 hover:text-white disabled:opacity-45"
                  >
                    <RefreshCw className={`h-3 w-3 ${spotifyBusy ? 'animate-spin' : ''}`} />
                  </button>
                )}
              </div>
            )}
            {spotifyStatus &&
              (!isExternalQueueReady || spotifySetupOpen) &&
              (caps?.provider_id === 'spotify' ||
                caps?.external_app_name === 'Spotify' ||
                spotifyStatus.connected ||
                spotifySetupOpen) && (
                <SpotifyProviderCard
                  status={spotifyStatus}
                  compact={compact}
                  busy={spotifyBusy}
                  onSaveClientId={(id) => void configureSpotifyClient(id)}
                  onConnect={() => void connectSpotify()}
                  onDisconnect={() => void disconnectSpotify()}
                  onRefresh={() => void refreshExternalQueue()}
                  onActivity={onActivity}
                />
              )}
          </div>
        )}
      </div>

      {!isExternalMode && spotifySetupOpen && spotifyStatus && !compact && (
        <SpotifyProviderCard
          status={spotifyStatus}
          compact={false}
          busy={spotifyBusy}
          onSaveClientId={(id) => void configureSpotifyClient(id)}
          onConnect={() => void connectSpotify()}
          onDisconnect={() => void disconnectSpotify()}
          onRefresh={() => void refreshExternalQueue()}
          onActivity={onActivity}
        />
      )}

      {/* Island segmented switcher to keep 316px card ultra clean */}
      {compact && (
        <div className="flex shrink-0 items-center justify-between gap-2 text-[10.5px]">
          <div className="flex items-center gap-1 rounded-full bg-white/8 p-0.5">
            <button
              type="button"
              onClick={() => setIslandTab('up_next')}
              className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                islandTab === 'up_next' ? 'bg-white text-slate-950' : 'text-white/75 hover:text-white'
              }`}
            >
              {t('media:queue.tabUpNext', {
                count: nextInQueue.length + nextFromContext.length,
              })}
            </button>
            <button
              type="button"
              onClick={() => setIslandTab('recent')}
              className={`rounded-full px-2.5 py-0.5 font-semibold transition ${
                islandTab === 'recent' ? 'bg-white text-slate-950' : 'text-white/75 hover:text-white'
              }`}
            >
              {t('media:queue.tabHistory', { count: recentlyPlayed.length })}
            </button>
          </div>
          {islandTab === 'up_next' &&
            !isExternalMode &&
            (nextInQueue.length > 0 || nextFromContext.length > 0) && (
            <button
              type="button"
              data-queue-clear
              onClick={() => {
                onActivity?.();
                void clear(nextInQueue.length === 0);
              }}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-white/65 hover:bg-white/12 hover:text-white"
            >
              <Trash2 className="h-3 w-3" />
              {t('media:queue.clearQueue')}
            </button>
          )}
        </div>
      )}

      {/* Scrollable Sections */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
        {(!compact || islandTab === 'up_next') && (
          <>
            {/* Next in Queue */}
            <section className="space-y-1.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold text-white/70">
                <span>
                  {isExternalQueueReady && queue?.context_label
                    ? `${queue.context_label} (${nextInQueue.length})`
                    : `${t('media:queue.nextInQueue')} (${nextInQueue.length})`}
                </span>
                {!compact && !isExternalMode && nextInQueue.length > 0 && (
                  <button
                    type="button"
                    data-queue-clear
                    onClick={() => void clear(false)}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] text-white/60 hover:bg-white/10 hover:text-white"
                  >
                    <Trash2 className="h-3 w-3" />
                    {t('media:queue.clearQueue')}
                  </button>
                )}
              </div>

              {nextInQueue.length === 0 ? (
                <div className="rounded-xl border border-dashed border-white/12 bg-white/[0.02] px-3 py-2.5 text-[11px] text-white/55">
                  {isExternalQueueReady
                    ? t('media:queue.spotifyEmptyQueue')
                    : isExternalMode
                    ? t('media:queue.spotifyUnavailableHint')
                    : t('media:queue.emptyQueue')}
                </div>
              ) : (
                renderSectionTracks('queue', nextInQueue, isExternalMode)
              )}
            </section>

            {/* Next from Playlist / Album */}
            {!isExternalMode && nextFromContext.length > 0 && (
              <section className="space-y-1.5">
                <div className="flex items-center justify-between text-[10.5px] font-semibold text-white/70">
                  <span className="truncate">
                    {queue?.context_label
                      ? t('media:queue.nextFromContext', { name: queue.context_label })
                      : t('media:queue.nextFromAlbum')}{' '}
                    ({nextFromContext.length})
                  </span>
                  {!compact && (
                    <button
                      type="button"
                      onClick={() => void clear(true)}
                      className="text-[10px] text-white/55 hover:text-white"
                    >
                      {t('media:queue.clearAll')}
                    </button>
                  )}
                </div>
                {renderSectionTracks('context', nextFromContext)}
              </section>
            )}
          </>
        )}

        {/* Recently Played */}
        {(!compact || islandTab === 'recent') && (
          <section className="space-y-1.5">
            <div className="flex items-center gap-1.5 text-[10.5px] font-semibold text-white/70">
              <History className="h-3.5 w-3.5 opacity-75" />
              <span>
                {t('media:queue.recentlyPlayed')} ({recentlyPlayed.length})
              </span>
            </div>

            {recentlyPlayed.length === 0 ? (
              <div className="rounded-xl border border-dashed border-white/12 bg-white/[0.02] px-3 py-2.5 text-[11px] text-white/55">
                {t('media:queue.emptyHistory')}
              </div>
            ) : (
              <VirtualQueueList
                tracks={recentlyPlayed}
                compact={compact}
                maxViewportHeight={compact ? 148 : 220}
                renderRow={(track, index) => (
                  <QueueTrackRow
                    key={`${track.id}-${track.played_at_ms ?? index}`}
                    track={track}
                    index={index}
                    total={recentlyPlayed.length}
                    accentHex={accentHex}
                    compact={compact}
                    onPlayNow={() => {
                      onActivity?.();
                      void playNow(track.id);
                    }}
                    onQueueAction={(mode) => {
                      if (!track.file_path) return;
                      onActivity?.();
                      void addPaths([track.file_path], mode, null, true);
                    }}
                  />
                )}
              />
            )}
          </section>
        )}
      </div>
    </div>
  );
}
