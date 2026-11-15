import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { findActiveHeadingId } from '../utils/readerNavigation';
import {
  observeReaderScroll,
  isReaderScrollPending,
  restoreReaderScroll,
  scrollReaderToRatio,
} from '@/utils/readerScroll';

export interface UseMarkdownScrollProgressOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  onScrollProgress(progress: number): void;
  persistProgress(progress: number, currentLocation?: string): void;
  onActiveHeadingChange(headingId: string): void;
  initialScrollPosition?: string;
  /** Sanitized body version used to cancel obsolete layout work. */
  contentVersion?: string;
  scrollAxis?: 'vertical' | 'horizontal';
}

/**
 * useMarkdownScrollProgress
 *
 * Owns the Markdown viewer's scroll progress tracking and ScrollSpy heading
 * detection, throttled through requestAnimationFrame. It also restores the
 * initial scroll position once per mounted viewer instance.
 *
 * Performance: heading positions are cached (and refreshed on content/resize
 * changes) so the per-frame scroll handler does pure arithmetic instead of
 * calling getBoundingClientRect() on every heading — the latter forces a
 * synchronous reflow on every scroll frame and janks on large documents.
 *
 * The scroll listener is bound once. Callbacks (persistProgress /
 * onScrollProgress / onActiveHeadingChange) are read through a ref, so a new
 * callback identity from a context value rebuild no longer rebinds the
 * listener on every progress save (≤1.5s).
 */
export function useMarkdownScrollProgress(options: UseMarkdownScrollProgressOptions): void {
  const {
    containerRef,
    contentRef,
    onScrollProgress,
    persistProgress,
    onActiveHeadingChange,
    initialScrollPosition,
    contentVersion,
    scrollAxis = 'vertical',
  } = options;

  const horizontal = scrollAxis === 'horizontal';
  const latestPercent = useRef<number | null>(null);
  const rafPendingRef = useRef<number | null>(null);
  const isInitialScrollApplied = useRef(false);
  const headingPositionsRef = useRef<{ id: string; top: number }[]>([]);
  const lastActiveIdRef = useRef<string | null>(null);
  const lastProgressIntRef = useRef<number>(-1);

  // 初始位置在挂载时冻结一次（Viewer 以 `${bookId}-${openSequence}`
  // 重挂载）。进度落库会更新 currentBook.currentLocation 并作为 prop 传入，
  // 冻结后这些高频 prop 变化不再参与恢复目标计算。
  const initialScrollPositionRef = useRef(initialScrollPosition);
  const cancelRestoreRef = useRef<(() => void) | null>(null);

  // 滚动回调读取最新 ref，避免进度保存引发监听反复重绑。
  const scrollCallbacksRef = useRef({ onScrollProgress, persistProgress, onActiveHeadingChange });
  useLayoutEffect(() => {
    scrollCallbacksRef.current = { onScrollProgress, persistProgress, onActiveHeadingChange };
  }, [onScrollProgress, persistProgress, onActiveHeadingChange]);

  // Cache heading positions in scroll coordinates once, then only rebuild when
  // the content or its layout changes. `top` = heading's distance from the
  // scroll container's content top (getBoundingClientRect is fine here — this
  // runs on rebuild, not on every scroll frame).
  const rebuildHeadingCache = useCallback(() => {
    const container = containerRef.current;
    const content = contentRef.current;
    if (!container || !content) {
      headingPositionsRef.current = [];
      return;
    }
    const containerTop = container.getBoundingClientRect()[horizontal ? 'left' : 'top'];
    const headings = content.querySelectorAll<HTMLElement>('.reader-heading');
    const positions: { id: string; top: number }[] = [];
    headings.forEach(heading => {
      if (
        heading.offsetParent === null ||
        (heading.offsetWidth === 0 && heading.offsetHeight === 0)
      ) {
        return;
      }
      positions.push({
        id: heading.id,
        top:
          heading.getBoundingClientRect()[horizontal ? 'left' : 'top'] -
          containerTop +
          (horizontal ? container.scrollLeft : container.scrollTop),
      });
    });
    headingPositionsRef.current = positions;
    lastActiveIdRef.current = null;
  }, [containerRef, contentRef, horizontal]);

  const handleScroll = useCallback(() => {
    const current = containerRef.current;
    if (
      current &&
      cancelRestoreRef.current &&
      !isReaderScrollPending(current) &&
      current[horizontal ? 'scrollLeft' : 'scrollTop'] > 0
    ) {
      cancelRestoreRef.current();
      cancelRestoreRef.current = null;
      isInitialScrollApplied.current = true;
    }
    if (rafPendingRef.current !== null) return;

    rafPendingRef.current = requestAnimationFrame(() => {
      rafPendingRef.current = null;
      const container = containerRef.current;
      const content = contentRef.current;
      if (!container || !content || isReaderScrollPending(container)) return;

      const scrollTop = horizontal ? container.scrollLeft : container.scrollTop;
      const scrollHeight = horizontal ? container.scrollWidth : container.scrollHeight;
      const clientHeight = horizontal ? container.clientWidth : container.clientHeight;

      // 1. Calculate reading progress percentage
      const maxScroll = scrollHeight - clientHeight;
      const progress = maxScroll > 0 ? (scrollTop / maxScroll) * 100 : 0;
      latestPercent.current = progress;

      const {
        onScrollProgress: notifyScrollProgress,
        persistProgress: persist,
        onActiveHeadingChange: notifyActiveHeadingChange,
      } = scrollCallbacksRef.current;

      // Throttle the progress state update to whole-percent changes so the
      // progress bar (and its consumers) don't re-render every frame.
      const progressInt = Math.round(progress);
      if (progressInt !== lastProgressIntRef.current) {
        lastProgressIntRef.current = progressInt;
        notifyScrollProgress(progress);
      }
      // Persist still keeps the precise 2-decimal location for scroll restore;
      // the write itself is already throttled by ReaderContext (200ms quiet /
      // 1500ms continuous).
      persist(progress, progress.toFixed(2));

      // 2. ScrollSpy: locate the active heading from cached positions — pure
      // arithmetic, no forced layout.
      const activeId = findActiveHeadingId(headingPositionsRef.current, scrollTop, 120);
      if (activeId && activeId !== lastActiveIdRef.current) {
        lastActiveIdRef.current = activeId;
        notifyActiveHeadingChange(activeId);
      }
    });
  }, [containerRef, contentRef, horizontal]);

  // Bind scroll handling directly to the container during the layout phase,
  // matching React's onScroll attachment timing. The hook owns the event
  // binding so callers only need to pass the ref and callbacks.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    return observeReaderScroll(container, handleScroll, () => {
      cancelRestoreRef.current?.();
      cancelRestoreRef.current = null;
      isInitialScrollApplied.current = true;
    });
  }, [containerRef, handleScroll]);

  // Clean up pending animation frame on unmount.
  useEffect(() => {
    return () => {
      if (rafPendingRef.current !== null) {
        cancelAnimationFrame(rafPendingRef.current);
      }
    };
  }, []);

  // Rebuild the heading-position cache when the content changes.
  useLayoutEffect(() => {
    rebuildHeadingCache();
  }, [rebuildHeadingCache, contentVersion]);

  // Rebuild the cache when the content's size changes — font size, max width,
  // sidebar toggle (narrower reading pane), or window resize all shift heading
  // positions without changing the content itself.
  //
  // Hydration, images and folding can resize repeatedly in one frame.
  // Coalesce those notifications while avoiding repeated heading layout reads.
  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === 'undefined') return;

    let resizeFrame: number | null = null;
    let lastObservedSize: { width: number; height: number } | null = null;

    const observer = new ResizeObserver(entries => {
      const rect = entries[entries.length - 1]?.contentRect;
      if (rect) {
        if (
          lastObservedSize &&
          rect.width === lastObservedSize.width &&
          rect.height === lastObservedSize.height
        ) {
          return;
        }
        lastObservedSize = { width: rect.width, height: rect.height };
      }
      if (resizeFrame !== null) return;
      resizeFrame = requestAnimationFrame(() => {
        resizeFrame = null;
        rebuildHeadingCache();
      });
    });
    observer.observe(content);
    return () => {
      if (resizeFrame !== null) cancelAnimationFrame(resizeFrame);
      observer.disconnect();
    };
  }, [contentRef, rebuildHeadingCache]);

  const previousAxis = useRef(horizontal);
  useLayoutEffect(() => {
    if (previousAxis.current === horizontal) return;
    previousAxis.current = horizontal;
    const container = containerRef.current;
    if (!container || !isInitialScrollApplied.current) return;
    const percent = latestPercent.current ?? parseFloat(initialScrollPositionRef.current || '0');
    scrollReaderToRatio(container, percent / 100, horizontal ? 'horizontal' : 'vertical');
    lastProgressIntRef.current = -1;
  }, [horizontal, containerRef]);

  // Restore after the matching DOM commit and real font readiness, never after a guessed delay.
  useLayoutEffect(() => {
    if (isInitialScrollApplied.current) return;
    const percent = Number.parseFloat(initialScrollPositionRef.current ?? '');
    if (!Number.isFinite(percent)) {
      isInitialScrollApplied.current = true;
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const cancel = restoreReaderScroll(
      container,
      percent / 100,
      horizontal ? 'horizontal' : 'vertical',
      () => {
        cancelRestoreRef.current = null;
        isInitialScrollApplied.current = true;
      },
    );
    cancelRestoreRef.current = cancel;
    return () => {
      cancel();
      cancelRestoreRef.current = null;
    };
  }, [containerRef, contentVersion, horizontal]);
}
