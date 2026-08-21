import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  BookMetadata,
  TocItem,
  ReaderSettings,
  Highlight,
  Bookmark,
  SearchMatch,
  ThemeMode,
} from './types/reader';
import { StorageService, DEFAULT_SETTINGS } from './services/storage';
import { parseMarkdown, MarkdownParseResult } from './services/markdownParser';
import { parseEpub, EpubParseResult } from './services/epubParser';
import { ttsService, TtsState } from './services/tts';
import { Header } from './components/Header';
import { Sidebar } from './components/Sidebar';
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

  // UI Panels State
  const [isSidebarOpen, setIsSidebarOpen] = useState<boolean>(true);
  const [isSettingsOpen, setIsSettingsOpen] = useState<boolean>(false);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [isHelpOpen, setIsHelpOpen] = useState<boolean>(false);

  // Selection Menu State
  const [textSelection, setTextSelection] = useState<{
    text: string;
    rect: DOMRect;
    targetId?: string;
    chapterHref?: string;
  } | null>(null);

  // TTS State
  const [ttsState, setTtsState] = useState<TtsState>({
    isPlaying: false,
    isPaused: false,
    currentText: '',
    progress: 0,
    currentSentence: '',
  });

  const hiddenFileInputRef = useRef<HTMLInputElement>(null);

  // 2. Load Initial Settings & Books from IndexedDB
  useEffect(() => {
    const initApp = async () => {
      try {
        const savedSettings = await StorageService.getSettings();
        setSettings(savedSettings);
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

  // Apply theme class to root body
  useEffect(() => {
    const themeClasses: Record<ThemeMode, string> = {
      paper: 'theme-paper',
      sepia: 'theme-sepia',
      dark: 'theme-dark',
      forest: 'theme-forest',
      amber: 'theme-amber',
    };

    document.body.className = `antialiased transition-colors duration-200 ${themeClasses[settings.theme]}`;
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
    await StorageService.saveSettings(updated);
  };

  const handleResetSettings = async () => {
    setSettings(DEFAULT_SETTINGS);
    await StorageService.saveSettings(DEFAULT_SETTINGS);
  };

  // 3. Load Book Handlers
  const loadMarkdownContent = useCallback((rawText: string, metadata: BookMetadata) => {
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
      const result = await parseEpub(blob);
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

  // Open file from local system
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
      setCurrentBook(null);
      setMdParseResult(null);
      setEpubParseResult(null);
      setToc([]);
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

  // Handle Reading Progress update
  const handleScrollProgress = useCallback(
    (progress: number) => {
      setReadingProgress(progress);
      if (currentBook) {
        StorageService.updateProgress(currentBook.id, progress, undefined, currentChapterIndex);
      }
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

  // Export highlights to Markdown
  const handleExportHighlights = () => {
    if (!currentBook || highlights.length === 0) return;

    let mdText = `# 《${currentBook.title}》 读书笔记与划词摘录\n\n`;
    mdText += `- **作者**：${currentBook.author || '未知'}\n`;
    mdText += `- **格式**：${currentBook.format.toUpperCase()}\n`;
    mdText += `- **导出时间**：${new Date().toLocaleString()}\n`;
    mdText += `- **高亮总数**：${highlights.length} 条\n\n---\n\n`;

    highlights.forEach((h, idx) => {
      mdText += `### 摘录 ${idx + 1} [${h.color.toUpperCase()}]\n\n`;
      mdText += `> ${h.text}\n\n`;
      if (h.note) {
        mdText += `✍️ **批注**：${h.note}\n\n`;
      }
      mdText += `*标记时间：${new Date(h.createdAt).toLocaleString()}*\n\n---\n\n`;
    });

    const blob = new Blob([mdText], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${currentBook.title}_读书笔记.md`;
    a.click();
    URL.revokeObjectURL(url);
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
    if (!isNaN(percent)) {
      setReadingProgress(percent);
    }
  };

  // 7. Full-text Search in Book
  const handleSearch = (query: string): SearchMatch[] => {
    if (!query.trim()) return [];
    const results: SearchMatch[] = [];
    const lower = query.toLowerCase();

    if (currentBook?.format === 'markdown' && mdParseResult) {
      const text = mdParseResult.plainText;
      let pos = 0;
      while ((pos = text.toLowerCase().indexOf(lower, pos)) !== -1) {
        const start = Math.max(0, pos - 40);
        const end = Math.min(text.length, pos + query.length + 40);
        const snippet = (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
        results.push({ snippet, matchIndex: pos, rawText: query });
        pos += query.length;
        if (results.length >= 50) break;
      }
    } else if (currentBook?.format === 'epub' && epubParseResult) {
      epubParseResult.chapters.forEach((ch, chIdx) => {
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = ch.htmlContent;
        const text = tempDiv.textContent || '';
        let pos = 0;
        while ((pos = text.toLowerCase().indexOf(lower, pos)) !== -1) {
          const start = Math.max(0, pos - 40);
          const end = Math.min(text.length, pos + query.length + 40);
          const snippet = (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
          results.push({
            chapterIndex: chIdx,
            chapterTitle: ch.title,
            snippet,
            matchIndex: pos,
            rawText: query,
          });
          pos += query.length;
          if (results.length >= 50) break;
        }
      });
    }

    return results;
  };

  const handleSelectSearchResult = (match: SearchMatch) => {
    if (match.chapterIndex !== undefined && epubParseResult) {
      setCurrentChapterIndex(match.chapterIndex);
    }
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
      // Avoid triggering when user is in input/textarea
      if (['input', 'textarea'].includes((e.target as HTMLElement)?.tagName?.toLowerCase())) {
        return;
      }

      if (e.key === 'm' || e.key === 'M') {
        setIsSidebarOpen(prev => !prev);
      } else if (e.key === 't' || e.key === 'T') {
        const themeList: ThemeMode[] = ['paper', 'sepia', 'dark', 'forest', 'amber'];
        const nextIdx = (themeList.indexOf(settings.theme) + 1) % themeList.length;
        handleUpdateSettings({ theme: themeList[nextIdx] });
      } else if (e.key === 'Escape') {
        setIsSettingsOpen(false);
        setIsHelpOpen(false);
        setTextSelection(null);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [settings.theme]);

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden select-text">
      {/* Hidden File Input */}
      <input
        ref={hiddenFileInputRef}
        type="file"
        accept=".md,.markdown,.epub,.txt"
        onChange={e => e.target.files?.[0] && handleFileLoaded(e.target.files[0])}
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
        onOpenFilePicker={() => hiddenFileInputRef.current?.click()}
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
          onExportHighlights={handleExportHighlights}
          bookmarks={bookmarks}
          onSelectBookmark={handleSelectBookmark}
          onDeleteBookmark={handleDeleteBookmark}
          onSearch={handleSearch}
          onSelectSearchResult={handleSelectSearchResult}
          onOpenSampleMd={handleOpenSampleMd}
          onOpenSampleEpub={handleOpenSampleEpub}
        />

        {/* Reader Display Container */}
        <main className="flex-1 flex flex-col h-full overflow-hidden bg-inherit relative">
          {currentBook ? (
            <>
              {currentBook.format === 'markdown' && mdParseResult && (
                <MarkdownViewer
                  htmlContent={mdParseResult.html}
                  settings={settings}
                  onActiveHeadingChange={setActiveTocId}
                  onScrollProgress={handleScrollProgress}
                  onTextSelected={setTextSelection}
                  highlights={highlights}
                  initialScrollPosition={currentBook.currentLocation}
                />
              )}

              {currentBook.format === 'epub' && epubParseResult && (
                <EpubViewer
                  chapters={epubParseResult.chapters}
                  currentChapterIndex={currentChapterIndex}
                  onChapterChange={setCurrentChapterIndex}
                  settings={settings}
                  onScrollProgress={handleScrollProgress}
                  onActiveTocChange={setActiveTocId}
                  onTextSelected={setTextSelection}
                  highlights={highlights}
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

      {/* Bottom Progress Bar */}
      <BottomBar
        currentBook={currentBook}
        progress={readingProgress}
        wordCount={mdParseResult?.wordCount}
        readingTimeMinutes={mdParseResult?.readingTimeMinutes}
        onScrollToTop={() => {
          const scroller = document.querySelector('main > div');
          if (scroller) scroller.scrollTo({ top: 0, behavior: 'smooth' });
        }}
      />

      {/* Settings Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        onUpdateSettings={handleUpdateSettings}
        onResetSettings={handleResetSettings}
      />

      {/* Help Modal */}
      {isHelpOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-xs select-none">
          <div className="w-full max-w-md bg-inherit border border-current/15 rounded-2xl shadow-2xl p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-current/10 pb-3">
              <h3 className="font-bold text-sm">快捷键与功能说明</h3>
              <button
                onClick={() => setIsHelpOpen(false)}
                className="p-1 rounded hover:bg-current/10"
              >
                ✕
              </button>
            </div>
            <div className="space-y-2 text-xs opacity-85">
              <div className="flex justify-between py-1 border-b border-current/5">
                <span className="font-mono font-semibold">M</span>
                <span>展开 / 收起左侧大纲</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/5">
                <span className="font-mono font-semibold">T</span>
                <span>循环切换阅读主题</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/5">
                <span className="font-mono font-semibold">划词选中文本</span>
                <span>呼出荧光笔高亮与笔记批注菜单</span>
              </div>
              <div className="flex justify-between py-1 border-b border-current/5">
                <span className="font-mono font-semibold">F11</span>
                <span>全屏沉浸阅读</span>
              </div>
              <div className="flex justify-between py-1">
                <span className="font-mono font-semibold">Esc</span>
                <span>关闭弹窗面板与全屏</span>
              </div>
            </div>
            <button
              onClick={() => setIsHelpOpen(false)}
              className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-xs font-semibold"
            >
              我知道了
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
