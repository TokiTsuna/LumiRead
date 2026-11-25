import { use, useState, useCallback, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useOptionalReaderActions, useOptionalReaderSelector } from '@/hooks/useReader';
import { useOptionalUIActions } from '@/hooks/useUI';
import {
  createNavigationCoordinator,
  type NavigationCoordinator,
} from '@/controllers/navigationCoordinator';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import type { ReaderViewportHandle } from '@/types/viewport';
import { BookMetadata, Bookmark, EpubChapter } from '../types/reader';
import { StorageService } from '../services/storage';
import type { EpubParseResult } from '../services/epubParser';
import { createBookGuard, type BookMutation, type BookSession } from '@/utils/withBookGuard';
import { computeProgress, resolveWeightedProgress } from '../utils/readerNavigation';
import { showToast } from '../utils/toastBus';
import { getEpubChapterWeight } from '../utils/htmlUtils';

export interface UseBookmarksOptions {
  currentBook: BookMetadata | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  setCurrentChapterIndex: (index: number) => void;
  setReadingProgress?: ((progress: number) => void) | null;
  navigation?: NavigationCoordinator;
  getViewport?: () => ReaderViewportHandle | null;
}

/** 以实际存储的位置判断重复。 */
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
  navigation: suppliedNavigation,
  getViewport: suppliedGetViewport,
}: UseBookmarksOptions) {
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const uiActions = useOptionalUIActions();
  const [fallbackNavigation] = useState(createNavigationCoordinator);
  const navigation =
    suppliedNavigation ?? readerScope?.navigation ?? legacyReader?.navigation ?? fallbackNavigation;
  const getViewport = suppliedGetViewport ?? uiActions?.getViewport;

  const currentBookId = currentBook?.id;
  const currentBookFormat = currentBook?.format;
  const readerEpoch = useOptionalReaderSelector(state => state.sessionEpoch);
  const readSession = useOptionalReaderActions()?.getBookSession;
  const [scope, setScope] = useState({ bookId: currentBookId, sessionEpoch: readerEpoch ?? 0 });
  if (
    scope.bookId !== currentBookId ||
    (readerEpoch !== undefined && scope.sessionEpoch !== readerEpoch)
  ) {
    setScope({ bookId: currentBookId, sessionEpoch: readerEpoch ?? scope.sessionEpoch + 1 });
    setBookmarks([]);
  }
  const { sessionEpoch } = scope;
  const sessionRef = useRef<BookSession | undefined>(undefined);
  useLayoutEffect(() => {
    sessionRef.current = currentBookId ? { bookId: currentBookId, sessionEpoch } : undefined;
    return () => {
      sessionRef.current = undefined;
    };
  }, [currentBookId, sessionEpoch]);
  const getBookSession = useCallback(() => {
    if (!sessionRef.current) return;
    return readSession ? readSession() : sessionRef.current;
  }, [readSession]);

  const chapterReady =
    !epubParseResult?.session || epubParseResult.activeChapter?.order === currentChapterIndex;
  useNavigationExecutor({
    coordinator: navigation,
    format: currentBookFormat === 'epub' ? 'epub' : 'markdown',
    bookId: currentBookId,
    chapterIndex: currentChapterIndex,
    contentReady: chapterReady,
    getViewport,
    primary: false,
  });

  const runBookmarkMutation = useCallback(
    (mutate: BookMutation, fallback?: () => void) =>
      createBookGuard({
        getBookSession,
        refetch: StorageService.getBookmarks,
        setState: setBookmarks,
      }).run(mutate, currentBookId ? { bookId: currentBookId, sessionEpoch } : undefined, fallback),
    [currentBookId, getBookSession, sessionEpoch],
  );

  useEffect(() => {
    if (currentBookId) void runBookmarkMutation(async () => {});
  }, [currentBookId, runBookmarkMutation]);

  const handleAddBookmark = useCallback(async (): Promise<void> => {
    if (!currentBookId) return;
    const bookId = currentBookId;

    const container = getViewport?.()?.getScrollContainer() ?? null;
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

    const key = bookmarkKeyOfExisting(newBookmark);
    let duplicate = false;
    let saved = false;
    const res = await runBookmarkMutation(
      async signal => {
        const stored = await StorageService.getBookmarks(bookId);
        signal.throwIfAborted();
        duplicate = stored.some(bookmark => bookmarkKeyOfExisting(bookmark) === key);
        if (!duplicate) saved = await StorageService.saveBookmark(newBookmark, signal);
      },
      () => {
        if (saved) setBookmarks(prev => [...prev, newBookmark]);
      },
    );
    if (res.status === 'book_switched' || res.status === 'no_book') return;
    if (res.status === 'mutate_error') showToast('保存书签失败，请稍后重试');
    else if (duplicate) showToast('当前位置已有书签');
    else if (!saved) showToast('书籍不存在，书签未保存');
    else showToast('已添加书签');
  }, [
    currentBookId,
    currentBookFormat,
    epubParseResult,
    currentChapterIndex,
    runBookmarkMutation,
    getViewport,
  ]);

  const handleDeleteBookmark = useCallback(
    async (id: string) => {
      if (!currentBookId) return;

      const res = await runBookmarkMutation(
        signal => StorageService.deleteBookmark(id, signal),
        () => setBookmarks(prev => prev.filter(b => b.id !== id)),
      );
      if (res.status === 'mutate_error') {
        showToast('删除书签失败，请稍后重试');
      } else if (res.status === 'success' || res.status === 'refetch_error') {
        // C-20：删除成功要有可见反馈（失败路径已各自提示）。
        showToast('已删除书签');
      }
    },
    [currentBookId, runBookmarkMutation],
  );

  const handleSelectBookmark = useCallback(
    (bm: Bookmark) => {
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
          navigation.dispatch({
            type: 'bookmark',
            bookId: currentBookId,
            ratio: localRatio,
            chapterIndex: targetChapter,
          });
          if (targetChapter !== currentChapterIndex || !chapterReady)
            setCurrentChapterIndex(targetChapter);
        } else {
          navigation.cancel();
        }
      } else if (!isNaN(percent)) {
        setReadingProgress?.(percent);
        navigation.dispatch({
          type: 'bookmark',
          bookId: currentBookId,
          ratio: percent / 100,
        });
      } else {
        navigation.cancel();
      }
    },
    [
      currentBookId,
      currentBookFormat,
      epubParseResult,
      currentChapterIndex,
      chapterReady,
      setCurrentChapterIndex,
      setReadingProgress,
      navigation,
    ],
  );

  return {
    bookmarks,
    setBookmarks,
    handleAddBookmark,
    handleDeleteBookmark,
    handleSelectBookmark,
  };
}
