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
import { BookMetadata, TocItem } from '../types/reader';
import { ElectronFilePayload } from '../types/electron';
import { StorageService, StorageUnavailableError } from '../services/storage';
import type { MarkdownParseResult } from '../services/markdownParser';
import { cleanupEpubBlobUrls, type EpubParseResult } from '../services/epubParser';
import { serializedWriteQueue } from '../utils/writeQueue';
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
  handleFileLoaded: (file: File) => Promise<void>;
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
  persistProgress: (progress: number, currentLocation?: string, chapterIndex?: number) => void;
  selectTocItem: (item: TocItem) => void;
  pendingAnchor: string | null;
  setPendingAnchor: (anchor: string | null) => void;
  openSequence: number;
}

export const MAX_WEB_EPUB_SIZE_BYTES = 500 * 1024 * 1024; // 500 MB
export const MAX_WEB_TEXT_SIZE_BYTES = 50 * 1024 * 1024; // 50 MB

export const ReaderContext = createContext<ReaderContextType | undefined>(undefined);

/**
 * C-67：等待全局写队列排空，同时吞掉“最近一次失败”的重复上报。
 *
 * serializedWriteQueue 的 failure 与来源无关：高亮/书签/整书保存失败后，
 * 若在 pagehide/换书时用 flush().catch(reportWriteFailure) 消费，用户会看到
 * 误导性的“阅读进度保存失败”。进度写入自己的失败由
 * `run(writePendingProgress).catch(reportWriteFailure)` 上报一次；本屏障只负责
 * 等待与消费，因此既不 reject 也不触发 toast。
 *
 * 导出以便单测（真实队列 + 订阅 toastBus 断言零提示）。
 */
export async function settleQueueFailureForBarrier(
  queue: Pick<typeof serializedWriteQueue, 'flush'> = serializedWriteQueue,
): Promise<void> {
  try {
    await queue.flush();
  } catch (err) {
    console.warn(
      'serializedWriteQueue.flush() consumed a failure that was already reported by its task:',
      err,
    );
  }
}

export const ReaderProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const settings = useContext(UIContext)?.settings;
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
  // M5：进度写失败 toast 节流（IDB 持续故障时防止滚动期间刷屏）
  const lastProgressFailToastAtRef = useRef<number>(0);
  // H1：全部 IndexedDB 写共用 serializedWriteQueue 单例（含高亮/书签/删书），
  // 保证“先写后删”时删除级联必然看到该写入，避免孤儿数据在重开同一文件时复活。

  const reportWriteFailure = useCallback((err: unknown) => {
    console.error('Failed to persist reading data:', err);
    const now = Date.now();
    if (now - lastProgressFailToastAtRef.current > 10000) {
      lastProgressFailToastAtRef.current = now;
      showToast('部分阅读数据保存失败，请稍后重试');
    }
  }, []);

  const writePendingProgress = useCallback(async () => {
    const pending = pendingProgressRef.current;
    if (!pending) return;
    pendingProgressRef.current = null;

    try {
      await StorageService.updateProgress(
        pending.bookId,
        pending.progress,
        pending.currentLocation,
        pending.chapterIndex,
      );
      lastActualSaveAtRef.current = Date.now();
      // B-21 / B-30：进度落库只在 readingProgress / currentLocation /
      // currentChapterIndex 真正变化时才重建 state 对象（比较不看 lastReadAt）。
      // 否则每 ≤1.5s 一次的快照会让 26 字段的 contextValue 重建、两个 Viewer
      // 及其监听器全树重渲染。值未变的 updater 返回原引用。
      const savedAt = Date.now();
      setCurrentBook(prev => {
        if (!prev || prev.id !== pending.bookId) return prev;
        const nextLocation =
          pending.currentLocation !== undefined ? pending.currentLocation : prev.currentLocation;
        const nextChapterIndex =
          pending.chapterIndex !== undefined ? pending.chapterIndex : prev.currentChapterIndex;
        if (
          prev.readingProgress === pending.progress &&
          prev.currentLocation === nextLocation &&
          prev.currentChapterIndex === nextChapterIndex
        ) {
          return prev;
        }
        return {
          ...prev,
          readingProgress: pending.progress,
          lastReadAt: savedAt,
          currentLocation: nextLocation,
          currentChapterIndex: nextChapterIndex,
        };
      });
      setBooks(prev => {
        const index = prev.findIndex(book => book.id === pending.bookId);
        if (index === -1) return prev;
        const book = prev[index];
        const nextLocation =
          pending.currentLocation !== undefined ? pending.currentLocation : book.currentLocation;
        const nextChapterIndex =
          pending.chapterIndex !== undefined ? pending.chapterIndex : book.currentChapterIndex;
        if (
          book.readingProgress === pending.progress &&
          book.currentLocation === nextLocation &&
          book.currentChapterIndex === nextChapterIndex
        ) {
          return prev;
        }
        const nextBooks = prev.slice();
        nextBooks[index] = {
          ...book,
          readingProgress: pending.progress,
          lastReadAt: savedAt,
          currentLocation: nextLocation,
          currentChapterIndex: nextChapterIndex,
        };
        return nextBooks;
      });
    } catch (err) {
      // Retry failed progress on a later flush without replacing newer updates
      // or resurrecting a deleted book.
      if (
        !pendingProgressRef.current &&
        currentBookRef.current?.id === pending.bookId &&
        !deletedBookIdsRef.current.has(pending.bookId)
      ) {
        pendingProgressRef.current = pending;
      }
      throw err;
    }
  }, []);

  const flushPendingProgress = useCallback((): Promise<void> => {
    if (persistTimerRef.current) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    // 进度自身的失败在此处上报一次（run 的 catch）。
    void serializedWriteQueue.run(writePendingProgress).catch(reportWriteFailure);
    // C-67：flush 只做等待屏障。全局队列的 failure 与来源无关（高亮/书签/整书
    // 保存失败也会被记录），若在这里 .catch(reportWriteFailure) 就会在 pagehide
    // /换书时把“进度保存失败”误报给用户。失败已在产生它的任务处上报，这里只
    // 消费队列 failure 并 console.warn，绝不弹 toast。
    return settleQueueFailureForBarrier();
  }, [writePendingProgress, reportWriteFailure]);

  // Whole-book saves share the same serialized queue as progress writes, so a
  // full BookData write can never overtake or be overtaken by a newer progress
  // update for the same book.
  const enqueueBookSave = useCallback((save: () => Promise<void>): Promise<void> => {
    return serializedWriteQueue.run(save);
  }, []);

  useEffect(() => {
    currentBookRef.current = currentBook;
  }, [currentBook]);

  /**
   * B-18：解析期间可能已产生更新进度（persistProgress → pendingProgressRef，或
   * 已落库后更新的 currentBook）。打开/重开书时 loaders 在提交 currentBook 前用
   * 该回调覆盖点击时的快照，避免 Viewer 按旧位置重挂载并再次写回旧进度。
   */
  const resolveLatestProgress = useCallback((bookId: string): LatestBookProgress | null => {
    const pending = pendingProgressRef.current;
    if (pending && pending.bookId === bookId) {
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
      releaseActiveBlobUrls();
    };
  }, [flushPendingProgress, releaseActiveBlobUrls]);

  // Initialize books from IndexedDB
  useEffect(() => {
    let cancelled = false;
    const initialSeq = loadSeqRef.current;
    const initBooks = async () => {
      try {
        const allBooks = await StorageService.getAllBooks();
        if (!cancelled && initialSeq === loadSeqRef.current) {
          setBooks(allBooks.filter(book => !deletedBookIdsRef.current.has(book.id)));
        }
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
  }, []);

  const persistProgress = useCallback(
    (progress: number, currentLocation?: string, chapterIndex?: number) => {
      // B-21 / B-30：从 ref 读取当前书，而不是把 currentBook 对象放进依赖。
      // 依赖对象会让 persistProgress 在每次进度落库后换身份，进而重建
      // 26 字段的 contextValue 并让两个 Viewer 的滚动监听被反复重绑。
      const activeBook = currentBookRef.current;
      if (!activeBook) return;
      const bookId = activeBook.id;
      const numericProgress = Number(progress);
      const roundedProgress = Number.isFinite(numericProgress)
        ? Math.max(0, Math.min(100, Math.round(numericProgress * 100) / 100))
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
        void serializedWriteQueue.run(writePendingProgress).catch(reportWriteFailure);
      };

      // Throttling: if continuous scrolling lasts >= 1500ms, force flush.
      // All writes are serialized through the write queue so a newer progress
      // value can never be overwritten by an older in-flight write.
      if (now - lastActualSaveAtRef.current >= 1500) {
        scheduleSave();
      } else {
        if (persistTimerRef.current) {
          clearTimeout(persistTimerRef.current);
        }
        persistTimerRef.current = setTimeout(scheduleSave, 200);
      }
    },
    [writePendingProgress, reportWriteFailure],
  );

  // Loaders submit a complete session instead of coordinating independent reader setters.
  const commitBookOpen = useCallback((commit: BookOpenCommit) => {
    setCurrentBook(commit.book);
    setMdParseResult(commit.format === 'text' ? commit.result : null);
    setEpubParseResult(commit.format === 'epub' ? commit.result : null);
    setToc(commit.result.toc);
    setActiveTocId(null);
    setCurrentChapterIndex(commit.chapterIndex);
    setOpenSequence(commit.sequence);
  }, []);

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
  const resetReaderSession = useCallback(() => {
    setCurrentBook(null);
    setMdParseResult(null);
    setEpubParseResult(null);
    setToc([]);
    setActiveTocId(null);
    setCurrentChapterIndex(0);
  }, []);

  const epubSession = epubParseResult?.session;
  useEffect(
    () =>
      epubSession?.onFatalError(error => {
        resetReaderSession();
        showToast(error.message);
      }),
    [epubSession, resetReaderSession],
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
    persistence: { flushPendingProgress, enqueueBookSave },
    loaderActions: { loadMarkdownContent, loadEpubBlob },
    stateActions: {
      updateBookList: setBooks,
      clearPendingAnchor,
      cancelBookLoad,
      resetReaderSession,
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
      persistProgress,
      selectTocItem,
    ],
  );

  return <ReaderContext.Provider value={contextValue}>{children}</ReaderContext.Provider>;
};
