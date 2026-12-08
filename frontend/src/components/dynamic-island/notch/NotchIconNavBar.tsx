import {
  AppWindow,
  Bell,
  CalendarDays,
  CheckCircle2,
  ChevronUp,
  ClipboardList,
  Clock,
  Cpu,
  Headphones,
  Inbox,
  LayoutGrid,
  Music2,
  Palette,
  Sliders,
  Sparkles,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import type { NotchHubPage } from './NotchChrome';

export type { NotchHubPage };

interface NotchIconNavBarProps {
  activePage: NotchHubPage | 'notification';
  variant?: 'top' | 'dock';
  onSelectPage: (page: NotchHubPage) => void;
  onTriggerNotification?: () => void;
  onOpenQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity?: () => void;
  accentHex?: string;
}

const NAV_ITEMS: Array<{
  id: NotchHubPage;
  icon: typeof Music2;
  labelKey: string;
}> = [
  { id: 'media', icon: Music2, labelKey: 'dynamic-island:expanded.hubTabs.media' },
  { id: 'apps', icon: AppWindow, labelKey: 'dynamic-island:expanded.hubTabs.apps' },
  { id: 'widgets', icon: LayoutGrid, labelKey: 'dynamic-island:notchHub.widgetsTitle' },
  { id: 'utilities', icon: Clock, labelKey: 'dynamic-island:utilities.title' },
  { id: 'todolist', icon: CheckCircle2, labelKey: 'dynamic-island:utilities.todo' },
  { id: 'clipboard', icon: ClipboardList, labelKey: 'dynamic-island:utilities.clipboard' },
  { id: 'audio_studio', icon: Headphones, labelKey: 'dynamic-island:utilities.audioCheck' },
  { id: 'shelf', icon: Inbox, labelKey: 'dynamic-island:expanded.hubTabs.shelf' },
  { id: 'calendar', icon: CalendarDays, labelKey: 'dynamic-island:expanded.hubTabs.calendar' },
  { id: 'lighting', icon: Sparkles, labelKey: 'dynamic-island:expanded.hubTabs.lighting' },
  { id: 'quick', icon: Sliders, labelKey: 'dynamic-island:expanded.hubTabs.quick' },
  { id: 'system', icon: Cpu, labelKey: 'dynamic-island:expanded.hubTabs.system' },
];

/**
 * Shared unified Notch / Expanded Island bottom icon dock navigation.
 */
export function NotchIconNavBar({
  activePage,
  variant = 'dock',
  onSelectPage,
  onTriggerNotification,
  onOpenQuickSettings,
  onCollapse,
  onActivity,
  accentHex = '#38BDF8',
}: NotchIconNavBarProps) {
  const { t } = useI18n();

  if (variant === 'dock') {
    return (
      <div className="relative z-20 flex items-center justify-center pt-1">
        <div className="inline-flex items-center gap-0.5 rounded-full border border-white/15 bg-white/[0.08] px-1.5 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.35)] backdrop-blur-md">
          {NAV_ITEMS.map(({ id, icon: Icon, labelKey }) => {
            const active = activePage === id;
            return (
              <button
                key={id}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity?.();
                  onSelectPage(id);
                }}
                onPointerDown={(e) => e.stopPropagation()}
                title={t(labelKey)}
                aria-label={t(labelKey)}
                className={`flex h-[22px] w-[22px] items-center justify-center rounded-full transition ${
                  active
                    ? 'bg-white/22 text-white shadow-sm ring-1 ring-white/25'
                    : 'text-white/55 hover:bg-white/12 hover:text-white'
                }`}
                style={active ? { color: accentHex === '#FFFFFF' ? '#FFFFFF' : undefined } : undefined}
              >
                <Icon className="h-3 w-3" />
              </button>
            );
          })}

          {(onOpenQuickSettings || onCollapse) && (
            <span className="mx-0.5 h-3.5 w-px bg-white/15" aria-hidden />
          )}

          {onOpenQuickSettings && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity?.();
                onOpenQuickSettings();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('lighting:quickSettings.tooltip')}
              aria-label={t('lighting:quickSettings.tooltip')}
              className="flex h-[22px] w-[22px] items-center justify-center rounded-full text-white/60 transition hover:bg-white/14 hover:text-white"
            >
              <Palette className="h-3 w-3" />
            </button>
          )}

          {onCollapse && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCollapse();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t('media:controls.collapse')}
              aria-label={t('media:controls.collapse')}
              className="flex h-[22px] w-[22px] items-center justify-center rounded-full text-white/55 transition hover:bg-white/14 hover:text-white"
            >
              <ChevronUp className="h-3 w-3" />
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="relative z-20 flex items-center justify-between gap-2 pb-1">
      <div className="w-6 shrink-0" aria-hidden />

      <div className="flex items-center gap-1 rounded-full px-1 py-0.5">
        {NAV_ITEMS.map(({ id, icon: Icon, labelKey }) => {
          const active = activePage === id;
          return (
            <button
              key={id}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity?.();
                onSelectPage(id);
              }}
              onPointerDown={(e) => e.stopPropagation()}
              title={t(labelKey)}
              aria-label={t(labelKey)}
              className={`relative flex h-6 w-6 items-center justify-center rounded-md transition ${
                active ? 'opacity-100' : 'opacity-50 hover:bg-white/10 hover:opacity-85'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
              {active && (
                <span
                  aria-hidden
                  className="absolute -bottom-0.5 h-1 w-1 rounded-full"
                  style={{
                    backgroundColor: accentHex,
                    boxShadow: `0 0 6px ${accentHex}`,
                  }}
                />
              )}
            </button>
          );
        })}

        {onTriggerNotification && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity?.();
              onTriggerNotification();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('dynamic-island:modes.notification')}
            aria-label={t('dynamic-island:modes.notification')}
            className="flex h-6 w-6 items-center justify-center rounded-md opacity-50 transition hover:bg-white/10 hover:opacity-85"
          >
            <Bell className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <div className="flex items-center gap-1">
        {onOpenQuickSettings && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity?.();
              onOpenQuickSettings();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('lighting:quickSettings.tooltip')}
            aria-label={t('lighting:quickSettings.tooltip')}
            className="flex h-6 w-6 items-center justify-center rounded-full border border-white/15 bg-white/8 opacity-75 transition hover:bg-white/18 hover:opacity-100"
          >
            <Palette className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}
