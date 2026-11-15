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
} {
  const chapterLengths = useMemo(
    () => chapters.map(chapter => getEpubChapterWeight(chapter, bookId)),
    [chapters, bookId],
  );
  const totalBookLength = useMemo(
    () => chapterLengths.reduce((sum, length) => sum + length, 0),
    [chapterLengths],
  );
  const appliedRef = useRef(false);
  const previousBookRef = useRef({ chapters, bookId });
  const previousChapterRef = useRef(currentChapterIndex);
  const initialLocationRef = useRef(initialLocation);
  const cancelRestoreRef = useRef<(() => void) | null>(null);
  const frameRef = useRef<number | null>(null);
  const callbacksRef = useRef({ onScrollProgress, persistProgress });
  const layoutRef = useRef({ currentChapterIndex, chapterLengths, totalBookLength, contentReady });

  useLayoutEffect(() => {
    callbacksRef.current = { onScrollProgress, persistProgress };
    layoutRef.current = { currentChapterIndex, chapterLengths, totalBookLength, contentReady };
  }, [
    onScrollProgress,
    persistProgress,
    currentChapterIndex,
    chapterLengths,
    totalBookLength,
    contentReady,
  ]);

  const cancelRestore = useCallback(() => {
    cancelRestoreRef.current?.();
    cancelRestoreRef.current = null;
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
      const horizontal = scrollAxis === 'horizontal';
      const extent = horizontal
        ? current.scrollWidth - current.clientWidth
        : current.scrollHeight - current.clientHeight;
      const offset = horizontal ? current.scrollLeft : current.scrollTop;
      const ratio = Math.max(0, Math.min(1, extent > 0 ? offset / extent : 0));
      const preceding = layout.chapterLengths
        .slice(0, layout.currentChapterIndex)
        .reduce((sum, length) => sum + length, 0);
      const progress =
        layout.totalBookLength > 0
          ? ((preceding + ratio * (layout.chapterLengths[layout.currentChapterIndex] || 1)) /
              layout.totalBookLength) *
            100
          : ((layout.currentChapterIndex + ratio) / layout.chapterLengths.length) * 100;
      const clamped = Math.max(0, Math.min(100, progress));
      callbacksRef.current.onScrollProgress(clamped);
      callbacksRef.current.persistProgress(
        clamped,
        (ratio * 100).toFixed(2),
        layout.currentChapterIndex,
      );
    });
  }, [containerRef, scrollAxis, cancelRestore]);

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
    [currentChapterIndex, scrollAxis, contentReady, cancelRestore],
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
    cancelRestoreRef.current = restoreReaderScroll(container, percent / 100, scrollAxis, () => {
      cancelRestoreRef.current = null;
      appliedRef.current = true;
    });
  }, [containerRef, contentReady, scrollAxis, pendingAnchor, cancelRestore]);

  useLayoutEffect(() => {
    const changedBook =
      previousBookRef.current.chapters !== chapters || previousBookRef.current.bookId !== bookId;
    if (changedBook) {
      previousBookRef.current = { chapters, bookId };
      previousChapterRef.current = currentChapterIndex;
      initialLocationRef.current = initialLocation;
      appliedRef.current = false;
      cancelRestore();
      const container = containerRef.current;
      if (container) scrollReaderToRatio(container, 0, scrollAxis);
    }
    if (!contentReady) return;
    if (previousChapterRef.current !== currentChapterIndex) {
      previousChapterRef.current = currentChapterIndex;
      cancelRestore();
      appliedRef.current = true;
      const container = containerRef.current;
      if (container && !pendingAnchor) scrollReaderToRatio(container, 0, scrollAxis);
      const preceding = chapterLengths
        .slice(0, currentChapterIndex)
        .reduce((sum, length) => sum + length, 0);
      const progress = totalBookLength > 0 ? (preceding / totalBookLength) * 100 : 0;
      callbacksRef.current.onScrollProgress(progress);
      callbacksRef.current.persistProgress(progress, '0', currentChapterIndex);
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
    chapterLengths,
    totalBookLength,
    restoreInitialScroll,
    cancelRestore,
  ]);

  return { chapterLengths, totalBookLength, restoreInitialScroll };
}
