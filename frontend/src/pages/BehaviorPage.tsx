import { useState } from 'react';
import { LocateFixed } from 'lucide-react';
import { getIslandTheme } from '../components/dynamic-island/islandThemes';
import { IslandFeaturePreview } from '../components/studio/IslandFeaturePreview';
import { useI18n } from '../localization';
import { tauriClient } from '../services/tauriClient';
import { useAppStore } from '../stores/useAppStore';
import { IslandInteractionPanel } from '../components/dynamic-island/IslandInteractionPanel';
import { NotificationCenterView } from '../components/dynamic-island/notch/NotificationCenterView';
import { SmartIslandPanel } from '../components/dynamic-island/smart/SmartIslandPanel';
import type { IslandHorizontalAnchor } from '../types/liquidGlass';
import {
  StudioAdvancedSection,
  StudioButton,
  StudioPageHeader,
  StudioRow,
  StudioSection,
  StudioSelect,
  StudioSlider,
  StudioToggle,
} from '../components/studio/StudioPrimitives';

export function BehaviorPage() {
  const { t } = useI18n();
  const islandState = useAppStore((s) => s.islandState);
  const workspace = useAppStore((s) => s.workspace);
  const appearance = useAppStore((s) => s.appearance);
  const displays = useAppStore((s) => s.displays);
  const updateIslandConfig = useAppStore((s) => s.updateIslandConfig);
  const pushIslandNotification = useAppStore((s) => s.pushIslandNotification);

  const [notifTitle, setNotifTitle] = useState(() =>
    t('dynamic-island:notifications.testTitle')
  );
  const [notifBody, setNotifBody] = useState(() =>
    t('dynamic-island:notifications.testBody')
  );

  if (!islandState) return null;
  const cfg = islandState.config;

  return (
    <div className="space-y-6">
      <StudioPageHeader
        title={t('studio:behavior.title')}
        description={t('studio:behavior.subtitle')}
      />

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Hover & Expansion Timing */}
        <StudioSection
          title={t('studio:behavior.hoverSection')}
          description={t('studio:behavior.hoverSectionDesc')}
        >
          <div className="space-y-4">
            <div>
              <StudioToggle
                checked={cfg.enable_hover_expansion !== false}
                onChange={(checked) =>
                  void updateIslandConfig({ ...cfg, enable_hover_expansion: checked })
                }
                label={t('dynamic-island:behavior.hoverExpansion')}
                description={t('dynamic-island:behavior.hoverExpansionDesc')}
              />
              <StudioToggle
                checked={cfg.auto_activity_switching !== false}
                onChange={(checked) =>
                  void updateIslandConfig({ ...cfg, auto_activity_switching: checked })
                }
                label={t('dynamic-island:behavior.autoActivitySwitching')}
                description={t('dynamic-island:behavior.autoActivitySwitchingDesc')}
              />
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <StudioSlider
                label={t('dynamic-island:behavior.hoverDelay')}
                valueLabel={`${cfg.hover_delay_ms ?? 120} ms`}
                min={60}
                max={1000}
                step={20}
                value={cfg.hover_delay_ms ?? 120}
                onChange={(v) => void updateIslandConfig({ ...cfg, hover_delay_ms: v })}
              />
              <StudioSlider
                label={t('studio:behavior.autoCollapseSeconds')}
                valueLabel={`${cfg.auto_collapse_seconds} s`}
                min={1}
                max={15}
                step={1}
                value={cfg.auto_collapse_seconds}
                onChange={(v) =>
                  void updateIslandConfig({ ...cfg, auto_collapse_seconds: v })
                }
              />
            </div>
          </div>
        </StudioSection>

        {/* Essential Display & Position */}
        <StudioSection
          title={t('dynamic-island:placement.title')}
          description={t('studio:behavior.placementDesc')}
        >
          <div className="space-y-4">
            <StudioToggle
              checked={Boolean(cfg.follow_active_monitor)}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, follow_active_monitor: checked })
              }
              label={t('dynamic-island:placement.followActiveMonitor')}
              description={t('dynamic-island:placement.followActiveMonitorDesc')}
            />

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1.5 block text-[11px] text-[var(--text-secondary)]">
                  {t('dynamic-island:placement.targetDisplay')}
                </label>
                <StudioSelect
                  disabled={Boolean(cfg.follow_active_monitor)}
                  value={cfg.monitor_index}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      monitor_index: Number(e.target.value),
                    })
                  }
                >
                  {displays.map((d) => (
                    <option key={d.index} value={d.index}>
                      {t('dynamic-island:placement.displayLabel', {
                        index: d.index + 1,
                        width: d.width,
                        height: d.height,
                      })}
                      {d.is_primary ? ` · ${t('dynamic-island:placement.primary')}` : ''}
                    </option>
                  ))}
                </StudioSelect>
              </div>

              <div>
                <label className="mb-1.5 block text-[11px] text-[var(--text-secondary)]">
                  {t('dynamic-island:placement.anchor')}
                </label>
                <StudioSelect
                  value={cfg.anchor}
                  onChange={(e) =>
                    void updateIslandConfig({
                      ...cfg,
                      anchor: e.target.value as IslandHorizontalAnchor,
                    })
                  }
                >
                  <option value="center">{t('dynamic-island:placement.anchors.center')}</option>
                  <option value="left">{t('dynamic-island:placement.anchors.left')}</option>
                  <option value="right">{t('dynamic-island:placement.anchors.right')}</option>
                </StudioSelect>
              </div>
            </div>

            <StudioSlider
              label={t('dynamic-island:placement.topOffset')}
              valueLabel={`${cfg.top_offset_px} px`}
              min={4}
              max={48}
              step={1}
              value={cfg.top_offset_px}
              onChange={(v) => void updateIslandConfig({ ...cfg, top_offset_px: v })}
            />
          </div>
        </StudioSection>
      </div>

      {/* Global Hotkey + System HUD */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <StudioSection
          title={t('dynamic-island:behavior.globalHotkey')}
          description={t('dynamic-island:behavior.globalHotkeyDesc')}
        >
          <div className="space-y-4">
            <StudioToggle
              checked={cfg.global_hotkey_enabled !== false}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, global_hotkey_enabled: checked })
              }
              label={t('dynamic-island:behavior.globalHotkey')}
              description={t('dynamic-island:behavior.globalHotkeyDesc')}
            />

            {cfg.global_hotkey_enabled !== false && (
              <div className="space-y-3">
                <StudioRow
                  label={t('dynamic-island:behavior.hotkeyShortcut')}
                  control={
                    <div className="w-44">
                      <StudioSelect
                        value={cfg.global_hotkey_shortcut ?? 'alt+shift+i'}
                        onChange={(e) =>
                          void updateIslandConfig({
                            ...cfg,
                            global_hotkey_shortcut: e.target.value,
                          })
                        }
                      >
                        <option value="alt+shift+i">Alt + Shift + I</option>
                        <option value="ctrl+shift+i">Ctrl + Shift + I</option>
                        <option value="ctrl+alt+space">Ctrl + Alt + Space</option>
                        <option value="alt+space">Alt + Space</option>
                      </StudioSelect>
                    </div>
                  }
                />
                <StudioRow
                  label={t('dynamic-island:behavior.hotkeyAction')}
                  control={
                    <div className="w-44">
                      <StudioSelect
                        value={cfg.global_hotkey_action ?? 'toggle_expand'}
                        onChange={(e) =>
                          void updateIslandConfig({
                            ...cfg,
                            global_hotkey_action: e.target.value as
                              | 'toggle_expand'
                              | 'toggle_visibility',
                          })
                        }
                      >
                        <option value="toggle_expand">
                          {t('dynamic-island:behavior.hotkeyActions.toggle_expand')}
                        </option>
                        <option value="toggle_visibility">
                          {t('dynamic-island:behavior.hotkeyActions.toggle_visibility')}
                        </option>
                      </StudioSelect>
                    </div>
                  }
                />
              </div>
            )}
          </div>
        </StudioSection>

        <StudioSection
          title={t('dynamic-island:notch.hudTitle')}
          description={t('studio:behavior.notificationsDesc')}
        >
          <div>
            <StudioToggle
              checked={cfg.system_hud_enabled}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, system_hud_enabled: checked })
              }
              label={t('dynamic-island:notch.hudTitle')}
              description={t('dynamic-island:notch.hudDesc')}
            />
            <StudioToggle
              checked={cfg.hide_windows_osd}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, hide_windows_osd: checked })
              }
              label={t('dynamic-island:notch.hideOsd')}
              description={t('dynamic-island:notch.hideOsdDesc')}
            />
            <StudioToggle
              checked={cfg.system_alerts_enabled !== false}
              onChange={(checked) =>
                void updateIslandConfig({ ...cfg, system_alerts_enabled: checked })
              }
              label={t('dynamic-island:notch.alertsTitle')}
              description={t('dynamic-island:notch.alertsDesc')}
            />
          </div>
        </StudioSection>
      </div>

      {/* Unified Notification Center & Windows Notification Listener Onboarding */}
      <StudioSection
        title={t('dynamic-island:notificationCenter.title')}
        description={t('dynamic-island:notificationCenter.onboardingPromptDesc')}
      >
        <NotificationCenterView variant="studio" activeColor={cfg.quick_active_color} />
      </StudioSection>

      {/* Advanced Behavior Settings (Placement Map, Test Toast, Dismiss/Timer/Pin, Smart Island) */}
      <StudioAdvancedSection
        title={t('studio:behavior.advancedTitle')}
        description={t('studio:behavior.advancedDesc')}
      >
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <StudioSection
            title={t('studio:behavior.placementPreviewTitle')}
            description={t('dynamic-island:notch.respectFullscreenDesc')}
          >
            <div className="space-y-4">
              <StudioToggle
                checked={cfg.respect_fullscreen}
                disabled={cfg.smart_positioning?.enabled !== false}
                onChange={(checked) =>
                  void updateIslandConfig({ ...cfg, respect_fullscreen: checked })
                }
                label={t('dynamic-island:notch.respectFullscreen')}
                description={
                  cfg.smart_positioning?.enabled !== false
                    ? t('dynamic-island:smart.respectFullscreenManaged')
                    : t('dynamic-island:notch.respectFullscreenDesc')
                }
              />

              {/* Visual Multi-Monitor & Anchor Placement Preview */}
              {displays.length > 0 && (() => {
                const minX = Math.min(...displays.map((d) => d.x));
                const minY = Math.min(...displays.map((d) => d.y));
                const maxX = Math.max(...displays.map((d) => d.x + d.width));
                const maxY = Math.max(...displays.map((d) => d.y + d.height));
                const spanW = Math.max(1, maxX - minX);
                const spanH = Math.max(1, maxY - minY);
                const activeTheme = getIslandTheme(cfg.theme_id);
                const pillBg =
                  activeTheme.surfaceStyle === 'matte' && activeTheme.solidColor
                    ? `rgb(${activeTheme.solidColor.join(',')})`
                    : activeTheme.polarity === 'light'
                    ? 'rgba(248, 250, 252, 0.92)'
                    : 'rgba(15, 23, 42, 0.9)';

                return (
                  <div className="space-y-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--app-bg)] p-3">
                    <div className="flex items-center justify-between gap-2 text-[10.5px] text-[var(--text-secondary)]">
                      <span>{t('studio:behavior.placementPreviewTitle')}</span>
                      <div className="flex items-center gap-2">
                        <span className="font-tabular">
                          {cfg.follow_active_monitor
                            ? t('dynamic-island:placement.followActiveMonitor')
                            : `#${cfg.monitor_index + 1}`}
                          {' · '}
                          {t(`dynamic-island:placement.anchors.${cfg.anchor}`)} · {cfg.top_offset_px}px
                        </span>
                        <button
                          type="button"
                          data-behavior-recenter
                          onClick={() => {
                            if (cfg.anchor !== 'center') {
                              void updateIslandConfig({ ...cfg, anchor: 'center' });
                            }
                            void tauriClient.recenterSmartIsland();
                          }}
                          title={t('dynamic-island:smart.recenterHint')}
                          className="inline-flex items-center gap-1 rounded-full border border-sky-400/35 bg-sky-500/15 px-2 py-0.5 text-[10px] font-semibold text-sky-200 transition hover:bg-sky-500/28 hover:text-white"
                        >
                          <LocateFixed className="h-2.5 w-2.5 text-sky-300" aria-hidden />
                          {t('dynamic-island:smart.recenter')}
                        </button>
                      </div>
                    </div>
                    <div className="relative h-28 w-full overflow-hidden rounded-md bg-[#09090B]">
                      {displays.map((d) => {
                        const leftPct = ((d.x - minX) / spanW) * 100;
                        const topPct = ((d.y - minY) / spanH) * 100;
                        const widthPct = (d.width / spanW) * 100;
                        const heightPct = (d.height / spanH) * 100;
                        const isTarget = !cfg.follow_active_monitor
                          ? d.index === cfg.monitor_index
                          : d.is_primary;
                        const anchorJustify =
                          cfg.anchor === 'left'
                            ? 'justify-start pl-1.5'
                            : cfg.anchor === 'right'
                            ? 'justify-end pr-1.5'
                            : 'justify-center';
                        const topPadPx =
                          cfg.appearance_mode === 'notch'
                            ? 0
                            : Math.max(2, Math.round((cfg.top_offset_px / 48) * 10));

                        return (
                          <button
                            key={d.index}
                            type="button"
                            onClick={() =>
                              void updateIslandConfig({
                                ...cfg,
                                follow_active_monitor: false,
                                monitor_index: d.index,
                              })
                            }
                            title={`${d.width}×${d.height}`}
                            style={{
                              left: `${leftPct}%`,
                              top: `${topPct}%`,
                              width: `${widthPct}%`,
                              height: `${heightPct}%`,
                              padding: '3px',
                            }}
                            className="absolute text-left"
                          >
                            <div
                              className={`relative flex h-full w-full flex-col justify-between overflow-hidden rounded border transition ${
                                isTarget
                                  ? 'border-sky-400/80 bg-slate-900/90'
                                  : 'border-white/15 bg-zinc-900/60 hover:border-white/35'
                              }`}
                            >
                              {isTarget && (
                                <div
                                  className={`flex w-full ${anchorJustify}`}
                                  style={{ paddingTop: `${topPadPx}px` }}
                                >
                                  <span
                                    className={`h-2 w-8 border border-white/25 ${
                                      cfg.appearance_mode === 'notch'
                                        ? 'rounded-b-md'
                                        : 'rounded-full'
                                    }`}
                                    style={{ background: pillBg }}
                                  />
                                </div>
                              )}
                              <span className="mt-auto px-1.5 pb-1 font-tabular text-[9px] text-[var(--text-secondary)]">
                                #{d.index + 1} · {d.width}×{d.height}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}
            </div>
          </StudioSection>

          <StudioSection
            title={t('dynamic-island:notifications.pushTitle')}
            description={t('studio:behavior.notificationsDesc')}
          >
            <div className="space-y-4">
              <StudioSlider
                label={t('dynamic-island:behavior.notificationDuration')}
                valueLabel={`${cfg.notification_duration_ms ?? 4500} ms`}
                min={1500}
                max={10000}
                step={250}
                value={cfg.notification_duration_ms ?? 4500}
                onChange={(v) =>
                  void updateIslandConfig({ ...cfg, notification_duration_ms: v })
                }
              />

              <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                <input
                  value={notifTitle}
                  onChange={(e) => setNotifTitle(e.target.value)}
                  placeholder={t('dynamic-island:notifications.defaultTitle')}
                  className="h-8 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-2)] px-3 text-xs text-white placeholder-[var(--text-muted)] outline-none focus:border-white/50"
                />
                <input
                  value={notifBody}
                  onChange={(e) => setNotifBody(e.target.value)}
                  placeholder={t('dynamic-island:notifications.defaultBody')}
                  className="h-8 w-full rounded-lg border border-[var(--border-default)] bg-[var(--surface-2)] px-3 text-xs text-white placeholder-[var(--text-muted)] outline-none focus:border-white/50"
                />
                <div className="flex justify-end">
                  <StudioButton
                    variant="primary"
                    size="sm"
                    onClick={() => void pushIslandNotification(notifTitle, notifBody)}
                  >
                    {t('dynamic-island:notifications.sendTest')}
                  </StudioButton>
                </div>
                <IslandFeaturePreview
                  state={islandState}
                  lighting={workspace?.lighting}
                  accentHex={appearance?.accent_color ?? '#38BDF8'}
                  darkMode={(appearance?.app_mode ?? 'dark') === 'dark'}
                  mode="notification"
                  notificationOverride={{
                    id: 'behavior-live-preview',
                    title: notifTitle || t('dynamic-island:notifications.testTitle'),
                    body: notifBody || t('dynamic-island:notifications.testBody'),
                  }}
                  showBackdropPicker={false}
                  minHeightClassName="min-h-[150px]"
                  toolbarLeft={
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {t('studio:behavior.notificationPreviewTitle')}
                    </span>
                  }
                />
              </div>
            </div>
          </StudioSection>
        </div>

        {/* Temporary dismiss, persistent timer on the island, pinned media */}
        <IslandInteractionPanel config={cfg} onChange={(next) => void updateIslandConfig(next)} />

        {/* Smart Island: occlusion-aware positioning, fullscreen behaviour, app profiles */}
        <SmartIslandPanel config={cfg} onChange={(next) => void updateIslandConfig(next)} />
      </StudioAdvancedSection>
    </div>
  );
}
