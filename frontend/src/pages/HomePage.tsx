import { useState } from 'react';
import { ArrowUpRight, Bell, Eye, EyeOff, Layers, LocateFixed, Minimize2, Palette, Sparkles } from 'lucide-react';
import { IslandFeaturePreview } from '../components/studio/IslandFeaturePreview';
import {
  StudioBadge,
  StudioButton,
  StudioMetric,
  StudioPageHeader,
  StudioRow,
  StudioSection,
} from '../components/studio/StudioPrimitives';
import { useI18n } from '../localization';
import { tauriClient } from '../services/tauriClient';
import { useAppStore } from '../stores/useAppStore';
import type { NavSection } from '../types/settings';

const QUICK_SECTIONS: Array<{
  id: Exclude<NavSection, 'home'>;
  titleKey: string;
  descKey: string;
}> = [
  { id: 'appearance', titleKey: 'common:nav.appearance', descKey: 'studio:home.cards.appearance' },
  { id: 'lighting', titleKey: 'common:nav.lighting', descKey: 'studio:home.cards.lighting' },
  { id: 'media', titleKey: 'common:nav.media', descKey: 'studio:home.cards.media' },
  { id: 'behavior', titleKey: 'common:nav.behavior', descKey: 'studio:home.cards.behavior' },
  { id: 'preferences', titleKey: 'common:nav.preferences', descKey: 'studio:home.cards.preferences' },
];

export function HomePage() {
  const { t } = useI18n();
  const diagnostics = useAppStore((s) => s.diagnostics);
  const appearance = useAppStore((s) => s.appearance);
  const preferences = useAppStore((s) => s.preferences);
  const workspace = useAppStore((s) => s.workspace);
  const islandState = useAppStore((s) => s.islandState);
  const displays = useAppStore((s) => s.displays);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const setIslandMode = useAppStore((s) => s.setIslandMode);
  const updateIslandConfig = useAppStore((s) => s.updateIslandConfig);
  const pushIslandNotification = useAppStore((s) => s.pushIslandNotification);

  const [showStagePreview, setShowStagePreview] = useState(true);
  const [previewNotification, setPreviewNotification] = useState<{
    id: string;
    title: string;
    body: string;
  } | null>(null);
  const [previewQuickSettingsNonce, setPreviewQuickSettingsNonce] = useState(0);
  const [previewEntranceNonce, setPreviewEntranceNonce] = useState(0);
  const [previewSmartCompact, setPreviewSmartCompact] = useState(false);
  const [previewMultiActivity, setPreviewMultiActivity] = useState(false);

  if (!islandState || !workspace) return null;

  const cfg = islandState.config;
  const runtimeActive = cfg.enabled && cfg.overlay_window_open;
  const appearanceLabel = t(`dynamic-island:appearance.modes.${cfg.appearance_mode ?? 'adaptive'}`);
  const mediaLabel = islandState.media.has_session
    ? islandState.media.title
    : t('media:noActiveMedia');
  const displayLabel = cfg.follow_active_monitor
    ? t('dynamic-island:placement.followActiveMonitor')
    : t('dynamic-island:placement.displayLabel', {
        index: cfg.monitor_index + 1,
        width: displays[cfg.monitor_index]?.width ?? displays[0]?.width ?? 1920,
        height: displays[cfg.monitor_index]?.height ?? displays[0]?.height ?? 1080,
      });

  const handleToggleRuntime = () => {
    const nextOpen = !runtimeActive;
    void updateIslandConfig({
      ...cfg,
      enabled: nextOpen ? true : cfg.enabled,
      overlay_window_open: nextOpen,
    });
  };

  return (
    <div className="space-y-6">
      <StudioPageHeader
        title={t('studio:home.title')}
        description={t('studio:home.subtitle')}
        actions={
          <>
            {runtimeActive && (
              <StudioButton
                variant="secondary"
                data-home-recenter
                title={t('dynamic-island:smart.recenterHint')}
                onClick={() => void tauriClient.recenterSmartIsland()}
              >
                <LocateFixed className="h-3.5 w-3.5 text-sky-300" />
                {t('dynamic-island:smart.recenter')}
              </StudioButton>
            )}
            <StudioButton
              variant="secondary"
              onClick={() =>
                void pushIslandNotification(
                  t('dynamic-island:notifications.testTitle'),
                  t('dynamic-island:notifications.testBody')
                )
              }
            >
              {t('dynamic-island:notifications.sendTest')}
            </StudioButton>
            <StudioButton variant="primary" onClick={handleToggleRuntime}>
              {runtimeActive ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
              {runtimeActive
                ? t('dynamic-island:overlay.close')
                : t('dynamic-island:overlay.open')}
            </StudioButton>
          </>
        }
      />

      {/* Core Runtime Summary Metrics */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <StudioMetric
          label={t('studio:home.metrics.runtime')}
          value={
            runtimeActive
              ? t('common:titleBar.islandActive')
              : cfg.enabled
              ? t('common:titleBar.islandHidden')
              : t('common:actions.disabled')
          }
          sublabel={
            cfg.enabled
              ? t('studio:home.metrics.runtimeEnabled')
              : t('studio:home.metrics.runtimeDisabled')
          }
          onClick={handleToggleRuntime}
        />
        <StudioMetric
          label={t('studio:home.metrics.appearance')}
          value={appearanceLabel}
          sublabel={`${t('dynamic-island:placement.material')}: ${cfg.material}`}
          onClick={() => setActiveNav('appearance')}
        />
        <StudioMetric
          label={t('studio:home.metrics.media')}
          value={mediaLabel}
          sublabel={
            islandState.media.has_session
              ? islandState.media.artist || islandState.media.source_app_name || ''
              : t('media:windowsMediaSession')
          }
          onClick={() => setActiveNav('media')}
        />
        <StudioMetric
          label={t('studio:home.metrics.hotkeyDisplay')}
          value={
            cfg.global_hotkey_enabled !== false
              ? (cfg.global_hotkey_shortcut ?? 'alt+shift+i').toUpperCase()
              : t('common:actions.disabled')
          }
          sublabel={displayLabel}
          onClick={() => setActiveNav('behavior')}
        />
      </div>

      {/* Workspace Navigation Grid + System Health */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <StudioSection
          title={t('studio:home.quickAccessTitle')}
          description={t('studio:home.quickAccessDesc')}
          className="lg:col-span-7"
        >
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {QUICK_SECTIONS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveNav(item.id)}
                className="group flex items-start justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-3 text-left transition hover:border-[var(--border-default)] hover:bg-[var(--surface-2)]"
              >
                <div className="min-w-0">
                  <p className="text-xs font-medium text-[var(--text-primary)]">
                    {t(item.titleKey)}
                  </p>
                  <p className="mt-1 text-[11px] leading-snug text-[var(--text-secondary)]">
                    {t(item.descKey)}
                  </p>
                </div>
                <ArrowUpRight className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] transition group-hover:text-white" />
              </button>
            ))}
          </div>
        </StudioSection>

        <StudioSection
          title={t('studio:home.healthTitle')}
          description={t('studio:home.healthDesc')}
          right={
            <StudioBadge
              active={runtimeActive}
              label={
                runtimeActive
                  ? t('common:titleBar.islandActive')
                  : t('common:titleBar.islandHidden')
              }
            />
          }
          className="lg:col-span-5"
        >
          <StudioRow
            label={t('studio:home.health.os')}
            description={t('common:sidebar.safeScope')}
            control={
              <span className="font-tabular text-xs text-[var(--text-secondary)]">
                {diagnostics?.windows.os_name ?? 'Windows 11'}{' '}
                {diagnostics?.windows.display_version ?? ''} (
                {diagnostics?.windows.build_number ?? '—'})
              </span>
            }
          />
          <StudioRow
            label={t('studio:home.health.telemetry')}
            control={
              <span className="font-tabular text-xs text-[var(--text-secondary)]">
                CPU {islandState.telemetry.cpu_usage_percent.toFixed(0)}% · RAM{' '}
                {islandState.telemetry.memory_usage_percent.toFixed(0)}%
              </span>
            }
          />
          <StudioRow
            label={t('studio:home.health.audioEngine')}
            control={
              <span className="font-tabular text-xs text-[var(--text-secondary)]">
                {workspace.lighting.audio_reactivity_enabled && cfg.audio_visualization_enabled
                  ? `WASAPI · ${workspace.lighting.fps_limit} FPS`
                  : t('common:actions.disabled')}
              </span>
            }
          />
          <StudioRow
            label={t('studio:home.health.tray')}
            control={
              <span className="text-xs text-[var(--text-secondary)]">
                {preferences?.show_tray_icon
                  ? t('common:actions.enabled')
                  : t('common:actions.disabled')}
              </span>
            }
          />
        </StudioSection>
      </div>

      {/* Optional Isolated Stage Preview (explicitly separated from live desktop runtime) */}
      <StudioSection
        title={t('studio:home.previewTitle')}
        description={t('studio:home.previewDesc')}
        right={
          <StudioButton
            size="sm"
            variant="secondary"
            onClick={() => setShowStagePreview((v) => !v)}
          >
            {showStagePreview
              ? t('studio:home.hidePreview')
              : t('studio:home.showPreview')}
          </StudioButton>
        }
      >
        {showStagePreview ? (
          <div className="space-y-3">
            <IslandFeaturePreview
              state={islandState}
              lighting={workspace.lighting}
              accentHex={appearance?.accent_color ?? '#38BDF8'}
              darkMode={(appearance?.app_mode ?? 'dark') === 'dark'}
              mode={
                previewNotification
                  ? 'notification'
                  : previewMultiActivity
                  ? 'compact'
                  : islandState.mode
              }
              notificationOverride={previewNotification}
              smartCompact={previewSmartCompact}
              multiActivity={previewMultiActivity}
              openQuickSettingsNonce={previewQuickSettingsNonce}
              entranceReplay={
                previewEntranceNonce > 0 ? { nonce: previewEntranceNonce } : undefined
              }
              minHeightClassName={
                islandState.mode === 'expanded' || islandState.mode === 'media'
                  ? 'min-h-[340px]'
                  : 'min-h-[240px]'
              }
              toolbarLeft={
                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      'compact',
                      'media',
                      'expanded',
                      'interactive',
                      'notification',
                      'system_status',
                    ] as const
                  ).map((modeId) => (
                    <button
                      key={modeId}
                      type="button"
                      onClick={() => {
                        setPreviewNotification(null);
                        setPreviewSmartCompact(false);
                        setPreviewMultiActivity(false);
                        void setIslandMode(modeId);
                      }}
                      className={`rounded-md border px-2.5 py-1 text-[11px] font-medium transition ${
                        !previewNotification && !previewMultiActivity && islandState.mode === modeId
                          ? 'border-white bg-white text-[#090909]'
                          : 'border-[var(--border-subtle)] bg-[var(--surface-2)] text-[var(--text-secondary)] hover:text-white'
                      }`}
                    >
                      {t(`dynamic-island:modes.${modeId}`)}
                    </button>
                  ))}
                </div>
              }
              toolbarRight={
                <div className="flex flex-wrap items-center gap-1.5">
                  <StudioButton
                    size="sm"
                    variant={previewNotification ? 'primary' : 'secondary'}
                    onClick={() => {
                      if (previewNotification) {
                        setPreviewNotification(null);
                      } else {
                        setPreviewNotification({
                          id: 'home-preview-notif',
                          title: t('studio:home.sampleNotifTitle'),
                          body: t('studio:home.sampleNotifBody'),
                        });
                      }
                    }}
                  >
                    <Bell className="h-3 w-3" />
                    {t('studio:home.triggerNotif')}
                  </StudioButton>
                  <StudioButton
                    size="sm"
                    variant={previewMultiActivity ? 'primary' : 'secondary'}
                    title={t('studio:home.multiActivityHint')}
                    onClick={() => setPreviewMultiActivity((v) => !v)}
                  >
                    <Layers className="h-3 w-3" />
                    {t('studio:home.multiActivity')}
                  </StudioButton>
                  <StudioButton
                    size="sm"
                    variant="secondary"
                    onClick={() => setPreviewQuickSettingsNonce((n) => n + 1)}
                  >
                    <Palette className="h-3 w-3" />
                    {t('studio:home.triggerQuickSettings')}
                  </StudioButton>
                  <StudioButton
                    size="sm"
                    variant="secondary"
                    onClick={() => setPreviewEntranceNonce((n) => n + 1)}
                  >
                    <Sparkles className="h-3 w-3" />
                    {t('dynamic-island:entrance.preview')}
                  </StudioButton>
                  <StudioButton
                    size="sm"
                    variant={previewSmartCompact ? 'primary' : 'secondary'}
                    onClick={() => setPreviewSmartCompact((v) => !v)}
                  >
                    <Minimize2 className="h-3 w-3" />
                    {t('studio:home.triggerSmartCompact')}
                  </StudioButton>
                </div>
              }
            />
          </div>
        ) : (
          <p className="text-xs text-[var(--text-muted)]">
            {t('studio:home.previewCollapsedNote')}
          </p>
        )}
      </StudioSection>
    </div>
  );
}
