import type { ApplicationInfo } from '../../../types/liquidGlass';

/** Minimal pinned app representation used for pure icon/filter helpers. */
export interface PinnedAppIdentityLike {
  id: string;
  label: string;
  target: string;
  iconKey: string;
  accent: string;
  appId?: string;
  iconUri?: string;
}

const ALLOWED_ICON_PREFIXES = [
  'http://appicon.localhost/',
  'appicon://localhost/',
  'data:image/png;base64,',
];

/** Validates that an application icon URI comes only from our isolated icon protocol or embedded PNG fallback. */
export function sanitizeAppIconUri(uri: string | undefined | null): string | undefined {
  if (!uri) return undefined;
  const trimmed = uri.trim();
  if (!trimmed) return undefined;
  if (ALLOWED_ICON_PREFIXES.some((prefix) => trimmed.startsWith(prefix))) {
    return trimmed;
  }
  return undefined;
}

/** View model describing whether the real extracted image, loading shimmer, or fallback icon renders. */
export interface AppIconViewModel {
  safeUri: string | undefined;
  showImage: boolean;
  isLoaded: boolean;
  showFallback: boolean;
}

export function resolveAppIconViewModel(
  iconUri: string | undefined | null,
  loadedUri: string | null,
  failedUri: string | null,
): AppIconViewModel {
  const safeUri = sanitizeAppIconUri(iconUri);
  const failed = Boolean(safeUri && failedUri === safeUri);
  const showImage = Boolean(safeUri && !failed);
  const isLoaded = Boolean(safeUri && !failed && loadedUri === safeUri);
  return {
    safeUri,
    showImage,
    isLoaded,
    showFallback: !isLoaded,
  };
}

function matchRank(
  item: Pick<ApplicationInfo, 'name' | 'target' | 'executablePath' | 'publisher'>,
  q: string,
): number {
  const nameLower = item.name.toLowerCase();
  if (nameLower === q) return 0;
  if (nameLower.startsWith(q)) return 1;
  // Whole-word prefix match inside app name (e.g. "Microsoft Word" for query "word")
  if (
    nameLower
      .split(/[\s\-_.:/\\]+/)
      .some((word) => word.startsWith(q))
  ) {
    return 2;
  }
  if (nameLower.includes(q)) return 3;
  if (item.executablePath && item.executablePath.toLowerCase().includes(q)) return 4;
  if (item.target.toLowerCase().includes(q)) return 5;
  if (item.publisher && item.publisher.toLowerCase().includes(q)) return 6;
  return -1;
}

/** Filters and ranks discovered apps purely in memory so keystrokes never trigger backend discovery or icon extraction. */
export function filterInstalledApps<
  T extends Pick<ApplicationInfo, 'name' | 'target' | 'executablePath' | 'publisher'>,
>(installed: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...installed];
  const scored: Array<{ item: T; rank: number; index: number }> = [];
  for (let i = 0; i < installed.length; i++) {
    const item = installed[i];
    const rank = matchRank(item, q);
    if (rank >= 0) {
      scored.push({ item, rank, index: i });
    }
  }
  scored.sort((a, b) => {
    if (a.rank !== b.rank) return a.rank - b.rank;
    return a.index - b.index;
  });
  return scored.map((entry) => entry.item);
}

/** Collects unique launch targets from pinned apps that do not yet have a valid native icon URI. */
export function collectTargetsMissingIcons(apps: readonly PinnedAppIdentityLike[]): string[] {
  const seen = new Set<string>();
  const missing: string[] = [];
  for (const app of apps) {
    if (sanitizeAppIconUri(app.iconUri)) continue;
    const key = app.target.trim();
    if (!key) continue;
    const lower = key.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    missing.push(key);
  }
  return missing;
}

/** Merges resolved backend `ApplicationInfo` metadata onto pinned apps without mutating unchanged items. */
export function mergeResolvedIconsIntoPinned<T extends PinnedAppIdentityLike>(
  apps: readonly T[],
  resolved: readonly ApplicationInfo[],
): { items: T[]; changed: boolean } {
  if (resolved.length === 0) {
    return { items: [...apps], changed: false };
  }

  const byKey = new Map<string, ApplicationInfo>();
  for (const item of resolved) {
    byKey.set(item.target.toLowerCase(), item);
    if (item.shortcutPath) {
      byKey.set(item.shortcutPath.toLowerCase(), item);
    }
    if (item.executablePath) {
      byKey.set(item.executablePath.toLowerCase(), item);
    }
  }

  let changed = false;
  const next = apps.map((app) => {
    const matched = byKey.get(app.target.toLowerCase());
    if (!matched) return app;
    const validUri = sanitizeAppIconUri(matched.icon?.uri);
    const nextAppId = matched.id || app.appId;
    if (validUri === app.iconUri && nextAppId === app.appId) {
      return app;
    }
    if (!validUri && !matched.id) {
      return app;
    }
    changed = true;
    return {
      ...app,
      appId: nextAppId,
      iconUri: validUri ?? app.iconUri,
    };
  });

  return { items: next, changed };
}
