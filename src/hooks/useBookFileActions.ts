import { useCallback, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { BookData, BookFormat, BookMetadata, TocItem } from '../types/reader';
import { ElectronFilePayload } from '../types/electron';
import { StorageService, StorageUnavailableError, WriteAbortedError } from '../services/storage';
import type { MarkdownParseResult } from '../services/markdownParser';
import type { EpubParseResult } from '../services/epubParser';
import { cleanupEpubBlobUrls } from '../services/epubParser';
import { preloadKatex } from '../services/markdown/math';
import { clearChapterSearchCache } from '../services/search';
import { SAMPLE_MARKDOWN } from '../assets/sampleMarkdown';
import { createSampleEpubBlob } from '../assets/sampleEpub';
import { decodeTextBuffer } from '../../shared/textEncoding';
import { computeTextFingerprintForFile, computeBufferFingerprint } from '../utils/fileFingerprint';
import { buildBookMetadata } from '../utils/bookMetadata';
import { showToast } from '../utils/toastBus';
import { WriteTimeoutError } from '../utils/writeQueue';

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

/** C-36：两条打开流水线共用的 seq 起点（作废旧请求 + 可选清空 pending anchor）。 */
function beginOpenSeq(
  state: { loadSeqRef: { current: number }; setPendingAnchor(anchor: string | null): void },
  opts?: { keepPendingAnchor?: boolean },
): number {
  const seq = ++state.loadSeqRef.current;
  if (!opts?.keepPendingAnchor) {
    state.setPendingAnchor(null);
  }
  return seq;
}

interface OpenMetadataInput {
  bookId: string;
  fileName: string;
  format: BookFormat;
  fileSize: number;
  existing?: BookMetadata;
  sourcePath?: string;
}

/** C-36：两条打开流水线共用的书架元数据构建（标题去扩展名 + 复用既有条目字段）。 */
function buildOpenMetadata(input: OpenMetadataInput): BookMetadata {
  return buildBookMetadata({
    id: input.bookId,
    title: input.fileName.replace(/\.[^/.]+$/, ''),
    format: input.format,
    fileSize: input.fileSize,
    existing: input.existing,
    sourcePath: input.sourcePath,
  });
}

interface PersistLoadedBookDeps {
  enqueueBookSave(save: () => Promise<void>): Promise<void>;
  clearTombstone(bookId: string): void;
  currentBookRef: { current: BookMetadata | null };
  pendingProgressRef: { current: PendingProgressSnapshot | null };
}

/**
 * C-36：两条打开流水线共用的落库收尾（整书保存 + 清除墓碑）。
 *
 * B-18：异步解析期间用户可能刷新了进度（currentBookRef / pendingProgressRef 中
 * 已是新值）。落库前必须用 buildBookToSave 合并最新进度，否则整书 saveBook 会用
 * 点击时的快照覆盖 bookMeta 中的新进度，导致重挂载后回退。
 *
 * 保存失败时提示用户「本次打开不会被记录到书架」，但不向调用方抛出：
 * 打开动作本身已成功，调用方随后照常刷新书架即可。
 */
async function persistLoadedBook(
  deps: PersistLoadedBookDeps,
  bookData: BookData,
  bookId: string,
  failureLabel: string,
): Promise<void> {
  // B-18：与 handleSelectBook 相同的快照合并语义（pending > live > 点击时快照）。
  const bookToSave = buildBookToSave(
    bookData,
    deps.currentBookRef.current,
    deps.pendingProgressRef.current,
    Date.now(),
  );
  try {
    await deps.enqueueBookSave(() => StorageService.saveBook(bookToSave));
    // A deleted book id is a tombstone only for stale in-flight selects.
    // Once this same file has been re-opened and persisted successfully,
    // the shelf entry is valid again and must be selectable.
    deps.clearTombstone(bookId);
  } catch (e) {
    console.error(`${failureLabel}:`, e);
    showToast('书籍保存失败，本次打开不会被记录到书架');
  }
}

/** C-28：写超时（事务已 abort 或结果未知）与普通写入失败区分开。 */
function isWriteTimeoutError(err: unknown): boolean {
  return err instanceof WriteAbortedError || err instanceof WriteTimeoutError;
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

  // C-27：当前在途的 handleSelectBook 目标书 id（其余打开流水线不登记）。
  // 删除时只定向失效「被删书自身」的在途 select，无关的在途打开不再被静默丢弃。
  const inFlightBookIdRef = useRef<string | null>(null);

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
        // C-69：刷新失败不能静默——书架可能停留在过期的删除/新增状态。
        showToast('书架刷新失败，请重试');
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

      const seq = beginOpenSeq({ loadSeqRef, setPendingAnchor });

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
          // A by-path hit whose id differs from the content-fingerprint id is
          // ambiguous: it may be the same file whose content changed (reusing the
          // shelf entry is intended) or a different file now occupying the old
          // path (reusing would misattribute progress/annotations). The
          // `sourcePath ?? existing.sourcePath` refresh in buildBookMetadata only
          // keeps the index current; it does not resolve this ambiguity, so
          // by-path reuse stays a best-effort heuristic here.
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

      const metadata: BookMetadata = buildOpenMetadata({
        bookId,
        fileName: payload.name,
        format: isEpub ? 'epub' : ext === 'txt' ? 'txt' : 'markdown',
        fileSize,
        existing,
        sourcePath: payload.path,
      });

      if (isEpub) {
        if (!blob) return;
        const loadedMeta = await loadEpubBlob(blob, metadata, seq);
        if (!loadedMeta || seq !== loadSeqRef.current) return;
        await persistLoadedBook(
          { enqueueBookSave, clearTombstone, currentBookRef, pendingProgressRef },
          { ...loadedMeta, epubBlob: blob },
          bookId,
          'Failed to save EPUB to storage',
        );
      } else if (payload.content !== undefined) {
        // B-20：KaTeX 是动态 chunk；解析管线同步，先确保公式渲染器就绪再 parse。
        if (metadata.format === 'markdown') await preloadKatex();
        if (seq !== loadSeqRef.current) return;
        const mdLoaded = loadMarkdownContent(payload.content, metadata, seq);
        if (!mdLoaded || seq !== loadSeqRef.current) return;
        await persistLoadedBook(
          { enqueueBookSave, clearTombstone, currentBookRef, pendingProgressRef },
          { ...metadata, rawContent: payload.content },
          bookId,
          'Failed to save Markdown to storage',
        );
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
      currentBookRef,
      pendingProgressRef,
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

      const seq = beginOpenSeq({ loadSeqRef, setPendingAnchor });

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

      const metadata: BookMetadata = buildOpenMetadata({
        bookId,
        fileName: file.name,
        format: isEpub ? 'epub' : ext === 'txt' ? 'txt' : 'markdown',
        fileSize: file.size,
        existing,
      });

      if (isMd) {
        // B-20：README 附带公式的 Markdown 必须先加载 KaTeX 动态 chunk。
        if (metadata.format === 'markdown') await preloadKatex();
        if (seq !== loadSeqRef.current) return;
        const mdLoaded = loadMarkdownContent(rawText, metadata, seq);
        if (!mdLoaded || seq !== loadSeqRef.current) return;
        await persistLoadedBook(
          { enqueueBookSave, clearTombstone, currentBookRef, pendingProgressRef },
          { ...metadata, rawContent: rawText },
          bookId,
          'Failed to save Markdown to storage',
        );
      } else if (blob) {
        const loadedMeta = await loadEpubBlob(blob, metadata, seq);
        if (!loadedMeta || seq !== loadSeqRef.current) return;
        await persistLoadedBook(
          { enqueueBookSave, clearTombstone, currentBookRef, pendingProgressRef },
          { ...loadedMeta, epubBlob: blob },
          bookId,
          'Failed to save EPUB to storage',
        );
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
      currentBookRef,
      pendingProgressRef,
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
    const seq = beginOpenSeq({ loadSeqRef, setPendingAnchor });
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
      // C-69：示例读取失败必须有用户反馈
      showToast('示例读取失败，请重试');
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

    // B-20：示例 Markdown 含公式，解析前先加载动态 KaTeX chunk。
    await preloadKatex();
    if (seq !== loadSeqRef.current) return;
    const mdLoaded = loadMarkdownContent(SAMPLE_MARKDOWN, metadata, seq);
    if (seq !== loadSeqRef.current || !mdLoaded) return;
    await persistLoadedBook(
      { enqueueBookSave, clearTombstone, currentBookRef, pendingProgressRef },
      { ...metadata, rawContent: SAMPLE_MARKDOWN },
      bookId,
      'Failed to save sample Markdown to storage',
    );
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
    currentBookRef,
    pendingProgressRef,
  ]);

  const handleOpenSampleEpub = useCallback(async () => {
    await flushPendingProgress();
    const seq = beginOpenSeq({ loadSeqRef, setPendingAnchor });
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
      // C-69：示例读取失败必须有用户反馈
      showToast('示例读取失败，请重试');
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
      await persistLoadedBook(
        { enqueueBookSave, clearTombstone, currentBookRef, pendingProgressRef },
        { ...savedMeta, epubBlob },
        bookId,
        'Failed to save sample EPUB to storage',
      );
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
    currentBookRef,
    pendingProgressRef,
  ]);

  const handleSelectBook = useCallback(
    async (bookId: string, opts?: { keepPendingAnchor?: boolean }) => {
      // C-27：登记在途 select 目标书 id。删除同名书时据此定向失效；
      // 打开无关书籍期间删除别的书不得打断本次打开。
      inFlightBookIdRef.current = bookId;
      try {
        await flushPendingProgress();
        const seq = beginOpenSeq({ loadSeqRef, setPendingAnchor }, opts);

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
          // B-09：开库超时/存储不可用与普通读取失败区分提示，避免用户误以为书被删了。
          if (err instanceof StorageUnavailableError) {
            showToast('本地存储不可用，暂时无法打开书籍，请重启应用后重试');
          } else {
            showToast('打开书籍失败，请稍后重试');
          }
          return;
        }
        if (seq !== loadSeqRef.current) return;
        if (deletedBookIdsRef.current.has(bookId)) return;
        if (!fullBook) {
          // C-12：幽灵 bookMeta（meta 存在但 books 记录缺失）会让点击书架永久
          // 无反应。提示用户并通过串行写队列清掉脏条目（不能直接调
          // StorageService，否则会绕过“先写后删”的排序保证）。
          showToast('该书籍数据已损坏，已从书架移除');
          try {
            await enqueueBookSave(() => StorageService.deleteBook(bookId));
          } catch (err) {
            console.error('Failed to remove corrupt book record:', err);
          }
          await refreshBooks();
          return;
        }
        // M1：打开时以 bookMeta 的进度为准覆盖 books 旧值
        fullBook = applyBookMetaProgress(fullBook, latestMeta);

        // 1. Load book content immediately so viewing is not blocked
        if (
          (fullBook.format === 'markdown' || fullBook.format === 'txt') &&
          typeof fullBook.rawContent === 'string'
        ) {
          // B-20：KaTeX 动态 chunk 必须在同步 parseMarkdown 之前就绪。
          if (fullBook.format === 'markdown') {
            await preloadKatex();
            if (seq !== loadSeqRef.current || deletedBookIdsRef.current.has(bookId)) return;
          }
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
          showToast('书籍数据不完整，请重新打开该文件');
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

        // 2. Persist lastReadAt asynchronously in a fault-tolerant manner.
        // B-23：只写 bookMeta——books 大记录（50MB rawContent / epubBlob）不重写。
        try {
          await enqueueBookSave(() => StorageService.saveBookMeta(bookToSave));
        } catch (e) {
          console.error('Failed to update lastReadAt for book:', e);
          // C-69：select 的元数据保存失败不能静默
          showToast('书籍保存失败，请重试');
        }

        if (seq !== loadSeqRef.current) return;
        await refreshBooks(seq);
      } finally {
        // 只清除自己登记的在途标记，避免覆盖更新一轮 select 的登记。
        if (inFlightBookIdRef.current === bookId) {
          inFlightBookIdRef.current = null;
        }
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
      refreshBooks,
    ],
  );

  const handleDeleteBook = useCallback(
    async (bookId: string): Promise<boolean> => {
      // Tombstone the id immediately: even if a select later increments the load
      // sequence, it must never resurrect this book.
      deletedBookIdsRef.current.add(bookId);
      // C-27：只定向失效「被删书自身在途的 select」——无条件 loadSeqRef++ 会把
      // 与本次删除无关的在途打开（另一本书、启动文件触发）一起静默作废。
      // 对目标书自身的失效不能由墓碑替代：loadEpubBlob 可能已先提交
      // setCurrentBook/setOpenSequence，需要靠 seq 作废并阻止后续写。
      if (inFlightBookIdRef.current === bookId) {
        loadSeqRef.current++;
      }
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
        if (isWriteTimeoutError(err)) {
          // C-28：超时只说明本次等待放弃，事务可能已 abort、也可能迟到落库，
          // 结果是未知的。保留墓碑防止已删书被在途 select 复活，并重新读库
          // 同步真实状态；不能当作“删除失败”回滚墓碑。
          console.error('Delete book timed out, result unknown:', err);
          showToast('删除超时，结果未知');
          await refreshBooks();
          return false;
        }
        console.error('Failed to delete book from storage:', err);
        // The delete failed, so the shelf entry still exists and must remain
        // selectable. Do not leave a permanent tombstone behind.
        clearTombstone(bookId);
        showToast('删除书籍失败，请稍后重试');
        return false;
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
      return true;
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
