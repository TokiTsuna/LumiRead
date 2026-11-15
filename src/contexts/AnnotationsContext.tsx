import React, { createContext, useEffect, useMemo, ReactNode } from 'react';
import { Highlight, Bookmark, SearchMatch, TextSelectionData } from '../types/reader';
import { useReader } from '../hooks/useReader';
import { useUI } from '../hooks/useUI';
import { useProgressSetter } from '../hooks/useProgress';
import { useDocumentSearch } from '../hooks/useDocumentSearch';
import { useHighlights } from '../hooks/useHighlights';
import { useBookmarks } from '../hooks/useBookmarks';

export interface AnnotationsContextType {
  highlights: Highlight[];
  bookmarks: Bookmark[];
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchResults: SearchMatch[];
  setSearchResults: React.Dispatch<React.SetStateAction<SearchMatch[]>>;
  /** True when the rendered search results are capped (real total is larger). */
  searchTruncated: boolean;
  /** Real total match count, independent of the rendered result cap. */
  searchTotal: number;
  isSearching?: boolean;
  handleAddHighlight: (
    color: Highlight['color'],
    note?: string,
    selectionOverride?: TextSelectionData | null,
  ) => Promise<boolean>;
  handleDeleteHighlight: (id: string) => Promise<void>;
  handleSelectHighlight: (hl: Highlight) => void;
  handleAddBookmark: () => Promise<void>;
  handleDeleteBookmark: (id: string) => Promise<void>;
  handleSelectBookmark: (bm: Bookmark) => void;
  handleSearch: (query: string) => SearchMatch[];
  handleSelectSearchResult: (match: SearchMatch) => void;
  handleExportHighlights: () => boolean | void;
}

export const AnnotationsContext = createContext<AnnotationsContextType | undefined>(undefined);

export const AnnotationsProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const {
    currentBook,
    mdParseResult,
    epubParseResult,
    currentChapterIndex,
    setCurrentChapterIndex,
  } = useReader();
  const setReadingProgress = useProgressSetter();
  const { textSelection, setTextSelection } = useUI();

  // Clear stale text selection whenever the active book changes, preventing
  // selections from a previous book being saved against the newly opened book.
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
    isSearching,
    handleSearch,
    handleSelectSearchResult,
  } = useDocumentSearch({
    currentBook,
    mdPlainText: mdParseResult?.plainText,
    mdSearchText: mdParseResult?.searchText,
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
    handleDeleteHighlight,
    handleSelectHighlight,
    handleExportHighlights,
  } = useHighlights({
    currentBook,
    epubParseResult,
    currentChapterIndex,
    setCurrentChapterIndex,
    textSelection,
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

  const contextValue = useMemo<AnnotationsContextType>(
    () => ({
      highlights,
      bookmarks,
      searchQuery,
      setSearchQuery,
      searchResults,
      setSearchResults,
      searchTruncated,
      searchTotal,
      isSearching,
      handleAddHighlight,
      handleDeleteHighlight,
      handleSelectHighlight,
      handleAddBookmark,
      handleDeleteBookmark,
      handleSelectBookmark,
      handleSearch,
      handleSelectSearchResult,
      handleExportHighlights,
    }),
    [
      highlights,
      bookmarks,
      searchQuery,
      setSearchQuery,
      searchResults,
      setSearchResults,
      searchTruncated,
      searchTotal,
      isSearching,
      handleAddHighlight,
      handleDeleteHighlight,
      handleSelectHighlight,
      handleAddBookmark,
      handleDeleteBookmark,
      handleSelectBookmark,
      handleSearch,
      handleSelectSearchResult,
      handleExportHighlights,
    ],
  );

  return <AnnotationsContext.Provider value={contextValue}>{children}</AnnotationsContext.Provider>;
};
