import { useState, useCallback, useEffect, useRef } from 'react';
import { BookMetadata, EpubChapter, SearchMatch } from '../types/reader';
import { searchDocument } from '../services/search';
import { pollAndScrollToElement, querySearchHighlightElement } from '../utils/readerNavigation';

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

  // Cancel handle for the latest in-flight retry-scroll poll
  const scrollCancelRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    scrollCancelRef.current?.();
    scrollCancelRef.current = null;
  }, []);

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
      scrollCancelRef.current?.();
      scrollCancelRef.current = pollAndScrollToElement(() => querySearchHighlightElement(match.matchIndex), {
        maxRetries: 5,
        intervalMs: 150,
      });
    },
    [epubChapters, currentChapterIndex, setCurrentChapterIndex]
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
