import { useRef, type KeyboardEvent, type PointerEvent, type ReactElement } from 'react';
import {
  clampSidebarWidth,
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
} from '@/contexts/UIContext';

interface SidebarResizeHandleProps {
  width: number;
  onWidthChange: (width: number) => void;
}

export function SidebarResizeHandle({
  width,
  onWidthChange,
}: SidebarResizeHandleProps): ReactElement {
  const drag = useRef<{ pointerId: number; startX: number; startWidth: number } | null>(null);

  function start(event: PointerEvent<HTMLDivElement>): void {
    if (event.button !== 0 || drag.current) return;
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    drag.current = { pointerId: event.pointerId, startX: event.clientX, startWidth: width };
    handle.parentElement?.style.setProperty('--sidebar-committed-width', `${width}px`);
    handle.parentElement?.setAttribute('data-resizing', '');
  }

  function preview(event: PointerEvent<HTMLDivElement>): number {
    const handle = event.currentTarget;
    const current = drag.current;
    const next = current
      ? clampSidebarWidth(current.startWidth + event.clientX - current.startX)
      : width;
    handle.parentElement?.style.setProperty('--sidebar-width', `${next}px`);
    handle.setAttribute('aria-valuenow', String(next));
    return next;
  }

  function cancel(event: PointerEvent<HTMLDivElement>): void {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    preview(event);
    endPreview(event.currentTarget);
  }

  function endPreview(handle: HTMLDivElement): void {
    handle.parentElement?.removeAttribute('data-resizing');
    handle.parentElement?.style.removeProperty('--sidebar-committed-width');
  }

  function resizeWithKeyboard(event: KeyboardEvent<HTMLDivElement>): void {
    const next =
      event.key === 'Home'
        ? MIN_SIDEBAR_WIDTH
        : event.key === 'End'
          ? MAX_SIDEBAR_WIDTH
          : event.key === 'ArrowLeft'
            ? width - 10
            : event.key === 'ArrowRight'
              ? width + 10
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    event.stopPropagation();
    if (!drag.current) onWidthChange(next);
  }

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label="调整侧边栏宽度"
      aria-valuemin={MIN_SIDEBAR_WIDTH}
      aria-valuemax={MAX_SIDEBAR_WIDTH}
      aria-valuenow={width}
      tabIndex={0}
      className="absolute inset-y-0 right-0 z-10 hidden w-1 cursor-col-resize touch-none hover:bg-m3e-primary/30 focus-visible:bg-m3e-primary md:block"
      onPointerDown={start}
      onPointerMove={event => {
        if (drag.current?.pointerId === event.pointerId) preview(event);
      }}
      onPointerUp={event => {
        if (drag.current?.pointerId !== event.pointerId) return;
        const next = preview(event);
        drag.current = null;
        endPreview(event.currentTarget);
        if (next !== width) onWidthChange(next);
      }}
      onPointerCancel={cancel}
      onLostPointerCapture={cancel}
      onDoubleClick={() => onWidthChange(DEFAULT_SIDEBAR_WIDTH)}
      onKeyDown={resizeWithKeyboard}
    />
  );
}
