import type {
  SearchQueryResponse,
  SearchResult,
  SearchResultType,
} from '../../../types/liquidGlass';

export type SearchFilterCategory = 'all' | SearchResultType;

export interface SearchResultGroup {
  type: SearchResultType;
  items: SearchResult[];
}

const GROUP_ORDER: SearchResultType[] = ['application', 'setting', 'folder', 'file'];

/** Groups search results cleanly by category while preserving relevance order within each group. */
export function groupSearchResults(results: readonly SearchResult[]): {
  groups: SearchResultGroup[];
  flatOrdered: SearchResult[];
} {
  const buckets = new Map<SearchResultType, SearchResult[]>();
  for (const t of GROUP_ORDER) {
    buckets.set(t, []);
  }
  for (const item of results) {
    const bucket = buckets.get(item.type);
    if (bucket) {
      bucket.push(item);
    }
  }
  const groups: SearchResultGroup[] = [];
  const flatOrdered: SearchResult[] = [];
  for (const t of GROUP_ORDER) {
    const items = buckets.get(t) ?? [];
    if (items.length > 0) {
      groups.push({ type: t, items });
      flatOrdered.push(...items);
    }
  }
  return { groups, flatOrdered };
}

/** Rejects cancelled or out-of-order IPC responses so typing fast never flickers stale results. */
export function isFreshSearchResponse(
  response: Pick<SearchQueryResponse, 'requestId' | 'cancelled'>,
  latestRequestId: number,
): boolean {
  return !response.cancelled && response.requestId === latestRequestId;
}

/** Computes next keyboard selection index with clean wrap-around across ArrowUp / ArrowDown. */
export function moveSelectionIndex(
  currentIndex: number,
  total: number,
  direction: 'up' | 'down',
): number {
  if (total <= 0) return -1;
  if (currentIndex < 0 || currentIndex >= total) {
    return direction === 'down' ? 0 : total - 1;
  }
  return direction === 'down'
    ? (currentIndex + 1) % total
    : (currentIndex - 1 + total) % total;
}

/** Picks the primary action ID for Enter / row activation cleanly. */
export function resolvePrimarySearchActionId(item: SearchResult): string {
  const primary = item.actions.find((a) => a.primary) ?? item.actions[0];
  return primary?.id ?? (item.type === 'setting' ? 'open_setting' : 'open');
}
