import { useState, useCallback, useEffect, useRef } from 'react';
import { BookMetadata, Bookmark, EpubChapter } from '../types/reader';
import { StorageService } from '../services/storage';
import { EpubParseResult } from '../services/epubParser';
import { createBookGuard } from '../utils/withBookGuard';
import {
  computeProgress,
  pollAndScrollContainer,
  resolveWeightedProgress,
} from '../utils/readerNavigation';
import { serializedWriteQueue } from '../utils/writeQueue';
import { usePollCleanup } from './usePollCleanup';
import { showToast } from '../utils/toastBus';
import { getEpubChapterWeight } from '../utils/htmlUtils';

export interface UseBookmarksOptions {
  currentBook: BookMetadata | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  setCurrentChapterIndex: (index: number) => void;
  setReadingProgress?: ((progress: number) => void) | null;
}

/** Identity of "where the bookmark points", used for duplicate detection. */
function buildBookmarkKey(
  bookId: string,
  format: 'epub' | 'markdown',
  chapterIndex: number,
  chapterLocalPercent: number,
  currentProgress: number,
): string {
  if (format === 'epub') {
    return `${bookId}|epub|${chapterIndex}|${Math.round(chapterLocalPercent)}`;
  }
  return `${bookId}|md|${Math.round(currentProgress)}`;
}

function bookmarkKeyOfExisting(bookmark: Bookmark): string {
  if (bookmark.chapterIndex !== undefined) {
    return `${bookmark.bookId}|epub|${bookmark.chapterIndex}|${Math.round(
      bookmark.chapterLocalPercent ?? 0,
    )}`;
  }
  const percent = Number.parseFloat(bookmark.location);
  return `${bookmark.bookId}|md|${Number.isFinite(percent) ? Math.round(percent) : 0}`;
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

  const { cancel: cancelPendingScroll, setHandle: setScrollCancel } = usePollCleanup();
  const navIdCounterRef = useRef<number>(0);
  const pendingNavigationRef = useRef<{
    targetChapter: number;
    ratio: number;
    navigationId: number;
  } | null>(null);

  // Create the guard when a mutation runs so refs are only consumed outside render.
  const runBookmarkMutation = useCallback(
    (mutate: () => Promise<void>) =>
      createBookGuard({
        getBookId: () => currentBookRef.current?.id,
        refetch: (id: string) => StorageService.getBookmarks(id),
        setState: setBookmarks,
      }).run(mutate),
    [],
  );

  // Sync bookmarks on currentBook change with race condition protection
  const currentBookId = currentBook?.id;
  const currentBookFormat = currentBook?.format;
  const [bookmarksBookId, setBookmarksBookId] = useState(currentBookId);
  if (bookmarksBookId !== currentBookId) {
    setBookmarksBookId(currentBookId);
    setBookmarks([]);
  }
  useEffect(() => {
    pendingNavigationRef.current = null;
    cancelPendingScroll();
    if (!currentBookId) return;

    const bookId = currentBookId;
    let isCancelled = false;

    StorageService.getBookmarks(bookId)
      .then(loaded => {
        if (!isCancelled && currentBookRef.current?.id === bookId) {
          setBookmarks(loaded);
        }
      })
      .catch(err => {
        console.error('Failed to load bookmarks:', err);
      });

    return () => {
      isCancelled = true;
    };
  }, [currentBookId, cancelPendingScroll]);

  // In-flight duplicate guard: `bookmarks` state only refreshes after a save
  // completes, so a rapid double click could otherwise persist two identical rows.
  const pendingBookmarkKeysRef = useRef<Set<string>>(new Set());

  const handleAddBookmark = useCallback(async (): Promise<void> => {
    if (!currentBookId) return;
    const bookId = currentBookId;

    const container =
      typeof document !== 'undefined' ? document.getElementById('reader-scroll-container') : null;
    const chaptersCount = epubParseResult?.chapters.length || 0;
    const chapterLengths =
      epubParseResult?.chapters.map(c => getEpubChapterWeight(c, bookId)) || undefined;
    const format = currentBookFormat === 'epub' ? 'epub' : 'markdown';
    const { currentProgress, chapterLocalPercent } = computeProgress(
      format,
      container,
      chaptersCount,
      currentChapterIndex,
      chapterLengths,
    );

    // Duplicate guard covers both the already-loaded list and adds that are
    // still in flight before the post-save refetch lands.
    const bookmarkKey = buildBookmarkKey(
      bookId,
      format,
      currentChapterIndex,
      chapterLocalPercent,
      currentProgress,
    );
    const isDuplicate =
      pendingBookmarkKeysRef.current.has(bookmarkKey) ||
      bookmarks.some(bookmark => bookmarkKeyOfExisting(bookmark) === bookmarkKey);
    if (isDuplicate) {
      showToast('当前位置已有书签');
      return;
    }

    const chapterTitle =
      format === 'epub' && epubParseResult
        ? epubParseResult.chapters[currentChapterIndex]?.title
        : undefined;

    const title = chapterTitle || `书签 - ${Math.round(currentProgress)}%`;

    const newBookmark: Bookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId,
      title,
      chapterTitle,
      location: String(currentProgress),
      chapterIndex: format === 'epub' ? currentChapterIndex : undefined,
      chapterLocalPercent:
        format === 'epub' ? Math.round(chapterLocalPercent * 100) / 100 : undefined,
      createdAt: Date.now(),
    };

    pendingBookmarkKeysRef.current.add(bookmarkKey);
    try {
      // H1：书签写入与删书级联/整书保存共用 serializedWriteQueue，同链串行。
      let saved = true;
      const res = await runBookmarkMutation(async () => {
        saved = await serializedWriteQueue.run(() => StorageService.saveBookmark(newBookmark));
      });
      if (res.status === 'mutate_error') {
        showToast('保存书签失败，请稍后重试');
        return;
      }
      if (!saved) {
        // 孤儿防御：书籍已删，saveBookmark 拒绝落库。
        // 必须提示“未保存”而非误报成功。
        showToast('书籍不存在，书签未保存');
        return;
      }
      if (res.status === 'refetch_error') {
        setBookmarks(prev => [...prev, newBookmark]);
      }
      showToast('已添加书签');
    } finally {
      pendingBookmarkKeysRef.current.delete(bookmarkKey);
    }
  }, [
    currentBookId,
    currentBookFormat,
    epubParseResult,
    currentChapterIndex,
    runBookmarkMutation,
    bookmarks,
  ]);

  const handleDeleteBookmark = useCallback(
    async (id: string) => {
      if (!currentBookId) return;

      const res = await runBookmarkMutation(() =>
        serializedWriteQueue.run(() => StorageService.deleteBookmark(id)),
      );
      if (res.status === 'mutate_error') {
        showToast('删除书签失败，请稍后重试');
      } else if (res.status === 'refetch_error') {
        setBookmarks(prev => prev.filter(b => b.id !== id));
      } else if (res.ok) {
        // C-20：删除成功要有可见反馈（失败路径已各自提示）。
        showToast('已删除书签');
      }
    },
    [currentBookId, runBookmarkMutation],
  );

  const handleSelectBookmark = useCallback(
    (bm: Bookmark) => {
      const navId = ++navIdCounterRef.current;
      cancelPendingScroll();
      const percent = parseFloat(bm.location);
      if (currentBookFormat === 'epub' && epubParseResult) {
        let targetChapter = -1;
        let localRatio = 0;
        const chaptersCount = epubParseResult.chapters.length;
        const chapterLengths = epubParseResult.chapters.map(c =>
          getEpubChapterWeight(c, currentBookId),
        );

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
            (c: EpubChapter) => c.title.trim() === bm.chapterTitle?.trim(),
          );
          if (idx !== -1) {
            targetChapter = idx;
            localRatio = bm.chapterLocalPercent !== undefined ? bm.chapterLocalPercent / 100 : 0;
          }
        }

        // Priority 3: Fallback using the weighted-progress inverse of
        // computeProgress (equal-chapter formula only when weights are missing).
        if (targetChapter === -1 && !isNaN(percent)) {
          const resolved = resolveWeightedProgress(percent, chapterLengths, chaptersCount);
          if (resolved.chapterIndex >= 0 && resolved.chapterIndex < chaptersCount) {
            targetChapter = resolved.chapterIndex;
            localRatio = resolved.localRatio;
          }
        }

        if (targetChapter !== -1) {
          if (targetChapter !== currentChapterIndex) {
            pendingNavigationRef.current = {
              targetChapter,
              ratio: localRatio,
              navigationId: navId,
            };
            setCurrentChapterIndex(targetChapter);
          } else {
            pendingNavigationRef.current = null;
            setScrollCancel(
              pollAndScrollContainer('reader-scroll-container', localRatio, {
                maxRetries: 5,
                intervalMs: 50,
              }),
            );
          }
        }
      } else if (!isNaN(percent)) {
        pendingNavigationRef.current = null;
        if (setReadingProgress) {
          setReadingProgress(percent);
        }
        setScrollCancel(
          pollAndScrollContainer('reader-scroll-container', percent / 100, {
            maxRetries: 5,
            intervalMs: 50,
          }),
        );
      }
    },
    [
      currentBookId,
      currentBookFormat,
      epubParseResult,
      currentChapterIndex,
      setCurrentChapterIndex,
      setReadingProgress,
      setScrollCancel,
      cancelPendingScroll,
    ],
  );

  // Execute pending cross-chapter navigation once chapter index changes and renders, or cancel if superseded
  useEffect(() => {
    if (pendingNavigationRef.current) {
      if (
        pendingNavigationRef.current.targetChapter === currentChapterIndex &&
        pendingNavigationRef.current.navigationId === navIdCounterRef.current
      ) {
        const { ratio } = pendingNavigationRef.current;
        pendingNavigationRef.current = null;
        setScrollCancel(
          pollAndScrollContainer('reader-scroll-container', ratio, {
            maxRetries: 5,
            intervalMs: 50,
          }),
        );
      } else if (pendingNavigationRef.current.targetChapter !== currentChapterIndex) {
        // User switched to another chapter manually, cancel outdated pending navigation
        pendingNavigationRef.current = null;
      }
    }
  }, [currentChapterIndex, setScrollCancel]);

  return {
    bookmarks,
    setBookmarks,
    handleAddBookmark,
    handleDeleteBookmark,
    handleSelectBookmark,
  };
}
