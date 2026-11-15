import { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { BookMetadata, EpubChapter, SearchMatch } from '../types/reader';
import {
  searchDocumentOutcome,
  clearChapterSearchCache,
  searchEpubSessionOutcome,
} from '../services/search';
import type { EpubResourceSession } from '@/services/epubSession';
import { scrollToReaderTarget, querySearchHighlightElement } from '@/utils/readerNavigation';
import { useReaderNavigation } from './useReaderNavigation';
import { showToast } from '../utils/toastBus';

export interface UseDocumentSearchOptions {
  currentBook: BookMetadata | null;
  mdPlainText?: string;
  mdSearchText?: string;
  epubChapters?: EpubChapter[];
  epubSession?: EpubResourceSession;
  chapterReady?: boolean;
  currentChapterIndex?: number;
  setCurrentChapterIndex?: (index: number) => void;
}

export function useDocumentSearch({
  currentBook,
  mdPlainText,
  mdSearchText,
  epubChapters,
  epubSession,
  chapterReady = true,
  currentChapterIndex = 0,
  setCurrentChapterIndex,
}: UseDocumentSearchOptions) {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [searchTotal, setSearchTotal] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const searchRequestRef = useRef(0);

  // Scalar derivations keep callbacks stable across progress-only book updates
  // (ReaderContext shallow-copies currentBook on every persisted progress tick).
  const currentBookId = currentBook?.id;
  const currentBookFormat = currentBook?.format;
  const [searchBookId, setSearchBookId] = useState(currentBookId);
  // Reset before children render, so another book's results never reach the reader DOM.
  if (searchBookId !== currentBookId) {
    setSearchBookId(currentBookId);
    setSearchQuery('');
    setSearchResults([]);
    setSearchTruncated(false);
    setSearchTotal(0);
    setIsSearching(false);
  }
  const searchBook = useMemo<BookMetadata | null>(
    () =>
      currentBookId && currentBookFormat
        ? ({ id: currentBookId, format: currentBookFormat } as BookMetadata)
        : null,
    [currentBookId, currentBookFormat],
  );

  const { navigate, cancel: cancelPendingScroll } = useReaderNavigation({
    bookId: currentBookId,
    chapterIndex: currentChapterIndex,
    contentReady: chapterReady,
  });

  // Clear cache and reset state on currentBook change
  useEffect(() => {
    searchRequestRef.current++;
    clearChapterSearchCache();
  }, [currentBookId]);
  useEffect(
    () => () => {
      searchRequestRef.current++;
    },
    [],
  );

  const handleSearch = useCallback(
    (query: string): SearchMatch[] => {
      // A new query supersedes any navigation that has not reached its committed chapter.
      cancelPendingScroll();
      const request = ++searchRequestRef.current;
      setIsSearching(false);

      if (!searchBook || !query.trim()) {
        setSearchResults([]);
        setSearchTruncated(false);
        setSearchTotal(0);
        return [];
      }
      if (epubSession && epubChapters) {
        setIsSearching(true);
        setSearchResults([]);
        setSearchTruncated(false);
        setSearchTotal(0);
        void searchEpubSessionOutcome(
          epubChapters,
          epubSession,
          query,
          () => request !== searchRequestRef.current,
        )
          .then(outcome => {
            if (request !== searchRequestRef.current) return;
            setSearchResults(outcome.matches);
            setSearchTruncated(outcome.truncated);
            setSearchTotal(outcome.totalMatched);
          })
          .catch(error => {
            if (
              request === searchRequestRef.current &&
              !(error instanceof Error && error.name === 'EpubBudgetExceededError')
            )
              showToast(`搜索失败：${error instanceof Error ? error.message : String(error)}`);
          })
          .finally(() => {
            if (request === searchRequestRef.current) setIsSearching(false);
          });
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
    [searchBook, mdPlainText, mdSearchText, epubChapters, epubSession, cancelPendingScroll],
  );

  const handleSelectSearchResult = useCallback(
    (match: SearchMatch) => {
      cancelPendingScroll();
      const targetChapter =
        match.chapterIndex !== undefined && epubChapters && setCurrentChapterIndex
          ? match.chapterIndex
          : currentChapterIndex;
      navigate(() => {
        scrollToReaderTarget(() => querySearchHighlightElement(match.matchIndex), {
          onMissing: () => showToast('未找到目标位置，原文可能已变更'),
        });
      }, targetChapter);
      if (targetChapter !== currentChapterIndex || !chapterReady)
        setCurrentChapterIndex?.(targetChapter);
    },
    [
      epubChapters,
      currentChapterIndex,
      chapterReady,
      setCurrentChapterIndex,
      navigate,
      cancelPendingScroll,
    ],
  );

  return {
    searchQuery,
    setSearchQuery,
    searchResults,
    setSearchResults,
    searchTruncated,
    searchTotal,
    isSearching: searchBookId === currentBookId && isSearching,
    handleSearch,
    handleSelectSearchResult,
  };
}
