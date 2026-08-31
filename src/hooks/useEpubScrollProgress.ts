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

  // M28：initialLocation 冻结为挂载/换书时刻的值。若直接依赖 props，每次
  // 进度落库（1.5s 节流）都会让 restoreInitialScroll 引用重建 → 其 effect
  // 的 cleanup 反复清掉待执行的恢复定时器 → 定时器可能拿着旧位置执行，
  // 把视图拽回用户早已滚过的位置。书切换时（chapters 引用变化）更新 ref。
  const initialLocationRef = useRef(initialLocation);

  // Calculate cumulative character lengths for weighted EPUB reading progress
  const chapterLengths = useMemo(() => {
    return chapters.map(c => Math.max(1, (c.htmlContent || '').length));
  }, [chapters]);

  const totalBookLength = useMemo(() => {
    return chapterLengths.reduce((sum, len) => sum + len, 0);
  }, [chapterLengths]);

  // Handle scroll progress within current chapter and across the whole book with rAF throttling
  const handleScroll = useCallback(() => {
    // M28：用户在恢复定时器触发前已主动滚动（scrollTop 为正值）——用户意图
    // 优先，取消待执行的恢复，避免视图被拽回保存位置。恢复自身的 scrollTop
    // 赋值发生在定时器执行后（timer 已清空）；切书流程的 scrollTop=0 赋值
    // 不会命中 >0 判定，因此新书恢复不受影响。
    if (
      restoreTimerRef.current !== null &&
      !isInitialScrollApplied.current &&
      (containerRef.current?.scrollTop ?? 0) > 0
    ) {
      clearTimeout(restoreTimerRef.current);
      restoreTimerRef.current = null;
      isInitialScrollApplied.current = true;
    }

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

  // Restore initial scroll position if specified, or mark as applied if not specified.
  // M28：读取冻结的 initialLocationRef（仅依赖 containerRef），引用稳定，调用
  // 它的 effect 不会随进度落库反复重跑清理定时器。
  const restoreInitialScroll = useCallback(() => {
    if (isInitialScrollApplied.current) return;

    const frozenLocation = initialLocationRef.current;
    if (!frozenLocation) {
      isInitialScrollApplied.current = true;
      return;
    }

    if (containerRef.current) {
      const percent = parseFloat(frozenLocation);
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
  }, [containerRef]);

  // When a completely different book is loaded, the chapters array identity
  // changes. Even if currentChapterIndex stays the same (e.g. both books open
  // at chapter 0), the old book's "initial scroll applied" state must be reset
  // so the new book's saved location is restored instead of keeping old scroll.
  // M28：换书时同步冻结位置 ref 为新书的保存位置（currentBook 与解析结果
  // 在同一批更新中提交，此刻读取的 initialLocation 即新书位置）。
  useEffect(() => {
    if (prevChaptersRef.current !== chapters) {
      prevChaptersRef.current = chapters;
      prevChapterIndexRef.current = currentChapterIndex;
      initialLocationRef.current = initialLocation;
      isInitialScrollApplied.current = false;
      if (containerRef.current) {
        containerRef.current.scrollTop = 0;
      }
      restoreInitialScroll();
    }
  }, [chapters, currentChapterIndex, restoreInitialScroll, containerRef, initialLocation]);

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
