import { useProviderScope } from '@/hooks/useProviderScope';
import {
  createContext,
  use,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  type ReactNode,
} from 'react';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import { UIContext, UIStoreContext } from '@/contexts/UIContext';
import { useReaderActions, useReaderSelector } from '@/hooks/useReader';
import { useUIActions } from '@/hooks/useUI';
import { useProgressSetter } from '@/hooks/useProgress';
import { useDocumentSearch } from '@/hooks/useDocumentSearch';
import { useHighlights } from '@/hooks/useHighlights';
import { useBookmarks } from '@/hooks/useBookmarks';
import { shallowEqual, useStoreSelector } from '@/state/createStore';
import {
  createAnnotationsController,
  type AnnotationsContextType,
} from '@/controllers/annotationsController';

export type {
  AnnotationsActions,
  AnnotationsContextType,
  AnnotationsState,
} from '@/controllers/annotationsController';

type AnnotationsScope = ReturnType<typeof createAnnotationsController>;
export const AnnotationsContext = createContext<AnnotationsContextType | undefined>(undefined);
export const AnnotationsStoreContext = createContext<AnnotationsScope | undefined>(undefined);

function AnnotationsBindings({ scope }: { scope: AnnotationsScope }) {
  const reader = useContext(ReaderStoreContext);
  const ui = useContext(UIStoreContext);
  const legacyUI = ui ? undefined : use(UIContext);
  const { currentBook, mdParseResult, epubParseResult, currentChapterIndex, activeTocId } =
    useReaderSelector(
      state => ({
        currentBook: state.currentBook,
        mdParseResult: state.mdParseResult,
        epubParseResult: state.epubParseResult,
        currentChapterIndex: state.currentChapterIndex,
        activeTocId: state.activeTocId,
      }),
      shallowEqual,
    );
  const { setCurrentChapterIndex } = useReaderActions();
  const { setTextSelection } = useUIActions();
  const setReadingProgress = useProgressSetter();
  const getSelection = useMemo(() => (ui ? () => ui.store.getState().selection : undefined), [ui]);

  useEffect(() => {
    setTextSelection(null);
  }, [currentBook?.id, setTextSelection]);

  // 1. Document Search Hook
  const {
    searchQuery,
    setSearchQuery,
    searchResults,
    setSearchResults,
    searchTruncated,
    searchTotal,
    searchDetails,
    stepSearch,
    isSearching,
    handleSearch,
    handleSelectSearchResult,
  } = useDocumentSearch({
    currentBook,
    mdPlainText: mdParseResult?.plainText,
    mdSearchText: mdParseResult?.searchText,
    mdSearchHeadings: mdParseResult?.searchHeadings,
    mdSearchBlockBreaks: mdParseResult?.searchBlockBreaks,
    activeTextHeading: currentBook?.format === 'epub' ? undefined : activeTocId,
    epubChapters: epubParseResult?.chapters,
    epubSession: epubParseResult?.session,
    chapterReady:
      !epubParseResult?.session || epubParseResult.activeChapter?.order === currentChapterIndex,
    currentChapterIndex,
    setCurrentChapterIndex,
  });

  // 2. Highlights CRUD Hook
  const {
    highlights,
    handleAddHighlight,
    handleUpdateHighlight,
    handleDeleteHighlight,
    handleSelectHighlight,
    handleExportHighlights,
  } = useHighlights({
    currentBook,
    epubParseResult,
    currentChapterIndex,
    setCurrentChapterIndex,
    getReader: reader?.getState,
    getSelection,
    textSelection: legacyUI?.textSelection,
    setTextSelection,
  });

  // 3. Bookmarks CRUD Hook
  const { bookmarks, handleAddBookmark, handleDeleteBookmark, handleSelectBookmark } = useBookmarks(
    {
      currentBook,
      epubParseResult,
      currentChapterIndex,
      setCurrentChapterIndex,
      setReadingProgress,
    },
  );

  useLayoutEffect(() => {
    scope.publish(
      {
        highlights,
        bookmarks,
        searchQuery,
        searchResults,
        searchTruncated,
        searchTotal,
        searchDetails,
        isSearching,
      },
      {
        setSearchQuery,
        setSearchResults,
        handleAddHighlight,
        handleUpdateHighlight,
        handleDeleteHighlight,
        handleSelectHighlight,
        handleAddBookmark,
        handleDeleteBookmark,
        handleSelectBookmark,
        handleSearch,
        stepSearch,
        handleSelectSearchResult,
        handleExportHighlights,
      },
    );
  });
  return null;
}

function AnnotationsCompatibility({
  scope,
  children,
}: {
  scope: AnnotationsScope;
  children: ReactNode;
}) {
  const state = useStoreSelector(scope.store, current => current);
  const value = useMemo(() => ({ ...state, ...scope.actions }), [scope, state]);
  return <AnnotationsContext.Provider value={value}>{children}</AnnotationsContext.Provider>;
}

export function AnnotationsProvider({ children }: { children: ReactNode }): ReactNode {
  const scope = useProviderScope(createAnnotationsController);
  return (
    <AnnotationsStoreContext.Provider value={scope}>
      <AnnotationsBindings scope={scope} />
      <AnnotationsCompatibility scope={scope}>{children}</AnnotationsCompatibility>
    </AnnotationsStoreContext.Provider>
  );
}
