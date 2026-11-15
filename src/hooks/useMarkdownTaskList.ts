import { useCallback } from 'react';
import type { RefObject } from 'react';
import { useMarkdownBookState } from '@/hooks/useMarkdownBookState';

function isTaskIndex(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

export interface UseMarkdownTaskListOptions {
  contentRef: RefObject<HTMLElement | null>;
  resetKey?: string | number;
}

export interface UseMarkdownTaskListResult {
  restoreTaskState(): void;
  handleTaskChange(e: Event): void;
}

/**
 * useMarkdownTaskList
 *
 * Owns the checked state of Markdown task-list checkboxes for the viewer.
 * Restore persisted checkbox state when a book's base body mounts. Annotation
 * updates leave the input nodes and their live checked state untouched.
 */
export function useMarkdownTaskList(
  options: UseMarkdownTaskListOptions,
): UseMarkdownTaskListResult {
  const { contentRef, resetKey } = options;
  const { getState: getTaskState, persistState } = useMarkdownBookState(
    'tasks',
    resetKey,
    isTaskIndex,
  );

  const restoreTaskState = useCallback(() => {
    if (!contentRef.current) return;

    const taskState = getTaskState();
    const checkboxes = contentRef.current.querySelectorAll<HTMLInputElement>('.task-list-checkbox');
    checkboxes.forEach((cb, idx) => {
      // The DOM may be reused between books with identical Markdown content.
      const isChecked = taskState.get(idx) ?? cb.defaultChecked;
      cb.checked = isChecked;
      const contentDiv = cb.closest('.task-list-item')?.querySelector('.task-content');
      contentDiv?.classList.toggle('line-through', isChecked);
      contentDiv?.classList.toggle('opacity-60', isChecked);
    });
  }, [contentRef, getTaskState]);

  const handleTaskChange = useCallback(
    (e: Event) => {
      const target = e.target as HTMLInputElement;
      if (!target.classList.contains('task-list-checkbox')) return;

      const itemLi = target.closest('.task-list-item');
      const contentDiv = itemLi?.querySelector('.task-content');
      const allCheckboxes = Array.from(
        contentRef.current?.querySelectorAll('.task-list-checkbox') || [],
      );
      const taskIdx = allCheckboxes.indexOf(target);
      if (taskIdx !== -1) {
        getTaskState().set(taskIdx, target.checked);
        persistState();
      }
      if (contentDiv) {
        if (target.checked) {
          contentDiv.classList.add('line-through', 'opacity-60');
        } else {
          contentDiv.classList.remove('line-through', 'opacity-60');
        }
      }
    },
    [contentRef, getTaskState, persistState],
  );

  return {
    restoreTaskState,
    handleTaskChange,
  };
}
