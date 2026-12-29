import { Check } from 'lucide-react';
import cosmicFluidArtworkUrl from '../../assets/cosmic-fluid-artwork.jpg';
import starryNightArtworkUrl from '../../assets/starry-night-artwork.jpg';
import { useI18n } from '../../localization';
import type { IslandAppearanceMode, IslandThemeId } from '../../types/liquidGlass';
import { ISLAND_THEMES, ISLAND_THEME_IDS, normalizeIslandThemeId } from './islandThemes';

interface IslandThemePickerProps {
  value?: string | null;
  appearanceMode?: IslandAppearanceMode;
  onChange: (themeId: IslandThemeId) => void;
  onHoverTheme?: (themeId: IslandThemeId | null) => void;
}

/**
 * Whole-island theme gallery covering glass, frosted, and pure solid matte Notch styles.
 * Each card renders a miniature Notch/Island swatch matching the theme surface optics.
 */
export function IslandThemePicker({
  value,
  appearanceMode = 'adaptive',
  onChange,
  onHoverTheme,
}: IslandThemePickerProps) {
  const { t } = useI18n();
  const activeId = normalizeIslandThemeId(value);
  const isNotch = appearanceMode === 'notch';

  return (
    <div
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3"
      onMouseLeave={() => onHoverTheme?.(null)}
    >
      {ISLAND_THEME_IDS.map((themeId) => {
        const theme = ISLAND_THEMES[themeId];
        const active = activeId === themeId;
        const isLightText = theme.polarity !== 'light';

        const pillStyle =
          theme.surfaceStyle === 'matte' && theme.solidColor
            ? {
                backgroundColor: `rgba(${theme.solidColor[0]}, ${theme.solidColor[1]}, ${theme.solidColor[2]}, ${
                  theme.solidAlpha ?? 1
                })`,
                border:
                  themeId === 'obsidian-matte'
                    ? '1px solid rgba(255,255,255,0.12)'
                    : '1px solid rgba(255,255,255,0.14)',
                boxShadow: '0 10px 24px rgba(0, 0, 0, 0.52)',
              }
            : theme.surfaceStyle === 'frosted'
            ? {
                backgroundColor: 'rgba(14, 18, 28, 0.84)',
                backdropFilter: 'blur(14px) saturate(140%)',
                border: '1px solid rgba(255,255,255,0.18)',
                boxShadow: '0 10px 24px rgba(0, 0, 0, 0.42)',
              }
            : themeId === 'opaline-milk'
            ? {
                background:
                  'linear-gradient(155deg, rgba(255, 254, 250, 0.56) 0%, rgba(246, 244, 239, 0.42) 52%, rgba(232, 230, 224, 0.50) 100%)',
                backdropFilter: 'blur(16px) saturate(142%) brightness(1.06)',
                border: '1px solid rgba(255, 255, 255, 0.78)',
                boxShadow:
                  '0 10px 26px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.08), inset 0 1px 0.5px rgba(255, 255, 255, 0.94), inset 0 -1px 0.5px rgba(255, 255, 255, 0.44)',
              }
            : theme.polarity === 'light'
            ? {
                backgroundColor: 'rgba(248, 250, 252, 0.68)',
                backdropFilter: 'blur(16px) saturate(165%)',
                border: '1px solid rgba(255,255,255,0.72)',
                boxShadow: '0 8px 20px rgba(15, 23, 42, 0.16)',
              }
            : themeId === 'cosmic-fluid'
            ? {
                backgroundImage: `linear-gradient(180deg, rgba(11, 18, 34, 0.14) 0%, rgba(11, 18, 34, 0.34) 100%), url(${cosmicFluidArtworkUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: '50% 49%',
                border: '1px solid rgba(253, 198, 128, 0.56)',
                boxShadow:
                  '0 10px 26px rgba(7, 11, 24, 0.54), inset 0 1px 0 rgba(255, 244, 214, 0.52), inset 0 -1px 0 rgba(56, 189, 248, 0.32)',
              }
            : themeId === 'starry-night-3d'
            ? {
                backgroundImage: `linear-gradient(180deg, rgba(10, 20, 46, 0.12) 0%, rgba(10, 20, 46, 0.32) 100%), url(${starryNightArtworkUrl})`,
                backgroundSize: 'cover',
                backgroundPosition: '50% 30%',
                border: '1px solid rgba(246, 217, 128, 0.58)',
                boxShadow:
                  '0 10px 26px rgba(7, 14, 34, 0.56), inset 0 1px 0 rgba(254, 249, 195, 0.48), inset 0 -1px 0 rgba(125, 182, 244, 0.34)',
              }
            : themeId === 'aurora-prism'
            ? {
                background:
                  'linear-gradient(135deg, rgba(15,23,42,0.52), rgba(76,29,149,0.44))',
                backdropFilter: 'blur(16px) saturate(190%)',
                border: '1px solid rgba(196,181,253,0.45)',
                boxShadow: '0 10px 26px rgba(99, 102, 241, 0.32)',
              }
            : {
                backgroundColor: 'rgba(15, 23, 42, 0.42)',
                backdropFilter: 'blur(14px) saturate(155%)',
                border: '1px solid rgba(255,255,255,0.32)',
                boxShadow: '0 10px 24px rgba(0, 0, 0, 0.34)',
              };

        return (
          <button
            key={themeId}
            type="button"
            data-theme-id={themeId}
            onClick={() => onChange(themeId)}
            onMouseEnter={() => onHoverTheme?.(themeId)}
            onFocus={() => onHoverTheme?.(themeId)}
            onBlur={() => onHoverTheme?.(null)}
            className={`group overflow-hidden rounded-xl border text-left transition ${
              active
                ? 'border-white bg-[var(--surface-2)] ring-1 ring-white/40'
                : 'border-[var(--border-subtle)] bg-[var(--app-bg)] hover:border-[var(--border-default)]'
            }`}
          >
            {/* Visual Notch/Island Swatch */}
            <div
              className={`relative flex h-20 w-full items-start justify-center overflow-hidden ${
                isNotch ? 'pt-0' : 'pt-3'
              }`}
              style={{ background: theme.previewBackdrop }}
            >
              <div
                className={`flex h-9 w-36 items-center justify-between px-3 transition-transform duration-200 group-hover:scale-[1.03] ${
                  isNotch ? 'rounded-b-xl' : 'rounded-full'
                }`}
                style={pillStyle}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="h-4 w-4 rounded-[5px]"
                    style={{
                      background:
                        'linear-gradient(135deg, #F97316 0%, #EC4899 55%, #8B5CF6 100%)',
                    }}
                  />
                  <div className="space-y-1">
                    <div
                      className={`h-1.5 w-12 rounded-full ${
                        isLightText ? 'bg-white/90' : 'bg-slate-900/85'
                      }`}
                    />
                    <div
                      className={`h-1 w-8 rounded-full ${
                        isLightText ? 'bg-white/45' : 'bg-slate-900/45'
                      }`}
                    />
                  </div>
                </div>
                <div className="flex items-end gap-0.5">
                  {[7, 12, 9, 13].map((h, idx) => (
                    <span
                      key={idx}
                      className={`w-[2px] rounded-full ${
                        isLightText ? 'bg-white/80' : 'bg-slate-900/75'
                      }`}
                      style={{ height: `${h}px` }}
                    />
                  ))}
                </div>
              </div>

              {active && (
                <span className="absolute right-2 top-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-white text-[#090909] shadow">
                  <Check className="h-3 w-3 stroke-[2.5]" />
                </span>
              )}
            </div>

            <div className="p-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[var(--text-primary)]">
                  {t(`dynamic-island:themes.items.${themeId}.title`)}
                </p>
                <span className="rounded bg-[var(--surface-2)] px-1.5 py-0.5 text-[9.5px] font-medium text-[var(--text-secondary)]">
                  {t(`dynamic-island:themes.badges.${theme.surfaceStyle}`)}
                </span>
              </div>
              <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-[var(--text-secondary)]">
                {t(`dynamic-island:themes.items.${themeId}.description`)}
              </p>
            </div>
          </button>
        );
      })}
    </div>
  );
}
