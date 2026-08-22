import { useState, useCallback } from 'react';
import { BookMetadata, EpubChapter, SearchMatch } from '../types/reader';
import { searchDocument } from '../services/search';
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
  currentChapterIndex,
  setCurrentChapterIndex,
}: UseDocumentSearchOptions) {
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);

  const { setHandle: setScrollCancel } = usePollCleanup();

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
      if (match.chapterIndex !== undefined && epubChapters && setCurrentChapterIndex) {
        if (match.chapterIndex !== currentChapterIndex) {
          setCurrentChapterIndex(match.chapterIndex);
        }
      }
      setScrollCancel(
        pollAndScrollToElement(() => querySearchHighlightElement(match.matchIndex), {
          maxRetries: 5,
          intervalMs: 150,
        })
      );
    },
    [epubChapters, currentChapterIndex, setCurrentChapterIndex, setScrollCancel]
  );

  return {
    searchQuery,
    setSearchQuery,
    searchResults,
    setSearchResults,
    handleSearch,
    handleSelectSearchResult,
  };
}
