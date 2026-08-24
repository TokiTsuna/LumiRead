import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';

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
 * State is keyed by the checkbox's DOM order index so it survives content
 * re-renders as long as the generated DOM order remains stable.
 */
export function useMarkdownTaskList(
  options: UseMarkdownTaskListOptions,
): UseMarkdownTaskListResult {
  const { contentRef, resetKey } = options;
  const taskStateRef = useRef<Map<number, boolean>>(new Map());

  // Clear task states when the active book changes.
  useEffect(() => {
    taskStateRef.current.clear();
  }, [resetKey]);

  const restoreTaskState = useCallback(() => {
    if (!contentRef.current) return;

    if (taskStateRef.current.size > 0) {
      const checkboxes =
        contentRef.current.querySelectorAll<HTMLInputElement>('.task-list-checkbox');
      checkboxes.forEach((cb, idx) => {
        const isChecked = taskStateRef.current.get(idx);
        if (isChecked !== undefined) {
          cb.checked = isChecked;
          const itemLi = cb.closest('.task-list-item');
          const contentDiv = itemLi?.querySelector('.task-content');
          if (contentDiv) {
            if (isChecked) {
              contentDiv.classList.add('line-through', 'opacity-60');
            } else {
              contentDiv.classList.remove('line-through', 'opacity-60');
            }
          }
        }
      });
    }
  }, [contentRef]);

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
        taskStateRef.current.set(taskIdx, target.checked);
      }
      if (contentDiv) {
        if (target.checked) {
          contentDiv.classList.add('line-through', 'opacity-60');
        } else {
          contentDiv.classList.remove('line-through', 'opacity-60');
        }
      }
    },
    [contentRef],
  );

  return {
    restoreTaskState,
    handleTaskChange,
  };
}
