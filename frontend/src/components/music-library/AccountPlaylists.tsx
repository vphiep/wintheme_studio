import { useMemo, useState } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { useI18n } from '../../localization';
import { useMusicLibraryStore } from '../../stores/useMusicLibraryStore';
import { StudioButton, StudioSection } from '../studio/StudioPrimitives';
import { Artwork, useCountLabel } from './shared';

/** Show a filter box once scanning the list by eye gets slow. */
const FILTER_FROM = 9;

/**
 * The signed-in user's own Spotify playlists: one click previews a playlist in the import panel,
 * no link needed. Hidden until Spotify is connected.
 */
export function AccountPlaylists() {
  const { t } = useI18n();
  const countLabel = useCountLabel();
  const account = useMusicLibraryStore((s) => s.account);
  const busy = useMusicLibraryStore((s) => s.flow.status === 'loading' || s.flow.status === 'saving');
  const load = useMusicLibraryStore((s) => s.loadAccountPlaylists);
  const importLink = useMusicLibraryStore((s) => s.importLink);
  const [filter, setFilter] = useState('');

  const visible = useMemo(() => {
    const q = filter.trim().toLocaleLowerCase();
    return q ? account.items.filter((p) => p.title.toLocaleLowerCase().includes(q)) : account.items;
  }, [account.items, filter]);

  if (account.status === 'idle') return null;

  const pick = (url: string) => {
    void importLink(url);
    document.getElementById('music-import')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <StudioSection
      title={t('library:account.title')}
      description={t('library:account.description')}
      right={
        <StudioButton
          size="sm"
          variant="ghost"
          disabled={account.status === 'loading'}
          onClick={() => void load()}
        >
          <RotateCcw className="h-3 w-3" />
          {t('library:account.refresh')}
        </StudioButton>
      }
    >
      {account.status === 'error' ? (
        <p className="text-[11px] text-amber-200/90">{account.error}</p>
      ) : account.status === 'loading' && account.items.length === 0 ? (
        <div className="flex justify-center py-4 text-[var(--text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin" />
        </div>
      ) : account.items.length === 0 ? (
        <p className="text-[11px] text-[var(--text-secondary)]">{t('library:account.empty')}</p>
      ) : (
        <div className="space-y-2.5">
          {account.items.length >= FILTER_FROM && (
            <input
              type="search"
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t('library:account.filter')}
              aria-label={t('library:account.filter')}
              className="h-8 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-2)] px-2.5 text-xs text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--border-strong)]"
            />
          )}
          <div className="grid max-h-80 grid-cols-1 gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((p) => (
              <button
                key={p.id}
                type="button"
                disabled={busy}
                onClick={() => pick(p.source_url)}
                title={p.title}
                className="flex items-center gap-2.5 rounded-lg p-1.5 text-left transition-colors hover:bg-[var(--surface-2)] disabled:opacity-50"
              >
                <Artwork url={p.artwork_url} size="sm" rounded="rounded-md" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-[var(--text-primary)]">
                    {p.title || t('library:account.untitled')}
                  </span>
                  <span className="block truncate text-[11px] text-[var(--text-secondary)]">
                    {[p.owner, typeof p.total_tracks === 'number' ? countLabel('library:library.tracks', p.total_tracks) : null]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
              </button>
            ))}
          </div>
          {visible.length === 0 && (
            <p className="text-[11px] text-[var(--text-secondary)]">{t('library:account.noMatch')}</p>
          )}
        </div>
      )}
    </StudioSection>
  );
}
