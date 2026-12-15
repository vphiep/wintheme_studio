import { useEffect, useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  EyeOff,
  Play,
  ShieldAlert,
  Square,
  Trash2,
  X,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import { useNotificationCenterStore } from '../../../stores/useNotificationCenterStore';
import { AppIcon } from './AppIcon';
import {
  describeListenerStatus,
  filterVisibleCenterNotifications,
  groupNotificationsByApp,
} from './notificationCenterHelpers';

import type { IslandNotification } from '../../../types/liquidGlass';
import { getQuickActiveTone } from './quickColor';

interface NotificationCenterViewProps {
  variant?: 'island' | 'studio';
  activeColor?: string;
  onActivity?: () => void;
  queuedNotifications?: IslandNotification[];
  onDismissQueued?: (id: string) => void;
}

function formatNotifTimestamp(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/**
 * Unified Notification Center consuming the single authoritative `useNotificationCenterStore`.
 * Presentation state inside Dynamic Island remains strictly owned by `IslandController`.
 */
export function NotificationCenterView({
  variant = 'island',
  activeColor,
  onActivity,
  queuedNotifications = [],
  onDismissQueued,
}: NotificationCenterViewProps) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const {
    notifications,
    unreadCount,
    listener,
    loading,
    error,
    initialize,
    requestAccess,
    startListener,
    stopListener,
    markRead,
    markAllRead,
    dismiss,
    clearGroup,
    clearAll,
    openApp,
    updatePreferences,
  } = useNotificationCenterStore();

  const [unreadOnly, setUnreadOnly] = useState(false);
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(() => new Set());
  const [selectedIdx, setSelectedIdx] = useState(0);

  useEffect(() => {
    void initialize();
  }, [initialize]);

  const filtered = useMemo(
    () => filterVisibleCenterNotifications(notifications, unreadOnly),
    [notifications, unreadOnly],
  );

  const groups = useMemo(() => groupNotificationsByApp(filtered), [filtered]);
  const statusInfo = describeListenerStatus(listener);
  const isCompact = variant === 'island';

  const flatRows = useMemo(() => {
    const rows: string[] = [];
    for (const g of groups) {
      if (!collapsedGroups.has(g.groupKey)) {
        for (const item of g.items) {
          rows.push(item.id);
        }
      }
    }
    return rows;
  }, [groups, collapsedGroups]);

  const toggleGroup = (groupKey: string) => {
    onActivity?.();
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  };

  const toneClasses =
    statusInfo.tone === 'emerald'
      ? 'border-emerald-400/35 bg-emerald-500/15 text-emerald-200'
      : statusInfo.tone === 'amber'
        ? 'border-amber-400/35 bg-amber-500/15 text-amber-200'
        : statusInfo.tone === 'rose'
          ? 'border-rose-400/35 bg-rose-500/15 text-rose-200'
          : 'border-white/15 bg-white/10 text-white/75';

  return (
    <div
      className={`flex h-full min-h-0 min-w-0 flex-col gap-2 ${
        isCompact ? 'px-3 pb-2.5 pt-3 text-[11px]' : 'text-xs'
      }`}
      onClick={(e) => {
        if (isCompact) e.stopPropagation();
        onActivity?.();
      }}
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' && flatRows.length > 0) {
          e.preventDefault();
          setSelectedIdx((i) => (i + 1) % flatRows.length);
        } else if (e.key === 'ArrowUp' && flatRows.length > 0) {
          e.preventDefault();
          setSelectedIdx((i) => (i - 1 + flatRows.length) % flatRows.length);
        } else if (e.key === 'Escape' && unreadOnly) {
          e.stopPropagation();
          setUnreadOnly(false);
        }
      }}
      tabIndex={0}
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Bell className="h-3.5 w-3.5" style={{ color: activeTone.hex }} />
          <span className="text-[13px] font-bold tracking-tight">
            {t('dynamic-island:notificationCenter.title')}
          </span>
          {unreadCount > 0 && (
            <span
              className="rounded-full px-1.5 py-0.5 font-tabular text-[10px] font-semibold"
              style={{ backgroundColor: activeTone.softBg, color: activeTone.hex }}
            >
              {unreadCount}
            </span>
          )}
          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${toneClasses}`}>
            {t(`dynamic-island:notificationCenter.status.${statusInfo.badgeKey}`)}
          </span>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              onActivity?.();
              setUnreadOnly((v) => !v);
            }}
            className={`rounded-lg px-2 py-1 text-[10px] font-medium transition ${
              unreadOnly ? 'bg-white/22 text-white' : 'bg-white/8 text-white/70 hover:bg-white/15'
            }`}
          >
            {t('dynamic-island:notificationCenter.unreadOnly')}
          </button>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => {
                onActivity?.();
                void markAllRead();
              }}
              title={t('dynamic-island:notificationCenter.markAllRead')}
              className="rounded-lg bg-white/8 p-1.5 text-white/75 transition hover:bg-white/15 hover:text-white"
            >
              <CheckCheck className="h-3.5 w-3.5" />
            </button>
          )}
          {notifications.length > 0 && (
            <button
              type="button"
              onClick={() => {
                onActivity?.();
                void clearAll();
              }}
              title={t('dynamic-island:notificationCenter.clearAll')}
              className="rounded-lg bg-white/8 p-1.5 text-white/75 transition hover:bg-rose-500/25 hover:text-rose-200"
            >
              <Trash2 className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Onboarding & Listener Permissions Bar */}
      {(!statusInfo.isConnected || !isCompact) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/12 bg-white/[0.05] px-2.5 py-2 text-[10.5px]">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300" />
            <div className="min-w-0">
              <p className="font-medium text-white/90">
                {listener.state === 'package_identity_required'
                  ? t('dynamic-island:notificationCenter.onboardingPackageTitle')
                  : listener.state === 'permission_denied'
                    ? t('dynamic-island:notificationCenter.onboardingDeniedTitle')
                    : listener.state === 'listening' && listener.permissionGranted
                      ? t('dynamic-island:notificationCenter.onboardingConnectedTitle')
                      : t('dynamic-island:notificationCenter.onboardingPromptTitle')}
              </p>
              <p className="mt-0.5 text-[10px] text-white/60">
                {listener.lastError ||
                  (listener.state === 'listening' && listener.permissionGranted
                    ? t('dynamic-island:notificationCenter.onboardingConnectedDesc')
                    : t('dynamic-island:notificationCenter.onboardingPromptDesc'))}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            {listener.hasPackageIdentity && listener.state !== 'listening' && (
              <button
                type="button"
                onClick={() => {
                  onActivity?.();
                  if (listener.permissionGranted) void startListener();
                  else void requestAccess();
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-sky-500/25 px-2 py-1 text-[10px] font-semibold text-sky-100 hover:bg-sky-500/35"
              >
                <Play className="h-3 w-3" />
                <span>
                  {listener.permissionGranted
                    ? t('dynamic-island:notificationCenter.startListener')
                    : t('dynamic-island:notificationCenter.enableAccess')}
                </span>
              </button>
            )}
            {listener.state === 'listening' && (
              <button
                type="button"
                onClick={() => {
                  onActivity?.();
                  void stopListener();
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2 py-1 text-[10px] font-medium hover:bg-white/20"
              >
                <Square className="h-3 w-3" />
                <span>{t('dynamic-island:notificationCenter.stopListener')}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                onActivity?.();
                void tauriClient.launchAppShortcut('ms-settings:privacy-notifications');
              }}
              className="rounded-lg bg-white/10 px-2 py-1 text-[10px] font-medium hover:bg-white/20"
            >
              {t('dynamic-island:notificationCenter.openWindowsPrivacy')}
            </button>
            {!isCompact && (
              <button
                type="button"
                onClick={() =>
                  void updatePreferences({
                    ...listener.preferences,
                    privacyHidePreviews: !listener.preferences.privacyHidePreviews,
                  })
                }
                className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-medium transition ${
                  listener.preferences.privacyHidePreviews
                    ? ''
                    : 'bg-white/10 text-white/75 hover:bg-white/20'
                }`}
                style={
                  listener.preferences.privacyHidePreviews
                    ? { backgroundColor: activeTone.softBg, color: activeTone.hex }
                    : undefined
                }
              >
                <EyeOff className="h-3 w-3" />
                <span>{t('dynamic-island:notificationCenter.hidePreviews')}</span>
              </button>
            )}
          </div>
        </div>
      )}

      {error && (
        <p className="rounded-lg bg-rose-500/15 px-2.5 py-1 text-[10.5px] text-rose-200">{error}</p>
      )}

      {/* Grouped Notifications List */}
      <div
        className={`flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5 ${
          isCompact ? '' : 'max-h-[340px]'
        }`}
      >
        {queuedNotifications
          .filter((q) => !notifications.some((n) => n.id === q.id))
          .map((q) => (
            <div
              key={`queued:${q.id}`}
              className="flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5"
              style={{ borderColor: activeTone.softBorder, backgroundColor: activeTone.softBg }}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-[11px] font-semibold text-white">{q.title}</p>
                <p className="truncate text-[10px] text-white/65">
                  {q.app_name || t('dynamic-island:notifications.reminderMeta')}
                  {q.body ? ` · ${q.body}` : ''}
                </p>
              </div>
              {onDismissQueued && (
                <button
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => {
                    onActivity?.();
                    onDismissQueued(q.id);
                  }}
                  title={t('dynamic-island:notifications.done')}
                  className="shrink-0 rounded-md p-1 text-white/70 hover:bg-white/15 hover:text-white"
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          ))}
        {loading && notifications.length === 0 && queuedNotifications.length === 0 ? (
          <p className="py-6 text-center text-[11px] opacity-60">
            {t('dynamic-island:weather.loading')}
          </p>
        ) : groups.length === 0 && queuedNotifications.length === 0 ? (
          <div className="flex flex-col items-center justify-center gap-1.5 py-6 text-center opacity-70">
            <BellOff className="h-5 w-5" />
            <p className="text-[11px]">{t('dynamic-island:notificationCenter.empty')}</p>
          </div>
        ) : (
          groups.map((group) => {
            const collapsed = collapsedGroups.has(group.groupKey);
            return (
              <div
                key={group.groupKey}
                className="rounded-xl border border-white/12 bg-white/[0.05] p-1.5"
              >
                {/* Group Header */}
                <div className="flex items-center justify-between gap-2 px-1 py-0.5">
                  <button
                    type="button"
                    onClick={() => toggleGroup(group.groupKey)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {collapsed ? (
                      <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-60" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-60" />
                    )}
                    <AppIcon
                      name={group.application.name}
                      iconUri={group.application.icon?.uri}
                      size={16}
                      className="rounded"
                      fallback={<Bell className="h-3.5 w-3.5" style={{ color: activeTone.hex }} />}
                    />
                    <span className="truncate font-semibold text-white/95">
                      {group.application.name}
                    </span>
                    <span className="rounded-full bg-white/12 px-1.5 py-0.2 font-tabular text-[9.5px] opacity-80">
                      {group.items.length}
                    </span>
                    {group.unreadCount > 0 && (
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: activeTone.hex }}
                      />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      onActivity?.();
                      void clearGroup(group.groupKey);
                    }}
                    title={t('dynamic-island:notificationCenter.clearGroup')}
                    className="rounded p-1 opacity-55 transition hover:bg-rose-500/25 hover:text-rose-200 hover:opacity-100"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>

                {/* Items in Group */}
                {!collapsed && (
                  <div className="mt-1 flex flex-col gap-1">
                    {group.items.map((item) => {
                      const rowIdx = flatRows.indexOf(item.id);
                      const isSelected = rowIdx >= 0 && rowIdx === selectedIdx;
                      const isUnread = item.readState === 'unread';
                      const canOpen = Boolean(item.application.target);
                      const timeText = formatNotifTimestamp(item.timestamp ?? item.receivedAt);

                      return (
                        <div
                          key={item.id}
                          onClick={() => {
                            onActivity?.();
                            if (isUnread) void markRead(item.id, true);
                          }}
                          className={`flex items-start justify-between gap-2 rounded-lg border px-2 py-1.5 transition ${
                            isSelected
                              ? 'border-white/30 bg-white/14'
                              : isUnread
                                ? 'bg-white/[0.07] hover:bg-white/12'
                                : 'border-white/5 bg-white/[0.03] opacity-75 hover:bg-white/10'
                          }`}
                          style={
                            !isSelected && isUnread ? { borderColor: activeTone.softBorder } : undefined
                          }
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              {isUnread && (
                                <span
                                  className="h-1.5 w-1.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: activeTone.hex }}
                                />
                              )}
                              <p className="truncate font-semibold text-white">
                                {item.title ?? group.application.name}
                              </p>
                              {timeText && (
                                <span className="shrink-0 font-tabular text-[9.5px] opacity-50">
                                  {timeText}
                                </span>
                              )}
                            </div>
                            {item.body ? (
                              <p className="mt-0.5 line-clamp-2 text-[10.5px] text-white/70">
                                {item.body}
                              </p>
                            ) : listener.preferences.privacyHidePreviews ? (
                              <p className="mt-0.5 text-[10px] italic text-white/45">
                                {t('dynamic-island:notificationCenter.previewHidden')}
                              </p>
                            ) : null}
                          </div>

                          <div className="flex shrink-0 items-center gap-0.5">
                            {canOpen && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onActivity?.();
                                  void openApp(item.id);
                                }}
                                title={t('dynamic-island:apps.open')}
                                className="rounded p-1 opacity-65 transition hover:bg-white/18 hover:opacity-100"
                              >
                                <ExternalLink className="h-3 w-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                onActivity?.();
                                void dismiss(item.id, true);
                              }}
                              title={t('dynamic-island:notificationCenter.dismiss')}
                              className="rounded p-1 opacity-65 transition hover:bg-rose-500/25 hover:text-rose-200 hover:opacity-100"
                            >
                              <X className="h-3 w-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
