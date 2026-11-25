import React, {
  createContext,
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  useContext,
  useLayoutEffect,
  ReactNode,
} from 'react';
import { BookData, BookMetadata, TocItem } from '../types/reader';
import { ElectronFilePayload } from '../types/electron';
import {
  computeBookWriteTimeoutMs,
  StorageService,
  StorageUnavailableError,
  type StagedBookProgress,
} from '@/services/storage';
import type { MarkdownParseResult } from '../services/markdownParser';
import { cleanupEpubBlobUrls, type EpubParseResult } from '../services/epubParser';
import { clearChapterSearchCache } from '@/services/search';
import { clearMermaidCache } from '@/services/mermaidService';
import { libraryWriteQueue } from '@/utils/writeQueue';
import type { BookSession } from '@/utils/withBookGuard';
import { showToast } from '../utils/toastBus';
import { useTocNavigation } from '../hooks/useTocNavigation';
import {
  useBookContentLoader,
  type BookOpenCommit,
  type LatestBookProgress,
} from '@/hooks/useBookContentLoader';
import { useBookFileActions } from '../hooks/useBookFileActions';
import { UIContext } from '@/contexts/UIContext';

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
  loadMarkdownContent: (
    rawText: string,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: { keepPendingAnchor?: boolean },
  ) => boolean;
  loadEpubBlob: (
    blob: Blob | ArrayBuffer | Uint8Array,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: { keepPendingAnchor?: boolean },
  ) => Promise<BookMetadata | null>;
  openFilePayload: (payload: ElectronFilePayload) => Promise<void>;
  handleFileLoaded: (file: File, opts?: { source?: 'drop' | 'input' }) => Promise<void>;
  handleOpenFilePicker: () => Promise<void>;
  handleOpenSampleMd: () => Promise<void>;
  handleOpenSampleEpub: () => Promise<void>;
  handleSelectBook: (bookId: string, opts?: { keepPendingAnchor?: boolean }) => Promise<void>;
  /**
   * C-20：返回是否真正删除成功，供 Sidebar 在确认对话框中区分「成功提示」与
   * 「handler 已自行提示的失败路径」。
   */
  handleDeleteBook: (bookId: string) => Promise<boolean>;
  setCurrentChapterIndex: (index: number | ((prev: number) => number)) => void;
  setActiveTocId: (id: string | null) => void;
  /**
   * 逃生出口（B-32）：局部 ErrorBoundary 的 fallback 可把当前书置空回到书架，
   * 而不必重载整个页面。传入 null 即退出当前阅读会话。
   */
  setCurrentBook: React.Dispatch<React.SetStateAction<BookMetadata | null>>;
  resetReaderSession: () => void;
  sessionEpoch: number;
  getBookSession: () => BookSession | undefined;
  persistProgress: (progress: number, currentLocation?: string, chapterIndex?: number) => void;
  selectTocItem: (item: TocItem) => void;
  pendingAnchor: string | null;
  setPendingAnchor: (anchor: string | null) => void;
  openSequence: number;
}

export const MAX_WEB_EPUB_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_WEB_TEXT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

export const ReaderContext = createContext<ReaderContextType | undefined>(undefined);

/** 兼容旧调用者：显式确认 flush 的失败，不用于新代码的纯屏障。 */
export async function settleQueueFailureForBarrier(
  queue: Pick<typeof libraryWriteQueue, 'flush'> = libraryWriteQueue,
): Promise<void> {
  try {
    await queue.flush();
  } catch (error) {
    console.warn('A library write failure was already reported by its task:', error);
  }
}

interface ProgressWrite {
  snapshot: StagedBookProgress;
  sessionEpoch: number;
}

function applySavedProgress(book: BookMetadata, snapshot: StagedBookProgress): BookMetadata {
  if (book.id !== snapshot.bookId) return book;
  const currentLocation = snapshot.currentLocation ?? book.currentLocation;
  const currentChapterIndex = snapshot.chapterIndex ?? book.currentChapterIndex;
  if (
    book.readingProgress === snapshot.progress &&
    book.currentLocation === currentLocation &&
    book.currentChapterIndex === currentChapterIndex
  )
    return book;
  return {
    ...book,
    readingProgress: snapshot.progress,
    currentLocation,
    currentChapterIndex,
    lastReadAt: Math.max(book.lastReadAt, snapshot.updatedAt),
  };
}

export const ReaderProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const settings = useContext(UIContext)?.settings;
  const [books, setBooks] = useState<BookMetadata[]>([]);
  const shelfRevision = useRef(0);
  const updateBookList = useCallback((next: React.SetStateAction<BookMetadata[]>) => {
    shelfRevision.current++;
    setBooks(next);
  }, []);
  const [currentBook, setCurrentBookState] = useState<BookMetadata | null>(null);
  const [sessionEpoch, setSessionEpoch] = useState(0);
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
  const sessionEpochRef = useRef(0);
  const deletedBookIdsRef = useRef<Set<string>>(new Set());

  const pendingProgressRef = useRef<StagedBookProgress | null>(null);
  // 已入队不等于已提交；关闭页面时也要暂存被慢写阻塞的进度。
  const progressWritesRef = useRef(new Map<string, ProgressWrite>());
  // 每本书至多保持一个在途排空任务，执行时读取最新快照，避免高频滚动灌满写队列。
  const inFlightProgressBooksRef = useRef(new Set<string>());
  const recoveringProgressIds = useRef(new Set<string>());
  const lastProgressIntentAt = useRef(0);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mountedRef = useRef(true);
  const lastProgressFailToastAtRef = useRef<number>(0);

  const updateCurrentBook = useCallback((book: BookMetadata | null) => {
    currentBookRef.current = book;
    setCurrentBookState(book);
  }, []);
  const advanceSessionEpoch = useCallback(() => setSessionEpoch(++sessionEpochRef.current), []);
  const getBookSession = useCallback((): BookSession | undefined => {
    const bookId = currentBookRef.current?.id;
    return bookId ? { bookId, sessionEpoch: sessionEpochRef.current } : undefined;
  }, []);

  const reportWriteFailure = useCallback((err: unknown) => {
    console.error('Failed to persist reading data:', err);
    const now = Date.now();
    if (now - lastProgressFailToastAtRef.current > 10000) {
      lastProgressFailToastAtRef.current = now;
      showToast('部分阅读数据保存失败，请稍后重试');
    }
  }, []);

  const writePendingProgress = useCallback(
    async (bookId: string, signal: AbortSignal): Promise<ProgressWrite | undefined> => {
      const writes = progressWritesRef.current;
      const write = writes.get(bookId);
      if (!write || deletedBookIdsRef.current.has(bookId)) return undefined;
      const snapshot = write.snapshot;
      const { progress, currentLocation, chapterIndex, updatedAt } = snapshot;

      try {
        await StorageService.updateProgress(bookId, progress, currentLocation, chapterIndex, {
          updatedAt,
          signal,
        });
        signal.throwIfAborted();
        if (deletedBookIdsRef.current.has(bookId)) return write;
        StorageService.clearPendingProgress(bookId, snapshot);
        lastActualSaveAtRef.current = Date.now();
        if (writes.get(bookId) === write) {
          writes.delete(bookId);
          if (pendingProgressRef.current === snapshot) pendingProgressRef.current = null;
          if (writes.size === 0 && persistTimerRef.current !== null) {
            clearTimeout(persistTimerRef.current);
            persistTimerRef.current = null;
          }
        }

        const live = currentBookRef.current;
        if (live && write.sessionEpoch === sessionEpochRef.current) {
          const updated = applySavedProgress(live, snapshot);
          if (updated !== live) updateCurrentBook(updated);
        }
        setBooks(prev => {
          const index = prev.findIndex(book => book.id === bookId);
          if (index === -1) return prev;
          const updated = applySavedProgress(prev[index], snapshot);
          if (updated === prev[index]) return prev;
          const next = prev.slice();
          next[index] = updated;
          return next;
        });
        return write;
      } catch (error) {
        if (writes.get(bookId) === write && !deletedBookIdsRef.current.has(bookId)) {
          StorageService.stagePendingProgress(snapshot);
        }
        throw error;
      }
    },
    [updateCurrentBook],
  );

  const submitPendingProgress = useCallback(() => {
    const submit = () => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      const inFlight = inFlightProgressBooksRef.current;
      for (const [bookId] of progressWritesRef.current) {
        if (inFlight.has(bookId) || deletedBookIdsRef.current.has(bookId)) continue;
        inFlight.add(bookId);
        const snapshotAtEnqueue = progressWritesRef.current.get(bookId);
        let attempted: ProgressWrite | undefined;
        void libraryWriteQueue
          .run(async signal => {
            attempted = progressWritesRef.current.get(bookId);
            await writePendingProgress(bookId, signal);
          })
          .catch(reportWriteFailure)
          .finally(() => {
            inFlight.delete(bookId);
            const latest = progressWritesRef.current.get(bookId);
            const baseline = attempted ?? snapshotAtEnqueue;
            // 写入期间 200ms 防抖已到期且有更新快照时立即补写一次，未到期则等待现有定时器。
            if (
              mountedRef.current &&
              latest &&
              latest !== baseline &&
              !deletedBookIdsRef.current.has(bookId) &&
              persistTimerRef.current === null
            ) {
              submit();
            }
          });
      }
    };
    submit();
  }, [writePendingProgress, reportWriteFailure]);

  const flushPendingProgress = useCallback(async (): Promise<void> => {
    const before = new Map(progressWritesRef.current);
    submitPendingProgress();
    await libraryWriteQueue.flushBarrier();
    // 若首轮写入期间有新快照到达，再排空一轮，确保换书/退出前全部落库而不重跑失败项。
    const hasNewerWrite = Array.from(progressWritesRef.current.entries()).some(
      ([bookId, write]) => !deletedBookIdsRef.current.has(bookId) && before.get(bookId) !== write,
    );
    if (hasNewerWrite) {
      submitPendingProgress();
      await libraryWriteQueue.flushBarrier();
    }
  }, [submitPendingProgress]);

  const discardPendingProgress = useCallback((bookId: string) => {
    if (pendingProgressRef.current?.bookId === bookId) pendingProgressRef.current = null;
    progressWritesRef.current.delete(bookId);
    StorageService.clearPendingProgress(bookId);
  }, []);

  const recoverPendingProgress = useCallback(
    (targetBookId?: string) => {
      for (const snapshot of StorageService.getPendingProgress(targetBookId)) {
        const { bookId } = snapshot;
        const recovering = recoveringProgressIds.current;
        if (
          recovering.has(bookId) ||
          deletedBookIdsRef.current.has(bookId) ||
          progressWritesRef.current.has(bookId)
        )
          continue;
        recovering.add(bookId);
        void libraryWriteQueue
          .run(async signal => {
            if (!deletedBookIdsRef.current.has(bookId) && !progressWritesRef.current.has(bookId)) {
              await StorageService.consumePendingProgress(snapshot, signal);
            }
          })
          .catch(reportWriteFailure)
          .finally(() => recovering.delete(bookId));
      }
    },
    [reportWriteFailure],
  );

  const prepareBookOpen = useCallback(
    (bookId?: string) => {
      if (bookId) recoverPendingProgress(bookId);
      return flushPendingProgress();
    },
    [flushPendingProgress, recoverPendingProgress],
  );

  // 整书与进度、标注、删除共用 libraryWriteQueue；事务期限先到才可安全释放顺序锁。
  const enqueueBookSave = useCallback(
    (save: (signal?: AbortSignal) => Promise<void>, book?: BookData): Promise<void> => {
      return libraryWriteQueue.run(
        save,
        book ? { timeoutMs: computeBookWriteTimeoutMs(book) + 5_000 } : undefined,
      );
    },
    [],
  );

  /**
   * B-18：解析期间可能已产生更新进度（persistProgress → pendingProgressRef，或
   * 已落库后更新的 currentBook）。打开/重开书时 loaders 在提交 currentBook 前用
   * 该回调覆盖点击时的快照，避免 Viewer 按旧位置重挂载并再次写回旧进度。
   */
  const resolveLatestProgress = useCallback((bookId: string): LatestBookProgress | null => {
    const pending = progressWritesRef.current.get(bookId)?.snapshot;
    if (pending && !deletedBookIdsRef.current.has(bookId)) {
      return {
        readingProgress: pending.progress,
        currentLocation: pending.currentLocation,
        currentChapterIndex: pending.chapterIndex,
      };
    }
    const live = currentBookRef.current;
    if (live && live.id === bookId) {
      return {
        readingProgress: live.readingProgress,
        currentLocation: live.currentLocation,
        currentChapterIndex: live.currentChapterIndex,
      };
    }
    return null;
  }, []);

  // Read the latest owned URLs at cleanup time: the loader replaces this array
  // whenever a different book opens, so an effect-time snapshot would leak URLs.
  const releaseActiveBlobUrls = useCallback(() => {
    cleanupEpubBlobUrls(activeBlobUrlsRef.current);
    activeBlobUrlsRef.current = [];
  }, []);

  // Cleanup Blob URLs and pending timers on unmount & flush on pagehide/beforeunload/visibilitychange
  useEffect(() => {
    mountedRef.current = true;
    const handleUnload = () => {
      for (const [bookId, write] of progressWritesRef.current) {
        if (!deletedBookIdsRef.current.has(bookId))
          StorageService.stagePendingProgress(write.snapshot);
      }
      void flushPendingProgress();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') handleUnload();
    };
    window.addEventListener('pagehide', handleUnload);
    window.addEventListener('beforeunload', handleUnload);
    document.addEventListener('visibilitychange', handleVisibilityChange);

    return () => {
      mountedRef.current = false;
      window.removeEventListener('pagehide', handleUnload);
      window.removeEventListener('beforeunload', handleUnload);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      handleUnload();
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      releaseActiveBlobUrls();
    };
  }, [flushPendingProgress, releaseActiveBlobUrls]);

  // Initialize books from IndexedDB
  useEffect(() => {
    let cancelled = false;
    const initialRevision = shelfRevision.current;
    const initBooks = async () => {
      try {
        recoverPendingProgress();
        await libraryWriteQueue.flushBarrier();
        const allBooks = await StorageService.getAllBooks();
        if (!cancelled && initialRevision === shelfRevision.current) setBooks(allBooks);
      } catch (err) {
        // B-09：存储不可用（开库超时等）与普通读取失败区分提示，避免书架永远空白而
        // 用户不知道原因；StorageService 其余方法的行为不变。
        // StrictMode（开发模式）双挂载：首次挂载的 cleanup 已把 cancelled 置 true，
        // 失败提示只能由仍存活的那次加载发出，否则会弹两次「本地存储不可用」。
        if (cancelled) return;
        if (err instanceof StorageUnavailableError) {
          showToast('本地存储不可用，无法读取书架，请重启应用后重试');
        }
        console.error('Failed to load initial books:', err);
      }
    };
    initBooks();
    return () => {
      cancelled = true;
    };
  }, [recoverPendingProgress]);

  const persistProgress = useCallback(
    (progress: number, currentLocation?: string, chapterIndex?: number) => {
      const activeBook = currentBookRef.current;
      if (!activeBook || deletedBookIdsRef.current.has(activeBook.id)) return;
      const bookId = activeBook.id;
      const roundedProgress = Number.isFinite(progress)
        ? Math.max(0, Math.min(100, Math.round(progress * 100) / 100))
        : 0;
      const now = Date.now();
      const updatedAt = Math.max(now, activeBook.lastReadAt + 1, lastProgressIntentAt.current + 1);
      lastProgressIntentAt.current = updatedAt;
      const previous = progressWritesRef.current.get(bookId)?.snapshot;
      const snapshot = {
        bookId,
        progress: roundedProgress,
        currentLocation: currentLocation ?? previous?.currentLocation,
        chapterIndex: chapterIndex ?? previous?.chapterIndex,
        updatedAt,
      };
      pendingProgressRef.current = snapshot;
      progressWritesRef.current.set(bookId, {
        snapshot,
        sessionEpoch: sessionEpochRef.current,
      });

      if (
        !inFlightProgressBooksRef.current.has(bookId) &&
        now - lastActualSaveAtRef.current >= 1500
      ) {
        submitPendingProgress();
      } else {
        if (persistTimerRef.current !== null) clearTimeout(persistTimerRef.current);
        persistTimerRef.current = setTimeout(submitPendingProgress, 200);
      }
    },
    [submitPendingProgress],
  );

  // Loaders submit a complete session instead of coordinating independent reader setters.
  const commitBookOpen = useCallback(
    (commit: BookOpenCommit) => {
      advanceSessionEpoch();
      updateCurrentBook(commit.book);
      setMdParseResult(commit.format === 'text' ? commit.result : null);
      setEpubParseResult(commit.format === 'epub' ? commit.result : null);
      setToc(commit.result.toc);
      setActiveTocId(null);
      setCurrentChapterIndex(commit.chapterIndex);
      setOpenSequence(commit.sequence);
    },
    [advanceSessionEpoch, updateCurrentBook],
  );

  const replaceTextContent = useCallback((result: MarkdownParseResult) => {
    setMdParseResult(result);
    setToc(result.toc);
  }, []);

  const beginContentLoad = useCallback((keepPendingAnchor: boolean) => {
    if (!keepPendingAnchor) setPendingAnchor(null);
    setIsLoading(true);
  }, []);
  const finishContentLoad = useCallback(() => setIsLoading(false), []);
  const clearPendingAnchor = useCallback(() => setPendingAnchor(null), []);
  const cancelBookLoad = useCallback(() => {
    setIsLoading(false);
    setPendingAnchor(null);
  }, []);
  const clearReaderSession = useCallback(() => {
    advanceSessionEpoch();
    updateCurrentBook(null);
    releaseActiveBlobUrls();
    clearChapterSearchCache();
    clearMermaidCache();
    setMdParseResult(null);
    setEpubParseResult(null);
    setToc([]);
    setActiveTocId(null);
    setCurrentChapterIndex(0);
  }, [advanceSessionEpoch, releaseActiveBlobUrls, updateCurrentBook]);

  const resetReaderSession = useCallback(() => {
    loadSeqRef.current++;
    cancelBookLoad();
    void flushPendingProgress();
    clearReaderSession();
  }, [cancelBookLoad, clearReaderSession, flushPendingProgress]);

  const setCurrentBook = useCallback<ReaderContextType['setCurrentBook']>(
    action => {
      const prev = currentBookRef.current;
      const next = typeof action === 'function' ? action(prev) : action;
      if (next === prev) return;
      if (!next) {
        resetReaderSession();
        return;
      }
      if (next.id !== prev?.id) advanceSessionEpoch();
      updateCurrentBook(next);
    },
    [advanceSessionEpoch, resetReaderSession, updateCurrentBook],
  );

  const epubSession = epubParseResult?.session;
  useEffect(
    () =>
      epubSession?.onFatalError(error => {
        if (getBookSession()?.sessionEpoch !== sessionEpoch) return;
        resetReaderSession();
        showToast(error.message);
      }),
    [epubSession, getBookSession, resetReaderSession, sessionEpoch],
  );

  useEffect(() => {
    if (!epubSession || epubParseResult?.activeChapter?.order === currentChapterIndex) return;
    let cancelled = false;
    void epubSession
      .readChapter(currentChapterIndex)
      .then(chapter => {
        if (cancelled) return;
        setEpubParseResult(current =>
          current?.session === epubSession ? { ...current, activeChapter: chapter } : current,
        );
      })
      .catch(error => {
        if (!cancelled && !(error instanceof Error && error.name === 'EpubBudgetExceededError'))
          showToast(`章节读取失败：${error instanceof Error ? error.message : String(error)}`);
      });
    return () => {
      cancelled = true;
    };
  }, [epubSession, epubParseResult?.activeChapter?.order, currentChapterIndex]);

  // Revoke previous resources after the replacement chapter has actually committed to the DOM.
  useLayoutEffect(() => {
    const chapter = epubParseResult?.activeChapter;
    if (chapter?.order === currentChapterIndex) epubSession?.retainChapter(currentChapterIndex);
  }, [epubSession, epubParseResult?.activeChapter, currentChapterIndex]);

  const sessionRefs = {
    loadSeqRef,
    activeBlobUrlsRef,
    deletedBookIdsRef,
    currentBookRef,
    pendingProgressRef,
    hiddenFileInputRef,
  };
  const { loadMarkdownContent, loadEpubBlob } = useBookContentLoader({
    sessionRefs,
    readerState: { settings, currentBookId: currentBook?.id ?? null },
    progress: { resolveLatestProgress },
    stateActions: { beginContentLoad, finishContentLoad, commitBookOpen, replaceTextContent },
  });

  const {
    openFilePayload,
    handleFileLoaded,
    handleOpenFilePicker,
    handleOpenSampleMd,
    handleOpenSampleEpub,
    handleSelectBook,
    handleDeleteBook,
  } = useBookFileActions({
    sessionRefs,
    shelfBooks: books,
    persistence: { flushPendingProgress: prepareBookOpen, enqueueBookSave, discardPendingProgress },
    loaderActions: { loadMarkdownContent, loadEpubBlob },
    stateActions: {
      updateBookList,
      clearPendingAnchor,
      cancelBookLoad,
      finishContentLoad,
      resetReaderSession: clearReaderSession,
    },
    limits: {
      maxWebEpubSizeBytes: MAX_WEB_EPUB_SIZE_BYTES,
      maxWebTextSizeBytes: MAX_WEB_TEXT_SIZE_BYTES,
    },
  });

  const { selectTocItem } = useTocNavigation({
    currentBook,
    epubParseResult,
    currentChapterIndex,
    setCurrentChapterIndex,
    setPendingAnchor,
    setActiveTocId,
  });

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
      setCurrentBook,
      resetReaderSession,
      sessionEpoch,
      getBookSession,
      persistProgress,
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
      setCurrentBook,
      resetReaderSession,
      sessionEpoch,
      getBookSession,
      persistProgress,
      selectTocItem,
    ],
  );

  return <ReaderContext.Provider value={contextValue}>{children}</ReaderContext.Provider>;
};
