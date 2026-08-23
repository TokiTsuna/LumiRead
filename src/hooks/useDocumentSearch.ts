import { useState, useCallback, useEffect, useRef } from 'react';
import { BookMetadata, EpubChapter, SearchMatch } from '../types/reader';
import { searchDocument, clearChapterSearchCache } from '../services/search';
import { pollAndScrollToElement, querySearchHighlightElement } from '../utils/readerNavigation';
import { usePollCleanup } from './usePollCleanup';

export interface UseDocumentSearchOptions {
  currentBook: BookMetadata | null;
  mdPlainText?: string;
  epubChapters?: EpubChapter[];
  currentChapterIndex?: number;
  setCurrentChapterIndex?: (index: number) => void;
}

export function useDocumentSearch({
  currentBook,
  mdPlainText,
  epubChapters,
  currentChapterIndex = 0,
  setCurrentChapterIndex,
}: UseDocumentSearchOptions) {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);

  const { cancel: cancelPendingScroll, setHandle: setScrollCancel } = usePollCleanup();
  const pendingNavigationRef = useRef<{
    targetChapter: number;
    matchIndex: number;
  } | null>(null);

  // Clear cache and reset state on currentBook change
  useEffect(() => {
    pendingNavigationRef.current = null;
    cancelPendingScroll();
    clearChapterSearchCache();
    setSearchQuery('');
    setSearchResults([]);
  }, [currentBook?.id]);

  const handleSearch = useCallback(
    (query: string): SearchMatch[] => {
      if (!currentBook || !query.trim()) {
        setSearchResults([]);
        return [];
      }
      const results = searchDocument(
        currentBook,
        mdPlainText,
        epubChapters,
        query
      );
      setSearchResults(results);
      return results;
    },
    [currentBook, mdPlainText, epubChapters]
  );

  const handleSelectSearchResult = useCallback(
    (match: SearchMatch) => {
      if (
        match.chapterIndex !== undefined &&
        epubChapters &&
        setCurrentChapterIndex &&
        match.chapterIndex !== currentChapterIndex
      ) {
        pendingNavigationRef.current = {
          targetChapter: match.chapterIndex,
          matchIndex: match.matchIndex,
        };
        setCurrentChapterIndex(match.chapterIndex);
      } else {
        pendingNavigationRef.current = null;
        setScrollCancel(
          pollAndScrollToElement(() => querySearchHighlightElement(match.matchIndex), {
            maxRetries: 5,
            intervalMs: 150,
          })
        );
      }
    },
    [epubChapters, currentChapterIndex, setCurrentChapterIndex, setScrollCancel]
  );

  // Execute pending navigation once chapter changes and renders
  useEffect(() => {
    if (
      pendingNavigationRef.current &&
      pendingNavigationRef.current.targetChapter === currentChapterIndex
    ) {
      const { matchIndex } = pendingNavigationRef.current;
      pendingNavigationRef.current = null;
      setScrollCancel(
        pollAndScrollToElement(() => querySearchHighlightElement(matchIndex), {
          maxRetries: 5,
          intervalMs: 150,
        })
      );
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
