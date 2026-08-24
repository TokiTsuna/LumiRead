import React, { createContext, useState, useEffect, useCallback, useMemo, useRef, ReactNode } from 'react';
import { BookMetadata, TocItem } from '../types/reader';
import { ElectronFilePayload } from '../types/electron';
import { StorageService } from '../services/storage';
import { parseMarkdown, MarkdownParseResult } from '../services/markdownParser';
import { parseEpub, EpubParseResult, cleanupEpubBlobUrls, matchEpubHref } from '../services/epubParser';
import { clearChapterSearchCache } from '../services/search';
import { SAMPLE_MARKDOWN } from '../assets/sampleMarkdown';
import { createSampleEpubBlob } from '../assets/sampleEpub';
import { decodeTextBuffer } from '../utils/encodingUtils';
import { computeTextFingerprintForFile, computeBufferFingerprint } from '../utils/fileFingerprint';
import { shouldDeferTocActiveForFormat } from '../utils/readerNavigation';

export interface ReaderContextType {
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  mdParseResult: MarkdownParseResult | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  toc: TocItem[];
  activeTocId: string | null;
  isLoading: boolean;
  hiddenFileInputRef: React.RefObject<HTMLInputElement | null>;
  loadMarkdownContent: (rawText: string, metadata: BookMetadata, explicitSeq?: number, opts?: { keepPendingAnchor?: boolean }) => boolean;
  loadEpubBlob: (blob: Blob, metadata: BookMetadata, explicitSeq?: number, opts?: { keepPendingAnchor?: boolean }) => Promise<BookMetadata | null>;
  openFilePayload: (payload: ElectronFilePayload) => Promise<void>;
  handleFileLoaded: (file: File) => Promise<void>;
  handleOpenFilePicker: () => Promise<void>;
  handleOpenSampleMd: () => Promise<void>;
  handleOpenSampleEpub: () => Promise<void>;
  handleSelectBook: (bookId: string, opts?: { keepPendingAnchor?: boolean }) => Promise<void>;
  handleDeleteBook: (bookId: string) => Promise<void>;
  setCurrentChapterIndex: (index: number | ((prev: number) => number)) => void;
  setActiveTocId: (id: string | null) => void;
  persistProgress: (progress: number, currentLocation?: string, chapterIndex?: number) => void;
  scrollToSection: (id: string) => void;
  selectTocItem: (item: TocItem) => void;
  pendingAnchor: string | null;
  setPendingAnchor: (anchor: string | null) => void;
  openSequence: number;
}

export const MAX_WEB_EPUB_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_WEB_TEXT_SIZE_BYTES = 50 * 1024 * 1024;  // 50 MB

export const ReaderContext = createContext<ReaderContextType | undefined>(undefined);

export const ReaderProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [books, setBooks] = useState<BookMetadata[]>([]);
  const [currentBook, setCurrentBook] = useState<BookMetadata | null>(null);
  const [mdParseResult, setMdParseResult] = useState<MarkdownParseResult | null>(null);
  const [epubParseResult, setEpubParseResult] = useState<EpubParseResult | null>(null);
  const [currentChapterIndex, setCurrentChapterIndex] = useState<number>(0);
  const [toc, setToc] = useState<TocItem[]>([]);
  const [activeTocId, setActiveTocId] = useState<string | null>(null);
  const [pendingAnchor, setPendingAnchor] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [openSequence, setOpenSequence] = useState<number>(0);

  const hiddenFileInputRef = useRef<HTMLInputElement>(null);
  const activeBlobUrlsRef = useRef<string[]>([]);
  const loadSeqRef = useRef<number>(0);
  const lastActualSaveAtRef = useRef<number>(0);
  const currentBookRef = useRef<BookMetadata | null>(null);
  const deletedBookIdsRef = useRef<Set<string>>(new Set());

  // Pending progress throttle state
  const pendingProgressRef = useRef<{
    bookId: string;
    progress: number;
    currentLocation?: string;
    chapterIndex?: number;
  } | null>(null);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const saveChainRef = useRef<Promise<void>>(Promise.resolve());

  const writePendingProgress = useCallback(async () => {
    const pending = pendingProgressRef.current;
    if (!pending) return;
    pendingProgressRef.current = null;

    try {
      await StorageService.updateProgress(
        pending.bookId,
        pending.progress,
        pending.currentLocation,
        pending.chapterIndex
      );
      lastActualSaveAtRef.current = Date.now();
      setCurrentBook((prev) =>
        prev && prev.id === pending.bookId
          ? {
              ...prev,
              readingProgress: pending.progress,
              lastReadAt: Date.now(),
              ...(pending.currentLocation !== undefined ? { currentLocation: pending.currentLocation } : {}),
              ...(pending.chapterIndex !== undefined ? { currentChapterIndex: pending.chapterIndex } : {}),
            }
          : prev
      );
      setBooks((prev) =>
        prev.map((b) =>
          b.id === pending.bookId
            ? {
                ...b,
                readingProgress: pending.progress,
                lastReadAt: Date.now(),
                ...(pending.currentLocation !== undefined ? { currentLocation: pending.currentLocation } : {}),
                ...(pending.chapterIndex !== undefined ? { currentChapterIndex: pending.chapterIndex } : {}),
              }
            : b
        )
      );
    } catch (err) {
      console.error('Failed to persist reading progress:', err);
    }
  }, []);

  const flushPendingProgress = useCallback((): Promise<void> => {
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    saveChainRef.current = saveChainRef.current.catch(() => {}).then(writePendingProgress);
    return saveChainRef.current;
  }, [writePendingProgress]);

  // Whole-book saves share the same serialized chain as progress writes, so a
  // full BookData write can never overtake or be overtaken by a newer progress
  // update for the same book.
  const enqueueBookSave = useCallback((save: () => Promise<void>): Promise<void> => {
    const run = saveChainRef.current.catch(() => {}).then(save);
    saveChainRef.current = run.catch(() => {});
    return run;
  }, []);

  useEffect(() => {
    currentBookRef.current = currentBook;
  }, [currentBook]);

  // Cleanup Blob URLs and pending timers on unmount & flush on pagehide/beforeunload/visibilitychange
  useEffect(() => {
    const handleUnload = () => {
      flushPendingProgress();
    };
    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        flushPendingProgress();
      }
    };
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushPendingProgress();
      cleanupEpubBlobUrls(activeBlobUrlsRef.current);
    };
  }, [flushPendingProgress]);

  // Initialize books from IndexedDB
  useEffect(() => {
    const initBooks = async () => {
      try {
        const allBooks = await StorageService.getAllBooks();
        setBooks(allBooks);
      } catch (err) {
        console.error('Failed to load initial books:', err);
      }
    };
    initBooks();
  }, []);

  const persistProgress = useCallback(
    (progress: number, currentLocation?: string, chapterIndex?: number) => {
      if (!currentBook) return;
      const bookId = currentBook.id;
      const numericProgress = Number(progress);
      const roundedProgress = Number.isFinite(numericProgress)
        ? Math.max(0, Math.min(100, Math.round(numericProgress)))
        : 0;
      const now = Date.now();

      pendingProgressRef.current = {
        bookId,
        progress: roundedProgress,
        currentLocation,
        chapterIndex,
      };

      const scheduleSave = () => {
        if (persistTimerRef.current) {
          clearTimeout(persistTimerRef.current);
          persistTimerRef.current = null;
        }
        saveChainRef.current = saveChainRef.current.catch(() => {}).then(writePendingProgress);
      };

      // Throttling: if continuous scrolling lasts >= 1500ms, force flush.
      // All writes are serialized through saveChainRef so a newer progress value
      // can never be overwritten by an older in-flight write.
      if (now - lastActualSaveAtRef.current >= 1500) {
        scheduleSave();
      } else {
        if (persistTimerRef.current) {
          clearTimeout(persistTimerRef.current);
        }
        persistTimerRef.current = setTimeout(scheduleSave, 200);
      }
    },
    [currentBook, writePendingProgress]
  );

  const loadMarkdownContent = useCallback((rawText: string, metadata: BookMetadata, explicitSeq?: number, opts?: { keepPendingAnchor?: boolean }): boolean => {
    const seq = explicitSeq ?? ++loadSeqRef.current;
    if (!opts?.keepPendingAnchor) {
      setPendingAnchor(null);
    }
    setIsLoading(true);
    try {
      // Parse first so a failure does not destroy the currently displayed
      // book's active assets (e.g. EPUB blob URLs).
      const result = parseMarkdown(rawText);
      if (seq !== loadSeqRef.current) return false;

      cleanupEpubBlobUrls(activeBlobUrlsRef.current);
      activeBlobUrlsRef.current = [];

      clearChapterSearchCache();
      setMdParseResult(result);
      setEpubParseResult(null);
      setToc(result.toc);
      setActiveTocId(null);
      setCurrentChapterIndex(0);
      setCurrentBook(metadata);
      setOpenSequence(seq);
      return true;
    } catch (err) {
      console.error('Markdown parse failed:', err);
      if (seq === loadSeqRef.current) {
        alert('Markdown 解析失败，请检查文件内容');
      }
      return false;
    } finally {
      if (seq === loadSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  const loadEpubBlob = useCallback(async (blob: Blob, metadata: BookMetadata, explicitSeq?: number, opts?: { keepPendingAnchor?: boolean }): Promise<BookMetadata | null> => {
    const seq = explicitSeq ?? ++loadSeqRef.current;
    if (!opts?.keepPendingAnchor) {
      setPendingAnchor(null);
    }
    setIsLoading(true);
    try {
      // 1. Parse first so failure doesn't destroy existing active reader assets
      const result = await parseEpub(blob);

      // Check if a newer load request arrived during async parsing
      if (seq !== loadSeqRef.current) {
        cleanupEpubBlobUrls(result.blobUrls || []);
        return null;
      }

      // 2. Clean up previous EPUB Blob URLs only if this request is still current
      cleanupEpubBlobUrls(activeBlobUrlsRef.current);
      activeBlobUrlsRef.current = result.blobUrls || [];

      const rawChapter = metadata.currentChapterIndex ?? 0;
      const initialChapter = Math.max(0, Math.min(rawChapter, Math.max(0, result.chapters.length - 1)));

      // 3. Merge metadata: preserve passed id/readingProgress/currentLocation, absorb parser metadata
      const mergedMetadata: BookMetadata = {
        ...metadata,
        ...result.metadata,
        id: metadata.id,
        title: metadata.title || result.metadata.title,
        readingProgress: metadata.readingProgress || 0,
        currentChapterIndex: initialChapter,
        currentLocation: metadata.currentLocation,
        totalChapters: result.chapters.length,
      };

      if (seq !== loadSeqRef.current) return null;

      clearChapterSearchCache();
      setEpubParseResult(result);
      setMdParseResult(null);
      setToc(result.toc);
      setActiveTocId(null);
      setCurrentBook(mergedMetadata);
      setOpenSequence(seq);

      setCurrentChapterIndex(initialChapter);

      return mergedMetadata;
    } catch (err) {
      if (seq === loadSeqRef.current) {
        alert(`EPUB 解析失败: ${err instanceof Error ? err.message : String(err)}`);
      }
      return null;
    } finally {
      if (seq === loadSeqRef.current) {
        setIsLoading(false);
      }
    }
  }, []);

  const openFilePayload = useCallback(
    async (payload: ElectronFilePayload) => {
      await flushPendingProgress();
      const ext = payload.name.split('.').pop()?.toLowerCase() || '';
      const isEpub = ext === 'epub' || (payload.isBinary && ext === '');
      const isMd = ext === 'md' || ext === 'markdown' || ext === 'txt';

      if (!isEpub && !isMd) {
        alert('仅支持打开 .md, .markdown, .epub, .txt 格式文件');
        return;
      }

      const seq = ++loadSeqRef.current;
      setPendingAnchor(null);

      // Stable content fingerprint → stable book id, so reopening the same file
      // updates the existing shelf entry instead of adding a duplicate.
      let fingerprint = '';
      let blob: Blob | null = null;
      try {
        if (isEpub) {
          if (payload.data) {
            fingerprint = await computeBufferFingerprint(payload.data);
            blob = new Blob([new Uint8Array(payload.data)], { type: 'application/epub+zip' });
          } else if (payload.dataBase64) {
            const binaryString = atob(payload.dataBase64);
            const bytes = Uint8Array.from(binaryString, c => c.charCodeAt(0));
            fingerprint = await computeBufferFingerprint(bytes);
            blob = new Blob([bytes], { type: 'application/epub+zip' });
          } else {
            alert('无法读取 EPUB 文件内容');
            return;
          }
        } else {
          if (payload.content === undefined) {
            alert('无法读取文本文件内容');
            return;
          }
          fingerprint = await computeTextFingerprintForFile(payload.content, payload.name, payload.content.length);
        }
      } catch (e) {
        console.error('Failed to compute file fingerprint:', e);
        alert('文件内容读取失败，无法打开');
        return;
      }

      if (seq !== loadSeqRef.current) return;

      let bookId = `book-${fingerprint}`;
      let existing = await StorageService.getBookMeta(bookId);
      if (payload.path) {
        // If we already have a shelf entry for this absolute path, reuse its id
        // so the same file does not create a duplicate after content changes.
        const allMetas = await StorageService.getAllBooks();
        const byPath = allMetas.find((m) => m.sourcePath === payload.path);
        if (byPath) {
          bookId = byPath.id;
          existing = byPath;
        }
      }
      if (seq !== loadSeqRef.current) return;

      const fileSize = isEpub
        ? payload.data
          ? payload.data.byteLength
          : payload.dataBase64
          ? Math.round(payload.dataBase64.length * 0.75)
          : 0
        : payload.content
        ? payload.content.length
        : 0;

      const metadata: BookMetadata = existing
        ? {
            id: bookId,
            title: payload.name.replace(/\.[^/.]+$/, ''),
            format: isEpub ? 'epub' : 'markdown',
            fileSize,
            addedAt: existing.addedAt,
            lastReadAt: Date.now(),
            readingProgress: existing.readingProgress || 0,
            currentLocation: existing.currentLocation,
            currentChapterIndex: existing.currentChapterIndex,
            totalChapters: existing.totalChapters,
            wordCount: existing.wordCount,
            author: existing.author,
            description: existing.description,
            sourcePath: existing.sourcePath || payload.path,
          }
        : {
            id: bookId,
            title: payload.name.replace(/\.[^/.]+$/, ''),
            format: isEpub ? 'epub' : 'markdown',
            fileSize,
            addedAt: Date.now(),
            lastReadAt: Date.now(),
            readingProgress: 0,
            sourcePath: payload.path,
          };

      if (isEpub) {
        if (blob) {
          const loadedMeta = await loadEpubBlob(blob, metadata, seq);
          if (loadedMeta && seq === loadSeqRef.current) {
            try {
              await enqueueBookSave(() => StorageService.saveBook({ ...loadedMeta, epubBlob: blob }));
              // A deleted book id is a tombstone only for stale in-flight selects.
              // Once this same file has been re-opened and persisted successfully,
              // the shelf entry is valid again and must be selectable.
              deletedBookIdsRef.current.delete(bookId);
            } catch (e) {
              console.error('Failed to save EPUB to storage:', e);
            }
          } else {
            return;
          }
        }
      } else if (payload.content !== undefined) {
        const mdLoaded = loadMarkdownContent(payload.content, metadata, seq);
        if (seq === loadSeqRef.current && mdLoaded) {
          try {
            await enqueueBookSave(() => StorageService.saveBook({ ...metadata, rawContent: payload.content }));
            deletedBookIdsRef.current.delete(bookId);
          } catch (e) {
            console.error('Failed to save Markdown to storage:', e);
          }
        }
      }

      if (seq !== loadSeqRef.current) return;
      try {
        const updatedBooks = await StorageService.getAllBooks();
        if (seq === loadSeqRef.current) {
          setBooks(updatedBooks);
        }
      } catch (e) {
        console.error('Failed to refresh books list:', e);
      }
    },
    [flushPendingProgress, enqueueBookSave, loadEpubBlob, loadMarkdownContent]
  );

  const handleFileLoaded = useCallback(
    async (file: File) => {
      await flushPendingProgress();
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const isEpub = ext === 'epub';
      const isMd = ext === 'md' || ext === 'markdown' || ext === 'txt';

      if (!isEpub && !isMd) {
        alert('仅支持打开 .md, .markdown, .epub, .txt 格式文件');
        return;
      }

      if (isEpub && file.size > MAX_WEB_EPUB_SIZE_BYTES) {
        alert('EPUB 文件过大（超过 500MB），无法打开');
        return;
      }
      if (isMd && file.size > MAX_WEB_TEXT_SIZE_BYTES) {
        alert('文本文件过大（超过 50MB），无法打开');
        return;
      }

      const seq = ++loadSeqRef.current;
      setPendingAnchor(null);

      // Stable content fingerprint → stable book id (same dedup as Electron path).
      let fingerprint = '';
      let rawText = '';
      let blob: Blob | null = null;
      try {
        if (isMd) {
          const arrayBuf = await file.arrayBuffer();
          if (seq !== loadSeqRef.current) return;
          rawText = decodeTextBuffer(arrayBuf).text;
          fingerprint = await computeTextFingerprintForFile(rawText, file.name, file.size);
        } else {
          const arrayBuf = await file.arrayBuffer();
          if (seq !== loadSeqRef.current) return;
          fingerprint = await computeBufferFingerprint(arrayBuf);
          blob = new Blob([arrayBuf], { type: 'application/epub+zip' });
        }
      } catch (e) {
        console.error('Failed to compute file fingerprint:', e);
        alert('文件内容读取失败，无法打开');
        return;
      }

      if (seq !== loadSeqRef.current) return;

      const bookId = `book-${fingerprint}`;
      const existing = await StorageService.getBookMeta(bookId);
      if (seq !== loadSeqRef.current) return;

      const metadata: BookMetadata = existing
        ? {
            id: bookId,
            title: file.name.replace(/\.[^/.]+$/, ''),
            format: isEpub ? 'epub' : 'markdown',
            fileSize: file.size,
            addedAt: existing.addedAt,
            lastReadAt: Date.now(),
            readingProgress: existing.readingProgress || 0,
            currentLocation: existing.currentLocation,
            currentChapterIndex: existing.currentChapterIndex,
            totalChapters: existing.totalChapters,
            wordCount: existing.wordCount,
            author: existing.author,
            description: existing.description,
          }
        : {
            id: bookId,
            title: file.name.replace(/\.[^/.]+$/, ''),
            format: isEpub ? 'epub' : 'markdown',
            fileSize: file.size,
            addedAt: Date.now(),
            lastReadAt: Date.now(),
            readingProgress: 0,
          };

      if (isMd) {
        const mdLoaded = loadMarkdownContent(rawText, metadata, seq);
        if (seq === loadSeqRef.current && mdLoaded) {
          try {
            await enqueueBookSave(() => StorageService.saveBook({ ...metadata, rawContent: rawText }));
            deletedBookIdsRef.current.delete(bookId);
          } catch (e) {
            console.error('Failed to save Markdown to storage:', e);
          }
        }
      } else if (blob) {
        const loadedMeta = await loadEpubBlob(blob, metadata, seq);
        if (loadedMeta && seq === loadSeqRef.current) {
          try {
            await enqueueBookSave(() => StorageService.saveBook({ ...loadedMeta, epubBlob: blob }));
            deletedBookIdsRef.current.delete(bookId);
          } catch (e) {
            console.error('Failed to save EPUB to storage:', e);
          }
        } else {
          return;
        }
      }

      if (seq !== loadSeqRef.current) return;
      try {
        const updatedBooks = await StorageService.getAllBooks();
        if (seq === loadSeqRef.current) {
          setBooks(updatedBooks);
        }
      } catch (e) {
        console.error('Failed to refresh books list:', e);
      }
    },
    [flushPendingProgress, enqueueBookSave, loadEpubBlob, loadMarkdownContent]
  );

  const handleOpenFilePicker = useCallback(async () => {
    if (window.electronAPI?.openNativeFileDialog) {
      try {
        const payload = await window.electronAPI.openNativeFileDialog();
        if (payload) {
          await openFilePayload(payload);
        }
        // Native dialog was shown; whether user selected a file or cancelled (null), return directly
        return;
      } catch (err) {
        console.error('Failed to open native file dialog, falling back to web file input:', err);
      }
    }
    hiddenFileInputRef.current?.click();
  }, [openFilePayload]);

  const handleOpenSampleMd = useCallback(async () => {
    await flushPendingProgress();
    const seq = ++loadSeqRef.current;
    setPendingAnchor(null);
    const bookId = 'sample-lumi-markdown-guide';
    let existing;
    try {
      existing = await StorageService.getBook(bookId);
    } catch (err) {
      console.error('Failed to load sample Markdown book:', err);
      return;
    }
    if (seq !== loadSeqRef.current) return;

    const metadata: BookMetadata = existing
      ? {
          ...existing,
          lastReadAt: Date.now(),
        }
      : {
          id: bookId,
          title: 'LumiRead 阅读指南与功能演示',
          author: 'LumiRead Team',
          format: 'markdown',
          fileSize: SAMPLE_MARKDOWN.length,
          addedAt: Date.now(),
          lastReadAt: Date.now(),
          readingProgress: 0,
        };

    const mdLoaded = loadMarkdownContent(SAMPLE_MARKDOWN, metadata, seq);
    if (seq !== loadSeqRef.current || !mdLoaded) return;
    try {
      await enqueueBookSave(() => StorageService.saveBook({ ...metadata, rawContent: SAMPLE_MARKDOWN }));
      deletedBookIdsRef.current.delete(bookId);
    } catch (e) {
      console.error('Failed to save sample Markdown to storage:', e);
    }
    if (seq !== loadSeqRef.current) return;
    try {
      const updatedBooks = await StorageService.getAllBooks();
      if (seq === loadSeqRef.current) {
        setBooks(updatedBooks);
      }
    } catch (e) {
      console.error('Failed to refresh books list:', e);
    }
  }, [flushPendingProgress, enqueueBookSave, loadMarkdownContent]);

  const handleOpenSampleEpub = useCallback(async () => {
    await flushPendingProgress();
    const seq = ++loadSeqRef.current;
    setPendingAnchor(null);
    const bookId = 'sample-suntzu-art-of-war';
    let existing;
    try {
      existing = await StorageService.getBook(bookId);
    } catch (err) {
      console.error('Failed to load sample EPUB book:', err);
      return;
    }
    if (seq !== loadSeqRef.current) return;
    let epubBlob;
    try {
      epubBlob = await createSampleEpubBlob();
    } catch (err) {
      console.error('Failed to create sample EPUB blob:', err);
      alert('示例 EPUB 生成失败，请重试');
      return;
    }
    if (seq !== loadSeqRef.current) return;

    const metadata: BookMetadata = existing
      ? {
          ...existing,
          lastReadAt: Date.now(),
        }
      : {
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

    const savedMeta = await loadEpubBlob(epubBlob, metadata, seq);
    if (savedMeta && seq === loadSeqRef.current) {
      try {
        await enqueueBookSave(() => StorageService.saveBook({ ...savedMeta, epubBlob }));
        deletedBookIdsRef.current.delete(bookId);
      } catch (e) {
        console.error('Failed to save sample EPUB to storage:', e);
      }
    } else {
      return;
    }
    if (seq !== loadSeqRef.current) return;
    try {
      const updatedBooks = await StorageService.getAllBooks();
      if (seq === loadSeqRef.current) {
        setBooks(updatedBooks);
      }
    } catch (e) {
      console.error('Failed to refresh books list:', e);
    }
  }, [flushPendingProgress, enqueueBookSave, loadEpubBlob]);

  const handleSelectBook = useCallback(
    async (bookId: string, opts?: { keepPendingAnchor?: boolean }) => {
      await flushPendingProgress();
      const seq = ++loadSeqRef.current;
      if (!opts?.keepPendingAnchor) {
        setPendingAnchor(null);
      }

      let fullBook;
      try {
        fullBook = await StorageService.getBook(bookId);
      } catch (err) {
        console.error('Failed to load book from storage:', err);
        alert('打开书籍失败，请稍后重试');
        return;
      }
      if (seq !== loadSeqRef.current || !fullBook) return;
      if (deletedBookIdsRef.current.has(bookId)) return;

      // 1. Load book content immediately so viewing is not blocked
      if (fullBook.format === 'markdown' && typeof fullBook.rawContent === 'string') {
        const mdLoaded = loadMarkdownContent(fullBook.rawContent, fullBook, seq, opts);
        // Markdown parse failure is surfaced by loadMarkdownContent; do not mark
        // a failed open as the most recently read book.
        if (!mdLoaded) return;
      } else if (fullBook.format === 'epub' && fullBook.epubBlob) {
        const loadedMeta = await loadEpubBlob(fullBook.epubBlob, fullBook, seq, opts);
        // EPUB parse failure is already surfaced by loadEpubBlob; do not mark a
        // failed open as the most recently read book.
        if (!loadedMeta) return;
        // Persist the normalized parser metadata, not the stale shelf record.
        fullBook = loadedMeta;
      } else {
        // Corrupt/legacy record: do not pretend it opened successfully.
        return;
      }

      // If a newer open/delete arrived during async parse, do not touch storage for the stale book
      if (seq !== loadSeqRef.current || deletedBookIdsRef.current.has(bookId)) return;

      // The user may have scrolled while this book was being parsed. Merge the
      // latest in-memory progress into the full book before saving so the
      // whole-book write cannot clobber a newer progress value.
      const liveBook = currentBookRef.current;
      if (liveBook?.id === bookId) {
        fullBook.readingProgress = liveBook.readingProgress ?? fullBook.readingProgress;
        if (liveBook.currentLocation !== undefined) fullBook.currentLocation = liveBook.currentLocation;
        if (liveBook.currentChapterIndex !== undefined) fullBook.currentChapterIndex = liveBook.currentChapterIndex;
      }
      const pending = pendingProgressRef.current;
      if (pending?.bookId === bookId) {
        fullBook.readingProgress = pending.progress;
        if (pending.currentLocation !== undefined) fullBook.currentLocation = pending.currentLocation;
        if (pending.chapterIndex !== undefined) fullBook.currentChapterIndex = pending.chapterIndex;
      }

      // 2. Persist lastReadAt asynchronously in a fault-tolerant manner
      fullBook.lastReadAt = Date.now();
      try {
        await enqueueBookSave(() => StorageService.saveBook(fullBook));
      } catch (e) {
        console.error('Failed to update lastReadAt for book:', e);
      }

      if (seq !== loadSeqRef.current) return;
      try {
        const updatedBooks = await StorageService.getAllBooks();
        if (seq === loadSeqRef.current) {
          setBooks(updatedBooks);
        }
      } catch (e) {
        console.error('Failed to refresh books list:', e);
      }
    },
    [flushPendingProgress, enqueueBookSave, loadEpubBlob, loadMarkdownContent]
  );

  const handleDeleteBook = useCallback(
    async (bookId: string) => {
      // Tombstone the id immediately: even if a select later increments the load
      // sequence, it must never resurrect this book.
      deletedBookIdsRef.current.add(bookId);
      // Invalidate any in-flight book open/parse so it cannot re-save a deleted book
      loadSeqRef.current++;
      // A stale parse that was invalidated by this delete may never clear loading
      setIsLoading(false);
      setPendingAnchor(null);
      await flushPendingProgress();
      try {
        await StorageService.deleteBook(bookId);
      } catch (err) {
        console.error('Failed to delete book from storage:', err);
        // The delete failed, so the shelf entry still exists and must remain
        // selectable. Do not leave a permanent tombstone behind.
        deletedBookIdsRef.current.delete(bookId);
        alert('删除书籍失败，请稍后重试');
        return;
      }

      if (currentBookRef.current?.id === bookId) {
        clearChapterSearchCache();
        cleanupEpubBlobUrls(activeBlobUrlsRef.current);
        activeBlobUrlsRef.current = [];
        setCurrentBook(null);
        setMdParseResult(null);
        setEpubParseResult(null);
        setToc([]);
        setActiveTocId(null);
        setCurrentChapterIndex(0);
      }

      try {
        const updatedBooks = await StorageService.getAllBooks();
        setBooks(updatedBooks);
      } catch (err) {
        console.error('Failed to refresh books list after deletion:', err);
      }
    },
    [flushPendingProgress, currentBook?.id]
  );

  const scrollToSection = useCallback((id: string) => {
    setActiveTocId(id);
    const element = document.getElementById(id);
    if (element) {
      element.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, []);

  const selectTocItem = useCallback((item: TocItem) => {
    // Markdown: defer activeTocId to ScrollSpy so the sidebar locator does not
    // flash at the target before the smooth scroll reaches it.
    if (!shouldDeferTocActiveForFormat(currentBook?.format)) {
      setActiveTocId(item.id);
    }

    // Markdown jump
    if (currentBook?.format === 'markdown' && item.targetId) {
      const el = document.getElementById(item.targetId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    }

    // EPUB jump
    if (currentBook?.format === 'epub' && epubParseResult) {
      const safeDecode = (s?: string) => {
        if (!s) return '';
        try {
          return decodeURIComponent(s);
        } catch {
          return s;
        }
      };

      let rawPath = item.href || '';
      let rawHash = item.hash || '';

      if (!rawHash && rawPath.includes('#')) {
        const hashIdx = rawPath.indexOf('#');
        rawHash = rawPath.slice(hashIdx + 1);
        rawPath = rawPath.slice(0, hashIdx);
      }

      const path = safeDecode(rawPath);
      const hash = safeDecode(rawHash);

      if (path) {
        const chapterIdx = epubParseResult.chapters.findIndex(
          (c) => matchEpubHref(c.href, path) || matchEpubHref(c.href, rawPath) || c.id === path || c.id === rawPath
        );

        if (chapterIdx !== -1) {
          if (chapterIdx !== currentChapterIndex) {
            setCurrentChapterIndex(chapterIdx);
          }
          if (hash) {
            setPendingAnchor(hash);
          }
        }
      } else if (hash) {
        // Pure in-chapter anchor jump (path is empty)
        setPendingAnchor(hash);
      }
    }
  }, [currentBook?.format, epubParseResult, currentChapterIndex]);

  const contextValue = useMemo<ReaderContextType>(
    () => ({
      books,
      currentBook,
      mdParseResult,
      epubParseResult,
      currentChapterIndex,
      toc,
      activeTocId,
      pendingAnchor,
      setPendingAnchor,
      isLoading,
      hiddenFileInputRef,
      loadMarkdownContent,
      loadEpubBlob,
      openFilePayload,
      handleFileLoaded,
      handleOpenFilePicker,
      handleOpenSampleMd,
      handleOpenSampleEpub,
      handleSelectBook,
      handleDeleteBook,
      setCurrentChapterIndex,
      setActiveTocId,
      persistProgress,
      scrollToSection,
      selectTocItem,
      openSequence,
    }),
    [
      books,
      currentBook,
      mdParseResult,
      epubParseResult,
      currentChapterIndex,
      toc,
      activeTocId,
      pendingAnchor,
      setPendingAnchor,
      openSequence,
      isLoading,
      hiddenFileInputRef,
      loadMarkdownContent,
      loadEpubBlob,
      openFilePayload,
      handleFileLoaded,
      handleOpenFilePicker,
      handleOpenSampleMd,
      handleOpenSampleEpub,
      handleSelectBook,
      handleDeleteBook,
      setCurrentChapterIndex,
      setActiveTocId,
      persistProgress,
      scrollToSection,
      selectTocItem,
    ]
  );

  return (
    <ReaderContext.Provider value={contextValue}>
      {children}
    </ReaderContext.Provider>
  );
};
