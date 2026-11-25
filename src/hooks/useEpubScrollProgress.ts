import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import type { RefObject } from 'react';
import type { EpubChapter } from '@/types/reader';
import { getEpubChapterWeight } from '@/utils/htmlUtils';
import {
  isReaderScrollPending,
  observeReaderScroll,
  restoreReaderScroll,
  scrollReaderToRatio,
} from '@/utils/readerScroll';

export type EpubScrollAxis = 'vertical' | 'horizontal';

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

function readChapterRatio(container: HTMLElement, axis: EpubScrollAxis): number | undefined {
  const horizontal = axis === 'horizontal';
  const extent = horizontal
    ? container.scrollWidth - container.clientWidth
    : container.scrollHeight - container.clientHeight;
  if (extent <= 0) return undefined;
  const offset = horizontal ? container.scrollLeft : container.scrollTop;
  return Math.max(0, Math.min(1, offset / extent));
}

/** EPUB progress uses stable chapter weights and the active, committed chapter's scroll axis. */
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
  const lastProgressIntRef = useRef(-1);
  const initialLocationRef = useRef(initialLocation);
  const cancelRestoreRef = useRef<(() => void) | null>(null);
  const frameRef = useRef<number | null>(null);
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

  const cancelRestore = useCallback(() => {
    cancelRestoreRef.current?.();
    cancelRestoreRef.current = null;
  }, []);

  const captureReadingRatio = useCallback(() => {
    const container = containerRef.current;
    if (!container || !contentReady) return;
    readingRatioRef.current = readChapterRatio(container, scrollAxis) ?? readingRatioRef.current;
  }, [containerRef, contentReady, scrollAxis]);

  const reportProgress = useCallback((progress: number, location: string, chapterIndex: number) => {
    const progressInt = Math.round(progress);
    if (progressInt !== lastProgressIntRef.current) {
      lastProgressIntRef.current = progressInt;
      callbacksRef.current.onScrollProgress(progress);
    }
    callbacksRef.current.persistProgress(progress, location, chapterIndex);
  }, []);

  const handleScroll = useCallback(() => {
    const container = containerRef.current;
    if (!container || isReaderScrollPending(container)) return;
    if (
      cancelRestoreRef.current &&
      container[scrollAxis === 'horizontal' ? 'scrollLeft' : 'scrollTop'] > 0
    ) {
      cancelRestore();
      appliedRef.current = true;
    }
    if (frameRef.current !== null) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const current = containerRef.current;
      const layout = layoutRef.current;
      if (
        !current ||
        !layout.contentReady ||
        !layout.chapterLengths.length ||
        isReaderScrollPending(current)
      )
        return;
      const ratio = readChapterRatio(current, scrollAxis) ?? readingRatioRef.current;
      readingRatioRef.current = ratio;
      const preceding = layout.chapterPrefixSums[layout.currentChapterIndex] ?? 0;
      const progress =
        layout.totalBookLength > 0
          ? ((preceding + ratio * (layout.chapterLengths[layout.currentChapterIndex] || 1)) /
              layout.totalBookLength) *
            100
          : ((layout.currentChapterIndex + ratio) / layout.chapterLengths.length) * 100;
      const clamped = Math.max(0, Math.min(100, progress));
      reportProgress(clamped, (ratio * 100).toFixed(2), layout.currentChapterIndex);
    });
  }, [containerRef, scrollAxis, cancelRestore, reportProgress]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    return observeReaderScroll(container, handleScroll, () => {
      cancelRestore();
      appliedRef.current = true;
    });
  }, [containerRef, handleScroll, cancelRestore]);

  // A frame from an old chapter must never persist into the next chapter or detached viewport.
  useLayoutEffect(
    () => () => {
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      cancelRestore();
    },
    [chapters, bookId, currentChapterIndex, scrollAxis, contentReady, cancelRestore],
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
    cancelRestore();
    const ratio = Math.max(0, Math.min(1, percent / 100));
    cancelRestoreRef.current = restoreReaderScroll(container, ratio, scrollAxis, () => {
      cancelRestoreRef.current = null;
      appliedRef.current = true;
      readingRatioRef.current = readChapterRatio(container, scrollAxis) ?? ratio;
    });
  }, [containerRef, contentReady, scrollAxis, pendingAnchor, cancelRestore]);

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
      lastProgressIntRef.current = -1;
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
    reportProgress,
  ]);

  return { chapterLengths, totalBookLength, restoreInitialScroll, captureReadingRatio };
}
