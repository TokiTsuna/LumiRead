import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { useSafeTimeout } from './useSafeTimeout';
import { findActiveHeadingId } from '../utils/readerNavigation';

export interface UseMarkdownScrollProgressOptions {
  containerRef: RefObject<HTMLElement | null>;
  contentRef: RefObject<HTMLElement | null>;
  onScrollProgress(progress: number): void;
  persistProgress(progress: number, currentLocation?: string): void;
  onActiveHeadingChange(headingId: string): void;
  initialScrollPosition?: string;
  /**
   * Content version used to retry the initial scroll restore if the rendered
   * content changes (e.g. highlight/search injection) before the restore timer
   * fires, and to rebuild the ScrollSpy heading-position cache.
   */
  contentVersion?: string;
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
  } = options;

  const rafPendingRef = useRef<number | null>(null);
  const isInitialScrollApplied = useRef(false);
  const { safeSetTimeout } = useSafeTimeout();
  const headingPositionsRef = useRef<{ id: string; top: number }[]>([]);
  const lastActiveIdRef = useRef<string | null>(null);
  const lastProgressIntRef = useRef<number>(-1);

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
    const containerTop = container.getBoundingClientRect().top;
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
        top: heading.getBoundingClientRect().top - containerTop + container.scrollTop,
      });
    });
    headingPositionsRef.current = positions;
    lastActiveIdRef.current = null;
  }, [containerRef, contentRef]);

  const handleScroll = useCallback(() => {
    if (rafPendingRef.current !== null) return;

    rafPendingRef.current = requestAnimationFrame(() => {
      rafPendingRef.current = null;
      if (!containerRef.current || !contentRef.current) return;

      const container = containerRef.current;
      const { scrollTop, scrollHeight, clientHeight } = container;

      // 1. Calculate reading progress percentage
      const maxScroll = scrollHeight - clientHeight;
      const progress = maxScroll > 0 ? (scrollTop / maxScroll) * 100 : 0;

      // Throttle the progress state update to whole-percent changes so the
      // progress bar (and its consumers) don't re-render every frame.
      const progressInt = Math.round(progress);
      if (progressInt !== lastProgressIntRef.current) {
        lastProgressIntRef.current = progressInt;
        onScrollProgress(progress);
      }
      // Persist still keeps the precise 2-decimal location for scroll restore;
      // the write itself is already throttled by ReaderContext (200ms quiet /
      // 1500ms continuous).
      persistProgress(progress, progress.toFixed(2));

      // 2. ScrollSpy: locate the active heading from cached positions — pure
      // arithmetic, no forced layout.
      const activeId = findActiveHeadingId(headingPositionsRef.current, scrollTop, 120);
      if (activeId && activeId !== lastActiveIdRef.current) {
        lastActiveIdRef.current = activeId;
        onActiveHeadingChange(activeId);
      }
    });
  }, [containerRef, contentRef, onActiveHeadingChange, onScrollProgress, persistProgress]);

  // Bind scroll handling directly to the container during the layout phase,
  // matching React's onScroll attachment timing. The hook owns the event
  // binding so callers only need to pass the ref and callbacks.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.addEventListener('scroll', handleScroll);
    return () => container.removeEventListener('scroll', handleScroll);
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
  useEffect(() => {
    const content = contentRef.current;
    if (!content || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => rebuildHeadingCache());
    observer.observe(content);
    return () => observer.disconnect();
  }, [contentRef, rebuildHeadingCache]);

  // Restore initial scroll position once per mounted viewer instance.
  useEffect(() => {
    if (initialScrollPosition && !isInitialScrollApplied.current && containerRef.current) {
      const percent = parseFloat(initialScrollPosition);
      if (!isNaN(percent)) {
        safeSetTimeout(() => {
          if (containerRef.current) {
            const { scrollHeight, clientHeight } = containerRef.current;
            containerRef.current.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
            isInitialScrollApplied.current = true;
          }
        }, 100);
      }
    }
  }, [initialScrollPosition, containerRef, safeSetTimeout, contentVersion]);
}
