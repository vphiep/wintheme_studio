import { useState } from 'react';
import { useI18n } from '../localization';
import { useAppStore } from '../stores/useAppStore';
import { IslandInteractionPanel } from '../components/dynamic-island/IslandInteractionPanel';
import { SmartIslandPanel } from '../components/dynamic-island/smart/SmartIslandPanel';
import type { IslandHorizontalAnchor } from '../types/liquidGlass';
import {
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
                valueLabel={`${cfg.hover_delay_ms ?? 240} ms`}
                min={80}
                max={1000}
                step={20}
                value={cfg.hover_delay_ms ?? 240}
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

        {/* Display, Position & Fullscreen */}
        <StudioSection
          title={t('dynamic-island:placement.title')}
          description={t('studio:behavior.placementDesc')}
        >
          <div className="space-y-4">
            <div>
              <StudioToggle
                checked={Boolean(cfg.follow_active_monitor)}
                onChange={(checked) =>
                  void updateIslandConfig({ ...cfg, follow_active_monitor: checked })
                }
                label={t('dynamic-island:placement.followActiveMonitor')}
                description={t('dynamic-island:placement.followActiveMonitorDesc')}
              />
              <StudioToggle
                checked={cfg.respect_fullscreen}
                // Smart Island owns fullscreen handling while it is on (see its Fullscreen section).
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
            </div>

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

      {/* Global Hotkey + System HUD & Notifications */}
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
          title={t('dynamic-island:notifications.pushTitle')}
          description={t('studio:behavior.notificationsDesc')}
        >
          <div className="space-y-4">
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
            </div>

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
            </div>
          </div>
        </StudioSection>
      </div>

      {/* Temporary dismiss, persistent timer on the island, pinned media */}
      <IslandInteractionPanel config={cfg} onChange={(next) => void updateIslandConfig(next)} />

      {/* Smart Island: occlusion-aware positioning, fullscreen behaviour, app profiles */}
      <SmartIslandPanel config={cfg} onChange={(next) => void updateIslandConfig(next)} />
    </div>
  );
}
