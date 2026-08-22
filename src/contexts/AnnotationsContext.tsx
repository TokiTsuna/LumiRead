import React, { createContext, useState, useEffect, useCallback, useMemo, useRef, ReactNode } from 'react';
import { Highlight, Bookmark, SearchMatch, TextSelectionData } from '../types/reader';
import { StorageService } from '../services/storage';
import { useReader } from '../hooks/useReader';
import { useUI } from '../hooks/useUI';
import { useProgressSetter } from '../hooks/useProgress';
import { searchDocument } from '../services/search';
import { exportHighlightsToMarkdown } from '../utils/exporter';
import { matchEpubHref } from '../services/epubParser';

export interface AnnotationsContextType {
  highlights: Highlight[];
  bookmarks: Bookmark[];
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  handleAddHighlight: (color: Highlight['color'], note?: string, selectionOverride?: TextSelectionData | null) => Promise<void>;
  handleDeleteHighlight: (id: string) => Promise<void>;
  handleSelectHighlight: (hl: Highlight) => void;
  handleAddBookmark: () => Promise<void>;
  handleDeleteBookmark: (id: string) => Promise<void>;
  handleSelectBookmark: (bm: Bookmark) => void;
  handleSearch: (query: string) => SearchMatch[];
  handleSelectSearchResult: (match: SearchMatch) => void;
  handleExportHighlights: () => void;
}

export const AnnotationsContext = createContext<AnnotationsContextType | undefined>(undefined);

function computeProgress(
  format: string,
  container: HTMLElement | null,
  epubChaptersLength: number,
  currentChapterIndex: number
): { currentProgress: number; chapterLocalPercent: number } {
  const maxScroll = container ? container.scrollHeight - container.clientHeight : 0;
  const containerPercent = maxScroll > 0 && container ? (container.scrollTop / maxScroll) * 100 : 0;

  if (format === 'epub' && epubChaptersLength > 0) {
    const chapterLocalPercent = containerPercent;
    const currentProgress = ((currentChapterIndex + chapterLocalPercent / 100) / epubChaptersLength) * 100;
    return { currentProgress, chapterLocalPercent };
  }

  return { currentProgress: containerPercent, chapterLocalPercent: 0 };
}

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

  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');

  const currentBookRef = useRef(currentBook);
  useEffect(() => {
    currentBookRef.current = currentBook;
  }, [currentBook]);

  // Sync annotations on currentBook change with race condition protection and immediate reset
  useEffect(() => {
    setSearchQuery('');
    setHighlights([]);
    setBookmarks([]);
    if (!currentBook) return;

    const bookId = currentBook.id;
    let isCancelled = false;

    const loadAnnotations = async () => {
      try {
        const [loadedHighlights, loadedBookmarks] = await Promise.all([
          StorageService.getHighlights(bookId),
          StorageService.getBookmarks(bookId),
        ]);
        if (!isCancelled && currentBookRef.current?.id === bookId) {
          setHighlights(loadedHighlights);
          setBookmarks(loadedBookmarks);
        }
      } catch (err) {
        console.error('Failed to load annotations:', err);
      }
    };

    loadAnnotations();

    return () => {
      isCancelled = true;
    };
  }, [currentBook?.id]);

  const handleAddHighlight = useCallback(
    async (color: Highlight['color'], note?: string, selectionOverride?: TextSelectionData | null) => {
      if (!currentBook) return;
      const effectiveSelection = selectionOverride !== undefined ? selectionOverride : textSelection;
      if (!effectiveSelection) return;

      const bookId = currentBook.id;
      const textToHighlight = effectiveSelection.text.trim();
      if (!textToHighlight) return;

      const newHighlight: Highlight = {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bookId,
        text: textToHighlight,
        color,
        note: note ? note.trim() : undefined,
        targetId: effectiveSelection.targetId,
        chapterHref: effectiveSelection.chapterHref || (currentBook.format === 'epub' && epubParseResult ? epubParseResult.chapters[currentChapterIndex]?.href : undefined),
        occurrenceIndex: effectiveSelection.occurrenceIndex,
        range: effectiveSelection.range,
        createdAt: Date.now(),
      };

      await StorageService.saveHighlight(newHighlight);
      if (currentBookRef.current?.id !== bookId) return;

      const updated = await StorageService.getHighlights(bookId);
      if (currentBookRef.current?.id !== bookId) return;

      setHighlights(updated);
      setTextSelection(null);
    },
    [currentBook, textSelection, epubParseResult, currentChapterIndex, setTextSelection]
  );

  const handleDeleteHighlight = useCallback(
    async (id: string) => {
      if (!currentBook) return;
      const bookId = currentBook.id;

      await StorageService.deleteHighlight(id);
      if (currentBookRef.current?.id !== bookId) return;

      const updated = await StorageService.getHighlights(bookId);
      if (currentBookRef.current?.id !== bookId) return;

      setHighlights(updated);
    },
    [currentBook]
  );

  const handleSelectHighlight = useCallback(
    (hl: Highlight) => {
      // 1. Search for mark[data-highlight-id="..."] first
      const markEl =
        (typeof CSS !== 'undefined' && CSS.escape
          ? document.querySelector(`mark[data-highlight-id="${CSS.escape(hl.id)}"]`)
          : null) || document.querySelector(`mark[data-highlight-id="${hl.id}"]`);

      if (markEl) {
        markEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
        return;
      }

      // 2. Fallback to targetId
      if (hl.targetId) {
        const el = document.getElementById(hl.targetId);
        if (el) {
          el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }

      // 3. Fallback to chapterHref for EPUB
      if (hl.chapterHref && epubParseResult) {
        const idx = epubParseResult.chapters.findIndex(
          (c) => matchEpubHref(c.href, hl.chapterHref!)
        );
        if (idx !== -1 && idx !== currentChapterIndex) {
          setCurrentChapterIndex(idx);
          setTimeout(() => {
            const el =
              (typeof CSS !== 'undefined' && CSS.escape
                ? document.querySelector(`mark[data-highlight-id="${CSS.escape(hl.id)}"]`)
                : null) || document.querySelector(`mark[data-highlight-id="${hl.id}"]`);
            if (el) {
              el.scrollIntoView({ behavior: 'smooth', block: 'center' });
            }
          }, 200);
        }
      }
    },
    [epubParseResult, setCurrentChapterIndex, currentChapterIndex]
  );

  const handleAddBookmark = useCallback(async () => {
    if (!currentBook) return;
    const bookId = currentBook.id;

    const container = document.getElementById('reader-scroll-container');
    const chaptersCount = epubParseResult?.chapters.length || 0;
    const { currentProgress, chapterLocalPercent } = computeProgress(
      currentBook.format,
      container,
      chaptersCount,
      currentChapterIndex
    );

    const chapterTitle =
      currentBook.format === 'epub' && epubParseResult
        ? epubParseResult.chapters[currentChapterIndex]?.title
        : undefined;

    const title = chapterTitle || `书签 - ${Math.round(currentProgress)}%`;

    const newBookmark: Bookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId,
      title,
      chapterTitle,
      location: String(currentProgress),
      chapterIndex: currentBook.format === 'epub' ? currentChapterIndex : undefined,
      chapterLocalPercent: currentBook.format === 'epub' ? Math.round(chapterLocalPercent * 100) / 100 : undefined,
      createdAt: Date.now(),
    };

    await StorageService.saveBookmark(newBookmark);
    if (currentBookRef.current?.id !== bookId) return;

    const updated = await StorageService.getBookmarks(bookId);
    if (currentBookRef.current?.id !== bookId) return;

    setBookmarks(updated);
  }, [currentBook, epubParseResult, currentChapterIndex]);

  const handleDeleteBookmark = useCallback(
    async (id: string) => {
      if (!currentBook) return;
      const bookId = currentBook.id;

      await StorageService.deleteBookmark(id);
      if (currentBookRef.current?.id !== bookId) return;

      const updated = await StorageService.getBookmarks(bookId);
      if (currentBookRef.current?.id !== bookId) return;

      setBookmarks(updated);
    },
    [currentBook]
  );

  const handleSelectBookmark = useCallback(
    (bm: Bookmark) => {
      const percent = parseFloat(bm.location);
      if (!isNaN(percent)) {
        setReadingProgress(percent);
      }

      if (currentBook?.format === 'epub' && epubParseResult && epubParseResult.chapters.length > 0) {
        const chaptersCount = epubParseResult.chapters.length;
        let targetChapter = -1;
        let localRatio = 0;

        // Priority 1: Use direct chapterIndex and chapterLocalPercent if available
        if (bm.chapterIndex !== undefined && bm.chapterIndex >= 0 && bm.chapterIndex < chaptersCount) {
          targetChapter = bm.chapterIndex;
          localRatio = (bm.chapterLocalPercent ?? 0) / 100;
        } else if (bm.chapterTitle) {
          // Priority 2: Match by chapter title
          targetChapter = epubParseResult.chapters.findIndex((c) => c.title === bm.chapterTitle);
          localRatio = 0;
        }

        // Priority 3: Fallback using equal chapter position
        if (targetChapter === -1 && !isNaN(percent)) {
          targetChapter = Math.min(chaptersCount - 1, Math.floor((percent / 100) * chaptersCount));
          const rawRatio = (percent / 100) * chaptersCount - targetChapter;
          localRatio = Math.max(0, Math.min(1, rawRatio));
        }

        if (targetChapter !== -1) {
          if (targetChapter !== currentChapterIndex) {
            setCurrentChapterIndex(targetChapter);
          }
          setTimeout(() => {
            const container = document.getElementById('reader-scroll-container');
            if (container) {
              const { scrollHeight, clientHeight } = container;
              container.scrollTop = (scrollHeight - clientHeight) * localRatio;
            }
          }, 200);
        }
      } else if (!isNaN(percent)) {
        setTimeout(() => {
          const container = document.getElementById('reader-scroll-container');
          if (container) {
            const { scrollHeight, clientHeight } = container;
            container.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
          }
        }, 50);
      }
    },
    [currentBook, epubParseResult, currentChapterIndex, setCurrentChapterIndex, setReadingProgress]
  );

  const handleSearch = useCallback(
    (query: string): SearchMatch[] => {
      if (!currentBook) return [];
      return searchDocument(
        currentBook,
        mdParseResult?.plainText,
        epubParseResult?.chapters,
        query
      );
    },
    [currentBook, mdParseResult?.plainText, epubParseResult?.chapters]
  );

  const handleSelectSearchResult = useCallback(
    (match: SearchMatch) => {
      if (match.chapterIndex !== undefined && epubParseResult) {
        setCurrentChapterIndex(match.chapterIndex);
      }
      setTimeout(() => {
        const targetMark =
          document.querySelector(`mark.search-highlight[data-search-index="${match.matchIndex}"]`) ||
          document.querySelector('mark.search-highlight');
        if (targetMark) {
          targetMark.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      }, 150);
    },
    [epubParseResult, setCurrentChapterIndex]
  );

  const handleExportHighlights = useCallback(() => {
    if (!currentBook || highlights.length === 0) return;
    exportHighlightsToMarkdown(currentBook, highlights);
  }, [currentBook, highlights]);

  const contextValue = useMemo<AnnotationsContextType>(
    () => ({
      highlights,
      bookmarks,
      searchQuery,
      setSearchQuery,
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
      handleAddHighlight,
      handleDeleteHighlight,
      handleSelectHighlight,
      handleAddBookmark,
      handleDeleteBookmark,
      handleSelectBookmark,
      handleSearch,
      handleSelectSearchResult,
      handleExportHighlights,
    ]
  );

  return (
    <AnnotationsContext.Provider value={contextValue}>
      {children}
    </AnnotationsContext.Provider>
  );
};
