import { useState, useCallback, useEffect, useRef } from 'react';
import { BookMetadata, Bookmark, EpubChapter } from '../types/reader';
import { StorageService } from '../services/storage';
import { EpubParseResult } from '../services/epubParser';
import { withBookGuard } from '../utils/withBookGuard';
import { pollAndScrollContainer } from '../utils/readerNavigation';

export interface UseBookmarksOptions {
  currentBook: BookMetadata | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  setCurrentChapterIndex: (index: number) => void;
  setReadingProgress?: ((progress: number) => void) | null;
}

export function computeProgress(
  format: 'epub' | 'markdown',
  container: HTMLElement | null,
  epubChaptersLength: number,
  currentChapterIndex: number
): { currentProgress: number; chapterLocalPercent: number } {
  const maxScroll = container ? container.scrollHeight - container.clientHeight : 0;
  const containerPercent = maxScroll > 0 && container ? (container.scrollTop / maxScroll) * 100 : 0;

  if (format === 'epub' && epubChaptersLength > 0) {
    const chapterLocalPercent = containerPercent;
    const currentProgress = ((currentChapterIndex + chapterLocalPercent / 100) / epubChaptersLength) * 100;
    return { currentProgress, chapterLocalPercent };
  }

  return { currentProgress: containerPercent, chapterLocalPercent: 0 };
}

export function useBookmarks({
  currentBook,
  epubParseResult,
  currentChapterIndex,
  setCurrentChapterIndex,
  setReadingProgress,
}: UseBookmarksOptions) {
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);

  const currentBookRef = useRef(currentBook);
  useEffect(() => {
    currentBookRef.current = currentBook;
  }, [currentBook]);

  // Sync bookmarks on currentBook change with race condition protection
  useEffect(() => {
    setBookmarks([]);
    if (!currentBook) return;

    const bookId = currentBook.id;
    let isCancelled = false;

    StorageService.getBookmarks(bookId)
      .then((loaded) => {
        if (!isCancelled && currentBookRef.current?.id === bookId) {
          setBookmarks(loaded);
        }
      })
      .catch((err) => {
        console.error('Failed to load bookmarks:', err);
      });

    return () => {
      isCancelled = true;
    };
  }, [currentBook?.id]);

  const handleAddBookmark = useCallback(async () => {
    if (!currentBook) return;
    const bookId = currentBook.id;

    const container = typeof document !== 'undefined' ? document.getElementById('reader-scroll-container') : null;
    const chaptersCount = epubParseResult?.chapters.length || 0;
    const format = currentBook.format === 'epub' ? 'epub' : 'markdown';
    const { currentProgress, chapterLocalPercent } = computeProgress(
      format,
      container,
      chaptersCount,
      currentChapterIndex
    );

    const chapterTitle =
      currentBook.format === 'epub' && epubParseResult
        ? epubParseResult.chapters[currentChapterIndex]?.title
        : undefined;

    const title = chapterTitle || `书签 - ${Math.round(currentProgress)}%`;

    const newBookmark: Bookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId,
      title,
      chapterTitle,
      location: String(currentProgress),
      chapterIndex: currentBook.format === 'epub' ? currentChapterIndex : undefined,
      chapterLocalPercent: currentBook.format === 'epub' ? Math.round(chapterLocalPercent * 100) / 100 : undefined,
      createdAt: Date.now(),
    };

    await withBookGuard(
      bookId,
      () => currentBookRef.current?.id,
      () => StorageService.saveBookmark(newBookmark),
      StorageService.getBookmarks,
      setBookmarks
    );
  }, [currentBook, epubParseResult, currentChapterIndex]);

  const handleDeleteBookmark = useCallback(
    async (id: string) => {
      if (!currentBook) return;
      const bookId = currentBook.id;

      await withBookGuard(
        bookId,
        () => currentBookRef.current?.id,
        () => StorageService.deleteBookmark(id),
        StorageService.getBookmarks,
        setBookmarks
      );
    },
    [currentBook]
  );

  const handleSelectBookmark = useCallback(
    (bm: Bookmark) => {
      const percent = parseFloat(bm.location);
      if (currentBook?.format === 'epub' && epubParseResult) {
        let targetChapter = -1;
        let localRatio = 0;
        const chaptersCount = epubParseResult.chapters.length;

        // Priority 1: Exact chapterIndex + chapterLocalPercent
        if (
          bm.chapterIndex !== undefined &&
          bm.chapterIndex >= 0 &&
          bm.chapterIndex < chaptersCount
        ) {
          targetChapter = bm.chapterIndex;
          localRatio = bm.chapterLocalPercent !== undefined ? bm.chapterLocalPercent / 100 : 0;
        }

        // Priority 2: Fallback matching chapterTitle
        if (targetChapter === -1 && bm.chapterTitle) {
          const idx = epubParseResult.chapters.findIndex(
            (c: EpubChapter) => c.title.trim() === bm.chapterTitle?.trim()
          );
          if (idx !== -1) {
            targetChapter = idx;
            localRatio = bm.chapterLocalPercent !== undefined ? bm.chapterLocalPercent / 100 : 0;
          }
        }

        // Priority 3: Fallback using equal chapter position
        if (targetChapter === -1 && !isNaN(percent)) {
          targetChapter = Math.min(chaptersCount - 1, Math.floor((percent / 100) * chaptersCount));
          const rawRatio = (percent / 100) * chaptersCount - targetChapter;
          localRatio = Math.max(0, Math.min(1, rawRatio));
        }

        if (targetChapter !== -1) {
          if (targetChapter !== currentChapterIndex) {
            setCurrentChapterIndex(targetChapter);
          }
          pollAndScrollContainer('reader-scroll-container', localRatio, {
            maxRetries: 5,
            intervalMs: 200,
          });
        }
      } else if (!isNaN(percent)) {
        if (setReadingProgress) {
          setReadingProgress(percent);
        } else {
          pollAndScrollContainer('reader-scroll-container', percent / 100, {
            maxRetries: 5,
            intervalMs: 50,
          });
        }
      }
    },
    [currentBook, epubParseResult, currentChapterIndex, setCurrentChapterIndex, setReadingProgress]
  );

  return {
    bookmarks,
    setBookmarks,
    handleAddBookmark,
    handleDeleteBookmark,
    handleSelectBookmark,
  };
}
