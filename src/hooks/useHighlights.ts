import { useState, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { useOptionalReaderActions, useOptionalReaderSelector } from '@/hooks/useReader';
import {
  createHighlightActions,
  type HighlightReaderState,
} from '@/controllers/annotationsController';
import { BookMetadata, Highlight, TextSelectionData, EpubChapter } from '../types/reader';
import { StorageService } from '../services/storage';
import type { EpubParseResult } from '../services/epubParser';
import { matchEpubHref } from '@/utils/epubPaths';
import { createBookGuard, type BookMutation, type BookSession } from '@/utils/withBookGuard';
import { queryHighlightElement, scrollToReaderTarget } from '@/utils/readerNavigation';
import { useReaderNavigation } from './useReaderNavigation';
import { showToast } from '../utils/toastBus';

export interface UseHighlightsOptions {
  currentBook: BookMetadata | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  setCurrentChapterIndex: (index: number) => void;
  textSelection?: TextSelectionData | null;
  getSelection?: () => TextSelectionData | null;
  getReader?: () => HighlightReaderState;
  setTextSelection: (sel: TextSelectionData | null) => void;
}

export function useHighlights({
  currentBook,
  epubParseResult,
  currentChapterIndex,
  setCurrentChapterIndex,
  textSelection = null,
  getSelection,
  getReader,
  setTextSelection,
}: UseHighlightsOptions) {
  const [highlights, setHighlights] = useState<Highlight[]>([]);

  const currentBookId = currentBook?.id;
  const readerEpoch = useOptionalReaderSelector(state => state.sessionEpoch);
  const readSession = useOptionalReaderActions()?.getBookSession;
  const [scope, setScope] = useState({ bookId: currentBookId, sessionEpoch: readerEpoch ?? 0 });
  if (
    scope.bookId !== currentBookId ||
    (readerEpoch !== undefined && scope.sessionEpoch !== readerEpoch)
  ) {
    setScope({ bookId: currentBookId, sessionEpoch: readerEpoch ?? scope.sessionEpoch + 1 });
    setHighlights([]);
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
  const { navigate, cancel: cancelPendingScroll } = useReaderNavigation({
    bookId: currentBookId,
    chapterIndex: currentChapterIndex,
    contentReady: chapterReady,
  });

  const runHighlightMutation = useCallback(
    (mutate: BookMutation, fallback?: () => void) =>
      createBookGuard({
        getBookSession,
        refetch: StorageService.getHighlights,
        setState: setHighlights,
      }).run(mutate, currentBookId ? { bookId: currentBookId, sessionEpoch } : undefined, fallback),
    [currentBookId, getBookSession, sessionEpoch],
  );

  useEffect(() => {
    // 初始读取也与修改排序，避免较早的会话快照晚于保存结果提交。
    if (currentBookId) void runHighlightMutation(async () => {});
  }, [currentBookId, runHighlightMutation]);

  const latest = useRef({
    currentBook,
    epubParseResult,
    currentChapterIndex,
    textSelection,
    highlights,
  });
  useLayoutEffect(() => {
    latest.current = {
      currentBook,
      epubParseResult,
      currentChapterIndex,
      textSelection,
      highlights,
    };
  }, [currentBook, epubParseResult, currentChapterIndex, textSelection, highlights]);

  const getLatestReader = useCallback(() => latest.current, []);
  const getLatestSelection = useCallback(() => latest.current.textSelection, []);
  const getHighlights = useCallback(() => latest.current.highlights, []);
  const highlightActions = useCallback(
    () =>
      createHighlightActions({
        session: currentBookId ? { bookId: currentBookId, sessionEpoch } : undefined,
        getReader: getReader ?? getLatestReader,
        getBookSession,
        getSelection: getSelection ?? getLatestSelection,
        setTextSelection,
        getHighlights,
        setHighlights,
      }),
    [
      currentBookId,
      sessionEpoch,
      getReader,
      getLatestReader,
      getBookSession,
      getSelection,
      getLatestSelection,
      setTextSelection,
      getHighlights,
    ],
  );
  const handleAddHighlight = useCallback(
    (...args: Parameters<ReturnType<typeof createHighlightActions>['handleAddHighlight']>) =>
      highlightActions().handleAddHighlight(...args),
    [highlightActions],
  );
  const handleExportHighlights = useCallback(
    () => highlightActions().handleExportHighlights(),
    [highlightActions],
  );

  const handleDeleteHighlight = useCallback(
    async (id: string) => {
      if (!currentBookId) return;

      const res = await runHighlightMutation(
        signal => StorageService.deleteHighlight(id, signal),
        () => setHighlights(prev => prev.filter(h => h.id !== id)),
      );
      if (res.status === 'mutate_error') {
        showToast('删除划线失败，请稍后重试');
      } else if (res.status === 'success' || res.status === 'refetch_error') {
        // C-20：删除成功要有可见反馈（失败路径已各自提示）。
        showToast('已删除高亮');
      }
    },
    [currentBookId, runHighlightMutation],
  );

  const handleSelectHighlight = useCallback(
    (hl: Highlight) => {
      cancelPendingScroll();
      const chapterHref = hl.chapterHref;
      const targetChapter =
        chapterHref && epubParseResult
          ? epubParseResult.chapters.findIndex((c: EpubChapter) =>
              matchEpubHref(c.href, chapterHref),
            )
          : currentChapterIndex;
      if (targetChapter === -1) {
        showToast('该标注所属章节已不存在');
        return;
      }
      navigate(() => {
        scrollToReaderTarget(
          () =>
            queryHighlightElement(hl.id) ||
            (hl.targetId ? document.getElementById(hl.targetId) : null),
          { onMissing: () => showToast('未找到目标位置，原文可能已变更') },
        );
      }, targetChapter);
      if (targetChapter !== currentChapterIndex || !chapterReady)
        setCurrentChapterIndex(targetChapter);
    },
    [
      epubParseResult,
      currentChapterIndex,
      chapterReady,
      setCurrentChapterIndex,
      navigate,
      cancelPendingScroll,
    ],
  );

  return {
    highlights,
    setHighlights,
    handleAddHighlight,
    handleDeleteHighlight,
    handleSelectHighlight,
    handleExportHighlights,
  };
}
