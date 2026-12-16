import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AppWindow,
  ArrowLeft,
  Calculator,
  Check,
  Code2,
  FileText,
  Folder,
  FolderCog,
  FolderOpen,
  Gamepad2,
  Globe,
  MessageSquare,
  Music2,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import type {
  SearchIndexStats,
  SearchResult,
  SearchResultType,
} from '../../../types/liquidGlass';
import { AppIcon } from './AppIcon';
import { collectTargetsMissingIcons } from './appIconDisplay';
import type { NotchHubPage } from './NotchIconNavBar';
import { getQuickActiveTone } from './quickColor';
import {
  groupSearchResults,
  isFreshSearchResponse,
  moveSelectionIndex,
  resolvePrimarySearchActionId,
  type SearchFilterCategory,
} from './searchHelpers';
import {
  cleanAppLabelFromPath,
  inferAppMeta,
  type PinnedAppIconKey,
  type PinnedAppItem,
  usePinnedApps,
} from './usePinnedApps';

const ICON_MAP: Record<PinnedAppIconKey, typeof AppWindow> = {
  folder: Folder,
  terminal: Terminal,
  notes: FileText,
  calc: Calculator,
  activity: Activity,
  settings: Settings,
  browser: Globe,
  code: Code2,
  music: Music2,
  chat: MessageSquare,
  game: Gamepad2,
  app: AppWindow,
};

interface NotchAppsViewProps {
  accentHex: string;
  activeColor?: string;
  activePage: NotchHubPage;
  onSelectPage: (page: NotchHubPage) => void;
  onOpenQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity: () => void;
}

/**
 * Taskbar-style pinned app launcher tab inside the Notch / Expanded Island.
 * Users can click to launch apps immediately, pin installed Windows/Taskbar apps,
 * enter a custom `.exe` / `.lnk` / `ms-settings:` shortcut, or drag-drop `.exe`/`.lnk`.
 */
export function NotchAppsView({
  activeColor,
  onActivity,
}: NotchAppsViewProps) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const { apps, pinApp, unpinApp, resetApps, updateAppIcons } = usePinnedApps();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [filterCategory, setFilterCategory] = useState<SearchFilterCategory>('all');
  const [searchResults, setSearchResults] = useState<SearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [showIndexSettings, setShowIndexSettings] = useState(false);
  const [indexStats, setIndexStats] = useState<SearchIndexStats | null>(null);
  const [newRootInput, setNewRootInput] = useState('');
  const [launchedId, setLaunchedId] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);
  const attemptedTargetsRef = useRef<Set<string>>(new Set());
  const requestSeqRef = useRef(0);
  const itemRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  useEffect(() => {
    const missing = collectTargetsMissingIcons(apps).filter(
      (target) => !attemptedTargetsRef.current.has(target.toLowerCase()),
    );
    if (missing.length === 0) return;
    for (const target of missing) {
      attemptedTargetsRef.current.add(target.toLowerCase());
    }
    let cancelled = false;
    void tauriClient
      .resolveAppIdentities(missing)
      .then((resolved) => {
        if (!cancelled && resolved.length > 0) {
          updateAppIcons(resolved);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [apps, updateAppIcons]);

  useEffect(() => {
    if (!adding) return;
    const reqId = ++requestSeqRef.current;
    const delayMs = query.trim().length > 0 ? 110 : 0;
    let cancelled = false;
    setSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      const types: SearchResultType[] | undefined =
        filterCategory === 'all' ? undefined : [filterCategory];
      void tauriClient
        .searchWorkspace({ requestId: reqId, query, limit: 60, types })
        .then((resp) => {
          if (cancelled || !isFreshSearchResponse(resp, requestSeqRef.current)) return;
          setSearchResults(resp.results);
          setIndexStats(resp.indexStats);
          setSelectedIndex(resp.results.length > 0 ? 0 : -1);
          // Patch any newly discovered app icons onto existing pinned items
          const appStubs = resp.results
            .filter((r) => r.type === 'application' && r.metadata?.target)
            .map((r) => ({
              id: r.metadata?.applicationId ?? r.id,
              name: r.title,
              target: r.metadata!.target!,
              executablePath: r.metadata?.executablePath,
              shortcutPath: r.metadata?.shortcutPath,
              source: 'start_menu' as const,
              icon: r.icon && r.icon.cacheKey && r.icon.uri
                ? { cacheKey: r.icon.cacheKey, uri: r.icon.uri }
                : undefined,
            }));
          if (appStubs.length > 0) {
            updateAppIcons(appStubs);
          }
        })
        .catch((err: unknown) => {
          if (!cancelled && reqId === requestSeqRef.current) {
            setSearchError(err instanceof Error ? err.message : String(err));
          }
        })
        .finally(() => {
          if (!cancelled && reqId === requestSeqRef.current) {
            setSearching(false);
          }
        });
    }, delayMs);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [adding, query, filterCategory, updateAppIcons]);

  const pinnedTargets = useMemo(
    () => new Set(apps.map((a) => a.target.toLowerCase())),
    [apps]
  );

  const { groups: resultGroups, flatOrdered } = useMemo(
    () => groupSearchResults(searchResults),
    [searchResults],
  );

  useEffect(() => {
    const active = flatOrdered[selectedIndex];
    if (!active) return;
    itemRefs.current.get(active.id)?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex, flatOrdered]);

  const trimmedQuery = query.trim().replace(/^["']|["']$/g, '');
  const looksLikeCustomTarget =
    /\.(exe|lnk)$/i.test(trimmedQuery) || trimmedQuery.toLowerCase().startsWith('ms-settings:');

  const handleLaunch = (app: PinnedAppItem) => {
    onActivity();
    setLaunchError(null);
    setLaunchedId(app.id);
    window.setTimeout(() => setLaunchedId((cur) => (cur === app.id ? null : cur)), 900);
    void tauriClient.launchAppShortcut(app.target).catch((err: unknown) => {
      setLaunchError(err instanceof Error ? err.message : String(err));
    });
  };

  const handleExecuteResult = useCallback(
    (item: SearchResult, actionId?: string) => {
      onActivity();
      setLaunchError(null);
      const action = actionId ?? resolvePrimarySearchActionId(item);
      void tauriClient.executeSearchAction(item.id, action).catch((err: unknown) => {
        setLaunchError(err instanceof Error ? err.message : String(err));
      });
    },
    [onActivity],
  );

  const handleAddRoot = () => {
    const cleaned = newRootInput.trim().replace(/^["']|["']$/g, '');
    if (!cleaned) return;
    onActivity();
    void tauriClient
      .addSearchIndexedRoot(cleaned)
      .then((roots) => {
        setNewRootInput('');
        setIndexStats((prev) => (prev ? { ...prev, roots } : prev));
        return tauriClient.getSearchIndexStats();
      })
      .then((stats) => setIndexStats(stats))
      .catch((err: unknown) => {
        setSearchError(err instanceof Error ? err.message : String(err));
      });
  };

  return (
    <div
      className="flex h-full min-w-0 flex-col justify-between px-2 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 px-2 pb-1.5">
        <div className="flex items-center gap-2">
          {adding && (
            <button
              type="button"
              onClick={() => {
                onActivity();
                setAdding(false);
                setQuery('');
              }}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover hover:text-fg-interactive-hover"
              aria-label={t('dynamic-island:apps.back')}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
          )}
          <span className="text-[13px] font-bold tracking-tight text-fg-primary">
            {adding ? t('dynamic-island:apps.addApp') : t('dynamic-island:apps.title')}
          </span>
          {!adding && (
            <span
              className="rounded-full px-1.5 py-0.5 font-tabular text-[10px] font-semibold"
              style={
                apps.length > 0
                  ? { backgroundColor: activeTone.softBg, color: activeTone.hex }
                  : { backgroundColor: 'var(--glass-surface-subtle)', color: 'var(--foreground-secondary)' }
              }
            >
              {apps.length}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5">
          {!adding && (
            <button
              type="button"
              onClick={() => {
                onActivity();
                resetApps();
              }}
              title={t('dynamic-island:entrance.reset')}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-glass-subtle text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-interactive-hover"
            >
              <RotateCcw className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              onActivity();
              setAdding((v) => !v);
              setQuery('');
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 rounded-full bg-glass-hover px-2.5 py-1 text-[10.5px] font-semibold text-fg-primary transition hover:bg-glass-active"
          >
            {adding ? (
              <span>{t('dynamic-island:apps.done')}</span>
            ) : (
              <>
                <Plus className="h-3 w-3" />
                <span>{t('dynamic-island:apps.addApp')}</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Main Content */}
      {adding ? (
        <div className="flex min-h-0 flex-1 flex-col gap-1.5 px-2">
          <div className="flex items-center gap-1.5">
            <div className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-glass-border bg-glass-subtle px-2.5 py-1.5 text-[11px] focus-within:border-glass-border-strong">
              <Search className="h-3.5 w-3.5 shrink-0 text-fg-icon-muted" />
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  onActivity();
                  setQuery(e.target.value);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowDown') {
                    e.preventDefault();
                    setSelectedIndex((cur) => moveSelectionIndex(cur, flatOrdered.length, 'down'));
                  } else if (e.key === 'ArrowUp') {
                    e.preventDefault();
                    setSelectedIndex((cur) => moveSelectionIndex(cur, flatOrdered.length, 'up'));
                  } else if (e.key === 'Enter' && flatOrdered[selectedIndex]) {
                    e.preventDefault();
                    handleExecuteResult(flatOrdered[selectedIndex]);
                  } else if (e.key === 'Escape') {
                    e.stopPropagation();
                    if (query.length > 0) {
                      setQuery('');
                    } else {
                      setAdding(false);
                    }
                  }
                }}
                placeholder={t('dynamic-island:apps.searchPlaceholder')}
                className="w-full bg-transparent text-xs text-fg-primary outline-none placeholder:text-fg-placeholder"
                autoFocus
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    onActivity();
                    setQuery('');
                  }}
                  className="rounded-full p-0.5 text-fg-icon-muted hover:bg-glass-hover hover:text-fg-interactive-hover"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              onClick={() => {
                onActivity();
                setShowIndexSettings((v) => !v);
                if (!indexStats) {
                  void tauriClient.getSearchIndexStats().then(setIndexStats).catch(() => undefined);
                }
              }}
              title={t('dynamic-island:apps.indexFolders')}
              className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border transition ${
                showIndexSettings
                  ? ''
                  : 'border-glass-border bg-glass-subtle text-fg-icon hover:bg-glass-hover hover:text-fg-interactive-hover'
              }`}
              style={
                showIndexSettings
                  ? {
                      borderColor: activeTone.softBorder,
                      backgroundColor: activeTone.softBg,
                      color: activeTone.hex,
                    }
                  : undefined
              }
            >
              <FolderCog className="h-3.5 w-3.5" />
            </button>
          </div>

          {/* Category filter pills */}
          {!showIndexSettings && (
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {(
                [
                  ['all', t('dynamic-island:apps.filterAll')],
                  ['application', t('dynamic-island:apps.filterApps')],
                  ['setting', t('dynamic-island:apps.filterSettings')],
                  ['folder', t('dynamic-island:apps.filterFolders')],
                  ['file', t('dynamic-island:apps.filterFiles')],
                ] as Array<[SearchFilterCategory, string]>
              ).map(([cat, label]) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => {
                    onActivity();
                    setFilterCategory(cat);
                  }}
                  className={`shrink-0 rounded-lg px-2 py-0.5 text-[10px] font-medium transition ${
                    filterCategory === cat
                      ? ''
                      : 'bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-interactive-hover'
                  }`}
                  style={
                    filterCategory === cat
                      ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                      : undefined
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          )}

          {showIndexSettings ? (
            <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto rounded-xl border border-glass-border bg-glass-subtle p-2 text-[11px]">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-fg-primary">{t('dynamic-island:apps.indexFolders')}</span>
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] text-fg-muted">
                    {indexStats?.windowsSearchAvailable
                      ? t('dynamic-island:apps.windowsSearchOn')
                      : t('dynamic-island:apps.windowsSearchOff')}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      onActivity();
                      void tauriClient.refreshSearchIndex().then(setIndexStats).catch(() => undefined);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-glass-subtle px-2 py-0.5 text-[10px] text-fg-interactive hover:bg-glass-hover"
                  >
                    <RefreshCw className="h-3 w-3" />
                    <span>{t('dynamic-island:apps.refreshIndex')}</span>
                  </button>
                </div>
              </div>
              <div className="flex gap-1">
                <input
                  type="text"
                  value={newRootInput}
                  onChange={(e) => setNewRootInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') handleAddRoot();
                  }}
                  placeholder={t('dynamic-island:apps.addFolderPlaceholder')}
                  className="min-w-0 flex-1 rounded-lg border border-glass-border bg-glass-subtle px-2 py-1 text-[10.5px] text-fg-primary outline-none placeholder:text-fg-placeholder"
                />
                <button
                  type="button"
                  onClick={handleAddRoot}
                  className="rounded-lg px-2.5 py-1 text-[10.5px] font-medium transition hover:opacity-90"
                  style={{ backgroundColor: activeTone.softBg, color: activeTone.hex }}
                >
                  {t('dynamic-island:apps.addFolder')}
                </button>
              </div>
              <div className="flex flex-col gap-1 overflow-y-auto">
                {(indexStats?.roots ?? []).map((root) => (
                  <div
                    key={root.path}
                    className="flex items-center justify-between gap-2 rounded-lg border border-glass-border bg-glass-subtle px-2 py-1"
                  >
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2">
                      <input
                        type="checkbox"
                        checked={root.enabled}
                        onChange={(e) => {
                          onActivity();
                          void tauriClient
                            .setSearchIndexedRootEnabled(root.path, e.target.checked)
                            .then((roots) =>
                              setIndexStats((prev) => (prev ? { ...prev, roots } : prev)),
                            )
                            .catch(() => undefined);
                        }}
                      />
                      <span className="truncate font-medium text-fg-primary">{root.label}</span>
                      <span className="truncate text-[10px] text-fg-muted">{root.path}</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        onActivity();
                        void tauriClient
                          .removeSearchIndexedRoot(root.path)
                          .then((roots) =>
                            setIndexStats((prev) => (prev ? { ...prev, roots } : prev)),
                          )
                          .catch(() => undefined);
                      }}
                      title={t('dynamic-island:apps.removeFolder')}
                      className="rounded p-1 text-fg-icon-muted hover:bg-glass-hover hover:text-fg-danger"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <>
              {looksLikeCustomTarget && !pinnedTargets.has(trimmedQuery.toLowerCase()) && (
                <button
                  type="button"
                  onClick={() => {
                    onActivity();
                    pinApp(trimmedQuery, cleanAppLabelFromPath(trimmedQuery));
                    setQuery('');
                  }}
                  className="flex items-center justify-between rounded-xl border px-3 py-1.5 text-left text-[11px] font-medium text-fg-primary transition hover:opacity-90"
                  style={{ borderColor: activeTone.softBorder, backgroundColor: activeTone.softBg }}
                >
                  <span className="truncate">
                    {t('dynamic-island:apps.addCustom', { target: cleanAppLabelFromPath(trimmedQuery) })}
                  </span>
                  <Plus className="h-3.5 w-3.5 shrink-0" />
                </button>
              )}

              {searchError && (
                <p className="rounded-lg bg-glass-subtle px-2.5 py-1 text-[10.5px] text-fg-danger">
                  {searchError}
                </p>
              )}

              <div
                data-apps-search-list
                className="flex min-h-0 w-full min-w-0 flex-1 flex-col gap-1 overflow-y-auto overflow-x-hidden pr-0.5"
              >
                {searching && searchResults.length === 0 ? (
                  <p className="py-4 text-center text-[11px] text-fg-muted">
                    {t('dynamic-island:apps.searching')}
                  </p>
                ) : resultGroups.length === 0 ? (
                  <p className="py-4 text-center text-[11px] text-fg-muted">
                    {t('dynamic-island:apps.noMatches')}
                  </p>
                ) : (
                  (() => {
                    let runningIdx = -1;
                    return resultGroups.map((group) => {
                      const groupLabel =
                        group.type === 'application'
                          ? t('dynamic-island:apps.groupApplication')
                          : group.type === 'setting'
                            ? t('dynamic-island:apps.groupSetting')
                            : group.type === 'folder'
                              ? t('dynamic-island:apps.groupFolder')
                              : t('dynamic-island:apps.groupFile');

                      return (
                        <div key={group.type} className="flex flex-col gap-1">
                          <div className="px-1.5 pt-1 text-[9.5px] font-semibold uppercase tracking-wider text-fg-muted">
                            {groupLabel}
                          </div>
                          {group.items.map((item) => {
                            runningIdx += 1;
                            const isSelected = runningIdx === selectedIndex;
                            const target = item.metadata?.target ?? '';
                            const isApp = item.type === 'application';
                            const isPinned = isApp && target !== '' && pinnedTargets.has(target.toLowerCase());
                            const fallbackMeta = inferAppMeta(item.title, target || item.title);
                            const FallbackIcon =
                              item.type === 'setting'
                                ? Settings
                                : item.type === 'folder'
                                  ? Folder
                                  : item.type === 'file'
                                    ? FileText
                                    : ICON_MAP[fallbackMeta.iconKey] ?? AppWindow;
                            const revealAction = item.actions.find(
                              (a) => a.id === 'reveal' || a.id === 'open_location',
                            );

                            return (
                              <div
                                key={item.id}
                                ref={(el) => {
                                  if (el) itemRefs.current.set(item.id, el);
                                  else itemRefs.current.delete(item.id);
                                }}
                                onMouseEnter={() => {
                                  const idx = flatOrdered.findIndex((r) => r.id === item.id);
                                  if (idx >= 0) setSelectedIndex(idx);
                                }}
                                onClick={() => handleExecuteResult(item)}
                                title={item.description ?? item.subtitle ?? item.title}
                                role="button"
                                tabIndex={0}
                                className={`flex w-full shrink-0 cursor-pointer items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-[11px] transition ${
                                  isSelected ? '' : 'bg-glass-subtle hover:bg-glass-hover'
                                }`}
                                style={isSelected ? { backgroundColor: activeTone.softBg } : undefined}
                              >
                                <span className="flex min-w-0 flex-1 items-center gap-2">
                                  {isApp ? (
                                    <AppIcon
                                      name={item.title}
                                      iconUri={item.icon?.uri}
                                      size={18}
                                      className="rounded"
                                      fallback={
                                        <FallbackIcon
                                          className="h-4 w-4 opacity-80"
                                          style={{ color: fallbackMeta.accent }}
                                        />
                                      }
                                    />
                                  ) : (
                                    <span className="inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded bg-glass-subtle text-fg-icon">
                                      <FallbackIcon className="h-3.5 w-3.5" />
                                    </span>
                                  )}
                                  <span className="min-w-0 flex-1 truncate font-medium text-fg-primary">
                                    {item.title}
                                  </span>
                                  {item.subtitle && (
                                    <span className="max-w-[115px] shrink-0 truncate text-[10px] text-fg-muted">
                                      {item.subtitle}
                                    </span>
                                  )}
                                </span>
                                <span className="flex shrink-0 items-center gap-1">
                                  {revealAction && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        handleExecuteResult(item, revealAction.id);
                                      }}
                                      title={t('dynamic-island:apps.reveal')}
                                      className="rounded-lg p-1 text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-interactive-hover"
                                    >
                                      <FolderOpen className="h-3.5 w-3.5" />
                                    </button>
                                  )}
                                  {isApp && target && (
                                    <button
                                      type="button"
                                      disabled={isPinned}
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onActivity();
                                        pinApp(target, item.title, {
                                          appId: item.metadata?.applicationId ?? item.id,
                                          iconUri: item.icon?.uri,
                                        });
                                      }}
                                      title={t('dynamic-island:apps.pin')}
                                      className={`rounded-lg p-1 transition ${
                                        isPinned
                                          ? 'text-fg-success'
                                          : 'text-fg-icon-muted hover:bg-glass-hover hover:text-fg-interactive-hover'
                                      }`}
                                    >
                                      {isPinned ? (
                                        <Check className="h-3.5 w-3.5" />
                                      ) : (
                                        <Plus className="h-3.5 w-3.5" />
                                      )}
                                    </button>
                                  )}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      );
                    });
                  })()
                )}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-center">
          {apps.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-4 text-center text-fg-muted">
              <AppWindow className="h-6 w-6 text-fg-icon-muted" />
              <p className="text-[11px]">{t('dynamic-island:apps.empty')}</p>
            </div>
          ) : (
            <div
              data-quick-apps-grid
              className="grid max-h-[156px] w-full min-w-0 grid-cols-5 gap-1.5 overflow-y-auto px-1.5 py-1 [scrollbar-width:none]"
            >
              {apps.map((app) => {
                const Icon = ICON_MAP[app.iconKey] ?? AppWindow;
                const justLaunched = launchedId === app.id;
                return (
                  <div key={app.id} data-quick-app-item className="group relative min-w-0">
                    <button
                      type="button"
                      onClick={() => handleLaunch(app)}
                      onPointerDown={(e) => e.stopPropagation()}
                      title={`${app.label} (${app.target})`}
                      className="flex w-full flex-col items-center gap-1.5 rounded-2xl px-1.5 py-2 transition-all duration-150 hover:bg-glass-subtle active:scale-95"
                      style={justLaunched ? { backgroundColor: activeTone.softBg } : undefined}
                    >
                      <span
                        className="flex h-10 w-10 items-center justify-center rounded-[12px] transition-transform duration-150 group-hover:-translate-y-0.5 group-hover:scale-105"
                        style={{
                          background: `linear-gradient(155deg, ${app.accent}2e, ${app.accent}0f)`,
                          color: justLaunched ? activeTone.hex : app.accent,
                        }}
                      >
                        {justLaunched ? (
                          <Check className="h-[18px] w-[18px]" />
                        ) : (
                          <AppIcon
                            name={app.label}
                            iconUri={app.iconUri}
                            size={24}
                            className="rounded-md"
                            fallback={<Icon className="h-[18px] w-[18px]" />}
                          />
                        )}
                      </span>
                      <span className="w-full truncate text-center text-[10px] font-medium tracking-tight text-fg-secondary transition group-hover:text-fg-primary">
                        {app.label}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onActivity();
                        unpinApp(app.id);
                      }}
                      onPointerDown={(e) => e.stopPropagation()}
                      aria-label={t('dynamic-island:apps.unpin')}
                      title={t('dynamic-island:apps.unpin')}
                      className="absolute right-1 top-1 hidden h-4 w-4 items-center justify-center rounded-full border border-glass-border bg-glass-active text-fg-icon backdrop-blur-sm transition hover:bg-rose-500 hover:text-white group-hover:flex"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {launchError && (
            <p className="mt-1 truncate text-center text-[10px] text-fg-danger">{launchError}</p>
          )}
        </div>
      )}

    </div>
  );
}
