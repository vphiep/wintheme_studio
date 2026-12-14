import {
  Activity,
  Bell,
  CalendarDays,
  ClipboardList,
  Clock,
  Headphones,
  Inbox,
  LayoutGrid,
  Music2,
  Search,
  Settings,
  StickyNote,
  Wrench,
} from 'lucide-react';
import type { NotchHubPage } from './NotchChrome';

export type { NotchHubPage };

/** Hub pages offered by the integrated top page dock (icon + label), in default order. */
export const NAV_ITEMS: Array<{
  id: NotchHubPage;
  icon: typeof Music2;
  labelKey: string;
}> = [
  { id: 'media', icon: Music2, labelKey: 'dynamic-island:expanded.hubTabs.media' },
  { id: 'apps', icon: Search, labelKey: 'dynamic-island:expanded.hubTabs.apps' },
  { id: 'calendar', icon: CalendarDays, labelKey: 'dynamic-island:expanded.hubTabs.calendar' },
  { id: 'todolist', icon: StickyNote, labelKey: 'dynamic-island:utilities.todo' },
  { id: 'widgets', icon: LayoutGrid, labelKey: 'dynamic-island:notchHub.widgetsTitle' },
  { id: 'utilities', icon: Wrench, labelKey: 'dynamic-island:utilities.title' },
  { id: 'shelf', icon: Inbox, labelKey: 'dynamic-island:expanded.hubTabs.shelf' },
  { id: 'system', icon: Activity, labelKey: 'dynamic-island:expanded.hubTabs.system' },
  { id: 'screen_time', icon: Clock, labelKey: 'dynamic-island:expanded.hubTabs.screenTime' },
  { id: 'clipboard', icon: ClipboardList, labelKey: 'dynamic-island:utilities.clipboard' },
  { id: 'notifications', icon: Bell, labelKey: 'dynamic-island:expanded.hubTabs.notifications' },
  { id: 'audio_studio', icon: Headphones, labelKey: 'dynamic-island:utilities.audioCheck' },
  { id: 'quick', icon: Settings, labelKey: 'dynamic-island:expanded.hubTabs.quick' },
];
