import {
  AppWindow,
  CalendarDays,
  CheckCircle2,
  ClipboardList,
  Clock,
  Cpu,
  Headphones,
  Inbox,
  LayoutGrid,
  ListMusic,
  Music2,
  Sliders,
  Sparkles,
} from 'lucide-react';
import type { NotchHubPage } from './NotchChrome';

export type { NotchHubPage };

/** Hub pages offered by the page dock below the island (icon + label), in default order. */
export const NAV_ITEMS: Array<{
  id: NotchHubPage;
  icon: typeof Music2;
  labelKey: string;
}> = [
  { id: 'media', icon: Music2, labelKey: 'dynamic-island:expanded.hubTabs.media' },
  { id: 'queue', icon: ListMusic, labelKey: 'dynamic-island:expanded.hubTabs.queue' },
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
