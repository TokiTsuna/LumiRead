import React, { createContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { Highlight, Bookmark, SearchMatch, TextSelectionData } from '../types/reader';
import { StorageService } from '../services/storage';
import { useReader } from '../hooks/useReader';
import { useUI } from '../hooks/useUI';
import { searchDocument } from '../services/search';
import { exportHighlightsToMarkdown } from '../utils/exporter';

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

export const AnnotationsProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const {
    currentBook,
    mdParseResult,
    epubParseResult,
    currentChapterIndex,
    setCurrentChapterIndex,
    readingProgress,
    setReadingProgress,
  } = useReader();
  const { textSelection, setTextSelection } = useUI();

  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');

  // Sync annotations on currentBook change with race condition protection
  useEffect(() => {
    setSearchQuery('');
    if (!currentBook) {
      setHighlights([]);
      setBookmarks([]);
      return;
    }

    let cancelled = false;
    const bookId = currentBook.id;

    Promise.all([
      StorageService.getHighlights(bookId),
      StorageService.getBookmarks(bookId),
    ])
      .then(([hls, bms]) => {
        if (cancelled) return;
        setHighlights(hls);
        setBookmarks(bms);
      })
      .catch((err) => {
        if (cancelled) return;
        console.error('Failed to load annotations:', err);
      });

    return () => {
      cancelled = true;
    };
  }, [currentBook?.id]);

  const handleAddHighlight = useCallback(
    async (color: Highlight['color'], note?: string, selectionOverride?: TextSelectionData | null) => {
      const targetSelection = selectionOverride || textSelection;
      if (!targetSelection || !currentBook) return;

      const newHighlight: Highlight = {
        id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        bookId: currentBook.id,
        text: targetSelection.text,
        color,
        note,
        targetId: targetSelection.targetId,
        chapterHref: targetSelection.chapterHref,
        occurrenceIndex: targetSelection.occurrenceIndex,
        range: targetSelection.range,
        createdAt: Date.now(),
      };

      await StorageService.saveHighlight(newHighlight);
      const updated = await StorageService.getHighlights(currentBook.id);
      setHighlights(updated);
      setTextSelection(null);
    },
    [textSelection, currentBook, setTextSelection]
  );

  const handleDeleteHighlight = useCallback(
    async (id: string) => {
      if (!currentBook) return;
      await StorageService.deleteHighlight(id);
      const updated = await StorageService.getHighlights(currentBook.id);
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
          return;
        }
      }

      // 3. Fallback to chapterHref for EPUB
      if (hl.chapterHref && epubParseResult) {
        const idx = epubParseResult.chapters.findIndex(
          (c) => c.href === hl.chapterHref || c.href.endsWith(hl.chapterHref!)
        );
        if (idx !== -1) {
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
    [epubParseResult, setCurrentChapterIndex]
  );

  const handleAddBookmark = useCallback(async () => {
    if (!currentBook) return;

    const chapterTitle =
      currentBook.format === 'epub' && epubParseResult
        ? epubParseResult.chapters[currentChapterIndex]?.title
        : undefined;

    const title = chapterTitle || `书签 - ${Math.round(readingProgress)}%`;

    const newBookmark: Bookmark = {
      id: `bm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: currentBook.id,
      title,
      chapterTitle,
      location: String(readingProgress),
      createdAt: Date.now(),
    };

    await StorageService.saveBookmark(newBookmark);
    const updated = await StorageService.getBookmarks(currentBook.id);
    setBookmarks(updated);
  }, [currentBook, epubParseResult, currentChapterIndex, readingProgress]);

  const handleDeleteBookmark = useCallback(
    async (id: string) => {
      if (!currentBook) return;
      await StorageService.deleteBookmark(id);
      const updated = await StorageService.getBookmarks(currentBook.id);
      setBookmarks(updated);
    },
    [currentBook]
  );

  const handleSelectBookmark = useCallback(
    (bm: Bookmark) => {
      const percent = parseFloat(bm.location);
      if (isNaN(percent)) return;

      setReadingProgress(percent);

      if (currentBook?.format === 'epub' && epubParseResult && epubParseResult.chapters.length > 0) {
        const chaptersCount = epubParseResult.chapters.length;
        let targetChapter = bm.chapterTitle
          ? epubParseResult.chapters.findIndex((c) => c.title === bm.chapterTitle)
          : -1;

        if (targetChapter === -1) {
          targetChapter = Math.min(chaptersCount - 1, Math.floor((percent / 100) * chaptersCount));
        }

        if (targetChapter !== -1 && targetChapter !== currentChapterIndex) {
          setCurrentChapterIndex(targetChapter);
        }

        // Convert total book percent back to chapter-local scroll ratio:
        // localRatio = (totalPercent / 100) * chaptersCount - targetChapter
        const rawRatio = (percent / 100) * chaptersCount - targetChapter;
        const localRatio = Math.max(0, Math.min(1, rawRatio));

        setTimeout(() => {
          const container = document.getElementById('reader-scroll-container');
          if (container) {
            const { scrollHeight, clientHeight } = container;
            container.scrollTop = (scrollHeight - clientHeight) * localRatio;
          }
        }, 200);
      } else {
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

  return (
    <AnnotationsContext.Provider
      value={{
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
      }}
    >
      {children}
    </AnnotationsContext.Provider>
  );
};
