import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AppWindow,
  ArrowLeft,
  Calculator,
  Check,
  Code2,
  FileText,
  Folder,
  Gamepad2,
  Globe,
  MessageSquare,
  Music2,
  Plus,
  RotateCcw,
  Search,
  Settings,
  Terminal,
  X,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import type { InstalledAppShortcut } from '../../../types/liquidGlass';
import { NotchIconNavBar, type NotchHubPage } from './NotchIconNavBar';
import {
  cleanAppLabelFromPath,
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
  accentHex,
  activePage,
  onSelectPage,
  onOpenQuickSettings,
  onCollapse,
  onActivity,
}: NotchAppsViewProps) {
  const { t } = useI18n();
  const { apps, pinApp, unpinApp, resetApps } = usePinnedApps();
  const [adding, setAdding] = useState(false);
  const [query, setQuery] = useState('');
  const [installed, setInstalled] = useState<InstalledAppShortcut[]>([]);
  const [loadingInstalled, setLoadingInstalled] = useState(false);
  const [launchedId, setLaunchedId] = useState<string | null>(null);
  const [launchError, setLaunchError] = useState<string | null>(null);

  useEffect(() => {
    if (!adding || installed.length > 0) return;
    let cancelled = false;
    setLoadingInstalled(true);
    void tauriClient
      .discoverInstalledApps()
      .then((list) => {
        if (!cancelled) setInstalled(list);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingInstalled(false);
      });
    return () => {
      cancelled = true;
    };
  }, [adding, installed.length]);

  const pinnedTargets = useMemo(
    () => new Set(apps.map((a) => a.target.toLowerCase())),
    [apps]
  );

  const filteredInstalled = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return installed.slice(0, 36);
    return installed
      .filter((i) => i.name.toLowerCase().includes(q) || i.target.toLowerCase().includes(q))
      .slice(0, 36);
  }, [installed, query]);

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

  return (
    <div
      className="flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 pb-1.5">
        <div className="flex items-center gap-2">
          {adding && (
            <button
              type="button"
              onClick={() => {
                onActivity();
                setAdding(false);
                setQuery('');
              }}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/10 transition hover:bg-white/20"
              aria-label={t('dynamic-island:apps.back')}
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
          )}
          <span className="text-[13px] font-bold tracking-tight">
            {adding ? t('dynamic-island:apps.addApp') : t('dynamic-island:apps.title')}
          </span>
          {!adding && (
            <span className="rounded-full bg-white/10 px-1.5 py-0.5 font-tabular text-[10px] opacity-70">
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
              className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-white/8 opacity-70 transition hover:bg-white/18 hover:opacity-100"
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
            className="inline-flex items-center gap-1 rounded-full bg-white/15 px-2.5 py-1 text-[10.5px] font-semibold transition hover:bg-white/25"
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
        <div className="flex min-h-0 flex-1 flex-col gap-2">
          <div className="flex items-center gap-2 rounded-xl border border-white/15 bg-white/8 px-2.5 py-1.5 text-[11px]">
            <Search className="h-3.5 w-3.5 shrink-0 opacity-60" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                onActivity();
                setQuery(e.target.value);
              }}
              placeholder={t('dynamic-island:apps.searchPlaceholder')}
              className="w-full bg-transparent text-xs outline-none placeholder:text-white/40"
              autoFocus
            />
          </div>

          {looksLikeCustomTarget && !pinnedTargets.has(trimmedQuery.toLowerCase()) && (
            <button
              type="button"
              onClick={() => {
                onActivity();
                pinApp(trimmedQuery, cleanAppLabelFromPath(trimmedQuery));
                setQuery('');
              }}
              className="flex items-center justify-between rounded-xl border border-sky-400/40 bg-sky-400/15 px-3 py-1.5 text-left text-[11px] font-medium transition hover:bg-sky-400/25"
            >
              <span className="truncate">
                {t('dynamic-island:apps.addCustom', { target: cleanAppLabelFromPath(trimmedQuery) })}
              </span>
              <Plus className="h-3.5 w-3.5 shrink-0" />
            </button>
          )}

          <div className="grid min-h-0 flex-1 grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
            {loadingInstalled ? (
              <p className="col-span-2 py-4 text-center text-[11px] opacity-60">
                {t('dynamic-island:weather.loading')}
              </p>
            ) : filteredInstalled.length === 0 ? (
              <p className="col-span-2 py-4 text-center text-[11px] opacity-60">
                {t('dynamic-island:apps.noMatches')}
              </p>
            ) : (
              filteredInstalled.map((item) => {
                const isPinned = pinnedTargets.has(item.target.toLowerCase());
                return (
                  <button
                    key={item.target}
                    type="button"
                    disabled={isPinned}
                    onClick={() => {
                      onActivity();
                      pinApp(item.target, item.name);
                    }}
                    title={item.target}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 text-left text-[11px] transition ${
                      isPinned
                        ? 'border-emerald-400/30 bg-emerald-400/10 opacity-75'
                        : 'border-white/10 bg-white/8 hover:bg-white/16'
                    }`}
                  >
                    <span className="truncate font-medium">{item.name}</span>
                    {isPinned ? (
                      <Check className="h-3.5 w-3.5 shrink-0 text-emerald-400" />
                    ) : (
                      <Plus className="h-3.5 w-3.5 shrink-0 opacity-70" />
                    )}
                  </button>
                );
              })
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col justify-center">
          {apps.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-4 text-center opacity-75">
              <AppWindow className="h-6 w-6" />
              <p className="text-[11px]">{t('dynamic-island:apps.empty')}</p>
            </div>
          ) : (
            <div className="grid max-h-[144px] grid-cols-5 gap-2 overflow-y-auto py-0.5 pr-0.5">
              {apps.map((app) => {
                const Icon = ICON_MAP[app.iconKey] ?? AppWindow;
                const justLaunched = launchedId === app.id;
                return (
                  <div key={app.id} className="group relative">
                    <button
                      type="button"
                      onClick={() => handleLaunch(app)}
                      onPointerDown={(e) => e.stopPropagation()}
                      title={`${app.label} (${app.target})`}
                      className="flex w-full flex-col items-center gap-1 rounded-2xl border border-white/10 bg-white/[0.06] px-1.5 py-2 transition hover:border-white/25 hover:bg-white/[0.14] active:scale-95"
                    >
                      <span
                        className="flex h-8 w-8 items-center justify-center rounded-xl shadow-sm ring-1 ring-white/20 transition group-hover:scale-105"
                        style={{
                          background: `linear-gradient(145deg, ${app.accent}44, ${app.accent}18)`,
                          color: justLaunched ? '#4ADE80' : app.accent,
                        }}
                      >
                        {justLaunched ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                      </span>
                      <span className="w-full truncate text-center text-[10px] font-medium opacity-90">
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
                      className="absolute -right-1 -top-1 hidden h-4 w-4 items-center justify-center rounded-full bg-slate-900/90 text-white/80 ring-1 ring-white/25 transition hover:bg-rose-500 hover:text-white group-hover:flex"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
          {launchError && (
            <p className="mt-1 truncate text-center text-[10px] text-rose-300">{launchError}</p>
          )}
        </div>
      )}

      {/* Unified Bottom Floating Pill Dock */}
      <NotchIconNavBar
        variant="dock"
        activePage={activePage}
        onSelectPage={onSelectPage}
        onOpenQuickSettings={onOpenQuickSettings}
        onCollapse={onCollapse}
        onActivity={onActivity}
        accentHex={accentHex}
      />
    </div>
  );
}
