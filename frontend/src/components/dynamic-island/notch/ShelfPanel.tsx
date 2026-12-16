import {
  File,
  FileArchive,
  FileAudio,
  FileCode,
  FileImage,
  FileText,
  FileVideo,
  FolderOpen,
  Inbox,
  X,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import { useFileShelf, type ShelfItem } from './useFileShelf';

const ICONS: Array<[RegExp, typeof File]> = [
  [/^(png|jpe?g|gif|webp|bmp|svg|heic|ico)$/, FileImage],
  [/^(mp4|mkv|mov|avi|webm|wmv)$/, FileVideo],
  [/^(mp3|wav|flac|m4a|aac|ogg)$/, FileAudio],
  [/^(zip|rar|7z|tar|gz)$/, FileArchive],
  [/^(ts|tsx|js|json|rs|py|html|css|md|xml|yml|yaml)$/, FileCode],
  [/^(txt|pdf|docx?|xlsx?|pptx?|csv)$/, FileText],
];

function iconFor(item: ShelfItem) {
  return ICONS.find(([re]) => re.test(item.ext))?.[1] ?? File;
}

interface ShelfPanelProps {
  onActivity: () => void;
}

export function ShelfPanel({ onActivity }: ShelfPanelProps) {
  const { t } = useI18n();
  const { items, remove, clear } = useFileShelf();

  const open = (item: ShelfItem, reveal: boolean) => {
    onActivity();
    void tauriClient.openShelfItem(item.path, reveal).catch(() => remove(item.path));
  };

  if (items.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-1.5 py-3 text-center text-fg-muted">
        <Inbox className="h-6 w-6 text-fg-icon-muted" />
        <p className="text-[11px]">{t('dynamic-island:notch.shelfEmpty')}</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5 py-2">
      <div className="flex items-center justify-between text-[10px] text-fg-secondary">
        <span>{t('dynamic-island:notch.shelfCount', { count: items.length })}</span>
        <button type="button" onClick={clear} className="rounded-full px-2 py-0.5 text-fg-interactive transition hover:bg-glass-hover hover:text-fg-interactive-hover">
          {t('dynamic-island:notch.shelfClear')}
        </button>
      </div>
      <div className="grid max-h-[156px] grid-cols-2 gap-1.5 overflow-y-auto pr-0.5">
        {items.map((item) => {
          const Icon = iconFor(item);
          return (
            <div
              key={item.path}
              className="group flex min-w-0 items-center gap-2 rounded-xl border border-glass-border bg-glass-subtle px-2 py-1.5"
              title={item.path}
            >
              <button
                type="button"
                onClick={() => open(item, false)}
                className="flex min-w-0 flex-1 items-center gap-2 text-left text-fg-primary"
              >
                <Icon className="h-4 w-4 shrink-0 text-fg-icon" />
                <span className="truncate text-[11px] font-medium">{item.name}</span>
              </button>
              <button
                type="button"
                onClick={() => open(item, true)}
                aria-label={t('dynamic-island:notch.shelfReveal')}
                title={t('dynamic-island:notch.shelfReveal')}
                className="rounded-full p-0.5 text-fg-icon-muted opacity-0 transition hover:bg-glass-hover hover:text-fg-interactive-hover group-hover:opacity-100"
              >
                <FolderOpen className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => remove(item.path)}
                aria-label={t('dynamic-island:notch.shelfRemove')}
                title={t('dynamic-island:notch.shelfRemove')}
                className="rounded-full p-0.5 text-fg-icon-muted opacity-0 transition hover:bg-glass-hover hover:text-fg-danger group-hover:opacity-100"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
