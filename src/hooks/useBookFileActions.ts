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
import { decodeTextBuffer } from '../../shared/textEncoding';
import { computeTextFingerprintForFile, computeBufferFingerprint } from '../utils/fileFingerprint';
import { buildBookMetadata } from '../utils/bookMetadata';
import { showToast } from '../utils/toastBus';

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

  // M3：五个打开/删除动作共用的「刷新书架」收尾。传入 seq 时校验时序，
  // 过期的异步刷新不得覆盖新一轮打开动作的状态。
  const refreshBooks = useCallback(
    async (seq?: number) => {
      try {
        const updatedBooks = await StorageService.getAllBooks();
        if (seq === undefined || seq === loadSeqRef.current) {
          setBooks(updatedBooks);
        }
      } catch (e) {
        console.error('Failed to refresh books list:', e);
      }
    },
    [loadSeqRef, setBooks],
  );

  // M3：文件重新打开并成功持久化后清除墓碑。墓碑只用于拦截「删除瞬间
  // 仍在途的旧 select」，同一文件重新入库后必须恢复可选。
  const clearTombstone = useCallback(
    (bookId: string) => {
      deletedBookIdsRef.current.delete(bookId);
    },
    [deletedBookIdsRef],
  );

  const openFilePayload = useCallback(
    async (payload: ElectronFilePayload) => {
      await flushPendingProgress();
      const ext = payload.name.split('.').pop()?.toLowerCase() || '';
      // isBinary 是主判据：主进程按扩展名读取后打包，二进制 payload 必然是
      // EPUB；文本 payload 再按扩展名细分 md/markdown/txt。旧写法
      // `(payload.isBinary && ext === '')` 是不可达死分支。
      const isEpub = payload.isBinary || ext === 'epub';
      const isMd = !payload.isBinary && (ext === 'md' || ext === 'markdown' || ext === 'txt');

      if (!isEpub && !isMd) {
        showToast('仅支持打开 .md, .markdown, .epub, .txt 格式文件');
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
            showToast('无法读取 EPUB 文件内容');
            return;
          }
        } else {
          if (payload.content === undefined) {
            showToast('无法读取文本文件内容');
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
        showToast('文件内容读取失败，无法打开');
        return;
      }

      if (seq !== loadSeqRef.current) return;

      let bookId = `book-${fingerprint}`;
      let existing = await StorageService.getBookMeta(bookId);
      if (payload.path) {
        // v3 by-sourcePath 索引直查：同一路径复用书架条目 id，
        // 文件内容变化后不再产生重复条目（此前为 getAllBooks 全表扫描）。
        const byPath = await StorageService.getBookMetaByPath(payload.path);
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
        format: isEpub ? 'epub' : ext === 'txt' ? 'txt' : 'markdown',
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
              clearTombstone(bookId);
            } catch (e) {
              console.error('Failed to save EPUB to storage:', e);
              showToast('书籍保存失败，本次打开不会被记录到书架');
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
            clearTombstone(bookId);
          } catch (e) {
            console.error('Failed to save Markdown to storage:', e);
            showToast('书籍保存失败，本次打开不会被记录到书架');
          }
        }
      }

      if (seq !== loadSeqRef.current) return;
      await refreshBooks(seq);
    },
    [
      flushPendingProgress,
      enqueueBookSave,
      loadEpubBlob,
      loadMarkdownContent,
      loadSeqRef,
      setPendingAnchor,
      refreshBooks,
      clearTombstone,
    ],
  );

  const handleFileLoaded = useCallback(
    async (file: File) => {
      await flushPendingProgress();
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      const isEpub = ext === 'epub';
      const isMd = ext === 'md' || ext === 'markdown' || ext === 'txt';

      if (!isEpub && !isMd) {
        showToast('仅支持打开 .md, .markdown, .epub, .txt 格式文件');
        return;
      }

      if (isEpub && file.size > maxWebEpubSizeBytes) {
        showToast('EPUB 文件过大（超过 500MB），无法打开');
        return;
      }
      if (isMd && file.size > maxWebTextSizeBytes) {
        showToast('文本文件过大（超过 50MB），无法打开');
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
        showToast('文件内容读取失败，无法打开');
        return;
      }

      if (seq !== loadSeqRef.current) return;

      const bookId = `book-${fingerprint}`;
      const existing = await StorageService.getBookMeta(bookId);
      if (seq !== loadSeqRef.current) return;

      const metadata: BookMetadata = buildBookMetadata({
        id: bookId,
        title: file.name.replace(/\.[^/.]+$/, ''),
        format: isEpub ? 'epub' : ext === 'txt' ? 'txt' : 'markdown',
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
            clearTombstone(bookId);
          } catch (e) {
            console.error('Failed to save Markdown to storage:', e);
            showToast('书籍保存失败，本次打开不会被记录到书架');
          }
        }
      } else if (blob) {
        const loadedMeta = await loadEpubBlob(blob, metadata, seq);
        if (loadedMeta && seq === loadSeqRef.current) {
          try {
            await enqueueBookSave(() => StorageService.saveBook({ ...loadedMeta, epubBlob: blob }));
            clearTombstone(bookId);
          } catch (e) {
            console.error('Failed to save EPUB to storage:', e);
            showToast('书籍保存失败，本次打开不会被记录到书架');
          }
        } else {
          return;
        }
      }

      if (seq !== loadSeqRef.current) return;
      await refreshBooks(seq);
    },
    [
      flushPendingProgress,
      enqueueBookSave,
      loadEpubBlob,
      loadMarkdownContent,
      loadSeqRef,
      setPendingAnchor,
      refreshBooks,
      clearTombstone,
      maxWebEpubSizeBytes,
      maxWebTextSizeBytes,
    ],
  );

  const handleOpenFilePicker = useCallback(async () => {
    // M26：两个失败域必须分开——「原生对话框本身失败」（回退到 Web 文件
    // 选择框）与「文件已选中但加载失败」（提示错误，不得再弹选择框）。
    // 旧实现把 openFilePayload 包在同一个 try 里，加载失败会被误报成
    // 对话框故障，并凭空弹出第二个文件选择框。
    if (window.electronAPI?.openNativeFileDialog) {
      let payload: ElectronFilePayload | null = null;
      try {
        payload = await window.electronAPI.openNativeFileDialog();
      } catch (err) {
        console.error('Failed to open native file dialog, falling back to web file input:', err);
        hiddenFileInputRef.current?.click();
        return;
      }
      // Native dialog was shown; whether user selected a file or cancelled (null), return directly
      if (!payload) return;
      try {
        await openFilePayload(payload);
      } catch (err) {
        console.error('Failed to open selected file from native dialog:', err);
        showToast('打开文件失败，请重试');
      }
      return;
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
      clearTombstone(bookId);
    } catch (e) {
      console.error('Failed to save sample Markdown to storage:', e);
      showToast('书籍保存失败，本次打开不会被记录到书架');
    }
    if (seq !== loadSeqRef.current) return;
    await refreshBooks(seq);
  }, [
    flushPendingProgress,
    enqueueBookSave,
    loadMarkdownContent,
    loadSeqRef,
    setPendingAnchor,
    refreshBooks,
    clearTombstone,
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
      showToast('示例 EPUB 生成失败，请重试');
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
        clearTombstone(bookId);
      } catch (e) {
        console.error('Failed to save sample EPUB to storage:', e);
        showToast('书籍保存失败，本次打开不会被记录到书架');
      }
    } else {
      return;
    }
    if (seq !== loadSeqRef.current) return;
    await refreshBooks(seq);
  }, [
    flushPendingProgress,
    enqueueBookSave,
    loadEpubBlob,
    loadSeqRef,
    setPendingAnchor,
    refreshBooks,
    clearTombstone,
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
        showToast('打开书籍失败，请稍后重试');
        return;
      }
      if (seq !== loadSeqRef.current || !fullBook) return;
      if (deletedBookIdsRef.current.has(bookId)) return;
      // M1：打开时以 bookMeta 的进度为准覆盖 books 旧值
      fullBook = applyBookMetaProgress(fullBook, latestMeta);

      // 1. Load book content immediately so viewing is not blocked
      if (
        (fullBook.format === 'markdown' || fullBook.format === 'txt') &&
        typeof fullBook.rawContent === 'string'
      ) {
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
      await refreshBooks(seq);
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
      refreshBooks,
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
        clearTombstone(bookId);
        showToast('删除书籍失败，请稍后重试');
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

      await refreshBooks();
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
      refreshBooks,
      clearTombstone,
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
