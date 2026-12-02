import { equalTextRules } from '@/schemas/reader';
import {
  StorageService,
  StorageUnavailableError,
  computeBookWriteTimeoutMs,
  type StagedBookProgress,
} from '@/services/storage';
import {
  createBookContentLoader,
  type BookOpenCommit,
  type LatestBookProgress,
} from '@/controllers/bookContentLoader';
import { createBookFileActions } from '@/controllers/bookFileActions';
import { cleanupEpubBlobUrls } from '@/services/epubSession';
import { clearChapterSearchCache } from '@/services/search';
import { clearMermaidCache } from '@/services/mermaidService';
import { createStore } from '@/state/createStore';
import { createProgressStore, mergePersistedProgress } from '@/state/progressStore';
import { bookMetadataPatchSchema } from '@/schemas/reader';
import type {
  ActiveDocument,
  BookData,
  BookMetadata,
  BookMetadataPatch,
  ChapterChangeSource,
  ReaderSettings,
  TocItem,
} from '@/types/reader';
import type { EpubChapter } from '@/types/reader';
import type { BookSession } from '@/utils/withBookGuard';
import { createNavigationCoordinator } from '@/controllers/navigationCoordinator';
import {
  createNavigationHistory,
  type HistoryDirection,
  type NavigationPosition,
} from '@/controllers/navigationHistory';
import type { ReaderViewportHandle } from '@/types/viewport';
import { isEpubBook, isTextBook, mergeBookEdits } from '@/utils/bookMetadata';
import { createCoverThumbnail } from '@/utils/coverThumbnail';
import { estimateEpubBookWords } from '@/utils/readingTime';
import { selectReaderTocItem } from '@/utils/tocNavigation';
import { showToast } from '@/utils/toastBus';
import { libraryWriteQueue } from '@/utils/writeQueue';

export const MAX_WEB_EPUB_SIZE_BYTES = 500 * 1024 * 1024;
export const MAX_WEB_TEXT_SIZE_BYTES = 50 * 1024 * 1024;

export interface BookSessionState {
  document: ActiveDocument | null;
  epoch: number;
  openSequence: number;
}

type LoadingChapter = Extract<ActiveDocument, { kind: 'epub' }> & { chapterState: 'loading' };

export type BookSessionEvent =
  | { type: 'open'; commit: BookOpenCommit }
  | { type: 'close' }
  | { type: 'metadata'; book: BookMetadata }
  | { type: 'reparse'; result: Extract<BookOpenCommit, { format: 'text' }>['result'] }
  | { type: 'selectChapter'; index: number; source: ChapterChangeSource }
  | { type: 'chapterReady'; target: LoadingChapter; chapter: EpubChapter }
  | { type: 'chapterFailed'; target: LoadingChapter; error: unknown };

export function transitionBookSession(
  state: BookSessionState,
  event: BookSessionEvent,
): BookSessionState {
  const active = state.document;
  switch (event.type) {
    case 'open': {
      const { commit } = event;
      const document: ActiveDocument =
        commit.format === 'epub'
          ? {
              kind: 'epub',
              book: commit.book,
              result: commit.result,
              chapterIndex: commit.chapterIndex,
              chapterState: 'ready',
              chapterChangeSource: 'user',
            }
          : {
              kind: 'text',
              book: commit.book,
              result: commit.result,
              chapterIndex: commit.chapterIndex,
            };
      return { document, epoch: state.epoch + 1, openSequence: commit.sequence };
    }
    case 'close':
      return { ...state, document: null, epoch: state.epoch + 1 };
    case 'metadata': {
      const book = event.book;
      if (active?.book === book) return state;
      if (active?.book.id === book.id && active.book.format === book.format) {
        if (active.kind === 'epub' && isEpubBook(book)) {
          return { ...state, document: { ...active, book } };
        }
        if (active.kind === 'text' && isTextBook(book)) {
          return { ...state, document: { ...active, book } };
        }
        return { ...state, document: { kind: 'unavailable', book } };
      }
      return { ...state, document: { kind: 'unavailable', book }, epoch: state.epoch + 1 };
    }
    case 'reparse':
      return active?.kind === 'text'
        ? { ...state, document: { ...active, result: event.result } }
        : state;
    case 'selectChapter': {
      if (!active || active.kind === 'unavailable' || !Number.isFinite(event.index)) return state;
      if (active.kind === 'text') {
        return active.chapterIndex === event.index
          ? state
          : { ...state, document: { ...active, chapterIndex: event.index } };
      }
      const index = Math.max(
        0,
        Math.min(Math.trunc(event.index), active.result.chapters.length - 1),
      );
      if (active.chapterIndex === index && active.chapterState !== 'error') return state;
      const ready = !active.result.session || active.result.activeChapter?.order === index;
      return {
        ...state,
        document: {
          kind: 'epub',
          book: active.book,
          result: active.result,
          chapterIndex: index,
          chapterState: ready ? 'ready' : 'loading',
          chapterChangeSource: event.source,
        },
      };
    }
    case 'chapterReady':
    case 'chapterFailed':
      if (active !== event.target) return state;
      if (event.type === 'chapterReady' && event.chapter.order !== active.chapterIndex)
        return state;
      return event.type === 'chapterReady'
        ? {
            ...state,
            document: {
              ...active,
              chapterState: 'ready',
              result: { ...active.result, activeChapter: event.chapter },
            },
          }
        : { ...state, document: { ...active, chapterState: 'error', error: event.error } };
  }
}

interface ReaderState {
  session: BookSessionState;
  books: BookMetadata[];
  activeTocId: string | null;
  pendingAnchor: string | null;
  isLoading: boolean;
}

const EMPTY_TOC: TocItem[] = [];

export function readReaderState({ session, ...state }: ReaderState) {
  const activeDocument = session.document;
  const chapterChangeSource: ChapterChangeSource =
    activeDocument?.kind === 'epub' ? activeDocument.chapterChangeSource : 'user';
  return {
    ...state,
    activeDocument,
    currentBook: activeDocument?.book ?? null,
    mdParseResult: activeDocument?.kind === 'text' ? activeDocument.result : null,
    epubParseResult: activeDocument?.kind === 'epub' ? activeDocument.result : null,
    currentChapterIndex:
      activeDocument && activeDocument.kind !== 'unavailable' ? activeDocument.chapterIndex : 0,
    toc:
      activeDocument && activeDocument.kind !== 'unavailable'
        ? activeDocument.result.toc
        : EMPTY_TOC,
    chapterChangeSource,
    sessionEpoch: session.epoch,
    openSequence: session.openSequence,
  };
}

type Update<T> = T | ((prev: T) => T);
type TextSettings = Pick<
  ReaderSettings,
  'txtHeuristicUnwrap' | 'cjkCornerQuotes' | 'textReplaceRules'
>;

export function createBookSessionController(
  progressStore = createProgressStore(),
  getViewport?: () => ReaderViewportHandle | null,
) {
  const store = createStore<ReaderState>({
    session: { document: null, epoch: 0, openSequence: 0 },
    books: [],
    activeTocId: null,
    pendingAnchor: null,
    isLoading: false,
  });
  const getState = () => readReaderState(store.getState());
  const history = createNavigationHistory();
  const navigation = createNavigationCoordinator(() => {
    const origin = capturePosition();
    if (origin) history.push(origin);
  });
  function capturePosition(): NavigationPosition | undefined {
    const { activeDocument, currentChapterIndex } = getState();
    if (!activeDocument || activeDocument.kind === 'unavailable') return undefined;
    if (activeDocument.kind === 'epub' && activeDocument.chapterState !== 'ready') return undefined;
    const viewport = getViewport?.();
    if (!viewport?.getScrollContainer()) return undefined;
    return {
      bookId: activeDocument.book.id,
      chapterIndex: activeDocument.kind === 'epub' ? currentChapterIndex : 0,
      ratio: viewport.getScrollRatio(),
      label:
        activeDocument.kind === 'epub'
          ? activeDocument.result.chapters[currentChapterIndex]?.title || activeDocument.book.title
          : activeDocument.book.title,
      timestamp: Date.now(),
    };
  }
  const persistedProgress = (bookId: string) => progressStore.getState().persistedByBookId[bookId];
  let shelfRevision = 0;
  let libraryGeneration = 0;
  function set<K extends keyof ReaderState>(key: K, value: ReaderState[K]): void {
    store.setState(state => (Object.is(state[key], value) ? state : { ...state, [key]: value }));
  }
  function updateBookList(next: Update<BookMetadata[]>): void {
    shelfRevision++;
    const current = store.getState().books;
    const books = typeof next === 'function' ? next(current) : next;
    set('books', books);
  }
  function send(event: BookSessionEvent, resetToc = false): void {
    const previous = store.getState().session;
    const session = transitionBookSession(previous, event);
    if (session === previous) return;
    const origin = previous.document;
    const destination = session.document;
    if (origin && destination && destination.kind !== 'unavailable') {
      const crossBook = event.type === 'open' && origin.book.id !== destination.book.id;
      const crossChapter =
        event.type === 'selectChapter' &&
        event.source === 'user' &&
        origin.kind === 'epub' &&
        origin.chapterIndex !== destination.chapterIndex;
      if (crossBook || crossChapter) {
        const { token, intent } = navigation.getSnapshot();
        const matches =
          intent &&
          (crossBook
            ? intent.bookId === destination.book.id
            : (intent.bookId === undefined || intent.bookId === destination.book.id) &&
              'chapterIndex' in intent &&
              intent.chapterIndex === destination.chapterIndex);
        navigation.recordDeparture(matches ? { token, intent } : undefined);
      }
    }
    store.setState(state => ({
      ...state,
      session,
      activeTocId: resetToc ? null : state.activeTocId,
    }));
    if (event.type === 'chapterFailed') {
      const { token, intent } = navigation.getSnapshot();
      if (
        (intent?.recordHistory === false || intent?.type === 'position') &&
        intent.bookId === origin?.book.id &&
        'chapterIndex' in intent &&
        intent.chapterIndex === event.target.chapterIndex
      )
        navigation.cancel(token);
    }
  }

  const hiddenFileInputRef: { current: HTMLInputElement | null } = { current: null };
  const activeBlobUrlsRef: { current: string[] } = { current: [] };
  const loadSeqRef = { current: 0 };
  const currentBookRef = {
    get current() {
      const book = getState().currentBook;
      return book ? mergePersistedProgress(book, persistedProgress(book.id)) : null;
    },
  };
  const deletedBookIdsRef = { current: new Set<string>() };
  let mounted = true;
  let restoringBackup = false;
  const getBookSession = (): BookSession | undefined => {
    if (restoringBackup) return undefined;
    const { currentBook, sessionEpoch } = getState();
    return currentBook ? { bookId: currentBook.id, sessionEpoch } : undefined;
  };

  let lastActualSaveAt = 0;
  const pendingProgressRef: { current: StagedBookProgress | null } = { current: null };
  // 已入队不等于已提交；关闭页面时也要暂存被慢写阻塞的进度。
  const progressWrites = new Map<string, StagedBookProgress>();
  // 每本书至多保持一个在途排空任务，执行时读取最新快照，避免高频滚动灌满写队列。
  const inFlightProgressBooks = new Set<string>();
  const recoveringProgressIds = new Set<string>();
  let lastProgressIntentAt = 0;
  let persistTimer: ReturnType<typeof setTimeout> | null = null;
  let lastProgressFailToastAt = 0;

  const reportWriteFailure = (err: unknown) => {
    console.error('Failed to persist reading data:', err);
    const now = Date.now();
    if (now - lastProgressFailToastAt > 10000) {
      lastProgressFailToastAt = now;
      showToast('部分阅读数据保存失败，请稍后重试');
    }
  };

  const writePendingProgress = async (bookId: string, signal: AbortSignal): Promise<void> => {
    const snapshot = progressWrites.get(bookId);
    if (!snapshot || deletedBookIdsRef.current.has(bookId)) return;
    const { progress, currentLocation, chapterIndex, updatedAt } = snapshot;

    try {
      await StorageService.updateProgress(bookId, progress, currentLocation, chapterIndex, {
        updatedAt,
        signal,
      });
      signal.throwIfAborted();
      if (deletedBookIdsRef.current.has(bookId)) return;
      StorageService.clearPendingProgress(bookId, snapshot);
      lastActualSaveAt = Date.now();
      if (progressWrites.get(bookId) === snapshot) {
        progressWrites.delete(bookId);
        if (pendingProgressRef.current === snapshot) pendingProgressRef.current = null;
        if (progressWrites.size === 0 && persistTimer !== null) {
          clearTimeout(persistTimer);
          persistTimer = null;
        }
      }

      progressStore.setState(state => {
        const previous = state.persistedByBookId[bookId];
        if (
          previous?.progress === progress &&
          previous.currentLocation === currentLocation &&
          previous.chapterIndex === chapterIndex
        )
          return state;
        return { ...state, persistedByBookId: { ...state.persistedByBookId, [bookId]: snapshot } };
      });
    } catch (error) {
      if (progressWrites.get(bookId) === snapshot && !deletedBookIdsRef.current.has(bookId)) {
        StorageService.stagePendingProgress(snapshot);
      }
      throw error;
    }
  };

  const submitPendingProgress = () => {
    const submit = () => {
      if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      const inFlight = inFlightProgressBooks;
      for (const [bookId] of progressWrites) {
        if (inFlight.has(bookId) || deletedBookIdsRef.current.has(bookId)) continue;
        inFlight.add(bookId);
        const snapshotAtEnqueue = progressWrites.get(bookId);
        let attempted: StagedBookProgress | undefined;
        void libraryWriteQueue
          .run(async signal => {
            attempted = progressWrites.get(bookId);
            await writePendingProgress(bookId, signal);
          })
          .catch(reportWriteFailure)
          .finally(() => {
            inFlight.delete(bookId);
            const latest = progressWrites.get(bookId);
            const baseline = attempted ?? snapshotAtEnqueue;
            // 写入期间 200ms 防抖已到期且有更新快照时立即补写一次，未到期则等待现有定时器。
            if (
              mounted &&
              latest &&
              latest !== baseline &&
              !deletedBookIdsRef.current.has(bookId) &&
              persistTimer === null
            ) {
              submit();
            }
          });
      }
    };
    submit();
  };

  const flushPendingProgress = async (): Promise<void> => {
    const before = new Map(progressWrites);
    submitPendingProgress();
    await libraryWriteQueue.flushBarrier();
    // 若首轮写入期间有新快照到达，再排空一轮，确保换书/退出前全部落库而不重跑失败项。
    const hasNewerWrite = Array.from(progressWrites.entries()).some(
      ([bookId, write]) => !deletedBookIdsRef.current.has(bookId) && before.get(bookId) !== write,
    );
    if (hasNewerWrite) {
      submitPendingProgress();
      await libraryWriteQueue.flushBarrier();
    }
  };

  const discardPendingProgress = (bookId: string) => {
    if (pendingProgressRef.current?.bookId === bookId) pendingProgressRef.current = null;
    progressWrites.delete(bookId);
    StorageService.clearPendingProgress(bookId);
  };

  const recoverPendingProgress = (targetBookId?: string) => {
    for (const snapshot of StorageService.getPendingProgress(targetBookId)) {
      const { bookId } = snapshot;
      const recovering = recoveringProgressIds;
      if (
        recovering.has(bookId) ||
        deletedBookIdsRef.current.has(bookId) ||
        progressWrites.has(bookId)
      )
        continue;
      recovering.add(bookId);
      void libraryWriteQueue
        .run(async signal => {
          if (!deletedBookIdsRef.current.has(bookId) && !progressWrites.has(bookId)) {
            await StorageService.consumePendingProgress(snapshot, signal);
          }
        })
        .catch(reportWriteFailure)
        .finally(() => recovering.delete(bookId));
    }
  };

  const prepareBookOpen = (bookId?: string) => {
    if (bookId) recoverPendingProgress(bookId);
    return flushPendingProgress();
  };

  // 整书与进度、标注、删除共用 libraryWriteQueue；事务期限先到才可安全释放顺序锁。
  const enqueueBookSave = (
    save: (signal?: AbortSignal) => Promise<void>,
    book?: BookData,
  ): Promise<void> => {
    return libraryWriteQueue.run(
      save,
      book ? { timeoutMs: computeBookWriteTimeoutMs(book) + 5_000 } : undefined,
    );
  };

  async function updateBookMetadata(
    bookId: string,
    patch: BookMetadataPatch,
    onlyMissingCover = false,
  ): Promise<boolean> {
    const { title, ...fields } = bookMetadataPatchSchema.parse(patch);
    const edit = title === undefined ? fields : { ...fields, title };
    const generation = libraryGeneration;
    return libraryWriteQueue.run(async signal => {
      const canEdit = () =>
        !restoringBackup &&
        generation === libraryGeneration &&
        !deletedBookIdsRef.current.has(bookId);
      if (!canEdit()) return false;
      const book = await StorageService.getBookMeta(bookId);
      if (!book || !canEdit() || (onlyMissingCover && (book.format !== 'epub' || book.coverUrl)))
        return false;

      const updated = { ...book, ...edit };
      await StorageService.saveBookMeta(updated, signal);
      signal.throwIfAborted();
      if (canEdit()) {
        updateBookList(books => books.map(entry => (entry.id === bookId ? updated : entry)));
        const current = store.getState().session.document?.book;
        if (current?.id === bookId) send({ type: 'metadata', book: { ...current, ...edit } });
      }
      return true;
    });
  }

  const pendingCovers = new Set<string>();
  function scheduleEpubCover(book: BookMetadata, source: Blob): void {
    if (book.coverUrl || pendingCovers.has(book.id) || typeof window === 'undefined') return;
    pendingCovers.add(book.id);
    const generation = libraryGeneration;
    const thumbnail = async () => {
      try {
        if (!mounted || generation !== libraryGeneration || restoringBackup) return;
        const coverUrl = await createCoverThumbnail(source);
        if (coverUrl && mounted && generation === libraryGeneration) {
          await updateBookMetadata(book.id, { coverUrl }, true);
        }
      } catch (error) {
        console.warn('无法保存 EPUB 封面缩略图', error);
      } finally {
        pendingCovers.delete(book.id);
      }
    };
    if (typeof window.requestIdleCallback === 'function') {
      window.requestIdleCallback(() => void thumbnail(), { timeout: 1500 });
    } else {
      window.setTimeout(() => void thumbnail(), 0);
    }
  }

  /**
   * Resolve the latest queued or saved progress before a reopened Viewer mounts.
   */
  const resolveLatestProgress = (bookId: string): LatestBookProgress | null => {
    const pending = progressWrites.get(bookId);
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
  };

  // Read the latest owned URLs at cleanup time: the loader replaces this array
  // whenever a different book opens, so an effect-time snapshot would leak URLs.
  const releaseActiveBlobUrls = () => {
    cleanupEpubBlobUrls(activeBlobUrlsRef.current);
    activeBlobUrlsRef.current = [];
  };

  const persistProgress = (progress: number, currentLocation?: string, chapterIndex?: number) => {
    const activeBook = currentBookRef.current;
    if (restoringBackup || !activeBook || deletedBookIdsRef.current.has(activeBook.id)) return;
    const bookId = activeBook.id;
    const roundedProgress = Number.isFinite(progress)
      ? Math.max(0, Math.min(100, Math.round(progress * 100) / 100))
      : 0;
    const now = Date.now();
    const updatedAt = Math.max(now, activeBook.lastReadAt + 1, lastProgressIntentAt + 1);
    lastProgressIntentAt = updatedAt;
    const previous = progressWrites.get(bookId);
    const snapshot = {
      bookId,
      progress: roundedProgress,
      currentLocation: currentLocation ?? previous?.currentLocation ?? activeBook.currentLocation,
      chapterIndex: chapterIndex ?? previous?.chapterIndex ?? activeBook.currentChapterIndex,
      updatedAt,
    };
    pendingProgressRef.current = snapshot;
    progressWrites.set(bookId, snapshot);

    if (!inFlightProgressBooks.has(bookId) && now - lastActualSaveAt >= 1500) {
      submitPendingProgress();
    } else {
      if (persistTimer !== null) clearTimeout(persistTimer);
      persistTimer = setTimeout(submitPendingProgress, 200);
    }
  };

  function flushOnUnload(): void {
    for (const [bookId, snapshot] of progressWrites) {
      if (!deletedBookIdsRef.current.has(bookId)) StorageService.stagePendingProgress(snapshot);
    }
    void flushPendingProgress();
  }

  function loadShelf(signal: AbortSignal): Promise<void> {
    const initialRevision = shelfRevision;
    return (async () => {
      try {
        recoverPendingProgress();
        await libraryWriteQueue.flushBarrier();
        const allBooks = await StorageService.getAllBooks();
        if (!signal.aborted && initialRevision === shelfRevision) set('books', allBooks);
      } catch (err) {
        // B-09：存储不可用（开库超时等）与普通读取失败区分提示，避免书架永远空白而
        // 用户不知道原因；StorageService 其余方法的行为不变。
        // StrictMode（开发模式）双挂载：首次挂载的 cleanup 已把 cancelled 置 true，
        // 失败提示只能由仍存活的那次加载发出，否则会弹两次「本地存储不可用」。
        if (signal.aborted) return;
        if (err instanceof StorageUnavailableError) {
          showToast('本地存储不可用，无法读取书架，请重启应用后重试');
        }
        console.error('Failed to load initial books:', err);
      }
    })();
  }

  const setActiveTocId = (id: string | null) => set('activeTocId', id);
  const setPendingAnchor = (anchor: string | null) => set('pendingAnchor', anchor);
  const setCurrentChapterIndex = (next: Update<number>, source: ChapterChangeSource = 'user') => {
    const index = typeof next === 'function' ? next(getState().currentChapterIndex) : next;
    send({ type: 'selectChapter', index, source });
  };
  const clearPendingAnchor = () => setPendingAnchor(null);
  const finishContentLoad = () => set('isLoading', false);
  const cancelBookLoad = () => {
    finishContentLoad();
    clearPendingAnchor();
    navigation.cancel();
  };

  let textSettings: TextSettings | undefined;
  const loader = createBookContentLoader({
    sessionRefs: { loadSeqRef, activeBlobUrlsRef },
    progress: { resolveLatestProgress },
    stateActions: {
      beginContentLoad(keepPendingAnchor) {
        if (!keepPendingAnchor) {
          clearPendingAnchor();
          navigation.cancel();
        }
        set('isLoading', true);
      },
      finishContentLoad,
      commitBookOpen(commit) {
        const stored = store.getState().books.find(book => book.id === commit.book.id);
        if (commit.format === 'text') {
          send(
            {
              type: 'open',
              commit: stored ? { ...commit, book: mergeBookEdits(commit.book, stored) } : commit,
            },
            true,
          );
          return;
        }
        const book = stored ? mergeBookEdits(commit.book, stored) : commit.book;
        const { coverBlob, ...result } = commit.result;
        send({ type: 'open', commit: { ...commit, book, result } }, true);
        if (coverBlob) scheduleEpubCover(book, coverBlob);
      },
      replaceTextContent: result => send({ type: 'reparse', result }),
    },
  });

  function clearReaderSession(): void {
    navigation.cancel();
    send({ type: 'close' }, true);
    loader.syncReaderState({ currentBookId: null, settings: textSettings });
    releaseActiveBlobUrls();
    clearChapterSearchCache();
    clearMermaidCache();
  }

  function resetReaderSession(): void {
    loadSeqRef.current++;
    cancelBookLoad();
    void flushPendingProgress();
    clearReaderSession();
  }

  function setCurrentBook(update: Update<BookMetadata | null>): void {
    const book = typeof update === 'function' ? update(currentBookRef.current) : update;
    if (!book) resetReaderSession();
    else send({ type: 'metadata', book });
  }

  const { dispose: disposeFiles, ...fileActions } = createBookFileActions({
    isRestoringBackup: () => restoringBackup,
    sessionRefs: {
      loadSeqRef,
      deletedBookIdsRef,
      currentBookRef,
      activeBlobUrlsRef,
      pendingProgressRef,
      hiddenFileInputRef,
    },
    getShelfBooks: () => store.getState().books,
    getLoadedWordCount: bookId => {
      const active = store.getState().session.document;
      if (!active || active.book.id !== bookId) return undefined;
      if (active.kind === 'text') return active.result.wordCount;
      if (active.kind === 'epub') {
        return (
          active.book.wordCount ??
          estimateEpubBookWords(active.result.chapters, active.result.activeChapter, bookId)
        );
      }
      return undefined;
    },
    persistence: { flushPendingProgress: prepareBookOpen, enqueueBookSave, discardPendingProgress },
    loaderActions: loader,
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

  async function navigateHistory(direction: HistoryDirection): Promise<void> {
    // The consumed intent marks the replay complete even if reopening is still saving metadata.
    if (navigation.getSnapshot().intent?.recordHistory === false) return;
    const origin = capturePosition();
    const { currentBook, books } = getState();
    const currentBookId = currentBook?.id;
    const bookExists = (bookId: string) =>
      !deletedBookIdsRef.current.has(bookId) &&
      (bookId === currentBookId || books.some(book => book.id === bookId));
    let target = history.peek(direction);
    let skipped = false;
    while (target && !bookExists(target.bookId)) {
      history.clearForBook(target.bookId);
      target = history.peek(direction);
      skipped = true;
    }
    if (skipped) showToast('已跳过不存在的书籍');
    if (!target) return;

    const { bookId, chapterIndex, ratio } = target;
    const commitReplay = () => {
      if (history.peek(direction) === target) history[direction](origin);
    };
    const dispatchReplay = (index: number) =>
      navigation.dispatch(
        { type: 'bookmark', bookId, chapterIndex: index, ratio, recordHistory: false },
        commitReplay,
      );
    clearPendingAnchor();
    let token = dispatchReplay(chapterIndex);
    try {
      if (currentBookId !== bookId)
        await fileActions.handleSelectBook(bookId, { keepPendingAnchor: true });
      if (navigation.getSnapshot().token !== token) return;
      const { currentBook, epubParseResult } = getState();
      if (currentBook?.id !== bookId) {
        navigation.cancel(token);
        return;
      }
      if (epubParseResult) {
        const index = Math.min(chapterIndex, Math.max(0, epubParseResult.chapters.length - 1));
        if (index !== chapterIndex) token = dispatchReplay(index);
        setCurrentChapterIndex(index);
      }
    } catch (error) {
      navigation.cancel(token);
      console.warn('阅读位置回跳失败', error);
      showToast('无法返回该阅读位置');
    }
  }

  async function prepareForBackupRestore(): Promise<() => void> {
    restoringBackup = true;
    libraryGeneration++;
    loadSeqRef.current++;
    disposeFiles();
    cancelBookLoad();
    await flushPendingProgress();
    return () => {
      restoringBackup = false;
    };
  }

  async function refreshAfterBackupRestore(): Promise<void> {
    shelfRevision++;
    loadSeqRef.current++;
    disposeFiles();
    cancelBookLoad();
    if (persistTimer !== null) clearTimeout(persistTimer);
    persistTimer = null;
    pendingProgressRef.current = null;
    progressWrites.clear();
    deletedBookIdsRef.current.clear();
    lastActualSaveAt = 0;
    lastProgressIntentAt = 0;
    StorageService.clearAllPendingProgress();
    clearReaderSession();
    progressStore.setState(() => ({ currentPercent: 0, persistedByBookId: {} }));
    updateBookList(await StorageService.getAllBooks());
  }

  function syncTextSettings(settings: TextSettings | undefined): void {
    if (
      textSettings?.txtHeuristicUnwrap === settings?.txtHeuristicUnwrap &&
      equalTextRules(textSettings?.textReplaceRules, settings?.textReplaceRules) &&
      textSettings?.cjkCornerQuotes === settings?.cjkCornerQuotes
    )
      return;
    textSettings = settings;
    loader.syncReaderState({ currentBookId: getState().currentBook?.id ?? null, settings });
  }

  function start(): () => void {
    mounted = true;
    loader.start();
    let disposed = false;
    let previous: ActiveDocument | null = null;
    let unsubscribeFatal: (() => void) | undefined;
    let chapterRead: AbortController | undefined;
    const syncChapter = () => {
      const target = store.getState().session.document;
      if (target === previous) return;
      chapterRead?.abort();
      chapterRead = undefined;
      const oldSession = previous?.kind === 'epub' ? previous.result.session : undefined;
      const session = target?.kind === 'epub' ? target.result.session : undefined;
      previous = target;
      if (oldSession !== session) {
        unsubscribeFatal?.();
        unsubscribeFatal = session?.onFatalError(error => {
          resetReaderSession();
          showToast(error.message);
        });
      }
      if (target?.kind !== 'epub' || target.chapterState !== 'loading' || !session) return;
      const controller = new AbortController();
      chapterRead = controller;
      void session
        .readChapter(target.chapterIndex, {
          signal: controller.signal,
          priority: 'interactive',
        })
        .then(
          chapter => {
            if (!disposed) send({ type: 'chapterReady', target, chapter });
          },
          error => {
            if (disposed || store.getState().session.document !== target) return;
            send({ type: 'chapterFailed', target, error });
            if (!(error instanceof Error && error.name === 'EpubBudgetExceededError')) {
              showToast(`章节读取失败：${error instanceof Error ? error.message : String(error)}`);
            }
          },
        );
    };
    const unsubscribe = store.subscribe(syncChapter);
    syncChapter();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushOnUnload();
    };
    window.addEventListener('pagehide', flushOnUnload);
    window.addEventListener('beforeunload', flushOnUnload);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      mounted = false;
      disposed = true;
      chapterRead?.abort();
      unsubscribe();
      unsubscribeFatal?.();
      window.removeEventListener('pagehide', flushOnUnload);
      window.removeEventListener('beforeunload', flushOnUnload);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      disposeFiles();
      loader.dispose();
      flushOnUnload();
      if (persistTimer !== null) clearTimeout(persistTimer);
      persistTimer = null;
      releaseActiveBlobUrls();
    };
  }

  const actions = {
    ...fileActions,
    handleUpdateBookMetadata: (bookId: string, patch: BookMetadataPatch) =>
      updateBookMetadata(bookId, patch),
    handleDeleteBook: async (bookId: string) => {
      const deleted = await fileActions.handleDeleteBook(bookId);
      if (deleted)
        progressStore.setState(state => {
          if (!Object.hasOwn(state.persistedByBookId, bookId)) return state;
          const { [bookId]: _, ...persistedByBookId } = state.persistedByBookId;
          return { ...state, persistedByBookId };
        });
      return deleted;
    },
    hiddenFileInputRef,
    loadMarkdownContent: loader.loadMarkdownContent,
    loadEpubBlob: loader.loadEpubBlob,
    setPendingAnchor,
    setActiveTocId,
    setCurrentChapterIndex,
    setCurrentBook,
    resetReaderSession,
    navigateHistory,
    getBookSession,
    persistProgress,
    selectTocItem: (item: TocItem) =>
      selectReaderTocItem(
        {
          ...getState(),
          setCurrentChapterIndex,
          setPendingAnchor,
          setActiveTocId,
          navigation,
        },
        item,
      ),
  };
  return {
    store,
    progressStore,
    navigation,
    history,
    getState,
    actions,
    prepareForBackupRestore,
    refreshAfterBackupRestore,
    flushPendingProgress,
    loadShelf,
    start,
    syncTextSettings,
  };
}
