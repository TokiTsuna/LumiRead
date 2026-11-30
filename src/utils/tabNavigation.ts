import type { KeyboardEvent } from 'react';

/** Automatically activated WAI-ARIA tab list, horizontal by default. */
export function handleTabListKeyDown(event: KeyboardEvent<HTMLElement>): void {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const tabs = Array.from(
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]:not([disabled])'),
  );
  const current = tabs.findIndex(tab => tab === event.target);
  if (current < 0) return;
  const vertical = event.currentTarget.getAttribute('aria-orientation') === 'vertical';
  let next: number;
  switch (event.key) {
    case vertical ? 'ArrowDown' : 'ArrowRight':
      next = (current + 1) % tabs.length;
      break;
    case vertical ? 'ArrowUp' : 'ArrowLeft':
      next = (current + tabs.length - 1) % tabs.length;
      break;
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = tabs.length - 1;
      break;
    default:
      return;
  }
  event.preventDefault();
  tabs[next].focus();
  tabs[next].click();
}
