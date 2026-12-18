import type { HubTab } from './DynamicIslandExpanded';

let expandedShellPromise: Promise<typeof import('./DynamicIslandExpanded')> | null = null;
const prefetchedTabs = new Set<string>();

/**
 * Loads (and caches the promise for) the core `DynamicIslandExpanded` shell chunk.
 */
export function loadExpandedShell(): Promise<typeof import('./DynamicIslandExpanded')> {
  if (!expandedShellPromise) {
    expandedShellPromise = import('./DynamicIslandExpanded');
  }
  return expandedShellPromise;
}

/**
 * Selectively prefetches ONLY the core expanded shell and the single active default tab likely to
 * render on first hover (never all 13 Page Dock panels, never `DynamicIslandPlayer`, never
 * `QuickLightingPopover`, and never Three.js / `AudioVisualizerCanvas`).
 */
export function prefetchFirstHoverTarget(defaultTab: HubTab): void {
  void loadExpandedShell().catch(() => {
    expandedShellPromise = null;
  });

  if (prefetchedTabs.has(defaultTab)) return;
  prefetchedTabs.add(defaultTab);

  // Only prefetch the single configured landing tab (typically 'widgets').
  // Optional heavy panels (QuickControls, PlaybackQueue, Apps, AudioStudio, Lighting, Media) stay
  // strictly lazy until selected unless explicitly configured as the user's landing tab.
  switch (defaultTab) {
    case 'widgets':
      void import('./notch/NotchWidgetsView').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'quick':
      void import('./notch/QuickControlsPanel').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'notifications':
      void import('./notch/NotificationCenterView').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'system':
      void import('./notch/SystemMonitorPanel').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'calendar':
      void import('./notch/CalendarPanel').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'todolist':
      void import('./notch/NotchTodoView').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'clipboard':
      void import('./notch/NotchClipboardView').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'apps':
      void import('./notch/NotchAppsView').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'utilities':
      void import('./notch/NotchUtilitiesView').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'shelf':
      void import('./notch/ShelfPanel').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    case 'screen_time':
      void import('./notch/ScreenTimePanel').catch(() => prefetchedTabs.delete(defaultTab));
      break;
    default:
      // 'media', 'queue', 'audio_studio', 'lighting': intentionally stay on-demand
      prefetchedTabs.delete(defaultTab);
      break;
  }
}
