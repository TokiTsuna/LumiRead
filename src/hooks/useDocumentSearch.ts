import {
  use,
  useState,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useMemo,
} from 'react';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useScriptConverter, originalText } from '@/hooks/useScriptConverter';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import {
  createNavigationCoordinator,
  type NavigationCoordinator,
} from '@/controllers/navigationCoordinator';
import { useNavigationExecutor } from '@/hooks/reader/useNavigationExecutor';
import { BookMetadata, EpubChapter, SearchMatch } from '../types/reader';
import {
  searchDocumentOutcome,
  searchDocumentRegexOutcome,
  clearChapterSearchCache,
  searchEpubSessionOutcome,
  type SearchDocumentOutcome,
} from '../services/search';
import type { EpubResourceSession } from '@/services/epubSession';
import { showToast } from '../utils/toastBus';
import { getTextChapterRange, type SearchHeading } from '@/utils/documentStream';
import { normalizeSearchQuery, validateSearchQuery, type SearchOptions } from '@/utils/textMatches';

export interface UseDocumentSearchOptions {
  currentBook: BookMetadata | null;
  mdPlainText?: string;
  mdSearchText?: string;
  mdSearchHeadings?: SearchHeading[];
  mdSearchBlockBreaks?: number[];
  activeTextHeading?: string | null;
  epubChapters?: EpubChapter[];
  epubSession?: EpubResourceSession;
  chapterReady?: boolean;
  currentChapterIndex?: number;
  setCurrentChapterIndex?: (index: number) => void;
  navigation?: NavigationCoordinator;
}

export interface SearchSelection {
  ordinal: number;
  matchIndex: number;
  chapterIndex?: number;
}

export interface DocumentSearchDetails {
  options: SearchOptions;
  outcome?: SearchDocumentOutcome;
  error?: string;
  selection?: SearchSelection;
}

function cancelSearchJump(navigation: NavigationCoordinator): void {
  const { token, intent } = navigation.getSnapshot();
  if (intent?.type === 'search') navigation.cancel(token);
}

export function useDocumentSearch({
  currentBook,
  mdPlainText,
  mdSearchText,
  mdSearchHeadings,
  mdSearchBlockBreaks,
  activeTextHeading,
  epubChapters,
  epubSession,
  chapterReady = true,
  currentChapterIndex = 0,
  setCurrentChapterIndex,
  navigation: suppliedNavigation,
}: UseDocumentSearchOptions) {
  const [searchQuery, updateSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchDetails, setSearchDetails] = useState<DocumentSearchDetails>();
  const searchRequestRef = useRef(0);
  const searchReadRef = useRef<AbortController | null>(null);
  const scopeTargetRef = useRef<string | number | null>(null);
  const readerScope = useContext(ReaderStoreContext);
  const legacyReader = readerScope ? undefined : use(ReaderContext);
  const script = useUISelector(
    state => state.settings?.scriptConversion ?? 'off',
    undefined,
    'off' as const,
  );
  const convert = useScriptConverter(script);
  const uiActions = useOptionalUIActions();
  const [fallbackNavigation] = useState(createNavigationCoordinator);
  const navigation =
    suppliedNavigation ?? readerScope?.navigation ?? legacyReader?.navigation ?? fallbackNavigation;
  const setSearchQuery = useCallback(
    (query: string) => {
      if (!query.trim()) {
        cancelSearchJump(navigation);
        searchRequestRef.current++;
        searchReadRef.current?.abort();
        setIsSearching(false);
        setSearchResults([]);
        setSearchDetails(undefined);
      }
      updateSearchQuery(query);
    },
    [navigation],
  );

  // A document search only needs the book's identity and format.
  const currentBookId = currentBook?.id;
  const currentBookFormat = currentBook?.format;
  const [searchBookId, setSearchBookId] = useState(currentBookId);
  const corpusVersion = epubSession ?? epubChapters ?? mdSearchText ?? mdPlainText;
  const [searchCorpusVersion, setSearchCorpusVersion] = useState(corpusVersion);
  // Clear offsets synchronously when a book or the underlying searchable text changes.
  if (searchBookId !== currentBookId || searchCorpusVersion !== corpusVersion) {
    setSearchBookId(currentBookId);
    setSearchCorpusVersion(corpusVersion);
    updateSearchQuery('');
    setSearchResults([]);
    setIsSearching(false);
    setSearchDetails(undefined);
  }
  const searchBook = useMemo(
    () =>
      currentBookId && currentBookFormat ? { id: currentBookId, format: currentBookFormat } : null,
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

  useEffect(() => {
    searchRequestRef.current++;
    searchReadRef.current?.abort();
    clearChapterSearchCache();
  }, [currentBookId, corpusVersion]);
  useEffect(
    () => () => {
      searchRequestRef.current++;
      searchReadRef.current?.abort();
    },
    [],
  );

  const handleSearch = useCallback(
    (query: string, options: SearchOptions = {}): SearchMatch[] => {
      cancelSearchJump(navigation);
      const request = ++searchRequestRef.current;
      searchReadRef.current?.abort();
      setIsSearching(false);
      setSearchResults([]);
      const normalized = normalizeSearchQuery(convert(query), options);
      const error = validateSearchQuery(normalized, options);
      updateSearchQuery(normalizeSearchQuery(query, options));
      setSearchDetails({ options, error: error ?? undefined });
      scopeTargetRef.current =
        searchBook?.format === 'epub' ? currentChapterIndex : (activeTextHeading ?? null);

      if (!searchBook || !normalized || error) return [];
      const textRange =
        options.scope === 'chapter' && searchBook.format !== 'epub' && mdSearchText
          ? getTextChapterRange(mdSearchText, mdSearchHeadings, activeTextHeading)
          : undefined;
      const textBounds = {
        convert: convert === originalText ? undefined : convert,
        range: textRange,
        blockBreaks: mdSearchBlockBreaks,
      };
      const applyOutcome = (outcome: SearchDocumentOutcome) => {
        setSearchResults(outcome.matches);
        setSearchDetails({ options, outcome });
      };
      if ((epubSession && epubChapters) || options.regex) {
        const controller = new AbortController();
        searchReadRef.current = controller;
        setIsSearching(true);
        const search =
          epubSession && epubChapters
            ? searchEpubSessionOutcome(
                epubChapters,
                epubSession,
                normalized,
                () => request !== searchRequestRef.current,
                controller.signal,
                options,
                currentChapterIndex,
                textBounds.convert,
              )
            : searchDocumentRegexOutcome(
                searchBook,
                mdPlainText,
                epubChapters,
                normalized,
                mdSearchText,
                options,
                currentChapterIndex,
                controller.signal,
                textBounds,
              );
        void search
          .then(outcome => {
            if (request === searchRequestRef.current) applyOutcome(outcome);
          })
          .catch(error => {
            if (
              request === searchRequestRef.current &&
              !(error instanceof Error && error.name === 'EpubBudgetExceededError')
            ) {
              const message = error instanceof Error ? error.message : String(error);
              setSearchDetails({ options, error: message });
              if (!options.regex) showToast(`搜索失败：${message}`);
            }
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
        normalized,
        mdSearchText,
        options,
        currentChapterIndex,
        textBounds,
      );
      applyOutcome(outcome);
      return outcome.matches;
    },
    [
      convert,
      searchBook,
      mdPlainText,
      mdSearchText,
      mdSearchHeadings,
      mdSearchBlockBreaks,
      activeTextHeading,
      epubChapters,
      epubSession,
      navigation,
      currentChapterIndex,
    ],
  );

  const lastConverter = useRef(convert);
  const refreshSearch = useEffectEvent(() => {
    const scriptChanged = lastConverter.current !== convert;
    lastConverter.current = convert;
    if (!searchQuery) return;
    const target = currentBookFormat === 'epub' ? currentChapterIndex : (activeTextHeading ?? null);
    if (
      scriptChanged ||
      (searchDetails?.options.scope === 'chapter' && target !== scopeTargetRef.current)
    ) {
      handleSearch(searchQuery, searchDetails?.options);
    }
  });
  useEffect(() => {
    refreshSearch();
  }, [currentChapterIndex, activeTextHeading, convert]);

  const handleSelectSearchResult = useCallback(
    (match: SearchMatch) => {
      setSearchDetails(details => {
        if (!details) return;
        let ordinal = 0;
        for (const location of details.outcome?.locations ?? []) {
          if (location.chapterIndex === match.chapterIndex && match.matchIndex < location.count) {
            return {
              ...details,
              selection: {
                ordinal: ordinal + match.matchIndex + 1,
                matchIndex: match.matchIndex,
                chapterIndex: match.chapterIndex,
              },
            };
          }
          ordinal += location.count;
        }
        return details;
      });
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

  const stepSearch = useCallback(
    (direction: -1 | 1) => {
      const { outcome, selection } = searchDetails ?? {};
      if (!outcome?.totalMatched) return;
      const total = outcome.totalMatched;
      let index = selection
        ? (selection.ordinal - 1 + direction + total) % total
        : direction > 0
          ? 0
          : total - 1;
      for (const location of outcome.locations ?? []) {
        if (index < location.count) {
          handleSelectSearchResult({
            id: '',
            snippet: '',
            rawText: searchQuery,
            matchIndex: index,
            chapterIndex: location.chapterIndex,
          });
          return;
        }
        index -= location.count;
      }
    },
    [searchDetails, searchQuery, handleSelectSearchResult],
  );

  return {
    searchQuery,
    setSearchQuery,
    searchResults,
    setSearchResults,
    searchTruncated: searchDetails?.outcome?.truncated ?? false,
    searchTotal: searchDetails?.outcome?.totalMatched ?? 0,
    searchDetails,
    stepSearch,
    isSearching: searchBookId === currentBookId && isSearching,
    handleSearch,
    handleSelectSearchResult,
  };
}
