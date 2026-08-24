# State Management Decoupling & Modular Context Architecture Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Refactor LumiRead from a monolithic `App.tsx` (860+ lines) into domain-segregated React 19 Contexts (`UIContext`, `ReaderContext`, `AnnotationsContext`, `TTSContext`), typed custom hook facades, and a lightweight layout container with zero functional regressions.

**Architecture:** Four domain-oriented Context Providers composed in `<AppProviders>`, exposing `useUI()`, `useReader()`, `useAnnotations()`, `useTTS()`, `useHotkeys()`, and `useElectronBridge()`. Subcomponents directly consume hooks, eliminating 20+ prop drilling parameters.

**Tech Stack:** React 19, TypeScript, Vite, Tailwind CSS 3, Lucide React, IndexedDB (`idb`), Web Speech API, Electron.

**Spec:** `docs/superpowers/specs/2026-08-22-state-architecture-refactoring-design.md`

## Global Constraints

- Must maintain 100% feature compatibility (Markdown, EPUB 2/3, KaTeX math, Mermaid diagrams, 5-color highlights, 5 reading themes, TTS speech, shortcuts).
- Zero new external runtime dependencies; use standard React 19 hooks and context.
- Safe hook guard assertions: every hook must check context existence and throw informative errors if misused.
- All code must pass TypeScript compilation (`npm run build`) with zero type errors.

---

### Task 1: Implement UIContext and useUI Hook

**Files:**

- Create: `src/contexts/UIContext.tsx`
- Create: `src/hooks/useUI.ts`

**Interfaces:**

- Produces: `UIContext`, `UIProvider`, `useUI()`

  ```typescript
  interface UIContextType {
    settings: ReaderSettings;
    updateSettings: (partial: Partial<ReaderSettings>) => Promise<void>;
    resetSettings: () => Promise<void>;
    cycleTheme: () => void;
    sidebarTab: SidebarTab;
    setSidebarTab: (tab: SidebarTab) => void;
    isSidebarOpen: boolean;
    setSidebarOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
    isSettingsOpen: boolean;
    setSettingsOpen: (open: boolean) => void;
    isHelpOpen: boolean;
    setHelpOpen: (open: boolean) => void;
    isFullscreen: boolean;
    setIsFullscreen: (full: boolean | ((prev: boolean) => boolean)) => void;
    toggleFullscreen: () => void;
    textSelection: TextSelectionData | null;
    setTextSelection: (selection: TextSelectionData | null) => void;
  }
  ```

- [x] **Step 1: Create `src/contexts/UIContext.tsx`**

```tsx
import React, { createContext, useState, useEffect, useCallback, ReactNode } from 'react';
import {
  ReaderSettings,
  SidebarTab,
  TextSelectionData,
  ThemeMode,
  THEME_CONFIGS,
} from '../types/reader';
import { StorageService, DEFAULT_SETTINGS } from '../services/storage';

export interface UIContextType {
  settings: ReaderSettings;
  updateSettings: (partial: Partial<ReaderSettings>) => Promise<void>;
  resetSettings: () => Promise<void>;
  cycleTheme: () => void;
  sidebarTab: SidebarTab;
  setSidebarTab: (tab: SidebarTab) => void;
  isSidebarOpen: boolean;
  setSidebarOpen: (open: boolean | ((prev: boolean) => boolean)) => void;
  isSettingsOpen: boolean;
  setSettingsOpen: (open: boolean) => void;
  isHelpOpen: boolean;
  setHelpOpen: (open: boolean) => void;
  isFullscreen: boolean;
  setIsFullscreen: (full: boolean | ((prev: boolean) => boolean)) => void;
  toggleFullscreen: () => void;
  textSelection: TextSelectionData | null;
  setTextSelection: (selection: TextSelectionData | null) => void;
}

export const UIContext = createContext<UIContextType | undefined>(undefined);

export const UIProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isHelpOpen, setIsHelpOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [textSelection, setTextSelection] = useState<TextSelectionData | null>(null);

  useEffect(() => {
    StorageService.getSettings()
      .then(setSettings)
      .catch(err => console.error('Failed to load settings:', err));
  }, []);

  const updateSettings = useCallback(async (partial: Partial<ReaderSettings>) => {
    setSettings(prev => {
      const updated = { ...prev, ...partial };
      StorageService.saveSettings(updated).catch(err =>
        console.error('Failed to save settings:', err),
      );
      return updated;
    });
  }, []);

  const resetSettings = useCallback(async () => {
    setSettings(DEFAULT_SETTINGS);
    await StorageService.saveSettings(DEFAULT_SETTINGS);
  }, []);

  const cycleTheme = useCallback(() => {
    const modes: ThemeMode[] = ['paper-white', 'sepia', 'dark', 'forest', 'twilight'];
    setSettings(prev => {
      const currentIndex = modes.indexOf(prev.themeMode);
      const nextIndex = (currentIndex + 1) % modes.length;
      const updated: ReaderSettings = { ...prev, themeMode: modes[nextIndex] };
      StorageService.saveSettings(updated).catch(err =>
        console.error('Failed to save theme setting:', err),
      );
      return updated;
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().catch(() => {});
      setIsFullscreen(true);
    } else {
      document.exitFullscreen().catch(() => {});
      setIsFullscreen(false);
    }
  }, []);

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  return (
    <UIContext.Provider
      value={{
        settings,
        updateSettings,
        resetSettings,
        cycleTheme,
        sidebarTab,
        setSidebarTab,
        isSidebarOpen,
        setSidebarOpen,
        isSettingsOpen,
        setSettingsOpen,
        isHelpOpen,
        setHelpOpen,
        isFullscreen,
        setIsFullscreen,
        toggleFullscreen,
        textSelection,
        setTextSelection,
      }}
    >
      {children}
    </UIContext.Provider>
  );
};
```

- [x] **Step 2: Create `src/hooks/useUI.ts`**

```typescript
import { useContext } from 'react';
import { UIContext, UIContextType } from '../contexts/UIContext';

export function useUI(): UIContextType {
  const context = useContext(UIContext);
  if (!context) {
    throw new Error('useUI must be used within a UIProvider');
  }
  return context;
}
```

- [x] **Step 3: Compile check & Commit**

```bash
npx tsc --noEmit
git add src/contexts/UIContext.tsx src/hooks/useUI.ts
git commit -m "feat(arch): implement UIContext and useUI hook"
```

---

### Task 2: Implement ReaderContext and useReader Hook

**Files:**

- Create: `src/contexts/ReaderContext.tsx`
- Create: `src/hooks/useReader.ts`

**Interfaces:**

- Consumes: `UIContext` (settings)
- Produces: `ReaderContext`, `ReaderProvider`, `useReader()`

  ```typescript
  interface ReaderContextType {
    books: BookMetadata[];
    currentBook: BookMetadata | null;
    mdParseResult: MarkdownParseResult | null;
    epubParseResult: EpubParseResult | null;
    currentChapterIndex: number;
    toc: TocItem[];
    activeTocId: string | null;
    readingProgress: number;
    isLoading: boolean;
    loadBook: (book: BookMetadata) => Promise<void>;
    deleteBook: (id: string) => Promise<void>;
    openFile: (file: File) => Promise<void>;
    openFilePayload: (payload: {
      name: string;
      path: string;
      content?: string;
      dataBase64?: string;
      isBinary: boolean;
    }) => Promise<void>;
    loadSample: (type: 'markdown' | 'epub') => Promise<void>;
    setCurrentChapterIndex: (index: number) => void;
    setActiveTocId: (id: string | null) => void;
    setReadingProgress: (progress: number) => void;
    scrollToSection: (id: string) => void;
  }
  ```

- [x] **Step 1: Create `src/contexts/ReaderContext.tsx`**

```tsx
import React, { createContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { BookMetadata, TocItem } from '../types/reader';
import { StorageService } from '../services/storage';
import { parseMarkdown, MarkdownParseResult } from '../services/markdownParser';
import { parseEpub, EpubParseResult, cleanupEpubBlobUrls } from '../services/epubParser';
import { SAMPLE_MARKDOWN } from '../assets/sampleMarkdown';
import { createSampleEpubBlob } from '../assets/sampleEpub';

export interface ReaderContextType {
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  mdParseResult: MarkdownParseResult | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  toc: TocItem[];
  activeTocId: string | null;
  readingProgress: number;
  isLoading: boolean;
  loadBook: (book: BookMetadata) => Promise<void>;
  deleteBook: (id: string) => Promise<void>;
  openFile: (file: File) => Promise<void>;
  openFilePayload: (payload: {
    name: string;
    path: string;
    content?: string;
    dataBase64?: string;
    isBinary: boolean;
  }) => Promise<void>;
  loadSample: (type: 'markdown' | 'epub') => Promise<void>;
  setCurrentChapterIndex: (index: number) => void;
  setActiveTocId: (id: string | null) => void;
  setReadingProgress: (progress: number) => void;
  scrollToSection: (id: string) => void;
}

export const ReaderContext = createContext<ReaderContextType | undefined>(undefined);

export const ReaderProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [books, setBooks] = useState<BookMetadata[]>([]);
  const [currentBook, setCurrentBook] = useState<BookMetadata | null>(null);
  const [mdParseResult, setMdParseResult] = useState<MarkdownParseResult | null>(null);
  const [epubParseResult, setEpubParseResult] = useState<EpubParseResult | null>(null);
  const [currentChapterIndex, setCurrentChapterIndex] = useState<number>(0);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [activeTocId, setActiveTocId] = useState<string | null>(null);
  const [readingProgress, setReadingProgress] = useState<number>(0);
  const [isLoading, setIsLoading] = useState<boolean>(false);

  const activeBlobUrlsRef = useRef<string[]>([]);

  // Cleanup Blob URLs on unmount
  useEffect(() => {
    return () => {
      cleanupEpubBlobUrls(activeBlobUrlsRef.current);
    };
  }, []);

  // Initialize books and auto-load last opened or sample book
  useEffect(() => {
    const initBooks = async () => {
      try {
        const allBooks = await StorageService.getAllBooks();
        setBooks(allBooks);
        if (allBooks.length > 0) {
          const sorted = [...allBooks].sort((a, b) => b.lastReadTime - a.lastReadTime);
          await loadBook(sorted[0]);
        } else {
          await loadSample('markdown');
        }
      } catch (err) {
        console.error('Failed to load initial books:', err);
      }
    };
    initBooks();
  }, []);

  const loadBook = useCallback(async (book: BookMetadata) => {
    setIsLoading(true);
    try {
      cleanupEpubBlobUrls(activeBlobUrlsRef.current);
      activeBlobUrlsRef.current = [];

      const fileData = await StorageService.getBookFile(book.id);
      if (!fileData) {
        throw new Error('Book file data not found in storage');
      }

      setCurrentBook(book);
      setReadingProgress(book.readingProgress || 0);

      if (book.format === 'markdown' || book.format === 'txt') {
        const text =
          typeof fileData === 'string'
            ? fileData
            : new TextDecoder().decode(fileData as ArrayBuffer);
        const parsed = await parseMarkdown(text);
        setMdParseResult(parsed);
        setEpubParseResult(null);
        setToc(parsed.toc);
      } else if (book.format === 'epub') {
        const buffer = fileData instanceof ArrayBuffer ? fileData : (fileData as any);
        const parsed = await parseEpub(buffer);
        activeBlobUrlsRef.current = parsed.blobUrls;
        setEpubParseResult(parsed);
        setMdParseResult(null);
        setToc(parsed.toc);
        setCurrentChapterIndex(book.currentChapter || 0);
      }

      await StorageService.updateBookProgress(
        book.id,
        book.readingProgress || 0,
        book.currentChapter || 0,
      );
      const updatedBooks = await StorageService.getAllBooks();
      setBooks(updatedBooks);
    } catch (err) {
      console.error('Error loading book:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const deleteBook = useCallback(
    async (id: string) => {
      await StorageService.deleteBook(id);
      setBooks(prev => prev.filter(b => b.id !== id));
      if (currentBook?.id === id) {
        setCurrentBook(null);
        setMdParseResult(null);
        setEpubParseResult(null);
        setToc([]);
      }
    },
    [currentBook],
  );

  const openFile = useCallback(
    async (file: File) => {
      setIsLoading(true);
      try {
        const ext = file.name.split('.').pop()?.toLowerCase();
        const format = ext === 'epub' ? 'epub' : ext === 'txt' ? 'txt' : 'markdown';
        const fileId = `book_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        let fileData: string | ArrayBuffer;
        let title = file.name.replace(/\.[^/.]+$/, '');
        let author = '未知作者';
        let coverImage: string | undefined;

        if (format === 'epub') {
          fileData = await file.arrayBuffer();
          const parsed = await parseEpub(fileData);
          title = parsed.metadata.title || title;
          author = parsed.metadata.creator || author;
          coverImage = parsed.metadata.coverImage;
        } else {
          fileData = await file.text();
        }

        const newBook: BookMetadata = {
          id: fileId,
          title,
          author,
          format,
          fileSize: file.size,
          coverImage,
          addedTime: Date.now(),
          lastReadTime: Date.now(),
          readingProgress: 0,
          totalChapters: format === 'epub' ? 1 : undefined,
          currentChapter: 0,
        };

        await StorageService.saveBook(newBook, fileData);
        await loadBook(newBook);
      } catch (err) {
        console.error('Failed to open file:', err);
      } finally {
        setIsLoading(false);
      }
    },
    [loadBook],
  );

  const openFilePayload = useCallback(
    async (payload: {
      name: string;
      path: string;
      content?: string;
      dataBase64?: string;
      isBinary: boolean;
    }) => {
      setIsLoading(true);
      try {
        const ext = payload.name.split('.').pop()?.toLowerCase();
        const format = ext === 'epub' ? 'epub' : ext === 'txt' ? 'txt' : 'markdown';
        const fileId = `book_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

        let fileData: string | ArrayBuffer;
        let title = payload.name.replace(/\.[^/.]+$/, '');
        let author = '本地文件';
        let coverImage: string | undefined;

        if (payload.isBinary && payload.dataBase64) {
          const binaryString = atob(payload.dataBase64);
          const bytes = new Uint8Array(binaryString.length);
          for (let i = 0; i < binaryString.length; i++) {
            bytes[i] = binaryString.charCodeAt(i);
          }
          fileData = bytes.buffer;
          const parsed = await parseEpub(fileData);
          title = parsed.metadata.title || title;
          author = parsed.metadata.creator || author;
          coverImage = parsed.metadata.coverImage;
        } else {
          fileData = payload.content || '';
        }

        const newBook: BookMetadata = {
          id: fileId,
          title,
          author,
          format,
          fileSize: typeof fileData === 'string' ? fileData.length : fileData.byteLength,
          coverImage,
          addedTime: Date.now(),
          lastReadTime: Date.now(),
          readingProgress: 0,
          currentChapter: 0,
        };

        await StorageService.saveBook(newBook, fileData);
        await loadBook(newBook);
      } catch (err) {
        console.error('Failed to open file payload:', err);
      } finally {
        setIsLoading(false);
      }
    },
    [loadBook],
  );

  const loadSample = useCallback(async (type: 'markdown' | 'epub') => {
    setIsLoading(true);
    try {
      if (type === 'markdown') {
        const parsed = await parseMarkdown(SAMPLE_MARKDOWN);
        const sampleBook: BookMetadata = {
          id: 'sample_markdown',
          title: 'LumiRead 快速入门指南',
          author: 'LumiRead 团队',
          format: 'markdown',
          fileSize: SAMPLE_MARKDOWN.length,
          addedTime: Date.now(),
          lastReadTime: Date.now(),
          readingProgress: 0,
        };
        setCurrentBook(sampleBook);
        setMdParseResult(parsed);
        setEpubParseResult(null);
        setToc(parsed.toc);
      } else {
        const blob = await createSampleEpubBlob();
        const buffer = await blob.arrayBuffer();
        const parsed = await parseEpub(buffer);
        const sampleBook: BookMetadata = {
          id: 'sample_epub',
          title: parsed.metadata.title || '孙子兵法精读',
          author: parsed.metadata.creator || '孙武',
          format: 'epub',
          fileSize: buffer.byteLength,
          addedTime: Date.now(),
          lastReadTime: Date.now(),
          readingProgress: 0,
          currentChapter: 0,
        };
        activeBlobUrlsRef.current = parsed.blobUrls;
        setCurrentBook(sampleBook);
        setEpubParseResult(parsed);
        setMdParseResult(null);
        setToc(parsed.toc);
        setCurrentChapterIndex(0);
      }
    } catch (err) {
      console.error('Failed to load sample:', err);
    } finally {
      setIsLoading(false);
    }
  }, []);

  const scrollToSection = useCallback((id: string) => {
    setActiveTocId(id);
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  return (
    <ReaderContext.Provider
      value={{
        books,
        currentBook,
        mdParseResult,
        epubParseResult,
        currentChapterIndex,
        toc,
        activeTocId,
        readingProgress,
        isLoading,
        loadBook,
        deleteBook,
        openFile,
        openFilePayload,
        loadSample,
        setCurrentChapterIndex,
        setActiveTocId,
        setReadingProgress,
        scrollToSection,
      }}
    >
      {children}
    </ReaderContext.Provider>
  );
};
```

- [x] **Step 2: Create `src/hooks/useReader.ts`**

```typescript
import { useContext } from 'react';
import { ReaderContext, ReaderContextType } from '../contexts/ReaderContext';

export function useReader(): ReaderContextType {
  const context = useContext(ReaderContext);
  if (!context) {
    throw new Error('useReader must be used within a ReaderProvider');
  }
  return context;
}
```

- [x] **Step 3: Compile check & Commit**

```bash
npx tsc --noEmit
git add src/contexts/ReaderContext.tsx src/hooks/useReader.ts
git commit -m "feat(arch): implement ReaderContext and useReader hook"
```

---

### Task 3: Implement AnnotationsContext and useAnnotations Hook

**Files:**

- Create: `src/contexts/AnnotationsContext.tsx`
- Create: `src/hooks/useAnnotations.ts`

**Interfaces:**

- Consumes: `useReader` (for currentBook.id and content searching)
- Produces: `AnnotationsContext`, `AnnotationsProvider`, `useAnnotations()`

  ```typescript
  interface AnnotationsContextType {
    highlights: Highlight[];
    bookmarks: Bookmark[];
    searchQuery: string;
    searchResults: SearchMatch[];
    currentSearchMatchIndex: number;
    addHighlight: (highlight: Omit<Highlight, 'id' | 'createdAt'>) => Promise<Highlight>;
    updateHighlight: (id: string, updates: Partial<Highlight>) => Promise<void>;
    deleteHighlight: (id: string) => Promise<void>;
    addBookmark: (bookmark: Omit<Bookmark, 'id' | 'createdAt'>) => Promise<Bookmark>;
    deleteBookmark: (id: string) => Promise<void>;
    exportNotes: () => void;
    setSearchQuery: (query: string) => void;
    nextSearchMatch: () => void;
    prevSearchMatch: () => void;
  }
  ```

- [x] **Step 1: Create `src/contexts/AnnotationsContext.tsx`**

```tsx
import React, { createContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { Highlight, Bookmark, SearchMatch } from '../types/reader';
import { StorageService } from '../services/storage';
import { useReader } from '../hooks/useReader';
import { searchDocument } from '../services/search';
import { exportHighlightsToMarkdown } from '../utils/exporter';

export interface AnnotationsContextType {
  highlights: Highlight[];
  bookmarks: Bookmark[];
  searchQuery: string;
  searchResults: SearchMatch[];
  currentSearchMatchIndex: number;
  addHighlight: (highlight: Omit<Highlight, 'id' | 'createdAt'>) => Promise<Highlight>;
  updateHighlight: (id: string, updates: Partial<Highlight>) => Promise<void>;
  deleteHighlight: (id: string) => Promise<void>;
  addBookmark: (bookmark: Omit<Bookmark, 'id' | 'createdAt'>) => Promise<Bookmark>;
  deleteBookmark: (id: string) => Promise<void>;
  exportNotes: () => void;
  setSearchQuery: (query: string) => void;
  nextSearchMatch: () => void;
  prevSearchMatch: () => void;
}

export const AnnotationsContext = createContext<AnnotationsContextType | undefined>(undefined);

export const AnnotationsProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { currentBook, mdParseResult, epubParseResult, currentChapterIndex } = useReader();
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [searchResults, setSearchResults] = useState<SearchMatch[]>([]);
  const [currentSearchMatchIndex, setCurrentSearchMatchIndex] = useState<number>(0);

  // Sync annotations on book change
  useEffect(() => {
    if (!currentBook) {
      setHighlights([]);
      setBookmarks([]);
      return;
    }
    const loadAnnotations = async () => {
      try {
        const [bookHighlights, bookBookmarks] = await Promise.all([
          StorageService.getHighlights(currentBook.id),
          StorageService.getBookmarks(currentBook.id),
        ]);
        setHighlights(bookHighlights);
        setBookmarks(bookBookmarks);
      } catch (err) {
        console.error('Failed to load annotations:', err);
      }
    };
    loadAnnotations();
  }, [currentBook?.id]);

  // Handle document search
  useEffect(() => {
    if (!searchQuery.trim() || !currentBook) {
      setSearchResults([]);
      setCurrentSearchMatchIndex(0);
      return;
    }

    let textToSearch = '';
    if (currentBook.format === 'epub' && epubParseResult) {
      const currentChapter = epubParseResult.chapters[currentChapterIndex];
      textToSearch = currentChapter ? currentChapter.htmlContent.replace(/<[^>]*>/g, ' ') : '';
    } else if (mdParseResult) {
      textToSearch =
        mdParseResult.headings.map(h => h.text).join('\n') +
        '\n' +
        mdParseResult.html.replace(/<[^>]*>/g, ' ');
    }

    const matches = searchDocument(textToSearch, searchQuery);
    setSearchResults(matches);
    setCurrentSearchMatchIndex(0);
  }, [searchQuery, currentBook, mdParseResult, epubParseResult, currentChapterIndex]);

  const addHighlight = useCallback(
    async (h: Omit<Highlight, 'id' | 'createdAt'>): Promise<Highlight> => {
      const newHighlight: Highlight = {
        ...h,
        id: `hl_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
      };
      await StorageService.saveHighlight(newHighlight);
      setHighlights(prev => [...prev, newHighlight]);
      return newHighlight;
    },
    [],
  );

  const updateHighlight = useCallback(
    async (id: string, updates: Partial<Highlight>): Promise<void> => {
      const existing = highlights.find(h => h.id === id);
      if (!existing) return;
      const updated = { ...existing, ...updates };
      await StorageService.saveHighlight(updated);
      setHighlights(prev => prev.map(h => (h.id === id ? updated : h)));
    },
    [highlights],
  );

  const deleteHighlight = useCallback(async (id: string): Promise<void> => {
    await StorageService.deleteHighlight(id);
    setHighlights(prev => prev.filter(h => h.id !== id));
  }, []);

  const addBookmark = useCallback(
    async (b: Omit<Bookmark, 'id' | 'createdAt'>): Promise<Bookmark> => {
      const newBookmark: Bookmark = {
        ...b,
        id: `bm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: Date.now(),
      };
      await StorageService.saveBookmark(newBookmark);
      setBookmarks(prev => [...prev, newBookmark]);
      return newBookmark;
    },
    [],
  );

  const deleteBookmark = useCallback(async (id: string): Promise<void> => {
    await StorageService.deleteBookmark(id);
    setBookmarks(prev => prev.filter(b => b.id !== id));
  }, []);

  const exportNotes = useCallback(() => {
    if (!currentBook || highlights.length === 0) return;
    exportHighlightsToMarkdown(currentBook.title, highlights);
  }, [currentBook, highlights]);

  const nextSearchMatch = useCallback(() => {
    if (searchResults.length === 0) return;
    setCurrentSearchMatchIndex(prev => (prev + 1) % searchResults.length);
  }, [searchResults.length]);

  const prevSearchMatch = useCallback(() => {
    if (searchResults.length === 0) return;
    setCurrentSearchMatchIndex(prev => (prev - 1 + searchResults.length) % searchResults.length);
  }, [searchResults.length]);

  return (
    <AnnotationsContext.Provider
      value={{
        highlights,
        bookmarks,
        searchQuery,
        searchResults,
        currentSearchMatchIndex,
        addHighlight,
        updateHighlight,
        deleteHighlight,
        addBookmark,
        deleteBookmark,
        exportNotes,
        setSearchQuery,
        nextSearchMatch,
        prevSearchMatch,
      }}
    >
      {children}
    </AnnotationsContext.Provider>
  );
};
```

- [x] **Step 2: Create `src/hooks/useAnnotations.ts`**

```typescript
import { useContext } from 'react';
import { AnnotationsContext, AnnotationsContextType } from '../contexts/AnnotationsContext';

export function useAnnotations(): AnnotationsContextType {
  const context = useContext(AnnotationsContext);
  if (!context) {
    throw new Error('useAnnotations must be used within an AnnotationsProvider');
  }
  return context;
}
```

- [x] **Step 3: Compile check & Commit**

```bash
npx tsc --noEmit
git add src/contexts/AnnotationsContext.tsx src/hooks/useAnnotations.ts
git commit -m "feat(arch): implement AnnotationsContext and useAnnotations hook"
```

---

### Task 4: Implement TTSContext and useTTS Hook

**Files:**

- Create: `src/contexts/TTSContext.tsx`
- Create: `src/hooks/useTTS.ts`

**Interfaces:**

- Consumes: `useUI` (settings.ttsRate, settings.ttsPitch, settings.ttsVoice)
- Produces: `TTSContext`, `TTSProvider`, `useTTS()`

  ```typescript
  interface TTSContextType {
    ttsState: TtsState;
    voices: SpeechSynthesisVoice[];
    playText: (text: string, startFromBeginning?: boolean) => void;
    pause: () => void;
    resume: () => void;
    stop: () => void;
    nextSentence: () => void;
    prevSentence: () => void;
    setRate: (rate: number) => void;
    setPitch: (pitch: number) => void;
    setVoice: (voiceName: string) => void;
  }
  ```

- [x] **Step 1: Create `src/contexts/TTSContext.tsx`**

```tsx
import React, { createContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { ttsService, TtsState } from '../services/tts';
import { useUI } from '../hooks/useUI';

export interface TTSContextType {
  ttsState: TtsState;
  voices: SpeechSynthesisVoice[];
  playText: (text: string, startFromBeginning?: boolean) => void;
  pause: () => void;
  resume: () => void;
  stop: () => void;
  nextSentence: () => void;
  prevSentence: () => void;
  setRate: (rate: number) => void;
  setPitch: (pitch: number) => void;
  setVoice: (voiceName: string) => void;
}

export const TTSContext = createContext<TTSContextType | undefined>(undefined);

export const TTSProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { settings, updateSettings } = useUI();
  const [ttsState, setTtsState] = useState<TtsState>({
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
  });
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);

  // Subscribe to TTS service state updates
  useEffect(() => {
    const unsubscribe = ttsService.subscribe(state => {
      setTtsState(state);
    });
    return unsubscribe;
  }, []);

  // Sync settings with TTS engine
  useEffect(() => {
    ttsService.setRate(settings.ttsRate);
    ttsService.setPitch(settings.ttsPitch);
    if (settings.ttsVoice) {
      ttsService.setVoiceByName(settings.ttsVoice);
    }
  }, [settings.ttsRate, settings.ttsPitch, settings.ttsVoice]);

  // Load available voices
  useEffect(() => {
    const loadVoices = () => {
      const v = ttsService.getVoices();
      if (v.length > 0) {
        setVoices(v);
      }
    };
    loadVoices();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.onvoiceschanged = loadVoices;
    }
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.onvoiceschanged = null;
      }
    };
  }, []);

  const playText = useCallback((text: string, startFromBeginning: boolean = true) => {
    ttsService.speak(text, startFromBeginning);
  }, []);

  const pause = useCallback(() => {
    ttsService.pause();
  }, []);

  const resume = useCallback(() => {
    ttsService.resume();
  }, []);

  const stop = useCallback(() => {
    ttsService.stop();
  }, []);

  const nextSentence = useCallback(() => {
    ttsService.next();
  }, []);

  const prevSentence = useCallback(() => {
    ttsService.prev();
  }, []);

  const setRate = useCallback(
    (rate: number) => {
      updateSettings({ ttsRate: rate });
      ttsService.setRate(rate);
    },
    [updateSettings],
  );

  const setPitch = useCallback(
    (pitch: number) => {
      updateSettings({ ttsPitch: pitch });
      ttsService.setPitch(pitch);
    },
    [updateSettings],
  );

  const setVoice = useCallback(
    (voiceName: string) => {
      updateSettings({ ttsVoice: voiceName });
      ttsService.setVoiceByName(voiceName);
    },
    [updateSettings],
  );

  return (
    <TTSContext.Provider
      value={{
        ttsState,
        voices,
        playText,
        pause,
        resume,
        stop,
        nextSentence,
        prevSentence,
        setRate,
        setPitch,
        setVoice,
      }}
    >
      {children}
    </TTSContext.Provider>
  );
};
```

- [x] **Step 2: Create `src/hooks/useTTS.ts`**

```typescript
import { useContext } from 'react';
import { TTSContext, TTSContextType } from '../contexts/TTSContext';

export function useTTS(): TTSContextType {
  const context = useContext(TTSContext);
  if (!context) {
    throw new Error('useTTS must be used within a TTSProvider');
  }
  return context;
}
```

- [x] **Step 3: Compile check & Commit**

```bash
npx tsc --noEmit
git add src/contexts/TTSContext.tsx src/hooks/useTTS.ts
git commit -m "feat(arch): implement TTSContext and useTTS hook"
```

---

### Task 5: Implement AppProviders, useHotkeys, and useElectronBridge

**Files:**

- Create: `src/contexts/AppProviders.tsx`
- Create: `src/hooks/useHotkeys.ts`
- Create: `src/hooks/useElectronBridge.ts`

**Interfaces:**

- Produces: `<AppProviders>`, `useHotkeys()`, `useElectronBridge()`

- [x] **Step 1: Create `src/contexts/AppProviders.tsx`**

```tsx
import React, { ReactNode } from 'react';
import { UIProvider } from './UIContext';
import { ReaderProvider } from './ReaderContext';
import { AnnotationsProvider } from './AnnotationsContext';
import { TTSProvider } from './TTSContext';

export const AppProviders: React.FC<{ children: ReactNode }> = ({ children }) => {
  return (
    <UIProvider>
      <ReaderProvider>
        <AnnotationsProvider>
          <TTSProvider>{children}</TTSProvider>
        </AnnotationsProvider>
      </ReaderProvider>
    </UIProvider>
  );
};
```

- [x] **Step 2: Create `src/hooks/useHotkeys.ts`**

```typescript
import { useEffect } from 'react';
import { useUI } from './useUI';
import { useTTS } from './useTTS';

export function useHotkeys() {
  const {
    cycleTheme,
    setSidebarOpen,
    setSettingsOpen,
    setHelpOpen,
    setTextSelection,
    isSettingsOpen,
    isHelpOpen,
    toggleFullscreen,
  } = useUI();
  const { ttsState, pause, resume } = useTTS();

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // Ignore shortcut when active in input, textarea or contenteditable
      const target = e.target as HTMLElement;
      if (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable) {
        if (e.key === 'Escape') {
          target.blur();
        }
        return;
      }

      switch (e.key) {
        case 'm':
        case 'M':
          e.preventDefault();
          setSidebarOpen(prev => !prev);
          break;
        case 't':
        case 'T':
          e.preventDefault();
          cycleTheme();
          break;
        case 'Escape':
          e.preventDefault();
          setTextSelection(null);
          if (isSettingsOpen) setSettingsOpen(false);
          if (isHelpOpen) setHelpOpen(false);
          break;
        case 'F11':
          e.preventDefault();
          toggleFullscreen();
          break;
        case ' ':
          if (ttsState.isPlaying) {
            e.preventDefault();
            if (ttsState.isPaused) {
              resume();
            } else {
              pause();
            }
          }
          break;
        default:
          break;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    cycleTheme,
    setSidebarOpen,
    setSettingsOpen,
    setHelpOpen,
    setTextSelection,
    isSettingsOpen,
    isHelpOpen,
    toggleFullscreen,
    ttsState.isPlaying,
    ttsState.isPaused,
    pause,
    resume,
  ]);
}
```

- [x] **Step 3: Create `src/hooks/useElectronBridge.ts`**

```typescript
import { useEffect } from 'react';
import { useReader } from './useReader';
import { useUI } from './useUI';

export function useElectronBridge() {
  const { openFilePayload } = useReader();
  const { setIsFullscreen } = useUI();

  useEffect(() => {
    if (typeof window === 'undefined' || !window.electronAPI) {
      return;
    }

    const unlistenFile = window.electronAPI.onOpenFile(payload => {
      openFilePayload(payload).catch(err =>
        console.error('Failed to handle electron onOpenFile payload:', err),
      );
    });

    const unlistenState = window.electronAPI.onWindowStateChange(isMaximized => {
      // Sync electron window maximize if needed
    });

    return () => {
      if (typeof unlistenFile === 'function') unlistenFile();
      if (typeof unlistenState === 'function') unlistenState();
    };
  }, [openFilePayload, setIsFullscreen]);
}
```

- [x] **Step 4: Compile check & Commit**

```bash
npx tsc --noEmit
git add src/contexts/AppProviders.tsx src/hooks/useHotkeys.ts src/hooks/useElectronBridge.ts
git commit -m "feat(arch): implement AppProviders and system bridge hooks"
```

---

### Task 6: Refactor UI Components to Consume Modular Context Hooks

**Files:**

- Modify: `src/components/Header.tsx`
- Modify: `src/components/Sidebar.tsx`
- Modify: `src/components/BottomBar.tsx`
- Modify: `src/components/SettingsModal.tsx`
- Modify: `src/components/TextSelectionMenu.tsx`
- Modify: `src/components/TtsPlayer.tsx`
- Modify: `src/components/MarkdownViewer.tsx`
- Modify: `src/components/EpubViewer.tsx`
- Modify: `src/components/DropZone.tsx`

- [x] **Step 1: Refactor `Header.tsx`**
      Update `Header.tsx` to read `useUI()` and `useReader()` internally or support concise optional props, eliminating 10+ forwarded callbacks.

- [x] **Step 2: Refactor `Sidebar.tsx`**
      Update `Sidebar.tsx` and its tab panels to directly consume `useReader()`, `useAnnotations()`, and `useUI()`.

- [x] **Step 3: Refactor `BottomBar.tsx` & `SettingsModal.tsx`**
      Connect `BottomBar` to `useReader()`, `useUI()`, and `useTTS()`. Connect `SettingsModal` directly to `useUI()`.

- [x] **Step 4: Refactor `TextSelectionMenu.tsx` & `TtsPlayer.tsx`**
      Connect `TextSelectionMenu` to `useAnnotations()`, `useTTS()`, and `useUI()`. Connect `TtsPlayer` directly to `useTTS()` and `useUI()`.

- [x] **Step 5: Refactor `MarkdownViewer.tsx` & `EpubViewer.tsx`**
      Ensure viewers receive clean, minimal props and interact with `useUI()`, `useReader()`, and `useAnnotations()`.

- [x] **Step 6: Compile check & Commit**

```bash
npx tsc --noEmit
git add src/components/
git commit -m "refactor(components): decouple UI components with context hooks"
```

---

### Task 7: Refactor App.tsx, Run Production Build & Verify

**Files:**

- Modify: `src/App.tsx`

- [x] **Step 1: Rewrite `src/App.tsx`**
      Turn `App.tsx` into a lightweight, high-level layout shell wrapped by `<AppProviders>`.

- [x] **Step 2: Run Full TypeScript Check & Production Build**

```bash
npm run build
```

Expected: Build succeeds with 0 errors.

- [x] **Step 3: Commit and Verify**

```bash
git add src/App.tsx
git commit -m "refactor(app): slim App.tsx into clean shell powered by AppProviders"
```

---

## 执行结果（归档）

> 2026-08-25 归档自本地 SDD ledger（`.superpowers/sdd/2026-08-22-state-architecture-refactoring/progress.md`）。

- **状态**：7/7 任务完成，`npm run build` 通过。
- **提交**：Task 1 `c0cee0f` → Task 2 `42a6bcf` → Task 3 `5e59435` → Task 4 `01967b1` → Task 5 `ff318b9` → Task 6 `8aa59c3` → Task 7 `8aa59c3`（组件收敛与 App.tsx 壳化同提交完成）。
- **后续演进**（计划外）：`ProgressProvider` 在本计划四 Context 基础上拆分而来（现分域 Context 共五个，见 ADR-0002）；hooks 门面随后续组件重构计划进一步拆细。
