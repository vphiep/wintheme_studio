import { useMemo, useState } from 'react';
import { Check, Eye, Search } from 'lucide-react';
import { GlassCard } from '../components/GlassCard';
import { StatusBadge } from '../components/StatusBadge';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import type { ThemeCategory } from '../types/theme';

const CATEGORIES: Array<'All' | ThemeCategory> = [
  'All',
  'Cyberpunk',
  'Glassmorphism',
  'Minimalist',
  'Productivity',
  'Custom',
];

export function ThemesPage() {
  const { t } = useI18n();
  const themes = useAppStore((s) => s.themes);
  const previewTheme = useAppStore((s) => s.previewTheme);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<'All' | ThemeCategory>('All');

  const filtered = useMemo(() => {
    return themes.filter((th) => {
      const matchesCat = category === 'All' || th.manifest.category === category;
      const q = query.trim().toLowerCase();
      const matchesQuery =
        !q ||
        th.manifest.name.toLowerCase().includes(q) ||
        th.manifest.description.toLowerCase().includes(q) ||
        th.manifest.tags.some((tag) => tag.toLowerCase().includes(q));
      return matchesCat && matchesQuery;
    });
  }, [themes, query, category]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            {t('settings:themes.title')}
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('settings:themes.subtitle')}
          </p>
        </div>

        <div className="relative w-64">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('settings:themes.searchPlaceholder')}
            className="w-full rounded-lg border border-white/10 bg-obsidian-900 py-2 pl-8 pr-3 text-xs text-slate-100 placeholder:text-slate-500 focus:border-cyanaccent-500/50 focus:outline-none"
          />
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        {CATEGORIES.map((cat) => (
          <button
            key={cat}
            onClick={() => setCategory(cat)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
              category === cat
                ? 'border-cyanaccent-500/40 bg-cyanaccent-500/15 text-cyanaccent-400'
                : 'border-white/10 bg-white/5 text-slate-400 hover:text-slate-200'
            }`}
          >
            {t(`settings:themes.categories.${cat}`)}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {filtered.map((theme) => {
          const m = theme.manifest;
          return (
            <GlassCard key={theme.id} className="flex flex-col justify-between p-5">
              <div>
                <div
                  className="mb-4 flex h-32 items-end justify-between rounded-xl border border-white/10 p-3"
                  style={{
                    background:
                      m.appearance.mode === 'dark'
                        ? `radial-gradient(circle at 80% 20%, ${m.appearance.accent_color}33, transparent 55%), #090E17`
                        : `radial-gradient(circle at 80% 20%, ${m.appearance.accent_color}2A, transparent 55%), #DCE7F3`,
                  }}
                >
                  <div className="flex items-center gap-2 rounded-md border border-white/15 bg-black/45 px-2.5 py-1 backdrop-blur-md">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: m.appearance.accent_color }}
                    />
                    <span className="font-mono text-[10px] text-slate-200">
                      {m.appearance.accent_color}
                    </span>
                  </div>
                  {theme.is_active && (
                    <StatusBadge tone="active" label={t('common:actions.active')} />
                  )}
                </div>

                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-white">{m.name}</h3>
                    <p className="text-[11px] text-slate-400">
                      {m.author} · v{m.version}
                    </p>
                  </div>
                  <StatusBadge tone="native" label={m.category} />
                </div>

                <p className="mt-2.5 line-clamp-2 text-xs leading-relaxed text-slate-400">
                  {m.description}
                </p>

                <div className="mt-3 flex flex-wrap gap-1.5">
                  {m.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded border border-white/10 bg-white/5 px-2 py-0.5 text-[10px] text-slate-400"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              </div>

              <div className="mt-5 flex items-center justify-between border-t border-white/10 pt-3.5">
                <span className="text-[11px] text-slate-500">
                  {m.compatibility.recommended_third_party.length > 0
                    ? m.compatibility.recommended_third_party.join(', ')
                    : 'Windows 11'}
                </span>

                <button
                  onClick={() => void previewTheme(theme.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-cyanaccent-500/15 px-3 py-1.5 text-xs font-medium text-cyanaccent-400 transition hover:bg-cyanaccent-500 hover:text-slate-950"
                >
                  {theme.is_active ? <Check className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                  {t('settings:themes.previewApply')}
                </button>
              </div>
            </GlassCard>
          );
        })}
      </div>
    </div>
  );
}
