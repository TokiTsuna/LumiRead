import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { BookMetadata, Highlight, TextSelectionData, EpubChapter } from '../types/reader';
import { StorageService } from '../services/storage';
import { exportHighlightsToMarkdown } from '../utils/exporter';
import { EpubParseResult, matchEpubHref } from '../services/epubParser';
import { createBookGuard } from '../utils/withBookGuard';
import {
  queryHighlightElement,
  pollAndScrollToElement,
  revealFoldScope,
} from '../utils/readerNavigation';
import { serializedWriteQueue } from '../utils/writeQueue';
import { usePollCleanup } from './usePollCleanup';
import { showToast } from '../utils/toastBus';
import { MAX_HIGHLIGHT_TEXT_LENGTH } from '../utils/documentStream';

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

  const currentBookRef = useRef(currentBook);
  useEffect(() => {
    currentBookRef.current = currentBook;
  }, [currentBook]);

  const { cancel: cancelPendingScroll, setHandle: setScrollCancel } = usePollCleanup();
  const navIdCounterRef = useRef<number>(0);
  const pendingNavigationRef = useRef<{
    targetChapter: number;
    highlightId: string;
    targetId?: string;
    navigationId: number;
  } | null>(null);

  const highlightGuard = useMemo(
    () =>
      createBookGuard({
        getBookId: () => currentBookRef.current?.id,
        refetch: (id: string) => StorageService.getHighlights(id),
        setState: setHighlights,
      }),
    [],
  );

  // In-flight duplicate guard: the `highlights` state is only refreshed after a
  // save completes, so rapid repeated adds could otherwise both pass the check.
  const pendingHighlightKeysRef = useRef<Set<string>>(new Set());

  // Sync highlights on currentBook change with race condition protection
  const currentBookId = currentBook?.id;
  const currentBookFormat = currentBook?.format;
  useEffect(() => {
    pendingNavigationRef.current = null;
    cancelPendingScroll();
    setHighlights([]);
    if (!currentBookId) return;

    const bookId = currentBookId;
    let isCancelled = false;

    StorageService.getHighlights(bookId)
      .then(loaded => {
        if (!isCancelled && currentBookRef.current?.id === bookId) {
          setHighlights(loaded);
        }
      })
      .catch(err => {
        console.error('Failed to load highlights:', err);
      });

    return () => {
      isCancelled = true;
    };
  }, [currentBookId, cancelPendingScroll]);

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

      // Avoid creating exact duplicate highlights for the same text/range/color,
      // including adds that are still in flight before the state refetch lands.
      const duplicateKey = [
        bookId,
        textToHighlight,
        effectiveSelection.targetId ?? '',
        effectiveSelection.occurrenceIndex ?? '',
        color,
      ].join('|');
      const isDuplicate =
        highlights.some(
          h =>
            h.bookId === bookId &&
            h.text === textToHighlight &&
            h.targetId === effectiveSelection.targetId &&
            h.occurrenceIndex === effectiveSelection.occurrenceIndex &&
            h.color === color,
        ) || pendingHighlightKeysRef.current.has(duplicateKey);
      if (isDuplicate) {
        showToast('该段文字已存在相同颜色的高亮');
        return false;
      }

      const currentChapterHref =
        currentBookFormat === 'epub' && epubParseResult
          ? epubParseResult.chapters[currentChapterIndex]?.href
          : undefined;

      // B-12: reject overlapping highlight ranges before persisting. The
      // injection-side mark scan is non-overlapping, so an overlapping entry
      // would be persisted but never rendered (silent orphan). Both ranges must
      // exist and point at the same target (Markdown: same targetId; EPUB: same
      // chapterHref); a ±2 tolerance absorbs whitespace-normalization drift.
      const candidateRange = effectiveSelection.range;
      const candidateChapterHref = effectiveSelection.chapterHref || currentChapterHref;
      if (candidateRange) {
        const { startOffset: candidateStart, endOffset: candidateEnd } = candidateRange;
        if (typeof candidateStart === 'number' && typeof candidateEnd === 'number') {
          const hasOverlap = highlights.some(existing => {
            const existingRange = existing.range;
            if (!existingRange) return false;
            const { startOffset: existingStart, endOffset: existingEnd } = existingRange;
            if (typeof existingStart !== 'number' || typeof existingEnd !== 'number') return false;
            const sameTarget =
              currentBookFormat === 'epub'
                ? existing.chapterHref === candidateChapterHref
                : existing.targetId === effectiveSelection.targetId;
            if (!sameTarget) return false;
            const overlap =
              Math.min(candidateEnd, existingEnd) - Math.max(candidateStart, existingStart);
            return overlap > 2;
          });
          if (hasOverlap) {
            showToast('所选范围与已有高亮重叠，请先删除或错开范围');
            return false;
          }
        }
      }

      const newHighlight: Highlight = {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bookId,
        text: textToHighlight,
        color,
        note: note ? note.trim() : undefined,
        targetId: effectiveSelection.targetId,
        chapterHref: effectiveSelection.chapterHref || currentChapterHref,
        occurrenceIndex: effectiveSelection.occurrenceIndex,
        range: effectiveSelection.range,
        createdAt: Date.now(),
      };

      pendingHighlightKeysRef.current.add(duplicateKey);
      try {
        // H1：高亮写入与删书级联/整书保存共用 serializedWriteQueue，
        // 与 ReaderContext 的 enqueueBookSave 同链串行，避免并发写库竞态。
        let saved = true;
        const res = await highlightGuard.run(async () => {
          saved = await serializedWriteQueue.run(() => StorageService.saveHighlight(newHighlight));
        });
        if (res.status === 'mutate_error') {
          showToast('保存划线失败，请稍后重试');
          return false;
        }
        if (!saved) {
          // 孤儿防御：书籍已删，saveHighlight 拒绝落库。
          // 必须提示“未保存”而非误报成功（此前会静默走到成功分支）。
          showToast('书籍不存在，高亮未保存');
          return false;
        }

        // Mutation succeeded but the follow-up refetch failed; keep UI in sync locally
        if (res.status === 'refetch_error') {
          setHighlights(prev => [...prev, newHighlight]);
        }

        setTextSelection(null);
        return true;
      } finally {
        pendingHighlightKeysRef.current.delete(duplicateKey);
      }
    },
    [
      currentBookId,
      currentBookFormat,
      textSelection,
      epubParseResult,
      currentChapterIndex,
      setTextSelection,
      highlights,
      highlightGuard,
    ],
  );

  const handleDeleteHighlight = useCallback(
    async (id: string) => {
      if (!currentBookId) return;

      const res = await highlightGuard.run(() =>
        serializedWriteQueue.run(() => StorageService.deleteHighlight(id)),
      );
      if (res.status === 'mutate_error') {
        showToast('删除划线失败，请稍后重试');
      } else if (res.status === 'refetch_error') {
        setHighlights(prev => prev.filter(h => h.id !== id));
      } else if (res.ok) {
        // C-20：删除成功要有可见反馈（失败路径已各自提示）。
        showToast('已删除高亮');
      }
    },
    [currentBookId, highlightGuard],
  );

  const handleSelectHighlight = useCallback(
    (hl: Highlight) => {
      const navId = ++navIdCounterRef.current;
      cancelPendingScroll();

      // 1. Search for mark[data-highlight-id="..."] first
      const markEl = queryHighlightElement(hl.id);
      if (markEl) {
        pendingNavigationRef.current = null;
        if (!revealFoldScope(markEl)) {
          showToast('该标注位于已折叠的章节内，请先展开章节');
          return;
        }
        markEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      // 2. Fallback to targetId
      if (hl.targetId) {
        const el = typeof document !== 'undefined' ? document.getElementById(hl.targetId) : null;
        if (el) {
          pendingNavigationRef.current = null;
          if (!revealFoldScope(el)) {
            showToast('该标注位于已折叠的章节内，请先展开章节');
            return;
          }
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
      }

      // 3. Fallback to chapterHref for EPUB
      const chapterHref = hl.chapterHref;
      if (chapterHref && epubParseResult) {
        const idx = epubParseResult.chapters.findIndex((c: EpubChapter) =>
          matchEpubHref(c.href, chapterHref),
        );
        if (idx !== -1) {
          if (idx !== currentChapterIndex) {
            pendingNavigationRef.current = {
              targetChapter: idx,
              highlightId: hl.id,
              targetId: hl.targetId,
              navigationId: navId,
            };
            setCurrentChapterIndex(idx);
          } else {
            pendingNavigationRef.current = null;
            setScrollCancel(
              pollAndScrollToElement(
                () =>
                  queryHighlightElement(hl.id) ||
                  (hl.targetId ? document.getElementById(hl.targetId) : null),
                {
                  maxRetries: 5,
                  intervalMs: 150,
                  onExhausted: () => showToast('未找到目标位置，原文可能已变更'),
                },
              ),
            );
          }
          return;
        }
      }

      // Neither the mark/targetId nor the chapter could be resolved: a silent
      // return would leave the user staring at an unchanged viewport.
      showToast('该标注所属章节已不存在');
    },
    [
      epubParseResult,
      setCurrentChapterIndex,
      currentChapterIndex,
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
        const { highlightId, targetId } = pendingNavigationRef.current;
        pendingNavigationRef.current = null;
        setScrollCancel(
          pollAndScrollToElement(
            () =>
              queryHighlightElement(highlightId) ||
              (targetId ? document.getElementById(targetId) : null),
            {
              maxRetries: 5,
              intervalMs: 150,
              onExhausted: () => showToast('未找到目标位置，原文可能已变更'),
            },
          ),
        );
      } else if (pendingNavigationRef.current.targetChapter !== currentChapterIndex) {
        // User switched to a different chapter manually, cancel outdated pending navigation
        pendingNavigationRef.current = null;
      }
    }
  }, [currentChapterIndex, setScrollCancel]);

  const handleExportHighlights = useCallback(() => {
    if (!currentBook || highlights.length === 0) {
      showToast('暂无可导出的划线与批注');
      return false;
    }
    const success = exportHighlightsToMarkdown(currentBook, highlights);
    if (!success) {
      showToast('暂无可导出的划线与批注');
      return false;
    }
    return true;
  }, [currentBook, highlights]);

  return {
    highlights,
    setHighlights,
    handleAddHighlight,
    handleDeleteHighlight,
    handleSelectHighlight,
    handleExportHighlights,
  };
}
