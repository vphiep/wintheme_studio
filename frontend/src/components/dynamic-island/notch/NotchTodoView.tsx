import { useState } from 'react';
import { Check, Plus, Trash2 } from 'lucide-react';
import { useI18n } from '../../../localization';
import type { AudioSpectrumFrame, DynamicIslandState } from '../../../types/liquidGlass';
import { type NotchHubPage } from './NotchChrome';
import { getQuickActiveTone } from './quickColor';
import { useNotchTodos } from './useNotchTodos';

interface NotchTodoViewProps {
  state: DynamicIslandState;
  clockText: string;
  accentHex: string;
  activeColor?: string;
  spectrum?: AudioSpectrumFrame;
  activePage: NotchHubPage;
  onSelectPage: (page: NotchHubPage) => void;
  onToggleQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity: () => void;
}

/**
 * Notch Today Checklist View (Image 2):
 * - Header: "Today" + "X/Y done" progress counter on left; "Clear all" & "+ Task" pills on right
 * - Scrollable checklist rows with cyan checked indicator, time badge pills, and trash delete
 * - Floating glass bottom pill dock
 */
export function NotchTodoView({
  activeColor,
  onActivity,
}: NotchTodoViewProps) {
  const { locale, t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const { todos, completedCount, toggleTodo, addTodo, deleteTodo, clearAllTodos } =
    useNotchTodos();
  const [addingTask, setAddingTask] = useState(false);
  const [draftTitle, setDraftTitle] = useState('');
  const [draftTime, setDraftTime] = useState('');

  const submitDraft = () => {
    if (!draftTitle.trim()) return;
    addTodo(draftTitle, draftTime.trim() || 'Anytime');
    setDraftTitle('');
    setDraftTime('');
    setAddingTask(false);
  };

  const todayHeading = locale === 'vi-VN' ? 'Hôm nay' : 'Today';
  const doneRatioText =
    locale === 'vi-VN'
      ? `${completedCount}/${todos.length} xong`
      : `${completedCount}/${todos.length} done`;
  const clearAllLabel =
    locale === 'vi-VN'
      ? t('dynamic-island:notch.shelfClear')
      : 'Clear all';
  const addShortLabel = locale === 'vi-VN' ? '+ Việc' : '+ Task';

  return (
    <div
      className="flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      {/* Header Row */}
      <div className="flex items-center justify-between gap-2 pb-1.5">
        <div className="flex items-baseline gap-2">
          <span className="text-[14px] font-bold tracking-tight text-fg-primary">
            {todayHeading}
          </span>
          <span className="font-tabular text-[11px] font-medium text-fg-secondary">
            {doneRatioText}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {todos.length > 0 && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onActivity();
                clearAllTodos();
              }}
              onPointerDown={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-1 rounded-full bg-glass-subtle px-2.5 py-1 text-[10.5px] font-medium text-fg-secondary transition hover:bg-glass-hover hover:text-fg-danger"
            >
              <Trash2 className="h-3 w-3" />
              {clearAllLabel}
            </button>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              setAddingTask((v) => !v);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="inline-flex items-center gap-1 rounded-full bg-glass-hover px-2.5 py-1 text-[10.5px] font-semibold text-fg-primary transition hover:bg-glass-active"
          >
            {addingTask ? null : <Plus className="h-3 w-3" />}
            {addingTask ? t('common:actions.cancel') : addShortLabel}
          </button>
        </div>
      </div>

      {/* Inline Quick Task Input */}
      {addingTask && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            submitDraft();
          }}
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          className="mb-1.5 flex items-center gap-1.5"
        >
          <input
            value={draftTitle}
            autoFocus
            onChange={(e) => setDraftTitle(e.target.value)}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Escape') setAddingTask(false);
            }}
            placeholder={t('dynamic-island:notchHub.taskPlaceholder')}
            className="min-w-0 flex-1 rounded-xl border border-glass-border-strong bg-glass-subtle px-2.5 py-1 text-[11px] text-fg-primary placeholder:text-fg-placeholder outline-none"
          />
          <input
            value={draftTime}
            onChange={(e) => setDraftTime(e.target.value)}
            onPointerDown={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            placeholder="18:00"
            className="w-16 rounded-xl border border-glass-border bg-glass-subtle px-2 py-1 text-center font-tabular text-[11px] text-fg-primary placeholder:text-fg-placeholder outline-none"
          />
          <button
            type="submit"
            onPointerDown={(e) => e.stopPropagation()}
            className="rounded-xl px-3 py-1 text-[11px] font-bold transition hover:opacity-90"
            style={{ backgroundColor: activeTone.hex, color: activeTone.textColor }}
          >
            {t('common:actions.save')}
          </button>
        </form>
      )}

      {/* Checklist Items */}
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto pr-0.5 [scrollbar-width:none]">
        {todos.length === 0 ? (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              setAddingTask(true);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex h-full w-full items-center justify-center rounded-xl text-[11.5px] text-fg-muted transition hover:bg-glass-subtle hover:text-fg-secondary"
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {t('dynamic-island:notchHub.addTask')}
          </button>
        ) : (
          todos.map((item) => {
            const hasTime =
              item.timeRange &&
              item.timeRange !== 'Anytime' &&
              item.timeRange !== 'Today';
            return (
              <div
                key={item.id}
                onClick={(e) => {
                  e.stopPropagation();
                  onActivity();
                  toggleTodo(item.id);
                }}
                onPointerDown={(e) => e.stopPropagation()}
                className="group flex cursor-pointer items-center justify-between gap-2.5 rounded-xl px-1.5 py-1 transition hover:bg-glass-subtle"
              >
                <div className="flex min-w-0 items-center gap-2.5">
                  <span
                    className={`flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-md border transition ${
                      item.completed ? 'border-transparent shadow-sm' : 'border-glass-border-strong bg-transparent'
                    }`}
                    style={
                      item.completed
                        ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                        : undefined
                    }
                  >
                    {item.completed && <Check className="h-3 w-3 stroke-[3]" />}
                  </span>
                  <span
                    className={`truncate text-[12.5px] font-medium ${
                      item.completed ? 'text-fg-disabled line-through' : 'text-fg-primary'
                    }`}
                  >
                    {item.title}
                  </span>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {hasTime && (
                    <span
                      className="rounded-full px-2 py-0.5 font-tabular text-[10px] font-semibold"
                      style={{ backgroundColor: activeTone.softBg, color: activeTone.hex }}
                    >
                      {item.timeRange.split('-')[0]}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onActivity();
                      deleteTodo(item.id);
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    aria-label="Delete task"
                    className="rounded-full p-1 text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-danger"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

    </div>
  );
}
