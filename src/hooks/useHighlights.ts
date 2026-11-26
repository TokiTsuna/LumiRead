import { use, useState, useCallback, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useOptionalReaderActions, useOptionalReaderSelector } from '@/hooks/useReader';
import { useOptionalUIActions } from '@/hooks/useUI';
import {
  createHighlightActions,
  type HighlightReaderState,
} from '@/controllers/annotationsController';
import {
  createNavigationCoordinator,
  type NavigationCoordinator,
} from '@/controllers/navigationCoordinator';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { BookMetadata, Highlight, TextSelectionData, EpubChapter } from '../types/reader';
import { StorageService } from '../services/storage';
import type { EpubParseResult } from '../services/epubParser';
import { matchEpubHref } from '@/utils/epubPaths';
import { createBookGuard, type BookMutation, type BookSession } from '@/utils/withBookGuard';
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
  navigation?: NavigationCoordinator;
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
  navigation: suppliedNavigation,
}: UseHighlightsOptions) {
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const uiActions = useOptionalUIActions();
  const [fallbackNavigation] = useState(createNavigationCoordinator);
  const navigation =
    suppliedNavigation ?? readerScope?.navigation ?? legacyReader?.navigation ?? fallbackNavigation;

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
  useNavigationExecutor({
    coordinator: navigation,
    format: currentBook?.format === 'epub' ? 'epub' : 'markdown',
    bookId: currentBookId,
    chapterIndex: currentChapterIndex,
    contentReady: chapterReady,
    getViewport: uiActions?.getViewport,
    primary: false,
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
  const handleUpdateHighlight = useCallback(
    (...args: Parameters<ReturnType<typeof createHighlightActions>['handleUpdateHighlight']>) =>
      highlightActions().handleUpdateHighlight(...args),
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
      const chapterHref = hl.chapterHref;
      const targetChapter =
        chapterHref && epubParseResult
          ? epubParseResult.chapters.findIndex((c: EpubChapter) =>
              matchEpubHref(c.href, chapterHref),
            )
          : currentChapterIndex;
      if (targetChapter === -1) {
        navigation.cancel();
        showToast('该标注所属章节已不存在');
        return;
      }
      navigation.dispatch({
        type: 'highlight',
        bookId: currentBookId,
        highlightId: hl.id,
        targetId: hl.targetId,
        chapterIndex: targetChapter,
      });
      if (targetChapter !== currentChapterIndex || !chapterReady)
        setCurrentChapterIndex(targetChapter);
    },
    [
      currentBookId,
      epubParseResult,
      currentChapterIndex,
      chapterReady,
      setCurrentChapterIndex,
      navigation,
    ],
  );

  return {
    highlights,
    setHighlights,
    handleAddHighlight,
    handleUpdateHighlight,
    handleDeleteHighlight,
    handleSelectHighlight,
    handleExportHighlights,
  };
}
