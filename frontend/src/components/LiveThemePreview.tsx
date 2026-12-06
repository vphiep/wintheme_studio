import { Folder, Search, Settings, Shield, Terminal } from 'lucide-react';
import { useI18n } from '../localization';
import type { CurrentAppearanceSnapshot } from '../types/settings';

interface LiveThemePreviewProps {
  appearance: CurrentAppearanceSnapshot;
  compact?: boolean;
}

export function LiveThemePreview({ appearance, compact = false }: LiveThemePreviewProps) {
  const { t } = useI18n();
  const isDark = appearance.app_mode === 'dark';
  const glassOpacity = appearance.transparency_enabled ? (isDark ? '0.68' : '0.76') : '0.96';
  const surfaceBg = isDark
    ? `rgba(15, 22, 34, ${glassOpacity})`
    : `rgba(245, 248, 252, ${glassOpacity})`;
  const borderCol = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(15,23,42,0.12)';
  const textCol = isDark ? 'text-slate-100' : 'text-slate-900';
  const mutedCol = isDark ? 'text-slate-400' : 'text-slate-500';
  const corners =
    appearance.window_corners === 'square'
      ? 'rounded-none'
      : appearance.window_corners === 'small'
      ? 'rounded-md'
      : 'rounded-xl';

  return (
    <div
      className={`relative overflow-hidden rounded-xl border border-white/10 bg-obsidian-950 ${
        compact ? 'h-48' : 'h-72'
      }`}
    >
      {/* Subtle architectural dark-slate backdrop inspired by Win11 glassmorphism */}
      <div
        className="absolute inset-0"
        style={{
          background: isDark
            ? `radial-gradient(circle at 75% 25%, ${appearance.accent_color}22 0%, transparent 48%), radial-gradient(circle at 22% 72%, #1E293B 0%, #070A10 75%)`
            : `radial-gradient(circle at 75% 25%, ${appearance.accent_color}24 0%, transparent 50%), linear-gradient(135deg, #DDE7F2 0%, #CBD8E6 100%)`,
        }}
      />

      {/* Simulated File Explorer Window */}
      <div
        className={`absolute right-4 top-4 w-[58%] border shadow-2xl transition-all duration-300 ${corners} ${textCol}`}
        style={{
          background: surfaceBg,
          backdropFilter: appearance.transparency_enabled ? 'blur(18px)' : 'none',
          borderColor: appearance.colorize_titlebars ? appearance.accent_color : borderCol,
          height: compact ? '66%' : '70%',
        }}
      >
        <div
          className="flex items-center justify-between border-b px-3 py-1.5 text-[10px]"
          style={{
            borderColor: borderCol,
            backgroundColor: appearance.colorize_titlebars
              ? `${appearance.accent_color}28`
              : 'transparent',
          }}
        >
          <span className="font-medium">{t('settings:preview.explorerTitle')}</span>
          <div className="flex items-center gap-1.5 opacity-60">
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
            <span className="h-1.5 w-1.5 rounded-full bg-current" />
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2 p-3">
          {[
            t('settings:preview.documents'),
            t('settings:preview.pictures'),
            t('settings:preview.projects'),
          ].map((folder) => (
            <div
              key={folder}
              className="flex flex-col items-start gap-1 rounded-lg border p-2"
              style={{ borderColor: borderCol }}
            >
              <Folder className="h-3.5 w-3.5" style={{ color: appearance.accent_color }} />
              <span className="text-[10px] font-medium">{folder}</span>
              <span className={`text-[8px] ${mutedCol}`}>{t('settings:preview.quickAccess')}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Simulated Start Menu */}
      <div
        className={`absolute bottom-11 left-4 w-[35%] border p-2.5 shadow-2xl transition-all duration-300 ${corners} ${textCol}`}
        style={{
          background: surfaceBg,
          backdropFilter: appearance.transparency_enabled ? 'blur(18px)' : 'none',
          borderColor: borderCol,
        }}
      >
        <div
          className="mb-2 flex items-center gap-1.5 rounded-md border px-2 py-1 text-[9px]"
          style={{ borderColor: borderCol }}
        >
          <Search className={`h-2.5 w-2.5 ${mutedCol}`} />
          <span className={mutedCol}>{t('settings:preview.searchApps')}</span>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {[Terminal, Folder, Settings, Shield].map((Icon, idx) => (
            <div
              key={idx}
              className="flex aspect-square items-center justify-center rounded-md border"
              style={{
                borderColor: borderCol,
                backgroundColor: idx === 0 ? `${appearance.accent_color}22` : 'transparent',
              }}
            >
              <Icon
                className="h-3 w-3"
                style={{ color: idx === 0 ? appearance.accent_color : undefined }}
              />
            </div>
          ))}
        </div>
        {appearance.start_menu.show_recommendations && !compact && (
          <div className={`mt-2 border-t pt-1.5 text-[8px] ${mutedCol}`} style={{ borderColor: borderCol }}>
            {t('settings:preview.recommended')}
          </div>
        )}
      </div>

      {/* Simulated Taskbar */}
      <div
        className={`absolute inset-x-0 bottom-0 flex h-9 items-center border-t px-3 transition-all duration-300 ${textCol}`}
        style={{
          background: appearance.colorize_taskbar ? `${appearance.accent_color}30` : surfaceBg,
          backdropFilter: appearance.transparency_enabled ? 'blur(16px)' : 'none',
          borderColor: borderCol,
          justifyContent: appearance.taskbar.alignment === 'center' ? 'center' : 'flex-start',
        }}
      >
        <div className="flex items-center gap-2">
          <span
            className="h-4 w-4 rounded-sm"
            style={{ backgroundColor: appearance.accent_color }}
          />
          {appearance.taskbar.search_mode !== 'hidden' && (
            <div
              className="flex h-4 items-center rounded-full border px-2 text-[8px]"
              style={{ borderColor: borderCol }}
            >
              <Search className="h-2.5 w-2.5 opacity-70" />
              {appearance.taskbar.search_mode === 'search_box' && (
                <span className="ml-1 opacity-60">{t('settings:preview.search')}</span>
              )}
            </div>
          )}
          <span className="h-3.5 w-3.5 rounded-sm bg-current opacity-20" />
          <span className="h-3.5 w-3.5 rounded-sm bg-current opacity-20" />
          <span className="h-3.5 w-3.5 rounded-sm bg-current opacity-20" />
        </div>
        <div className={`absolute right-3 text-[9px] font-mono ${mutedCol}`}>22:05</div>
      </div>
    </div>
  );
}
