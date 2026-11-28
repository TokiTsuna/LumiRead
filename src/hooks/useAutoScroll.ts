import { getReaderScrollMetrics } from '@/utils/readerScroll';
import { useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import type { ReaderViewportHandle, ViewportReadingMode } from '@/types/viewport';
import { showToast } from '@/utils/toastBus';

export const MIN_AUTO_SCROLL_SPEED = 15;
export const MAX_AUTO_SCROLL_SPEED = 200;

export interface UseAutoScrollOptions {
  getViewport: () => ReaderViewportHandle | null;
  sessionKey: string | null;
  readingMode: ViewportReadingMode;
  suspended: boolean;
}

interface AutoScrollRun {
  sessionKey: string;
  viewport: ReaderViewportHandle;
  container: HTMLElement;
}

interface AutoScrollControls {
  isRunning: boolean;
  speed: number;
  setSpeed(value: number): void;
  toggle(): void;
}

function isAtBottom(container: HTMLElement): boolean {
  const { offset, extent } = getReaderScrollMetrics(container);
  return offset >= extent - 2;
}

export function useAutoScroll({
  getViewport,
  sessionKey,
  readingMode,
  suspended,
}: UseAutoScrollOptions): AutoScrollControls {
  const [speed, updateSpeed] = useState(45);
  const [run, setRun] = useState<AutoScrollRun | null>(null);
  const stop = useRef<(() => void) | null>(null);
  const readSpeed = useEffectEvent(() => speed);

  // A modal, new session, or mode change invalidates the run without auto-resuming later.
  if (run && (run.sessionKey !== sessionKey || suspended || readingMode !== 'scroll')) {
    setRun(null);
  }

  useLayoutEffect(() => {
    if (!run) return;
    const { viewport, container } = run;
    const doc = container.ownerDocument;
    const manualInputs = ['wheel', 'pointerdown', 'touchstart'] as const;
    let frame: number | undefined;
    let previousTime = performance.now();
    let expectedTop = getReaderScrollMetrics(container).offset;
    let remainder = 0;

    function dispose(): void {
      if (frame !== undefined) cancelAnimationFrame(frame);
      frame = undefined;
      for (const event of manualInputs) container.removeEventListener(event, pause, true);
      container.removeEventListener('scroll', onScroll);
      doc.removeEventListener('visibilitychange', onVisibilityChange);
      if (stop.current === dispose) stop.current = null;
    }

    function pause(): void {
      dispose();
      setRun(current => (current === run ? null : current));
    }

    const positionChanged = () =>
      Math.abs(getReaderScrollMetrics(container).offset - expectedTop) > 0.5;
    function onScroll(): void {
      // Native scrollbar drags can move the viewport without delivering a pointer event.
      if (positionChanged() || isAtBottom(container)) pause();
    }

    function onVisibilityChange(): void {
      if (doc.hidden) pause();
    }

    function advance(): void {
      frame = undefined;
      if (
        getViewport() !== viewport ||
        viewport.getScrollContainer() !== container ||
        positionChanged() ||
        isAtBottom(container)
      ) {
        pause();
        return;
      }

      const now = performance.now();
      remainder += ((now - previousTime) * readSpeed()) / 1000;
      previousTime = now;
      // Chromium can round each scrollBy call to whole pixels. Retain fractions between frames.
      const delta = Math.floor(remainder);
      if (delta > 0) {
        remainder -= delta;
        viewport.scrollBy(delta, false);
        expectedTop = getReaderScrollMetrics(container).offset;
      }

      if (isAtBottom(container)) pause();
      else frame = requestAnimationFrame(advance);
    }

    stop.current = dispose;
    for (const event of manualInputs) {
      container.addEventListener(event, pause, { passive: true, capture: true });
    }
    container.addEventListener('scroll', onScroll, { passive: true });
    doc.addEventListener('visibilitychange', onVisibilityChange);
    frame = requestAnimationFrame(advance);
    return dispose;
  }, [getViewport, run]);

  function toggle(): void {
    if (run) {
      stop.current?.();
      setRun(null);
      return;
    }
    if (!sessionKey || suspended) return;
    const viewport = getViewport();
    if (readingMode !== 'scroll' || viewport?.readingMode === 'paginated') {
      showToast('请先切换到连续滚动模式');
      return;
    }
    const container = viewport?.getScrollContainer();
    if (!viewport || !container || isAtBottom(container)) return;
    setRun({ sessionKey, viewport, container });
  }

  return {
    isRunning: run !== null,
    speed,
    setSpeed(value) {
      if (Number.isFinite(value)) {
        updateSpeed(Math.max(MIN_AUTO_SCROLL_SPEED, Math.min(MAX_AUTO_SCROLL_SPEED, value)));
      }
    },
    toggle,
  };
}
