import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { BookMetadata, EpubChapter, SearchMatch } from '../types/reader';
import { searchDocumentOutcome, clearChapterSearchCache } from '../services/search';
import {
  pollAndScrollToElement,
  querySearchHighlightElement,
  revealFoldScope,
} from '../utils/readerNavigation';
import { usePollCleanup } from './usePollCleanup';
import { showToast } from '../utils/toastBus';

export interface UseDocumentSearchOptions {
  currentBook: BookMetadata | null;
  mdPlainText?: string;
  mdSearchText?: string;
  epubChapters?: EpubChapter[];
  currentChapterIndex?: number;
  setCurrentChapterIndex?: (index: number) => void;
}

export function useDocumentSearch({
  currentBook,
  mdPlainText,
  mdSearchText,
  epubChapters,
  currentChapterIndex = 0,
  setCurrentChapterIndex,
}: UseDocumentSearchOptions) {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [searchTotal, setSearchTotal] = useState(0);

  // Scalar derivations keep callbacks stable across progress-only book updates
  // (ReaderContext shallow-copies currentBook on every persisted progress tick).
  const currentBookId = currentBook?.id;
  const currentBookFormat = currentBook?.format;
  const searchBook = useMemo<BookMetadata | null>(
    () =>
      currentBookId && currentBookFormat
        ? ({ id: currentBookId, format: currentBookFormat } as BookMetadata)
        : null,
    [currentBookId, currentBookFormat],
  );

  const { cancel: cancelPendingScroll, setHandle: setScrollCancel } = usePollCleanup();
  const navIdCounterRef = useRef<number>(0);
  const pendingNavigationRef = useRef<{
    targetChapter: number;
    matchIndex: number;
    navigationId: number;
  } | null>(null);

  // Clear cache and reset state on currentBook change
  useEffect(() => {
    pendingNavigationRef.current = null;
    cancelPendingScroll();
    clearChapterSearchCache();
    setSearchQuery('');
    setSearchResults([]);
    setSearchTruncated(false);
    setSearchTotal(0);
  }, [currentBookId, cancelPendingScroll]);

  const handleSearch = useCallback(
    (query: string): SearchMatch[] => {
      // A new search invalidates any in-flight scroll poll or pending cross-chapter navigation
      cancelPendingScroll();
      pendingNavigationRef.current = null;
      navIdCounterRef.current++;

      if (!searchBook || !query.trim()) {
        setSearchResults([]);
        setSearchTruncated(false);
        setSearchTotal(0);
        return [];
      }
      const outcome = searchDocumentOutcome(
        searchBook,
        mdPlainText,
        epubChapters,
        query,
        mdSearchText,
      );
      setSearchResults(outcome.matches);
      setSearchTruncated(outcome.truncated);
      setSearchTotal(outcome.totalMatched);
      return outcome.matches;
    },
    [searchBook, mdPlainText, mdSearchText, epubChapters, cancelPendingScroll],
  );

  const handleSelectSearchResult = useCallback(
    (match: SearchMatch) => {
      const navId = ++navIdCounterRef.current;
      cancelPendingScroll();
      if (
        match.chapterIndex !== undefined &&
        epubChapters &&
        setCurrentChapterIndex &&
        match.chapterIndex !== currentChapterIndex
      ) {
        pendingNavigationRef.current = {
          targetChapter: match.chapterIndex,
          matchIndex: match.matchIndex,
          navigationId: navId,
        };
        setCurrentChapterIndex(match.chapterIndex);
      } else {
        pendingNavigationRef.current = null;
        // Folded Markdown sections hide search marks; unfold the containing
        // scope before polling so the found element is actually scrollable.
        const existingTarget = querySearchHighlightElement(match.matchIndex);
        if (existingTarget) revealFoldScope(existingTarget);
        setScrollCancel(
          pollAndScrollToElement(() => querySearchHighlightElement(match.matchIndex), {
            maxRetries: 5,
            intervalMs: 150,
            onExhausted: () => showToast('未找到目标位置，原文可能已变更'),
          }),
        );
      }
    },
    [
      epubChapters,
      currentChapterIndex,
      setCurrentChapterIndex,
      setScrollCancel,
      cancelPendingScroll,
    ],
  );

  // Execute pending navigation once chapter changes and renders, or cancel if superseded
  useEffect(() => {
    if (pendingNavigationRef.current) {
      if (
        pendingNavigationRef.current.targetChapter === currentChapterIndex &&
        pendingNavigationRef.current.navigationId === navIdCounterRef.current
      ) {
        const { matchIndex } = pendingNavigationRef.current;
        pendingNavigationRef.current = null;
        setScrollCancel(
          pollAndScrollToElement(() => querySearchHighlightElement(matchIndex), {
            maxRetries: 5,
            intervalMs: 150,
            onExhausted: () => showToast('未找到目标位置，原文可能已变更'),
          }),
        );
      } else if (pendingNavigationRef.current.targetChapter !== currentChapterIndex) {
        // User switched to a different chapter manually, cancel outdated pending navigation
        pendingNavigationRef.current = null;
      }
    }
  }, [currentChapterIndex, setScrollCancel]);

  return {
    searchQuery,
    setSearchQuery,
    searchResults,
    setSearchResults,
    searchTruncated,
    searchTotal,
    handleSearch,
    handleSelectSearchResult,
  };
}
