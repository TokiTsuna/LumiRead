import { useState, useCallback, useContext, useEffect, useLayoutEffect, useRef } from 'react';
import { ReaderContext } from '@/contexts/ReaderContext';
import { BookMetadata, Highlight, TextSelectionData, EpubChapter } from '../types/reader';
import { StorageService } from '../services/storage';
import { exportHighlightsToMarkdown } from '../utils/exporter';
import { EpubParseResult, matchEpubHref } from '../services/epubParser';
import {
  createBookGuard,
  isSameBookSession,
  type BookMutation,
  type BookSession,
} from '@/utils/withBookGuard';
import { queryHighlightElement, scrollToReaderTarget } from '@/utils/readerNavigation';
import { useReaderNavigation } from './useReaderNavigation';
import { showToast } from '../utils/toastBus';
import { MAX_HIGHLIGHT_TEXT_LENGTH } from '../utils/documentStream';
import { planHighlightUpdate } from '@/utils/highlightUpdates';

export interface UseHighlightsOptions {
  currentBook: BookMetadata | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  setCurrentChapterIndex: (index: number) => void;
  textSelection: TextSelectionData | null;
  setTextSelection: (sel: TextSelectionData | null) => void;
}

export function useHighlights({
  currentBook,
  epubParseResult,
  currentChapterIndex,
  setCurrentChapterIndex,
  textSelection,
  setTextSelection,
}: UseHighlightsOptions) {
  const [highlights, setHighlights] = useState<Highlight[]>([]);

  const currentBookId = currentBook?.id;
  const currentBookFormat = currentBook?.format;
  const reader = useContext(ReaderContext);
  const readerEpoch = reader?.sessionEpoch;
  const readSession = reader?.getBookSession;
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

  const handleAddHighlight = useCallback(
    async (
      color: Highlight['color'],
      note?: string,
      selectionOverride?: TextSelectionData | null,
    ): Promise<boolean> => {
      if (!currentBookId) return false;
      const effectiveSelection =
        selectionOverride !== undefined ? selectionOverride : textSelection;
      if (!effectiveSelection) return false;

      const bookId = currentBookId;
      const textToHighlight = effectiveSelection.text.trim();
      if (!textToHighlight) return false;

      // B-28: hard cap on persisted highlight text (Aho-Corasick trie is built
      // per character on every injection; oversized selections are rejected).
      if (textToHighlight.length > MAX_HIGHLIGHT_TEXT_LENGTH) {
        showToast(`所选文字过长（超过 ${MAX_HIGHLIGHT_TEXT_LENGTH} 字符），暂不支持高亮`);
        return false;
      }

      const currentChapterHref =
        currentBookFormat === 'epub' && epubParseResult
          ? epubParseResult.chapters[currentChapterIndex]?.href
          : undefined;
      let newHighlight: Highlight = {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bookId,
        text: textToHighlight,
        color,
        note: note?.trim(),
        targetId: effectiveSelection.targetId,
        chapterHref: effectiveSelection.chapterHref || currentChapterHref,
        occurrenceIndex: effectiveSelection.occurrenceIndex,
        range: effectiveSelection.range,
        createdAt: Date.now(),
      };

      let saved = false;
      let duplicate = false;
      let replacedIds: string[] = [];
      const res = await runHighlightMutation(
        async signal => {
          const existing = await StorageService.getHighlights(bookId);
          signal.throwIfAborted();
          const update = planHighlightUpdate(newHighlight, existing);
          duplicate = update.duplicate;
          if (duplicate) return;
          newHighlight = update.highlight;
          replacedIds = update.replacedIds;
          saved = await StorageService.saveHighlight(newHighlight, replacedIds, signal);
        },
        () => {
          if (saved)
            setHighlights(prev => [...prev.filter(h => !replacedIds.includes(h.id)), newHighlight]);
        },
      );
      if (res.status === 'book_switched' || res.status === 'no_book') return saved;
      if (res.status === 'mutate_error') {
        showToast('保存划线失败，请稍后重试');
        return false;
      }
      if (duplicate) {
        showToast('该段文字已存在相同颜色的高亮');
        return false;
      }
      if (!saved) {
        showToast('书籍不存在，高亮未保存');
        return false;
      }
      if (isSameBookSession({ bookId, sessionEpoch }, getBookSession())) setTextSelection(null);
      return true;
    },
    [
      currentBookId,
      currentBookFormat,
      textSelection,
      epubParseResult,
      currentChapterIndex,
      setTextSelection,
      runHighlightMutation,
      sessionEpoch,
      getBookSession,
    ],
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

  const handleExportHighlights = useCallback(() => {
    if (!currentBook || highlights.length === 0) {
      showToast('暂无可导出的划线与批注');
      return false;
    }
    const success = exportHighlightsToMarkdown(currentBook, highlights, epubParseResult?.chapters);
    if (!success) {
      showToast('暂无可导出的划线与批注');
      return false;
    }
    return true;
  }, [currentBook, highlights, epubParseResult]);

  return {
    highlights,
    setHighlights,
    handleAddHighlight,
    handleDeleteHighlight,
    handleSelectHighlight,
    handleExportHighlights,
  };
}
