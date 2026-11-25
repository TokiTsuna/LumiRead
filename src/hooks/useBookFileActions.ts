import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { BookData, BookFormat, BookMetadata } from '../types/reader';
import type { ElectronFilePayload } from '@/types/electron';
import {
  StorageService,
  StorageUnavailableError,
  WriteAbortedError,
  type StagedBookProgress,
} from '../services/storage';
import type { useBookContentLoader } from '@/hooks/useBookContentLoader';
import { cleanupEpubBlobUrls } from '../services/epubParser';
import { preloadKatex } from '../services/markdown/math';
import { clearChapterSearchCache } from '../services/search';
import { clearMermaidCache } from '@/services/mermaidService';
import { clearMarkdownBookState } from '@/hooks/useMarkdownBookState';
import { SAMPLE_MARKDOWN } from '../assets/sampleMarkdown';
import { createSampleEpubBlob } from '../assets/sampleEpub';
import { decodeTextBuffer } from '../../shared/textEncoding';
import { computeTextFingerprintForFile, computeBufferFingerprint } from '../utils/fileFingerprint';
import { buildBookMetadata } from '../utils/bookMetadata';
import { showToast } from '../utils/toastBus';
import { WriteTimeoutError } from '../utils/writeQueue';
import {
  LOCAL_BOOK_CACHE_LIMIT_BYTES,
  readStoredBookSource,
  shouldCacheBookContent,
  type BookSource,
} from '@/services/bookSource';

/** M1：落在 bookMeta 的进度优先，旧 books 中未迁移的可选字段保留。 */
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

export interface PendingProgressSnapshot {
  bookId: string;
  progress: number;
  currentLocation?: string;
  chapterIndex?: number;
}

/** M2：复制后合并同书进度（pending > live > 已读取的 BookData）。 */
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

type OpenOptions = { keepPendingAnchor?: boolean };
export interface HandleFileLoadedOptions {
  source?: 'drop' | 'input';
}
type ResolvedBookContent = { kind: 'text'; text: string } | { kind: 'epub'; bytes: ArrayBuffer };

interface BookFileInput {
  name: string;
  sourcePath?: string;
  sourceToken?: string;
  contentFingerprint?: string;
  legacyTextFingerprint?: string;
  persistence?: ElectronFilePayload['persistence'];
  isBinary?: boolean;
  fileSize?: number;
  readContent(isEpub: boolean): Promise<ResolvedBookContent | null>;
}

interface InFlightRequest {
  bookId?: string;
  controller: AbortController;
}

interface BookOpenRequest {
  seq: number;
  isCurrent(): boolean;
  canConfirmSave(): boolean;
  bindBookId(bookId: string): boolean;
}

interface DeletedBook {
  through: number;
  sourcePath?: string;
  contentFingerprint?: string;
}

function inputFromPayload(payload: ElectronFilePayload): BookFileInput {
  return {
    name: payload.name,
    sourcePath: payload.path,
    sourceToken: payload.sourceToken,
    fileSize: payload.fileSize,
    contentFingerprint: payload.contentFingerprint,
    legacyTextFingerprint: payload.isBinary ? undefined : payload.legacyTextFingerprint,
    persistence: payload.persistence,
    isBinary: payload.isBinary,
    async readContent(isEpub) {
      if (isEpub && payload.isBinary && payload.data !== undefined)
        return { kind: 'epub', bytes: payload.data };
      if (!isEpub && !payload.isBinary && typeof payload.content === 'string')
        return { kind: 'text', text: payload.content };
      showToast(isEpub ? '无法读取 EPUB 文件内容' : '无法读取文本文件内容');
      return null;
    },
  };
}

function getInputFormat({ name, isBinary }: BookFileInput): BookFormat | null {
  const ext = name.split('.').pop()?.toLowerCase();
  if (isBinary || ext === 'epub') return 'epub';
  if (ext === 'txt') return 'txt';
  if (ext === 'md' || ext === 'markdown') return 'markdown';
  return null;
}

async function resolveBookIdentity(input: BookFileInput, fingerprint: string) {
  const identityFingerprint = input.legacyTextFingerprint ?? fingerprint;
  const bookId = 'book-' + identityFingerprint;
  if (input.sourcePath) {
    const byPath = await StorageService.getBookMetaByPath(input.sourcePath);
    // 内容变化时不继承其他书的进度和标注。
    if (
      byPath &&
      (byPath.contentFingerprint === fingerprint ||
        byPath.contentFingerprint === identityFingerprint ||
        (byPath.contentFingerprint === undefined && byPath.id === bookId))
    ) {
      return { bookId: byPath.id, existing: byPath };
    }
  }
  return { bookId, existing: await StorageService.getBookMeta(bookId) };
}

function shouldKeepOfflineCopy(
  meta: BookMetadata,
  contentBytes: number,
  persistence?: BookFileInput['persistence'],
): boolean {
  // 与 StorageService.saveBook 的裁剪规则一致：实际持久化大小可能大于源文件大小。
  return (
    shouldCacheBookContent(meta, persistence) &&
    shouldCacheBookContent({ ...meta, fileSize: Math.max(meta.fileSize, contentBytes) })
  );
}

async function readDiskSource(meta: BookMetadata): Promise<BookSource | undefined> {
  // 只探测磁盘：空值只用于识别缓存分支，不会交给解析器。
  // readStoredBookSource 仍负责 fileFingerprint 校验；内容不符直接报错，不回退。
  const probe = await readStoredBookSource({
    ...meta,
    ...(meta.format === 'epub' ? { epubBlob: new Blob() } : { rawContent: '' }),
  });
  return probe.cachedFallback ? undefined : probe;
}

export interface UseBookFileActionsOptions {
  sessionRefs: {
    loadSeqRef: { current: number };
    deletedBookIdsRef: { current: Set<string> };
    currentBookRef: { current: BookMetadata | null };
    activeBlobUrlsRef: { current: string[] };
    pendingProgressRef: { current: PendingProgressSnapshot | null };
    hiddenFileInputRef: { current: HTMLInputElement | null };
  };
  shelfBooks?: readonly BookMetadata[];
  stateActions: {
    updateBookList: Dispatch<SetStateAction<BookMetadata[]>>;
    clearPendingAnchor(): void;
    cancelBookLoad(): void;
    finishContentLoad?(): void;
    resetReaderSession(): void;
  };
  loaderActions: ReturnType<typeof useBookContentLoader>;
  persistence: {
    flushPendingProgress(bookId?: string): Promise<void>;
    enqueueBookSave(save: (signal?: AbortSignal) => Promise<void>, book?: BookData): Promise<void>;
    discardPendingProgress?(bookId: string): void;
  };
  limits: {
    maxWebEpubSizeBytes: number;
    maxWebTextSizeBytes: number;
  };
}

export function useBookFileActions(options: UseBookFileActionsOptions) {
  const {
    shelfBooks,
    persistence: { flushPendingProgress, enqueueBookSave, discardPendingProgress },
    loaderActions: { loadMarkdownContent, loadEpubBlob },
    sessionRefs: {
      loadSeqRef,
      deletedBookIdsRef,
      currentBookRef,
      activeBlobUrlsRef,
      pendingProgressRef,
      hiddenFileInputRef,
    },
    stateActions: {
      updateBookList,
      clearPendingAnchor,
      cancelBookLoad,
      finishContentLoad,
      resetReaderSession,
    },
    limits: { maxWebEpubSizeBytes, maxWebTextSizeBytes },
  } = options;

  const inFlightRequests = useRef(new Map<number, InFlightRequest>());
  const deletingIds = useRef(new Set<string>());
  // 导入可能到读完 fileFingerprint 才知道 id，故还需比对删除时的请求序号。
  const deletedBooks = useRef(new Map<string, DeletedBook>());
  const shelfRefresh = useRef({ version: 0 });
  const shelfBooksRef = useRef(shelfBooks);
  useLayoutEffect(() => {
    shelfBooksRef.current = shelfBooks;
  }, [shelfBooks]);
  useEffect(() => {
    const requests = inFlightRequests.current;
    const refresh = shelfRefresh.current;
    return () => {
      for (const request of requests.values()) request.controller.abort();
      requests.clear();
      refresh.version++;
    };
  }, []);

  const runOpen = useCallback(
    async (
      work: (request: BookOpenRequest) => Promise<void>,
      {
        bookId,
        reopen = false,
        opts,
      }: { bookId?: string; reopen?: boolean; opts?: OpenOptions } = {},
    ): Promise<void> => {
      if (
        bookId &&
        (deletingIds.current.has(bookId) || (!reopen && deletedBookIdsRef.current.has(bookId)))
      )
        return;
      const seq = ++loadSeqRef.current;
      const entry: InFlightRequest = { bookId, controller: new AbortController() };
      inFlightRequests.current.set(seq, entry);
      if (!opts?.keepPendingAnchor) clearPendingAnchor();
      const canConfirmSave = () =>
        !entry.controller.signal.aborted &&
        (!entry.bookId ||
          (!deletingIds.current.has(entry.bookId) &&
            seq > (deletedBooks.current.get(entry.bookId)?.through ?? -1) &&
            (reopen || !deletedBookIdsRef.current.has(entry.bookId))));
      const isCurrent = () => seq === loadSeqRef.current && canConfirmSave();
      try {
        await flushPendingProgress(bookId);
        if (isCurrent())
          await work({
            seq,
            isCurrent,
            canConfirmSave,
            bindBookId(id) {
              entry.bookId = id;
              return isCurrent();
            },
          });
      } finally {
        inFlightRequests.current.delete(seq);
        if (seq === loadSeqRef.current && !entry.controller.signal.aborted) finishContentLoad?.();
      }
    },
    [loadSeqRef, clearPendingAnchor, flushPendingProgress, finishContentLoad, deletedBookIdsRef],
  );

  const refreshBooks = useCallback(
    async (request?: BookOpenRequest): Promise<void> => {
      const version = ++shelfRefresh.current.version;
      try {
        const books = await StorageService.getAllBooks();
        if (version === shelfRefresh.current.version && (!request || request.isCurrent())) {
          updateBookList(books);
        }
      } catch (error) {
        if (version !== shelfRefresh.current.version || (request && !request.isCurrent())) return;
        console.error('Failed to refresh books list:', error);
        showToast('书架刷新失败，请重试');
      }
    },
    [updateBookList],
  );

  const persistLoadedBook = useCallback(
    async (
      request: BookOpenRequest,
      book: BookData,
      {
        metaOnly = false,
        preserveSource,
        stagedProgress,
        failureMessage = '书籍保存失败，本次打开不会被记录到书架',
      }: {
        metaOnly?: boolean;
        preserveSource?: BookMetadata;
        stagedProgress?: StagedBookProgress;
        failureMessage?: string;
      } = {},
    ): Promise<void> => {
      if (!request.isCurrent()) return;
      let committed = false;
      try {
        await enqueueBookSave(
          async signal => {
            if (!request.isCurrent()) return;
            const toSave = buildBookToSave(
              book,
              currentBookRef.current,
              pendingProgressRef.current,
              Date.now(),
            );
            if (preserveSource)
              await StorageService.saveBookMeta(
                applyBookMetaProgress(preserveSource, toSave),
                signal,
              );
            else if (metaOnly) await StorageService.saveBookMeta(toSave, signal);
            else await StorageService.saveBook(toSave, signal);
            signal?.throwIfAborted();
            // 切换阅读会话不撤销已提交的写入；删除或卸载则作废本次确认。
            committed = request.canConfirmSave();
            if (committed) {
              if (stagedProgress) StorageService.clearPendingProgress(book.id, stagedProgress);
              deletedBookIdsRef.current.delete(book.id);
              deletedBooks.current.delete(book.id);
            }
          },
          metaOnly || preserveSource ? undefined : book,
        );
      } catch (error) {
        if (request.isCurrent()) {
          console.error('Failed to save opened book:', error);
          showToast(failureMessage);
        }
      }
      if (committed) await refreshBooks();
      else if (request.isCurrent()) await refreshBooks(request);
    },
    [enqueueBookSave, currentBookRef, pendingProgressRef, deletedBookIdsRef, refreshBooks],
  );

  const ingestResolvedBook = useCallback(
    async (input: BookFileInput, request: BookOpenRequest): Promise<void> => {
      const format = getInputFormat(input);
      if (!format) {
        showToast('仅支持打开 .md, .markdown, .epub, .txt 格式文件');
        return;
      }
      const isEpub = format === 'epub';
      const maxSize = isEpub ? maxWebEpubSizeBytes : maxWebTextSizeBytes;
      if (input.fileSize !== undefined && input.fileSize > maxSize) {
        showToast(
          isEpub ? 'EPUB 文件过大（超过 500MB），无法打开' : '文本文件过大（超过 50MB），无法打开',
        );
        return;
      }

      let content: ResolvedBookContent;
      let fingerprint: string;
      try {
        const resolved = await input.readContent(isEpub);
        if (!resolved || !request.isCurrent()) return;
        content = resolved;
        fingerprint =
          input.contentFingerprint ??
          (content.kind === 'epub'
            ? await computeBufferFingerprint(content.bytes)
            : await computeTextFingerprintForFile(content.text, input.name, content.text.length));
      } catch (error) {
        if (request.isCurrent()) {
          console.error('Failed to read or fingerprint file:', error);
          showToast('文件内容读取失败，无法打开');
        }
        return;
      }
      if (!request.isCurrent()) return;
      const { bookId, existing } = await resolveBookIdentity(input, fingerprint);
      if (!request.bindBookId(bookId)) return;
      // by-sourcePath 可能在读指纹期间被级联删除，不能因此把原书改用默认 id 复活。
      if (input.sourcePath) {
        for (const [id, deleted] of deletedBooks.current) {
          if (
            (deletingIds.current.has(id) || request.seq <= deleted.through) &&
            deleted.sourcePath === input.sourcePath &&
            deleted.contentFingerprint !== undefined &&
            (deleted.contentFingerprint === fingerprint ||
              deleted.contentFingerprint === input.legacyTextFingerprint)
          )
            return;
        }
      }
      const staged = StorageService.getPendingProgress(bookId)[0];
      const reconciledExisting =
        existing && staged && staged.updatedAt > (existing.lastReadAt ?? 0)
          ? {
              ...existing,
              readingProgress: staged.progress,
              lastReadAt: staged.updatedAt,
              ...(staged.currentLocation !== undefined
                ? { currentLocation: staged.currentLocation }
                : {}),
              ...(staged.chapterIndex !== undefined
                ? { currentChapterIndex: staged.chapterIndex }
                : {}),
            }
          : existing;
      const metadata: BookMetadata = {
        ...buildBookMetadata({
          id: bookId,
          title: input.name.replace(/\.[^/.]+$/, ''),
          format,
          fileSize:
            input.fileSize ??
            (content.kind === 'epub' ? content.bytes.byteLength : content.text.length),
          existing: reconciledExisting,
          sourcePath: input.sourcePath,
        }),
        contentFingerprint: fingerprint,
        sourceToken:
          input.sourceToken ??
          (input.sourcePath === undefined || input.sourcePath === reconciledExisting?.sourcePath
            ? reconciledExisting?.sourceToken
            : undefined),
      };
      const contentBytes =
        content.kind === 'epub' ? content.bytes.byteLength : content.text.length * 2;
      const cacheCopy = shouldKeepOfflineCopy(metadata, contentBytes, input.persistence);
      const preserveExisting = !cacheCopy && input.persistence === 'session';
      const policyMatches =
        reconciledExisting?.contentFingerprint === fingerprint &&
        // 大文件的无凭证记录可能是旧离线副本，也可能是仅会话引用，不能假设有正文。
        (!reconciledExisting.sourcePath ||
          reconciledExisting.sourceToken ||
          reconciledExisting.fileSize <= LOCAL_BOOK_CACHE_LIMIT_BYTES) &&
        cacheCopy === shouldKeepOfflineCopy(reconciledExisting, contentBytes);
      const hasStoredRecord =
        reconciledExisting && (preserveExisting || policyMatches)
          ? await StorageService.hasBook(bookId)
          : false;
      const metaOnly = !!policyMatches && hasStoredRecord;
      const preserveSource = preserveExisting && hasStoredRecord ? reconciledExisting : undefined;
      if (!request.isCurrent()) return;

      const bookToOpen = preserveSource
        ? { ...preserveSource, lastReadAt: metadata.lastReadAt }
        : metadata;
      let bookData: BookData;
      if (content.kind === 'epub') {
        const loaded = await loadEpubBlob(content.bytes, bookToOpen, request.seq);
        if (!loaded || !request.isCurrent()) return;
        bookData =
          cacheCopy && !metaOnly
            ? { ...loaded, epubBlob: new Blob([content.bytes], { type: 'application/epub+zip' }) }
            : loaded;
      } else {
        if (format === 'markdown') await preloadKatex();
        if (!request.isCurrent() || !loadMarkdownContent(content.text, bookToOpen, request.seq))
          return;
        bookData =
          cacheCopy && !metaOnly ? { ...bookToOpen, rawContent: content.text } : bookToOpen;
      }
      if (!cacheCopy && input.persistence === 'session' && !preserveSource) {
        showToast('此文件仅在本次阅读中打开；从书架重开时请使用“打开文件”重新定位');
      }
      await persistLoadedBook(request, bookData, {
        metaOnly,
        preserveSource,
        stagedProgress: reconciledExisting !== existing ? staged : undefined,
      });
    },
    [
      loadMarkdownContent,
      loadEpubBlob,
      persistLoadedBook,
      maxWebEpubSizeBytes,
      maxWebTextSizeBytes,
    ],
  );

  const openFilePayload = useCallback(
    (payload: ElectronFilePayload): Promise<void> =>
      runOpen(request => ingestResolvedBook(inputFromPayload(payload), request), { reopen: true }),
    [runOpen, ingestResolvedBook],
  );

  const handleFileLoaded = useCallback(
    (file: File, opts?: HandleFileLoadedOptions): Promise<void> =>
      runOpen(
        async request => {
          const source = opts?.source ?? 'drop';
          const openDroppedFile = window.electronAPI?.openDroppedFile;
          const needsTrustedDrop =
            source === 'drop' &&
            file.size > LOCAL_BOOK_CACHE_LIMIT_BYTES &&
            openDroppedFile !== undefined;
          if (needsTrustedDrop) {
            let payload: ElectronFilePayload | null;
            try {
              payload = await openDroppedFile(file);
            } catch (error) {
              if (request.isCurrent()) {
                console.error('Failed to open dropped file via Electron:', error);
                showToast('无法读取此大文件，请使用“打开文件”选择本地文件');
              }
              return;
            }
            if (!request.isCurrent()) return;
            if (payload) return ingestResolvedBook(inputFromPayload(payload), request);
          }
          return ingestResolvedBook(
            {
              name: file.name,
              fileSize: file.size,
              async readContent(isEpub) {
                if (needsTrustedDrop) {
                  showToast('无法读取此大文件，请使用“打开文件”选择本地文件');
                  return null;
                }
                const bytes = await file.arrayBuffer();
                return isEpub
                  ? { kind: 'epub', bytes }
                  : { kind: 'text', text: decodeTextBuffer(bytes).text };
              },
            },
            request,
          );
        },
        { reopen: true },
      ),
    [runOpen, ingestResolvedBook],
  );

  const handleOpenFilePicker = useCallback(async () => {
    // 原生对话框失败才回退 Web 选择框；加载失败不能再弹一次选择框。
    if (!window.electronAPI?.openNativeFileDialog) {
      hiddenFileInputRef.current?.click();
      return;
    }
    let payload: ElectronFilePayload | null;
    try {
      payload = await window.electronAPI.openNativeFileDialog();
    } catch (error) {
      console.error('Failed to open native file dialog, falling back to web file input:', error);
      hiddenFileInputRef.current?.click();
      return;
    }
    if (!payload) return;
    try {
      await openFilePayload(payload);
    } catch (error) {
      console.error('Failed to open selected file from native dialog:', error);
      showToast('打开文件失败，请重试');
    }
  }, [openFilePayload, hiddenFileInputRef]);

  const openSample = useCallback(
    (format: 'markdown' | 'epub'): Promise<void> => {
      const isEpub = format === 'epub';
      const bookId = isEpub ? 'sample-suntzu-art-of-war' : 'sample-lumi-markdown-guide';
      return runOpen(
        async request => {
          let existing: BookMetadata | undefined;
          try {
            existing = await StorageService.getBookMeta(bookId);
            if (!existing && request.isCurrent()) existing = await StorageService.getBook(bookId);
          } catch (error) {
            if (request.isCurrent()) {
              console.error('Failed to load sample book:', error);
              showToast('示例读取失败，请重试');
            }
            return;
          }
          if (!request.isCurrent()) return;
          const now = Date.now();
          const metadata: BookMetadata = existing
            ? { ...existing, lastReadAt: now }
            : {
                id: bookId,
                title: isEpub ? '《孙子兵法精读》经典珍藏版' : 'LumiRead 阅读指南与功能演示',
                author: isEpub ? '孙武' : 'LumiRead Team',
                format,
                fileSize: SAMPLE_MARKDOWN.length,
                addedAt: now,
                lastReadAt: now,
                readingProgress: 0,
              };
          if (!isEpub) {
            await preloadKatex();
            if (
              request.isCurrent() &&
              loadMarkdownContent(SAMPLE_MARKDOWN, metadata, request.seq)
            ) {
              await persistLoadedBook(request, { ...metadata, rawContent: SAMPLE_MARKDOWN });
            }
            return;
          }
          let epubBlob: Blob;
          try {
            epubBlob = await createSampleEpubBlob();
          } catch (error) {
            if (request.isCurrent()) {
              console.error('Failed to create sample EPUB blob:', error);
              showToast('示例 EPUB 生成失败，请重试');
            }
            return;
          }
          if (!request.isCurrent()) return;
          const loaded = await loadEpubBlob(
            epubBlob,
            { ...metadata, fileSize: epubBlob.size },
            request.seq,
          );
          if (loaded) await persistLoadedBook(request, { ...loaded, epubBlob });
        },
        { bookId, reopen: true },
      );
    },
    [runOpen, loadMarkdownContent, loadEpubBlob, persistLoadedBook],
  );

  const handleOpenSampleMd = useCallback(() => openSample('markdown'), [openSample]);
  const handleOpenSampleEpub = useCallback(() => openSample('epub'), [openSample]);

  const handleSelectBook = useCallback(
    (bookId: string, opts?: OpenOptions): Promise<void> =>
      runOpen(
        async request => {
          let latestMeta: BookMetadata | undefined;
          let book: BookData | undefined;
          let source: BookSource | undefined;
          let triedDisk = false;
          try {
            latestMeta = await StorageService.getBookMeta(bookId);
            if (!request.isCurrent()) return;
            if (
              latestMeta?.sourcePath &&
              latestMeta.sourceToken &&
              window.electronAPI?.readSourceFile
            ) {
              triedDisk = true;
              try {
                source = await readDiskSource(latestMeta);
              } catch (error) {
                if (request.isCurrent())
                  showToast(
                    error instanceof Error ? error.message : '读取书籍失败，请重新定位文件',
                  );
                return;
              }
              if (!request.isCurrent()) return;
            }
            book = source ? latestMeta : await StorageService.getBook(bookId);
          } catch (error) {
            if (!request.isCurrent()) return;
            console.error('Failed to load book from storage:', error);
            showToast(
              error instanceof StorageUnavailableError
                ? '本地存储不可用，暂时无法打开书籍，请重启应用后重试'
                : '打开书籍失败，请稍后重试',
            );
            return;
          }
          if (!request.isCurrent()) return;
          if (!book) {
            try {
              await enqueueBookSave(async signal => {
                if (request.isCurrent()) await StorageService.deleteBook(bookId, signal);
              });
              if (request.isCurrent()) showToast('该书籍数据已损坏，已从书架移除');
            } catch (error) {
              console.error('Failed to remove corrupt book record:', error);
              if (request.isCurrent()) showToast('该书籍数据已损坏，无法从书架移除');
            }
            if (request.isCurrent()) await refreshBooks(request);
            return;
          }
          const fallback = triedDisk && !source;
          if (!source && latestMeta) {
            // 轻量更新后 books 可能同时保留旧路径、旧标题和旧进度；只取正文及旧版缺省位置。
            book = {
              ...latestMeta,
              rawContent: book.rawContent,
              epubBlob: book.epubBlob,
              currentLocation: latestMeta.currentLocation ?? book.currentLocation,
              currentChapterIndex: latestMeta.currentChapterIndex ?? book.currentChapterIndex,
            };
          }
          try {
            // 已探测过磁盘，不要在离线回退中重复调用 IPC。
            source ??= await readStoredBookSource(
              triedDisk ? { ...book, sourceToken: undefined } : book,
            );
          } catch (error) {
            if (request.isCurrent())
              showToast(error instanceof Error ? error.message : '读取书籍失败，请重新定位文件');
            return;
          }
          if (!request.isCurrent()) return;
          if (source.cachedFallback || fallback) {
            showToast('原文件无法访问，已使用离线缓存；可重新打开文件更新位置');
          }
          if (source.kind === 'text') {
            if (book.format === 'markdown') await preloadKatex();
            if (!request.isCurrent() || !loadMarkdownContent(source.text, book, request.seq, opts))
              return;
          } else {
            const loaded = await loadEpubBlob(source.data, book, request.seq, opts);
            if (!loaded) return;
            book = loaded;
          }
          await persistLoadedBook(request, book, {
            metaOnly: true,
            failureMessage: '书籍保存失败，请重试',
          });
        },
        { bookId, opts },
      ),
    [runOpen, enqueueBookSave, loadMarkdownContent, loadEpubBlob, persistLoadedBook, refreshBooks],
  );

  const handleDeleteBook = useCallback(
    async (bookId: string): Promise<boolean> => {
      if (deletingIds.current.has(bookId)) return false;
      const live = currentBookRef.current;
      const known =
        live?.id === bookId ? live : shelfBooksRef.current?.find(book => book.id === bookId);
      const deletion: DeletedBook = {
        through: loadSeqRef.current,
        sourcePath: known?.sourcePath,
        contentFingerprint: known?.contentFingerprint,
      };
      deletingIds.current.add(bookId);
      deletedBookIdsRef.current.add(bookId);
      deletedBooks.current.set(bookId, deletion);
      for (const [seq, request] of inFlightRequests.current) {
        if (request.bookId !== bookId) continue;
        request.controller.abort();
        if (seq === loadSeqRef.current) {
          loadSeqRef.current++;
          cancelBookLoad();
        }
      }
      if (pendingProgressRef.current?.bookId === bookId) pendingProgressRef.current = null;
      discardPendingProgress?.(bookId);
      try {
        await enqueueBookSave(signal => StorageService.deleteBook(bookId, signal));
      } catch (error) {
        if (error instanceof WriteAbortedError || error instanceof WriteTimeoutError) {
          // 兼容结果未知的处理：保留墓碑，只刷新实际磁盘状态。
          console.error('Delete book timed out, result unknown:', error);
          showToast('删除超时，结果未知');
          deletedBooks.current.set(bookId, { ...deletion, through: loadSeqRef.current });
          await refreshBooks();
        } else {
          deletedBookIdsRef.current.delete(bookId);
          deletedBooks.current.delete(bookId);
          console.error('Failed to delete book from storage:', error);
          showToast('删除书籍失败，请稍后重试');
        }
        return false;
      } finally {
        deletingIds.current.delete(bookId);
      }

      // 删除期间尚未获得 id 的导入也不能复活这本书。
      deletedBooks.current.set(bookId, { ...deletion, through: loadSeqRef.current });
      clearMarkdownBookState(bookId);
      if (currentBookRef.current?.id === bookId) {
        if (!inFlightRequests.current.has(loadSeqRef.current)) clearPendingAnchor();
        clearChapterSearchCache();
        clearMermaidCache();
        cleanupEpubBlobUrls(activeBlobUrlsRef.current);
        activeBlobUrlsRef.current = [];
        resetReaderSession();
      }
      updateBookList(books => books.filter(book => book.id !== bookId));
      await refreshBooks();
      return true;
    },
    [
      enqueueBookSave,
      loadSeqRef,
      deletedBookIdsRef,
      cancelBookLoad,
      clearPendingAnchor,
      pendingProgressRef,
      discardPendingProgress,
      currentBookRef,
      activeBlobUrlsRef,
      resetReaderSession,
      refreshBooks,
      updateBookList,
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
