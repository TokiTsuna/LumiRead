import { useState, useCallback, useEffect, useRef } from 'react';
import { BookMetadata, EpubChapter, SearchMatch } from '../types/reader';
import { searchDocument, clearChapterSearchCache } from '../services/search';
import { pollAndScrollToElement, querySearchHighlightElement } from '../utils/readerNavigation';
import { usePollCleanup } from './usePollCleanup';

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
  }, [currentBook?.id, cancelPendingScroll]);

  const handleSearch = useCallback(
    (query: string): SearchMatch[] => {
      // A new search invalidates any in-flight scroll poll or pending cross-chapter navigation
      cancelPendingScroll();
      pendingNavigationRef.current = null;
      navIdCounterRef.current++;

      if (!currentBook || !query.trim()) {
        setSearchResults([]);
        return [];
      }
      const results = searchDocument(currentBook, mdPlainText, epubChapters, query, mdSearchText);
      setSearchResults(results);
      return results;
    },
    [currentBook, mdPlainText, mdSearchText, epubChapters, cancelPendingScroll],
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
        setScrollCancel(
          pollAndScrollToElement(() => querySearchHighlightElement(match.matchIndex), {
            maxRetries: 5,
            intervalMs: 150,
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
    handleSearch,
    handleSelectSearchResult,
  };
}
