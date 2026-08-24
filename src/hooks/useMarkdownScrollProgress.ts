import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { useSafeTimeout } from './useSafeTimeout';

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
   * fires. Without this, a stale scrollHeight could permanently lose the saved
   * position.
   */
  contentVersion?: string;
}

/**
 * useMarkdownScrollProgress
 *
 * Owns the Markdown viewer's scroll progress tracking and ScrollSpy heading
 * detection, throttled through requestAnimationFrame. It also restores the
 * initial scroll position once per mounted viewer instance.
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
      onScrollProgress(progress);
      persistProgress(progress, progress.toFixed(2));

      // 2. ScrollSpy for Active Heading
      const headings = contentRef.current.querySelectorAll<HTMLElement>('.reader-heading');
      if (headings.length === 0) return;

      let currentHeadingId = headings[0].id;
      const containerTop = container.getBoundingClientRect().top;

      for (let i = 0; i < headings.length; i++) {
        const heading = headings[i];
        if (
          heading.style.display === 'none' ||
          heading.offsetParent === null ||
          (heading.offsetWidth === 0 && heading.offsetHeight === 0)
        ) {
          continue;
        }
        const rect = heading.getBoundingClientRect();
        if (rect.top - containerTop <= 120) {
          currentHeadingId = heading.id;
        } else {
          break;
        }
      }

      if (currentHeadingId) {
        onActiveHeadingChange(currentHeadingId);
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
