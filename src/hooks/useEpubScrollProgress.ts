import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import {
  readScrollAxisRatio,
  useReaderScrollSync,
  type ScrollAxis,
  type ScrollFrameMetrics,
} from '@/hooks/reader/useReaderScrollSync';
import type { EpubChapter } from '@/types/reader';
import { getEpubChapterWeight } from '@/utils/htmlUtils';
import { scrollReaderToRatio } from '@/utils/readerScroll';

export type EpubScrollAxis = ScrollAxis;

export interface UseEpubScrollProgressOptions {
  containerRef: RefObject<HTMLElement | null>;
  chapters: EpubChapter[];
  currentChapterIndex: number;
  onScrollProgress(progress: number): void;
  persistProgress(progress: number, currentLocation?: string, chapterIndex?: number): void;
  initialLocation?: string;
  pendingAnchor?: string | null;
  scrollAxis?: EpubScrollAxis;
  bookId?: string;
  /** The requested chapter and the committed body must match before reading layout. */
  contentReady?: boolean;
  contentVersion?: string;
}

/**
 * EPUB 章节加权进度薄封装：
 * 底层 rAF 节流、整数百分比上报与字体屏障恢复委托给 useReaderScrollSync，
 * 本 Hook 仅维护章节权重前缀和、切章归零与横纵轴切换比例保留。
 */
export function useEpubScrollProgress({
  containerRef,
  chapters,
  currentChapterIndex,
  onScrollProgress,
  persistProgress,
  initialLocation,
  pendingAnchor,
  scrollAxis = 'vertical',
  bookId,
  contentReady = true,
  contentVersion,
}: UseEpubScrollProgressOptions): {
  chapterLengths: number[];
  totalBookLength: number;
  restoreInitialScroll(): void;
  captureReadingRatio(): void;
} {
  const chapterLengths = useMemo(
    () => chapters.map(chapter => getEpubChapterWeight(chapter, bookId)),
    [chapters, bookId],
  );
  const chapterPrefixSums = useMemo(() => {
    const sums = [0];
    let total = 0;
    for (const length of chapterLengths) {
      total += length;
      sums.push(total);
    }
    return sums;
  }, [chapterLengths]);
  const totalBookLength = chapterPrefixSums[chapterLengths.length];

  const appliedRef = useRef(false);
  const previousBookRef = useRef({ chapters, bookId });
  const previousChapterRef = useRef(currentChapterIndex);
  const previousAxisRef = useRef(scrollAxis);
  const readingRatioRef = useRef(0);
  const initialLocationRef = useRef(initialLocation);
  const callbacksRef = useRef({ onScrollProgress, persistProgress });
  const layoutRef = useRef({
    currentChapterIndex,
    chapterLengths,
    chapterPrefixSums,
    totalBookLength,
    contentReady,
  });

  useLayoutEffect(() => {
    callbacksRef.current = { onScrollProgress, persistProgress };
    layoutRef.current = {
      currentChapterIndex,
      chapterLengths,
      chapterPrefixSums,
      totalBookLength,
      contentReady,
    };
  }, [
    onScrollProgress,
    persistProgress,
    currentChapterIndex,
    chapterLengths,
    chapterPrefixSums,
    totalBookLength,
    contentReady,
  ]);

  const { cancelFrame, cancelRestore, startRestore, reportIntegerProgress, resetProgressThrottle } =
    useReaderScrollSync({
      containerRef,
      axis: scrollAxis,
      onUserInterrupt: () => {
        appliedRef.current = true;
      },
      onScrollFrame: ({ container, axis }: ScrollFrameMetrics) => {
        const layout = layoutRef.current;
        if (!layout.contentReady || !layout.chapterLengths.length) return;
        const ratio = readScrollAxisRatio(container, axis) ?? readingRatioRef.current;
        readingRatioRef.current = ratio;
        const preceding = layout.chapterPrefixSums[layout.currentChapterIndex] ?? 0;
        const progress =
          layout.totalBookLength > 0
            ? ((preceding + ratio * (layout.chapterLengths[layout.currentChapterIndex] || 1)) /
                layout.totalBookLength) *
              100
            : ((layout.currentChapterIndex + ratio) / layout.chapterLengths.length) * 100;
        const clamped = Math.max(0, Math.min(100, progress));
        reportIntegerProgress(clamped, callbacksRef.current.onScrollProgress);
        callbacksRef.current.persistProgress(
          clamped,
          (ratio * 100).toFixed(2),
          layout.currentChapterIndex,
        );
      },
    });

  const captureReadingRatio = useCallback(() => {
    const container = containerRef.current;
    if (!container || !contentReady) return;
    readingRatioRef.current = readScrollAxisRatio(container, scrollAxis) ?? readingRatioRef.current;
  }, [containerRef, contentReady, scrollAxis]);

  const reportProgress = useCallback(
    (progress: number, location: string, chapterIndex: number) => {
      reportIntegerProgress(progress, callbacksRef.current.onScrollProgress);
      callbacksRef.current.persistProgress(progress, location, chapterIndex);
    },
    [reportIntegerProgress],
  );

  // A frame from an old chapter must never persist into the next chapter or detached viewport.
  useLayoutEffect(
    () => () => {
      cancelFrame();
      cancelRestore();
    },
    [chapters, bookId, currentChapterIndex, scrollAxis, contentReady, cancelFrame, cancelRestore],
  );

  const restoreInitialScroll = useCallback(() => {
    if (appliedRef.current || !contentReady) return;
    const percent = Number.parseFloat(initialLocationRef.current ?? '');
    if (!Number.isFinite(percent) || pendingAnchor) {
      appliedRef.current = true;
      return;
    }
    const container = containerRef.current;
    if (!container) return;
    const ratio = Math.max(0, Math.min(1, percent / 100));
    startRestore(ratio, scrollAxis, () => {
      appliedRef.current = true;
      readingRatioRef.current = readScrollAxisRatio(container, scrollAxis) ?? ratio;
    });
  }, [containerRef, contentReady, scrollAxis, pendingAnchor, startRestore]);

  useLayoutEffect(() => {
    const changedAxis = previousAxisRef.current !== scrollAxis;
    previousAxisRef.current = scrollAxis;
    const changedBook =
      previousBookRef.current.chapters !== chapters || previousBookRef.current.bookId !== bookId;
    if (changedBook) {
      previousBookRef.current = { chapters, bookId };
      previousChapterRef.current = currentChapterIndex;
      initialLocationRef.current = initialLocation;
      appliedRef.current = false;
      readingRatioRef.current = 0;
      resetProgressThrottle();
      cancelRestore();
      const container = containerRef.current;
      if (container) scrollReaderToRatio(container, 0, scrollAxis);
    }
    if (!contentReady) return;
    if (previousChapterRef.current !== currentChapterIndex) {
      previousChapterRef.current = currentChapterIndex;
      cancelRestore();
      appliedRef.current = true;
      readingRatioRef.current = 0;
      const container = containerRef.current;
      if (container && !pendingAnchor) scrollReaderToRatio(container, 0, scrollAxis);
      const preceding = chapterPrefixSums[currentChapterIndex] ?? 0;
      const progress = totalBookLength > 0 ? (preceding / totalBookLength) * 100 : 0;
      reportProgress(progress, '0', currentChapterIndex);
    } else if (changedAxis && appliedRef.current && !pendingAnchor) {
      const container = containerRef.current;
      if (container) {
        if (scrollAxis === 'horizontal') container.scrollTop = 0;
        else container.scrollLeft = 0;
        scrollReaderToRatio(container, readingRatioRef.current, scrollAxis);
      }
    }
    restoreInitialScroll();
    return cancelRestore;
  }, [
    chapters,
    bookId,
    currentChapterIndex,
    initialLocation,
    contentReady,
    contentVersion,
    pendingAnchor,
    containerRef,
    scrollAxis,
    chapterPrefixSums,
    totalBookLength,
    restoreInitialScroll,
    cancelRestore,
    resetProgressThrottle,
    reportProgress,
  ]);

  return { chapterLengths, totalBookLength, restoreInitialScroll, captureReadingRatio };
}

export { useEpubScrollProgress as useEpubChapterProgress };
