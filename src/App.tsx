import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  BookMetadata,
  TocItem,
  ReaderSettings,
  Highlight,
  Bookmark,
  SearchMatch,
  ThemeMode,
  THEME_CONFIGS,
  TextSelectionData,
} from './types/reader';
import { StorageService, DEFAULT_SETTINGS } from './services/storage';
import { parseMarkdown, MarkdownParseResult } from './services/markdownParser';
import { parseEpub, EpubParseResult, cleanupEpubBlobUrls } from './services/epubParser';
import { ttsService, TtsState } from './services/tts';
import { searchDocument } from './services/search';
import { exportHighlightsToMarkdown } from './utils/exporter';
import { Header } from './components/Header';
import { Sidebar, SidebarTab } from './components/Sidebar';
import { SettingsModal } from './components/SettingsModal';
import { MarkdownViewer } from './components/MarkdownViewer';
import { EpubViewer } from './components/EpubViewer';
import { TextSelectionMenu } from './components/TextSelectionMenu';
import { TtsPlayer } from './components/TtsPlayer';
import { BottomBar } from './components/BottomBar';
import { DropZone } from './components/DropZone';
import { SAMPLE_MARKDOWN } from './assets/sampleMarkdown';
import { createSampleEpubBlob } from './assets/sampleEpub';

export const App: React.FC = () => {
  // 1. Core State
  const [settings, setSettings] = useState<ReaderSettings>(DEFAULT_SETTINGS);
  const [books, setBooks] = useState<BookMetadata[]>([]);
  const [currentBook, setCurrentBook] = useState<BookMetadata | null>(null);

  // Markdown Reader State
  const [mdParseResult, setMdParseResult] = useState<MarkdownParseResult | null>(null);

  // EPUB Reader State
  const [epubParseResult, setEpubParseResult] = useState<EpubParseResult | null>(null);
  const [currentChapterIndex, setCurrentChapterIndex] = useState<number>(0);

  // Outline / TOC State
  const [toc, setToc] = useState<TocItem[]>([]);
  const [activeTocId, setActiveTocId] = useState<string | null>(null);

  // Annotations & Reading Progress
  const [highlights, setHighlights] = useState<Highlight[]>([]);
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [readingProgress, setReadingProgress] = useState<number>(0);

  // Search State
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('toc');
  const [searchQuery, setSearchQuery] = useState<string>('');

  // UI Panels State
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isHelpOpen, setIsHelpOpen] = useState<boolean>(false);

  // Selection Menu State
  const [textSelection, setTextSelection] = useState<TextSelectionData | null>(null);

  // TTS State
  const [ttsState, setTtsState] = useState<TtsState>({
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
  });

  const hiddenFileInputRef = useRef<HTMLInputElement>(null);
  const activeBlobUrlsRef = useRef<string[]>([]);

  // Cleanup Blob URLs on unmount
  useEffect(() => {
    return () => {
      cleanupEpubBlobUrls(activeBlobUrlsRef.current);
    };
  }, []);

  // 2. Load Initial Settings & Books from IndexedDB
  useEffect(() => {
    const initApp = async () => {
      try {
        const savedSettings = await StorageService.getSettings();
        setSettings(savedSettings);
        // Sync TTS engine with persisted settings so actual speed/pitch/voice matches UI
        ttsService.setRate(savedSettings.ttsRate);
        ttsService.setPitch(savedSettings.ttsPitch);
        if (savedSettings.ttsVoice) {
          ttsService.setVoiceByName(savedSettings.ttsVoice);
        }
        const allBooks = await StorageService.getAllBooks();
        setBooks(allBooks);
      } catch (err) {
        console.error('Failed to initialize app from storage:', err);
      }
    };
    initApp();
  }, []);

  // Subscribe to TTS Service
  useEffect(() => {
    const unsubscribe = ttsService.subscribe(state => setTtsState(state));
    return () => unsubscribe();
  }, []);

  // Listen to fullscreen changes from browser
  useEffect(() => {
    const handleFsChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFsChange);
    return () => document.removeEventListener('fullscreenchange', handleFsChange);
  }, []);

  // Apply theme class to root body
  useEffect(() => {
    const themeClasses: Record<ThemeMode, string> = {
      paper: 'theme-paper',
      sepia: 'theme-sepia',
      dark: 'theme-dark',
      forest: 'theme-forest',
      amber: 'theme-amber',
    };

    document.body.className = `antialiased transition-colors duration-150 ${themeClasses[settings.theme]}`;
  }, [settings.theme]);

  // Update Settings
  const handleUpdateSettings = async (newSettings: Partial<ReaderSettings>) => {
    const updated = { ...settings, ...newSettings };
    setSettings(updated);
    if (newSettings.ttsRate !== undefined) {
      ttsService.setRate(newSettings.ttsRate);
    }
    if (newSettings.ttsPitch !== undefined) {
      ttsService.setPitch(newSettings.ttsPitch);
    }
    if (newSettings.ttsVoice !== undefined) {
      ttsService.setVoiceByName(newSettings.ttsVoice);
    }
    await StorageService.saveSettings(updated);
  };

  const handleResetSettings = async () => {
    setSettings(DEFAULT_SETTINGS);
    ttsService.setRate(DEFAULT_SETTINGS.ttsRate);
    ttsService.setPitch(DEFAULT_SETTINGS.ttsPitch);
    await StorageService.saveSettings(DEFAULT_SETTINGS);
  };

  // 3. Load Book Handlers
  const loadMarkdownContent = useCallback((rawText: string, metadata: BookMetadata) => {
    // Release previous EPUB blob URLs if any
    cleanupEpubBlobUrls(activeBlobUrlsRef.current);
    activeBlobUrlsRef.current = [];

    const result = parseMarkdown(rawText);
    setMdParseResult(result);
    setEpubParseResult(null);
    setToc(result.toc);
    setCurrentBook(metadata);
    setReadingProgress(metadata.readingProgress || 0);

    // Load highlights & bookmarks
    StorageService.getHighlights(metadata.id).then(setHighlights);
    StorageService.getBookmarks(metadata.id).then(setBookmarks);
  }, []);

  const loadEpubBlob = useCallback(async (blob: Blob, metadata: BookMetadata) => {
    try {
      // Release previous EPUB blob URLs if any
      cleanupEpubBlobUrls(activeBlobUrlsRef.current);

      const result = await parseEpub(blob);
      activeBlobUrlsRef.current = result.blobUrls || [];

      setEpubParseResult(result);
      setMdParseResult(null);
      setToc(result.toc);
      setCurrentBook(metadata);
      const initialChapter = metadata.currentChapterIndex || 0;
      setCurrentChapterIndex(initialChapter);
      setReadingProgress(metadata.readingProgress || 0);

      StorageService.getHighlights(metadata.id).then(setHighlights);
      StorageService.getBookmarks(metadata.id).then(setBookmarks);
    } catch (err) {
      alert(`EPUB 解析失败: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, []);

  // Open file from Electron IPC (File association, CLI, or Native Dialog)
  const handleElectronFilePayload = useCallback(async (payload: { name: string; path: string; content?: string; dataBase64?: string; isBinary: boolean }) => {
    const ext = payload.name.split('.').pop()?.toLowerCase() || '';
    const isEpub = ext === 'epub' || payload.isBinary;
    const bookId = `book-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const metadata: BookMetadata = {
      id: bookId,
      title: payload.name.replace(/\.[^/.]+$/, ''),
      format: isEpub ? 'epub' : 'markdown',
      fileSize: payload.content ? payload.content.length : (payload.dataBase64 ? Math.round(payload.dataBase64.length * 0.75) : 0),
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };

    if (isEpub && payload.dataBase64) {
      const binaryString = atob(payload.dataBase64);
      const bytes = new Uint8Array(binaryString.length);
      for (let i = 0; i < binaryString.length; i++) {
        bytes[i] = binaryString.charCodeAt(i);
      }
      const blob = new Blob([bytes], { type: 'application/epub+zip' });
      await loadEpubBlob(blob, metadata);
      await StorageService.saveBook({ ...metadata, epubBlob: blob });
    } else if (payload.content !== undefined) {
      loadMarkdownContent(payload.content, metadata);
      await StorageService.saveBook({ ...metadata, rawContent: payload.content });
    }

    const updatedBooks = await StorageService.getAllBooks();
    setBooks(updatedBooks);
  }, [loadEpubBlob, loadMarkdownContent]);

  // Listen to Electron file open events
  useEffect(() => {
    if (window.electronAPI?.onOpenFile) {
      const unsubscribe = window.electronAPI.onOpenFile(payload => {
        handleElectronFilePayload(payload);
      });
      return () => unsubscribe();
    }
  }, [handleElectronFilePayload]);

  // Open file from local system (Web file picker)
  const handleFileLoaded = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    const isEpub = ext === 'epub';
    const isMd = ext === 'md' || ext === 'markdown' || ext === 'txt';

    if (!isEpub && !isMd) {
      alert('仅支持打开 .md, .markdown, .epub, .txt 格式文件');
      return;
    }

    const bookId = `book-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const metadata: BookMetadata = {
      id: bookId,
      title: file.name.replace(/\.[^/.]+$/, ''),
      format: isEpub ? 'epub' : 'markdown',
      fileSize: file.size,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };

    if (isMd) {
      const rawText = await file.text();
      loadMarkdownContent(rawText, metadata);
      await StorageService.saveBook({ ...metadata, rawContent: rawText });
    } else {
      await loadEpubBlob(file, metadata);
      await StorageService.saveBook({ ...metadata, epubBlob: file });
    }

    const updatedBooks = await StorageService.getAllBooks();
    setBooks(updatedBooks);
  };

  // Open file picker handler (prioritizes native dialog in Electron)
  const handleOpenFilePicker = async () => {
    if (window.electronAPI?.openNativeFileDialog) {
      try {
        const payload = await window.electronAPI.openNativeFileDialog();
        if (payload) {
          await handleElectronFilePayload(payload);
          return;
        }
      } catch (err) {
        console.error('Failed to open native file dialog:', err);
      }
    }
    hiddenFileInputRef.current?.click();
  };

  // Open Sample Markdown Demo
  const handleOpenSampleMd = async () => {
    const bookId = 'sample-lumi-markdown-guide';
    const metadata: BookMetadata = {
      id: bookId,
      title: 'LumiRead 阅读指南与功能演示',
      author: 'LumiRead Team',
      format: 'markdown',
      fileSize: SAMPLE_MARKDOWN.length,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
    };

    loadMarkdownContent(SAMPLE_MARKDOWN, metadata);
    await StorageService.saveBook({ ...metadata, rawContent: SAMPLE_MARKDOWN });
    const updatedBooks = await StorageService.getAllBooks();
    setBooks(updatedBooks);
  };

  // Open Sample EPUB Demo
  const handleOpenSampleEpub = async () => {
    const bookId = 'sample-suntzu-art-of-war';
    const epubBlob = await createSampleEpubBlob();
    const metadata: BookMetadata = {
      id: bookId,
      title: '《孙子兵法精读》经典珍藏版',
      author: '孙武',
      format: 'epub',
      fileSize: epubBlob.size,
      addedAt: Date.now(),
      lastReadAt: Date.now(),
      readingProgress: 0,
      totalChapters: 5,
      currentChapterIndex: 0,
    };

    await loadEpubBlob(epubBlob, metadata);
    await StorageService.saveBook({ ...metadata, epubBlob });
    const updatedBooks = await StorageService.getAllBooks();
    setBooks(updatedBooks);
  };

  // Select a book from Library
  const handleSelectBook = async (bookId: string) => {
    const fullBook = await StorageService.getBook(bookId);
    if (!fullBook) return;

    if (fullBook.format === 'markdown' && fullBook.rawContent) {
      loadMarkdownContent(fullBook.rawContent, fullBook);
    } else if (fullBook.format === 'epub' && fullBook.epubBlob) {
      await loadEpubBlob(fullBook.epubBlob, fullBook);
    }
  };

  // Delete book from Library
  const handleDeleteBook = async (bookId: string) => {
    await StorageService.deleteBook(bookId);
    if (currentBook?.id === bookId) {
      cleanupEpubBlobUrls(activeBlobUrlsRef.current);
      activeBlobUrlsRef.current = [];
      setCurrentBook(null);
      setMdParseResult(null);
      setEpubParseResult(null);
      setToc([]);
      // Reset all residual reader state for the deleted book
      setHighlights([]);
      setBookmarks([]);
      setReadingProgress(0);
      setCurrentChapterIndex(0);
      setTextSelection(null);
      setSearchQuery('');
      setSidebarTab('toc');
      setActiveTocId('');
      ttsService.stop();
    }
    const updatedBooks = await StorageService.getAllBooks();
    setBooks(updatedBooks);
  };

  // 4. Navigation & Jump Handlers
  const handleSelectTocItem = (item: TocItem) => {
    setActiveTocId(item.id);

    // Markdown jump
    if (currentBook?.format === 'markdown' && item.targetId) {
      const el = document.getElementById(item.targetId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    // EPUB jump
    if (currentBook?.format === 'epub' && epubParseResult && item.href) {
      const [path, hash] = item.href.split('#');
      const chapterIdx = epubParseResult.chapters.findIndex(
        c => c.href.endsWith(path) || c.href.includes(path) || path.endsWith(c.id)
      );

      if (chapterIdx !== -1) {
        setCurrentChapterIndex(chapterIdx);
        if (hash) {
          setTimeout(() => {
            const anchorEl = document.getElementById(hash);
            if (anchorEl) anchorEl.scrollIntoView({ behavior: 'smooth' });
          }, 150);
        }
      }
    }
  };

  const progressDebounceTimerRef = useRef<any>(null);

  // Handle Reading Progress update with instant UI state and 400ms IndexedDB storage debounce
  const handleScrollProgress = useCallback(
    (progress: number) => {
      setReadingProgress(progress);
      if (!currentBook) return;

      if (progressDebounceTimerRef.current) {
        clearTimeout(progressDebounceTimerRef.current);
      }

      progressDebounceTimerRef.current = setTimeout(() => {
        StorageService.updateProgress(currentBook.id, progress, String(progress), currentChapterIndex);
      }, 400);
    },
    [currentBook, currentChapterIndex]
  );

  // 5. Annotations & Highlights
  const handleAddHighlight = async (color: Highlight['color'], note?: string) => {
    if (!textSelection || !currentBook) return;

    const newHighlight: Highlight = {
      id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      bookId: currentBook.id,
      text: textSelection.text,
      color,
      note,
      targetId: textSelection.targetId,
      chapterHref: textSelection.chapterHref,
      createdAt: Date.now(),
    };

    await StorageService.saveHighlight(newHighlight);
    const updated = await StorageService.getHighlights(currentBook.id);
    setHighlights(updated);
  };

  const handleDeleteHighlight = async (id: string) => {
    if (!currentBook) return;
    await StorageService.deleteHighlight(id);
    const updated = await StorageService.getHighlights(currentBook.id);
    setHighlights(updated);
  };

  const handleSelectHighlight = (hl: Highlight) => {
    if (hl.targetId) {
      const el = document.getElementById(hl.targetId);
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    } else if (hl.chapterHref && epubParseResult) {
      const idx = epubParseResult.chapters.findIndex(c => c.href === hl.chapterHref);
      if (idx !== -1) setCurrentChapterIndex(idx);
    }
  };

  // 6. Bookmarks
  const handleAddBookmark = async () => {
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
  };

  const handleDeleteBookmark = async (id: string) => {
    if (!currentBook) return;
    await StorageService.deleteBookmark(id);
    const updated = await StorageService.getBookmarks(currentBook.id);
    setBookmarks(updated);
  };

  const handleSelectBookmark = (bm: Bookmark) => {
    const percent = parseFloat(bm.location);
    if (isNaN(percent)) return;

    setReadingProgress(percent);

    if (currentBook?.format === 'epub' && epubParseResult) {
      // For EPUB: jump to the bookmarked chapter first, then scroll within it
      const targetChapter = bm.chapterTitle
        ? epubParseResult.chapters.findIndex(c => c.title === bm.chapterTitle)
        : -1;
      if (targetChapter !== -1 && targetChapter !== currentChapterIndex) {
        setCurrentChapterIndex(targetChapter);
      }
      // Scroll to position after chapter renders
      setTimeout(() => {
        const container = document.getElementById('reader-scroll-container');
        if (container) {
          const { scrollHeight, clientHeight } = container;
          container.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
        }
      }, 200);
    } else {
      // For Markdown: directly scroll by percentage
      setTimeout(() => {
        const container = document.getElementById('reader-scroll-container');
        if (container) {
          const { scrollHeight, clientHeight } = container;
          container.scrollTop = ((scrollHeight - clientHeight) * percent) / 100;
        }
      }, 50);
    }
  };

  // 7. Full-text Search in Book
  const handleSearch = (query: string): SearchMatch[] => {
    if (!currentBook) return [];
    return searchDocument(
      currentBook,
      mdParseResult?.plainText,
      epubParseResult?.chapters,
      query
    );
  };

  const handleSelectSearchResult = (match: SearchMatch) => {
    if (match.chapterIndex !== undefined && epubParseResult) {
      setCurrentChapterIndex(match.chapterIndex);
    }
    // Scroll to specific search highlight in view using data-search-index
    setTimeout(() => {
      const targetMark =
        document.querySelector(`mark.search-highlight[data-search-index="${match.matchIndex}"]`) ||
        document.querySelector('mark.search-highlight');
      if (targetMark) {
        targetMark.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 150);
  };

  // 8. TTS Reading Control
  const handleToggleTts = () => {
    if (ttsState.isPlaying) {
      ttsService.stop();
    } else {
      let textToRead = '';
      if (currentBook?.format === 'markdown' && mdParseResult) {
        textToRead = mdParseResult.plainText;
      } else if (currentBook?.format === 'epub' && epubParseResult) {
        const ch = epubParseResult.chapters[currentChapterIndex];
        if (ch) {
          const div = document.createElement('div');
          div.innerHTML = ch.htmlContent;
          textToRead = div.textContent || '';
        }
      }
      if (textToRead) {
        ttsService.startReading(textToRead);
      }
    }
  };

  const handleSpeakSelectedText = (text: string) => {
    ttsService.startReading(text);
  };

  // 9. Fullscreen & Keyboard Shortcuts
  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  };

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      // 0. F11 -> toggle fullscreen (allow even when focused on inputs)
      if (e.key === 'F11') {
        e.preventDefault();
        toggleFullscreen();
        return;
      }

      // Ignore when focused in form inputs/textareas
      if (['input', 'textarea'].includes((e.target as HTMLElement)?.tagName?.toLowerCase())) {
        return;
      }

      // If modal is open, only allow Escape to close, block reader shortcuts to prevent modal key-passthrough
      if (isSettingsOpen || isHelpOpen) {
        if (e.key === 'Escape') {
          setIsSettingsOpen(false);
          setIsHelpOpen(false);
        }
        return;
      }

      // 1. M / m -> toggle sidebar
      if (e.key === 'm' || e.key === 'M') {
        setIsSidebarOpen(prev => !prev);
      }
      // 2. T / t -> cycle theme
      else if (e.key === 't' || e.key === 'T') {
        const idx = THEME_CONFIGS.findIndex(t => t.id === settings.theme);
        const nextIdx = (idx + 1) % THEME_CONFIGS.length;
        handleUpdateSettings({ theme: THEME_CONFIGS[nextIdx].id });
      }
      // 3. Ctrl+F / Cmd+F -> quick open search tab
      else if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F')) {
        e.preventDefault();
        setIsSidebarOpen(true);
        setSidebarTab('search');
      }
      // 4. J / ArrowDown -> scroll down or next chapter
      else if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
        const container = document.getElementById('reader-scroll-container');
        if (container) {
          container.scrollBy({ top: 300, behavior: 'smooth' });
        }
      }
      // 5. K / ArrowUp -> scroll up or prev chapter
      else if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
        const container = document.getElementById('reader-scroll-container');
        if (container) {
          container.scrollBy({ top: -300, behavior: 'smooth' });
        }
      }
      // 6. Escape -> close modals & menu
      else if (e.key === 'Escape') {
        setIsSettingsOpen(false);
        setIsHelpOpen(false);
        setTextSelection(null);
        if (document.fullscreenElement) {
          document.exitFullscreen().catch(() => {});
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [settings.theme, isSettingsOpen, isHelpOpen]);

  const handleScrollToTop = () => {
    const container = document.getElementById('reader-scroll-container');
    if (container) {
      container.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden select-text font-sans">
      {/* Hidden File Input */}
      <input
        ref={hiddenFileInputRef}
        type="file"
        accept=".md,.markdown,.epub,.txt"
        onChange={e => {
          if (e.target.files?.[0]) {
            handleFileLoaded(e.target.files[0]);
          }
          e.target.value = '';
        }}
        className="hidden"
      />

      {/* Top Header */}
      <Header
        currentBook={currentBook}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        isSidebarOpen={isSidebarOpen}
        onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
        onOpenSettingsModal={() => setIsSettingsOpen(true)}
        onOpenFilePicker={handleOpenFilePicker}
        isFullscreen={isFullscreen}
        onToggleFullscreen={toggleFullscreen}
        onAddBookmark={handleAddBookmark}
        onToggleTts={handleToggleTts}
        isTtsActive={ttsState.isPlaying || ttsState.isPaused}
        onOpenHelp={() => setIsHelpOpen(true)}
      />

      {/* Main Workspace Area */}
      <div className="flex-1 flex overflow-hidden relative">
        {/* Sidebar */}
        <Sidebar
          isOpen={isSidebarOpen}
          onClose={() => setIsSidebarOpen(false)}
          activeTab={sidebarTab}
          onTabChange={setSidebarTab}
          toc={toc}
          activeTocId={activeTocId}
          onSelectTocItem={handleSelectTocItem}
          books={books}
          currentBook={currentBook}
          onSelectBook={handleSelectBook}
          onDeleteBook={handleDeleteBook}
          highlights={highlights}
          onSelectHighlight={handleSelectHighlight}
          onDeleteHighlight={handleDeleteHighlight}
          onExportHighlights={() => currentBook && exportHighlightsToMarkdown(currentBook, highlights)}
          bookmarks={bookmarks}
          onSelectBookmark={handleSelectBookmark}
          onDeleteBookmark={handleDeleteBookmark}
          onSearch={handleSearch}
          onSelectSearchResult={handleSelectSearchResult}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
        />

        {/* Reader Display Container */}
        <main className="flex-1 flex flex-col h-full overflow-hidden bg-inherit relative">
          {currentBook ? (
            <>
              {currentBook.format === 'markdown' && mdParseResult && (
                <MarkdownViewer
                  key={currentBook.id}
                  htmlContent={mdParseResult.html}
                  settings={settings}
                  onActiveHeadingChange={setActiveTocId}
                  onScrollProgress={handleScrollProgress}
                  onTextSelected={setTextSelection}
                  highlights={highlights}
                  activeSearchQuery={searchQuery}
                  initialScrollPosition={currentBook.currentLocation}
                />
              )}

              {currentBook.format === 'epub' && epubParseResult && (
                <EpubViewer
                  key={currentBook.id}
                  chapters={epubParseResult.chapters}
                  currentChapterIndex={currentChapterIndex}
                  onChapterChange={setCurrentChapterIndex}
                  settings={settings}
                  onScrollProgress={handleScrollProgress}
                  onActiveTocChange={setActiveTocId}
                  onTextSelected={setTextSelection}
                  highlights={highlights}
                  activeSearchQuery={searchQuery}
                  initialLocation={currentBook.currentLocation}
                />
              )}
            </>
          ) : (
            <DropZone
              onFileLoaded={handleFileLoaded}
              onOpenSampleMd={handleOpenSampleMd}
              onOpenSampleEpub={handleOpenSampleEpub}
              recentBooks={books}
              onSelectBook={handleSelectBook}
            />
          )}

          {/* Floating Text Selection Highlight Menu */}
          <TextSelectionMenu
            selection={textSelection}
            onClose={() => setTextSelection(null)}
            onAddHighlight={handleAddHighlight}
            onSpeakText={handleSpeakSelectedText}
          />

          {/* Floating TTS Audio Player */}
          <TtsPlayer
            ttsState={ttsState}
            onTogglePlayPause={() => ttsService.togglePlayPause()}
            onPrev={() => ttsService.prevSentence()}
            onNext={() => ttsService.nextSentence()}
            onStop={() => ttsService.stop()}
            rate={settings.ttsRate}
            onChangeRate={r => handleUpdateSettings({ ttsRate: r })}
          />
        </main>
      </div>

      {/* Bottom Telemetry Bar */}
      <BottomBar
        currentBook={currentBook}
        progress={readingProgress}
        wordCount={mdParseResult?.wordCount}
        readingTimeMinutes={mdParseResult?.readingTimeMinutes}
        onScrollToTop={handleScrollToTop}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onResetSettings={handleResetSettings}
      />

      {/* Clean Shortcuts Modal */}
      {isHelpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs select-none">
          <div className="w-full max-w-sm bg-inherit border-2 border-current shadow-2xl p-5 space-y-4 font-sans text-current">
            <div className="flex items-center justify-between border-b border-current/20 pb-3">
              <h3 className="font-bold text-xs">快捷键指南</h3>
              <button
                onClick={() => setIsHelpOpen(false)}
                className="p-1 hover:bg-current hover:text-theme-paper-bg"
              >
                ✕
              </button>
            </div>
            <div className="space-y-2 text-xs opacity-90">
              <div className="flex justify-between py-1 border-b border-current/10">
                <span className="font-mono font-bold">M</span>
                <span>展开 / 收起侧边栏</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/10">
                <span className="font-mono font-bold">T</span>
                <span>切换阅读主题</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/10">
                <span className="font-mono font-bold">Ctrl / ⌘ + F</span>
                <span>全文搜索</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/10">
                <span className="font-mono font-bold">J / ↓</span>
                <span>向下滚动</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/10">
                <span className="font-mono font-bold">K / ↑</span>
                <span>向上滚动</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/10">
                <span className="font-mono font-bold">划词选择</span>
                <span>荧光笔高亮与批注</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/10">
                <span className="font-mono font-bold">F11</span>
                <span>全屏阅读</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="font-mono font-bold">Esc</span>
                <span>关闭弹窗 / 退出全屏</span>
              </div>
            </div>
            <button
              onClick={() => setIsHelpOpen(false)}
              className="w-full py-1.5 bg-current text-theme-paper-bg font-bold text-xs cursor-pointer"
            >
              关闭
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
