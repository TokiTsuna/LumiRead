import { useCallback } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { BookData, BookMetadata, TocItem } from '../types/reader';
import { ElectronFilePayload } from '../types/electron';
import { StorageService } from '../services/storage';
import type { MarkdownParseResult } from '../services/markdownParser';
import type { EpubParseResult } from '../services/epubParser';
import { cleanupEpubBlobUrls } from '../services/epubParser';
import { clearChapterSearchCache } from '../services/search';
import { SAMPLE_MARKDOWN } from '../assets/sampleMarkdown';
import { createSampleEpubBlob } from '../assets/sampleEpub';
import { decodeTextBuffer } from '../utils/encodingUtils';
import { computeTextFingerprintForFile, computeBufferFingerprint } from '../utils/fileFingerprint';
import { buildBookMetadata } from '../utils/bookMetadata';

/**
 * M1：进度节流写（updateProgress）只更新轻量 bookMeta，books 大记录的进度字段
 * 会滞后到整书保存时才同步。因此读取侧必须以 bookMeta 的进度为准覆盖 books 旧值，
 * 否则重开书籍会恢复到过时进度（甚至把 bookMeta 回滚）。
 *
 * 进度相关字段（readingProgress / lastReadAt / currentLocation /
 * currentChapterIndex）以 bookMeta 为准；其余字段（含 rawContent/epubBlob）
 * 保留 books 记录的值。返回副本，不修改入参。
 */
export function applyBookMetaProgress(
  fullBook: BookData,
  meta: BookMetadata | undefined,
): BookData {
  if (!meta) return fullBook;
  return {
    ...fullBook,
    readingProgress: meta.readingProgress,
    lastReadAt: meta.lastReadAt,
    ...(meta.currentLocation !== undefined ? { currentLocation: meta.currentLocation } : {}),
    ...(meta.currentChapterIndex !== undefined
      ? { currentChapterIndex: meta.currentChapterIndex }
      : {}),
  };
}

/** pendingProgressRef 的快照形状（见 ReaderContext）。 */
export interface PendingProgressSnapshot {
  bookId: string;
  progress: number;
  currentLocation?: string;
  chapterIndex?: number;
}

/**
 * M2：构建用于整书保存的副本，禁止原地修改已交给 setCurrentBook 的状态对象。
 *
 * 合并优先级（与历史行为一致）：pendingProgress（最新写入意图）> liveBook（
 * currentBookRef 中同 id 的实时状态）> fullBook 本身；lastReadAt 统一刷新为 now。
 * 仅当 liveBook.id / pending.bookId 与 fullBook.id 匹配时才合并。
 */
export function buildBookToSave(
  fullBook: BookData,
  liveBook: BookMetadata | null,
  pending: PendingProgressSnapshot | null,
  now: number,
): BookData {
  let bookToSave: BookData = { ...fullBook, lastReadAt: now };
  if (liveBook?.id === fullBook.id) {
    bookToSave = {
      ...bookToSave,
      readingProgress: liveBook.readingProgress ?? bookToSave.readingProgress,
      ...(liveBook.currentLocation !== undefined
        ? { currentLocation: liveBook.currentLocation }
        : {}),
      ...(liveBook.currentChapterIndex !== undefined
        ? { currentChapterIndex: liveBook.currentChapterIndex }
        : {}),
    };
  }
  if (pending?.bookId === fullBook.id) {
    bookToSave = {
      ...bookToSave,
      readingProgress: pending.progress,
      ...(pending.currentLocation !== undefined
        ? { currentLocation: pending.currentLocation }
        : {}),
      ...(pending.chapterIndex !== undefined ? { currentChapterIndex: pending.chapterIndex } : {}),
    };
  }
  return bookToSave;
}

export interface UseBookFileActionsOptions {
  flushPendingProgress(): Promise<void>;
  enqueueBookSave(save: () => Promise<void>): Promise<void>;
  loadMarkdownContent(
    rawText: string,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: { keepPendingAnchor?: boolean },
  ): boolean;
  loadEpubBlob(
    blob: Blob,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: { keepPendingAnchor?: boolean },
  ): Promise<BookMetadata | null>;
  loadSeqRef: { current: number };
  deletedBookIdsRef: { current: Set<string> };
  currentBookRef: { current: BookMetadata | null };
  activeBlobUrlsRef: { current: string[] };
  pendingProgressRef: {
    current: {
      bookId: string;
      progress: number;
      currentLocation?: string;
      chapterIndex?: number;
    } | null;
  };
  hiddenFileInputRef: { current: HTMLInputElement | null };
  setBooks: Dispatch<SetStateAction<BookMetadata[]>>;
  setCurrentBook: Dispatch<SetStateAction<BookMetadata | null>>;
  setMdParseResult: Dispatch<SetStateAction<MarkdownParseResult | null>>;
  setEpubParseResult: Dispatch<SetStateAction<EpubParseResult | null>>;
  setToc: Dispatch<SetStateAction<TocItem[]>>;
  setActiveTocId: Dispatch<SetStateAction<string | null>>;
  setCurrentChapterIndex: Dispatch<SetStateAction<number>>;
  setPendingAnchor: Dispatch<SetStateAction<string | null>>;
  setIsLoading: Dispatch<SetStateAction<boolean>>;
  maxWebEpubSizeBytes: number;
  maxWebTextSizeBytes: number;
}

export function useBookFileActions(options: UseBookFileActionsOptions) {
  const {
    flushPendingProgress,
    enqueueBookSave,
    loadMarkdownContent,
    loadEpubBlob,
    loadSeqRef,
    deletedBookIdsRef,
    currentBookRef,
    activeBlobUrlsRef,
    pendingProgressRef,
    hiddenFileInputRef,
    setBooks,
    setCurrentBook,
    setMdParseResult,
    setEpubParseResult,
    setToc,
    setActiveTocId,
    setCurrentChapterIndex,
    setPendingAnchor,
    setIsLoading,
    maxWebEpubSizeBytes,
    maxWebTextSizeBytes,
  } = options;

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
          fingerprint = await computeTextFingerprintForFile(
            payload.content,
            payload.name,
            payload.content.length,
          );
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
        const byPath = allMetas.find(m => m.sourcePath === payload.path);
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

      const metadata: BookMetadata = buildBookMetadata({
        id: bookId,
        title: payload.name.replace(/\.[^/.]+$/, ''),
        format: isEpub ? 'epub' : 'markdown',
        fileSize,
        existing,
        sourcePath: payload.path,
      });

      if (isEpub) {
        if (blob) {
          const loadedMeta = await loadEpubBlob(blob, metadata, seq);
          if (loadedMeta && seq === loadSeqRef.current) {
            try {
              await enqueueBookSave(() =>
                StorageService.saveBook({ ...loadedMeta, epubBlob: blob }),
              );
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
            await enqueueBookSave(() =>
              StorageService.saveBook({ ...metadata, rawContent: payload.content }),
            );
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
    [
      flushPendingProgress,
      enqueueBookSave,
      loadEpubBlob,
      loadMarkdownContent,
      loadSeqRef,
      deletedBookIdsRef,
      setPendingAnchor,
      setBooks,
    ],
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

      if (isEpub && file.size > maxWebEpubSizeBytes) {
        alert('EPUB 文件过大（超过 500MB），无法打开');
        return;
      }
      if (isMd && file.size > maxWebTextSizeBytes) {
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

      const metadata: BookMetadata = buildBookMetadata({
        id: bookId,
        title: file.name.replace(/\.[^/.]+$/, ''),
        format: isEpub ? 'epub' : 'markdown',
        fileSize: file.size,
        existing,
      });

      if (isMd) {
        const mdLoaded = loadMarkdownContent(rawText, metadata, seq);
        if (seq === loadSeqRef.current && mdLoaded) {
          try {
            await enqueueBookSave(() =>
              StorageService.saveBook({ ...metadata, rawContent: rawText }),
            );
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
    [
      flushPendingProgress,
      enqueueBookSave,
      loadEpubBlob,
      loadMarkdownContent,
      loadSeqRef,
      deletedBookIdsRef,
      setPendingAnchor,
      setBooks,
      maxWebEpubSizeBytes,
      maxWebTextSizeBytes,
    ],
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
  }, [openFilePayload, hiddenFileInputRef]);

  const handleOpenSampleMd = useCallback(async () => {
    await flushPendingProgress();
    const seq = ++loadSeqRef.current;
    setPendingAnchor(null);
    const bookId = 'sample-lumi-markdown-guide';
    let existing;
    try {
      // M1 两段式：进度以 bookMeta 为准，避免重开示例书时以 books 旧进度回滚
      const [book, meta] = await Promise.all([
        StorageService.getBook(bookId),
        StorageService.getBookMeta(bookId),
      ]);
      existing = book ? applyBookMetaProgress(book, meta) : undefined;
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
      await enqueueBookSave(() =>
        StorageService.saveBook({ ...metadata, rawContent: SAMPLE_MARKDOWN }),
      );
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
  }, [
    flushPendingProgress,
    enqueueBookSave,
    loadMarkdownContent,
    loadSeqRef,
    deletedBookIdsRef,
    setPendingAnchor,
    setBooks,
  ]);

  const handleOpenSampleEpub = useCallback(async () => {
    await flushPendingProgress();
    const seq = ++loadSeqRef.current;
    setPendingAnchor(null);
    const bookId = 'sample-suntzu-art-of-war';
    let existing;
    try {
      // M1 两段式：进度以 bookMeta 为准，避免重开示例书时以 books 旧进度回滚
      const [book, meta] = await Promise.all([
        StorageService.getBook(bookId),
        StorageService.getBookMeta(bookId),
      ]);
      existing = book ? applyBookMetaProgress(book, meta) : undefined;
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
  }, [
    flushPendingProgress,
    enqueueBookSave,
    loadEpubBlob,
    loadSeqRef,
    deletedBookIdsRef,
    setPendingAnchor,
    setBooks,
  ]);

  const handleSelectBook = useCallback(
    async (bookId: string, opts?: { keepPendingAnchor?: boolean }) => {
      await flushPendingProgress();
      const seq = ++loadSeqRef.current;
      if (!opts?.keepPendingAnchor) {
        setPendingAnchor(null);
      }

      let fullBook: BookData | undefined;
      let latestMeta: BookMetadata | undefined;
      try {
        // M1 两段式读取：getBook 取内容 + getBookMeta 取最新进度（进度节流写
        // 只落 bookMeta，books 内的进度字段可能滞后）。
        [fullBook, latestMeta] = await Promise.all([
          StorageService.getBook(bookId),
          StorageService.getBookMeta(bookId),
        ]);
      } catch (err) {
        console.error('Failed to load book from storage:', err);
        alert('打开书籍失败，请稍后重试');
        return;
      }
      if (seq !== loadSeqRef.current || !fullBook) return;
      if (deletedBookIdsRef.current.has(bookId)) return;
      // M1：打开时以 bookMeta 的进度为准覆盖 books 旧值
      fullBook = applyBookMetaProgress(fullBook, latestMeta);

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
      // latest in-memory progress into the save copy so the whole-book write
      // cannot clobber a newer progress value.
      // M2：构建保存副本，禁止原地修改已交给 setCurrentBook 的状态对象。
      const bookToSave = buildBookToSave(
        fullBook,
        currentBookRef.current,
        pendingProgressRef.current,
        Date.now(),
      );

      // 2. Persist lastReadAt asynchronously in a fault-tolerant manner
      try {
        await enqueueBookSave(() => StorageService.saveBook(bookToSave));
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
    [
      flushPendingProgress,
      enqueueBookSave,
      loadEpubBlob,
      loadMarkdownContent,
      loadSeqRef,
      deletedBookIdsRef,
      currentBookRef,
      pendingProgressRef,
      setPendingAnchor,
      setBooks,
    ],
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
        // H1：删书级联必须与高亮/书签/进度/整书保存共用同一条 serializedWriteQueue
        //（由 enqueueBookSave 注入），保证“先写后删”时级联事务必然看到并清除该写入，
        // 避免孤儿高亮/书签在重开同一文件时“复活”。
        await enqueueBookSave(() => StorageService.deleteBook(bookId));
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
    [
      flushPendingProgress,
      enqueueBookSave,
      loadSeqRef,
      deletedBookIdsRef,
      setIsLoading,
      setPendingAnchor,
      currentBookRef,
      activeBlobUrlsRef,
      setCurrentBook,
      setMdParseResult,
      setEpubParseResult,
      setToc,
      setActiveTocId,
      setCurrentChapterIndex,
      setBooks,
    ],
  );

  return {
    openFilePayload,
    handleFileLoaded,
    handleOpenFilePicker,
    handleOpenSampleMd,
    handleOpenSampleEpub,
    handleSelectBook,
    handleDeleteBook,
  };
}
