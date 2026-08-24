import { useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import type { EpubChapter } from '../types/reader';

export interface UseEpubScrollProgressOptions {
  containerRef: RefObject<HTMLElement | null>;
  chapters: EpubChapter[];
  currentChapterIndex: number;
  onScrollProgress(progress: number): void;
  persistProgress(progress: number, currentLocation?: string, chapterIndex?: number): void;
  initialLocation?: string;
  /**
   * When a pending in-chapter anchor is queued, chapter changes should not
   * force the scroll container back to the top before the anchor scroll runs.
   */
  pendingAnchor?: string | null;
}

/**
 * useEpubScrollProgress
 *
 * Owns the EPUB viewer's scroll progress tracking (weighted by chapter
 * length), rAF throttling, initial scroll restore, and chapter-change
 * progress persistence.
 */
export function useEpubScrollProgress(options: UseEpubScrollProgressOptions): {
  chapterLengths: number[];
  totalBookLength: number;
  restoreInitialScroll(): void;
} {
  const {
    containerRef,
    chapters,
    currentChapterIndex,
    onScrollProgress,
    persistProgress,
    initialLocation,
    pendingAnchor,
  } = options;

  const isInitialScrollApplied = useRef(false);
  const prevChapterIndexRef = useRef(currentChapterIndex);
  const prevChaptersRef = useRef(chapters);
  const scrollRafPendingRef = useRef<number | null>(null);
  const restoreTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Calculate cumulative character lengths for weighted EPUB reading progress
  const chapterLengths = useMemo(() => {
    return chapters.map(c => Math.max(1, (c.htmlContent || '').length));
  }, [chapters]);

  const totalBookLength = useMemo(() => {
    return chapterLengths.reduce((sum, len) => sum + len, 0);
  }, [chapterLengths]);

  // Handle scroll progress within current chapter and across the whole book with rAF throttling
  const handleScroll = useCallback(() => {
    if (scrollRafPendingRef.current !== null) return;

    scrollRafPendingRef.current = requestAnimationFrame(() => {
      scrollRafPendingRef.current = null;
      if (!containerRef.current || chapters.length === 0) return;

      const container = containerRef.current;
      const { scrollTop, scrollHeight, clientHeight } = container;
      const maxScroll = scrollHeight - clientHeight;
      const chapterScrollRatio = maxScroll > 0 ? scrollTop / maxScroll : 0;

      let totalProgress = 0;
      if (totalBookLength > 0) {
        const accumulatedChars = chapterLengths
          .slice(0, currentChapterIndex)
          .reduce((sum, len) => sum + len, 0);
        const currentChapterChars = chapterLengths[currentChapterIndex] || 1;
        totalProgress =
          ((accumulatedChars + chapterScrollRatio * currentChapterChars) / totalBookLength) * 100;
      } else {
        totalProgress = ((currentChapterIndex + chapterScrollRatio) / chapters.length) * 100;
      }

      const clampedProgress = Math.min(100, Math.max(0, totalProgress));
      onScrollProgress(clampedProgress);
      persistProgress(clampedProgress, (chapterScrollRatio * 100).toFixed(2), currentChapterIndex);
    });
  }, [
    currentChapterIndex,
    chapters.length,
    chapterLengths,
    totalBookLength,
    onScrollProgress,
    persistProgress,
    containerRef,
  ]);

  // Bind scroll handling directly to the container, matching React's onScroll
  // attachment timing for the viewer's scroll container.
  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    container.addEventListener('scroll', handleScroll);
    return () => container.removeEventListener('scroll', handleScroll);
  }, [containerRef, handleScroll]);

  // Clean up pending scroll rAF and restore timer on unmount
  useEffect(() => {
    return () => {
      if (scrollRafPendingRef.current !== null) {
        cancelAnimationFrame(scrollRafPendingRef.current);
        scrollRafPendingRef.current = null;
      }
      if (restoreTimerRef.current !== null) {
        clearTimeout(restoreTimerRef.current);
        restoreTimerRef.current = null;
      }
    };
  }, []);

  // Cancel a pending scroll rAF when the chapter changes so a stale callback
  // cannot persist the previous chapter's progress into the newly opened chapter.
  useEffect(() => {
    return () => {
      if (scrollRafPendingRef.current !== null) {
        cancelAnimationFrame(scrollRafPendingRef.current);
        scrollRafPendingRef.current = null;
      }
    };
  }, [currentChapterIndex]);

  // Restore initial scroll position if specified, or mark as applied if not specified
  const restoreInitialScroll = useCallback(() => {
    if (isInitialScrollApplied.current) return;

    if (!initialLocation) {
      isInitialScrollApplied.current = true;
      return;
    }

    if (containerRef.current) {
      const percent = parseFloat(initialLocation);
      if (!isNaN(percent)) {
        if (restoreTimerRef.current !== null) {
          clearTimeout(restoreTimerRef.current);
        }
        restoreTimerRef.current = setTimeout(() => {
          restoreTimerRef.current = null;
          if (containerRef.current) {
            const { scrollHeight, clientHeight } = containerRef.current;
            containerRef.current.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
            isInitialScrollApplied.current = true;
          }
        }, 120);
      } else {
        isInitialScrollApplied.current = true;
      }
    }
  }, [containerRef, initialLocation]);

  // When a completely different book is loaded, the chapters array identity
  // changes. Even if currentChapterIndex stays the same (e.g. both books open
  // at chapter 0), the old book's "initial scroll applied" state must be reset
  // so the new book's saved location is restored instead of keeping old scroll.
  useEffect(() => {
    if (prevChaptersRef.current !== chapters) {
      prevChaptersRef.current = chapters;
      prevChapterIndexRef.current = currentChapterIndex;
      isInitialScrollApplied.current = false;
      if (containerRef.current) {
        containerRef.current.scrollTop = 0;
      }
      restoreInitialScroll();
    }
  }, [chapters, currentChapterIndex, restoreInitialScroll, containerRef]);

  useEffect(() => {
    restoreInitialScroll();
    return () => {
      if (restoreTimerRef.current !== null) {
        clearTimeout(restoreTimerRef.current);
        restoreTimerRef.current = null;
      }
    };
  }, [restoreInitialScroll, currentChapterIndex]);

  // Scroll to top and persist chapter position when chapter changes (after initial restore)
  useEffect(() => {
    if (prevChapterIndexRef.current !== currentChapterIndex) {
      prevChapterIndexRef.current = currentChapterIndex;
      if (containerRef.current && isInitialScrollApplied.current) {
        if (!pendingAnchor) {
          containerRef.current.scrollTop = 0;
        }
        if (chapters.length > 0) {
          let totalProgress = 0;
          if (totalBookLength > 0) {
            const accumulatedChars = chapterLengths
              .slice(0, currentChapterIndex)
              .reduce((sum, len) => sum + len, 0);
            totalProgress = (accumulatedChars / totalBookLength) * 100;
          } else {
            totalProgress = (currentChapterIndex / chapters.length) * 100;
          }
          const clampedProgress = Math.min(100, Math.max(0, totalProgress));
          onScrollProgress(clampedProgress);
          persistProgress(clampedProgress, '0', currentChapterIndex);
        }
      }
    }
  }, [
    currentChapterIndex,
    chapters.length,
    chapterLengths,
    totalBookLength,
    onScrollProgress,
    persistProgress,
    pendingAnchor,
    containerRef,
  ]);

  return {
    chapterLengths,
    totalBookLength,
    restoreInitialScroll,
  };
}
