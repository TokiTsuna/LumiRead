import { use, useState, useCallback, useContext, useEffect, useRef, useMemo } from 'react';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useOptionalUIActions } from '@/hooks/useUI';
import {
  createNavigationCoordinator,
  type NavigationCoordinator,
} from '@/controllers/navigationCoordinator';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { BookMetadata, EpubChapter, SearchMatch } from '../types/reader';
import {
  searchDocumentOutcome,
  clearChapterSearchCache,
  searchEpubSessionOutcome,
} from '../services/search';
import type { EpubResourceSession } from '@/services/epubSession';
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
  navigation?: NavigationCoordinator;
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
  navigation: suppliedNavigation,
}: UseDocumentSearchOptions) {
  const [searchQuery, updateSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [searchTruncated, setSearchTruncated] = useState(false);
  const [searchTotal, setSearchTotal] = useState(0);
  const [isSearching, setIsSearching] = useState(false);
  const searchRequestRef = useRef(0);
  const searchReadRef = useRef<AbortController | null>(null);
  const setSearchQuery = useCallback((query: string) => {
    if (!query.trim()) {
      searchRequestRef.current++;
      searchReadRef.current?.abort();
      setIsSearching(false);
    }
    updateSearchQuery(query);
  }, []);
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const uiActions = useOptionalUIActions();
  const [fallbackNavigation] = useState(createNavigationCoordinator);
  const navigation =
    suppliedNavigation ?? readerScope?.navigation ?? legacyReader?.navigation ?? fallbackNavigation;

  // A document search only needs the book's identity and format.
  const currentBookId = currentBook?.id;
  const currentBookFormat = currentBook?.format;
  const [searchBookId, setSearchBookId] = useState(currentBookId);
  // Reset before children render, so another book's results never reach the reader DOM.
  if (searchBookId !== currentBookId) {
    setSearchBookId(currentBookId);
    updateSearchQuery('');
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

  useNavigationExecutor({
    coordinator: navigation,
    format: currentBookFormat === 'epub' ? 'epub' : 'markdown',
    bookId: currentBookId,
    chapterIndex: currentChapterIndex,
    contentReady: chapterReady,
    getViewport: uiActions?.getViewport,
    primary: false,
  });

  // Clear cache and reset state on currentBook change
  useEffect(() => {
    searchRequestRef.current++;
    searchReadRef.current?.abort();
    clearChapterSearchCache();
  }, [currentBookId]);
  useEffect(
    () => () => {
      searchRequestRef.current++;
      searchReadRef.current?.abort();
    },
    [],
  );

  const handleSearch = useCallback(
    (query: string): SearchMatch[] => {
      // A new query supersedes any navigation that has not reached its committed chapter.
      navigation.cancel();
      const request = ++searchRequestRef.current;
      searchReadRef.current?.abort();
      setIsSearching(false);

      if (!searchBook || !query.trim()) {
        setSearchResults([]);
        setSearchTruncated(false);
        setSearchTotal(0);
        return [];
      }
      if (epubSession && epubChapters) {
        const controller = new AbortController();
        searchReadRef.current = controller;
        setIsSearching(true);
        setSearchResults([]);
        setSearchTruncated(false);
        setSearchTotal(0);
        void searchEpubSessionOutcome(
          epubChapters,
          epubSession,
          query,
          () => request !== searchRequestRef.current,
          controller.signal,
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
            if (searchReadRef.current === controller) searchReadRef.current = null;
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
    [searchBook, mdPlainText, mdSearchText, epubChapters, epubSession, navigation],
  );

  const handleSelectSearchResult = useCallback(
    (match: SearchMatch) => {
      const targetChapter =
        match.chapterIndex !== undefined && epubChapters && setCurrentChapterIndex
          ? match.chapterIndex
          : currentChapterIndex;
      navigation.dispatch({
        type: 'search',
        bookId: currentBookId,
        matchIndex: match.matchIndex,
        chapterIndex: targetChapter,
      });
      if (targetChapter !== currentChapterIndex || !chapterReady)
        setCurrentChapterIndex?.(targetChapter);
    },
    [
      currentBookId,
      epubChapters,
      currentChapterIndex,
      chapterReady,
      setCurrentChapterIndex,
      navigation,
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
