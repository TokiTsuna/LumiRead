import { useProviderScope } from '@/hooks/useProviderScope';
import {
  createContext,
  use,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  type Dispatch,
  type ReactNode,
  type RefObject,
  type SetStateAction,
} from 'react';
import { UIContext, UIStoreContext } from '@/contexts/UIContext';
import { createBookSessionController, readReaderState } from '@/controllers/bookSessionController';
import type { NavigationCoordinator } from '@/controllers/navigationCoordinator';
import type { HistoryDirection } from '@/controllers/navigationHistory';
import type { BookLoadOptions } from '@/controllers/bookContentLoader';
import type { ElectronFilePayload } from '@/types/electron';
import type { BookMetadata, BookMetadataPatch, ChapterChangeSource, TocItem } from '@/types/reader';
import type { MarkdownParseResult } from '@/services/markdownParser';
import type { EpubInput, EpubParseResult } from '@/services/epubParser';
import { useStoreSelector } from '@/state/createStore';
import { mergePersistedProgress } from '@/state/progressStore';
import { libraryWriteQueue } from '@/utils/writeQueue';
import type { BookSession } from '@/utils/withBookGuard';

export {
  MAX_WEB_EPUB_SIZE_BYTES,
  MAX_WEB_TEXT_SIZE_BYTES,
} from '@/controllers/bookSessionController';

export interface ReaderContextType {
  books: BookMetadata[];
  currentBook: BookMetadata | null;
  mdParseResult: MarkdownParseResult | null;
  epubParseResult: EpubParseResult | null;
  currentChapterIndex: number;
  toc: TocItem[];
  activeTocId: string | null;
  isLoading: boolean;
  hiddenFileInputRef: RefObject<HTMLInputElement | null>;
  loadMarkdownContent: (
    rawText: string,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: BookLoadOptions,
  ) => Promise<boolean>;
  loadEpubBlob: (
    blob: EpubInput,
    metadata: BookMetadata,
    explicitSeq?: number,
    opts?: BookLoadOptions,
  ) => Promise<BookMetadata | null>;
  openFilePayload: (payload: ElectronFilePayload) => Promise<void>;
  reloadTextSource?: (sessionId: string, bookId: string) => Promise<boolean>;
  handleFileLoaded: (file: File, opts?: { source?: 'drop' | 'input' }) => Promise<void>;
  handleOpenFilePicker: () => Promise<void>;
  handleOpenSampleMd: () => Promise<void>;
  handleOpenSampleEpub: () => Promise<void>;
  handleSelectBook: (bookId: string, opts?: { keepPendingAnchor?: boolean }) => Promise<void>;
  handleUpdateBookMetadata: (bookId: string, patch: BookMetadataPatch) => Promise<boolean>;
  /**
   * C-20：返回是否真正删除成功，供 Sidebar 在确认对话框中区分「成功提示」与
   * 「handler 已自行提示的失败路径」。
   */
  handleDeleteBook: (bookId: string) => Promise<boolean>;
  setCurrentChapterIndex: (
    index: number | ((prev: number) => number),
    source?: ChapterChangeSource,
  ) => void;
  setActiveTocId: (id: string | null) => void;
  /**
   * 逃生出口（B-32）：局部 ErrorBoundary 的 fallback 可把当前书置空回到书架，
   * 而不必重载整个页面。传入 null 即退出当前阅读会话。
   */
  setCurrentBook: Dispatch<SetStateAction<BookMetadata | null>>;
  resetReaderSession: () => void;
  sessionEpoch: number;
  getBookSession: () => BookSession | undefined;
  persistProgress: (progress: number, currentLocation?: string, chapterIndex?: number) => void;
  selectTocItem: (item: TocItem) => void;
  pendingAnchor: string | null;
  setPendingAnchor: (anchor: string | null) => void;
  navigation?: NavigationCoordinator;
  navigateHistory?: (direction: HistoryDirection) => Promise<void>;
  openSequence: number;
}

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

export type ReaderState = ReturnType<typeof readReaderState>;
export type ReaderActions = Omit<
  ReturnType<typeof createBookSessionController>['actions'],
  'reloadTextSource' | 'navigateHistory'
> &
  Pick<ReaderContextType, 'reloadTextSource' | 'navigateHistory'>;
type ReaderScope = ReturnType<typeof createBookSessionController>;

export const ReaderContext = createContext<ReaderContextType | undefined>(undefined);
export const ReaderStoreContext = createContext<ReaderScope | undefined>(undefined);

function ReaderCompatibility({ scope, children }: { scope: ReaderScope; children: ReactNode }) {
  const state = useStoreSelector(scope.store, readReaderState);
  const persisted = useStoreSelector(scope.progressStore, progress => progress.persistedByBookId);
  const currentChapter =
    state.activeDocument?.kind === 'epub' && state.activeDocument.chapterState === 'ready'
      ? state.activeDocument
      : null;
  useLayoutEffect(() => {
    currentChapter?.result.session?.retainChapter(currentChapter.chapterIndex);
  }, [currentChapter]);

  const books = useMemo(
    () => state.books.map(book => mergePersistedProgress(book, persisted[book.id])),
    [state.books, persisted],
  );
  const openedBook = state.currentBook;
  const saved = openedBook ? persisted[openedBook.id] : undefined;
  const currentBook = useMemo(
    () => (openedBook ? mergePersistedProgress(openedBook, saved) : null),
    [openedBook, saved],
  );
  const value = useMemo<ReaderContextType>(
    () => ({ ...state, ...scope.actions, navigation: scope.navigation, books, currentBook }),
    [scope, state, books, currentBook],
  );
  return <ReaderContext.Provider value={value}>{children}</ReaderContext.Provider>;
}

export function ReaderProvider({ children }: { children: ReactNode }): ReactNode {
  const ui = useContext(UIStoreContext);
  const scope = useProviderScope(() =>
    createBookSessionController(undefined, ui?.actions.getViewport),
  );
  const legacySettings = ui ? undefined : use(UIContext)?.settings;
  const legacyUnwrap = legacySettings?.txtHeuristicUnwrap;
  const legacyRules = legacySettings?.textReplaceRules;
  const legacyQuotes = legacySettings?.cjkCornerQuotes;

  useLayoutEffect(() => {
    if (!ui) {
      scope.syncTextSettings({
        txtHeuristicUnwrap: legacyUnwrap,
        cjkCornerQuotes: legacyQuotes,
        textReplaceRules: legacyRules,
      });
      return;
    }
    const sync = () => scope.syncTextSettings(ui.store.getState().settings);
    sync();
    return ui.store.subscribe(sync);
  }, [scope, ui, legacyUnwrap, legacyQuotes, legacyRules]);

  useEffect(() => scope.start(), [scope]);
  useEffect(() => {
    const request = new AbortController();
    void scope.loadShelf(request.signal);
    return () => request.abort();
  }, [scope]);

  return (
    <ReaderStoreContext.Provider value={scope}>
      <ReaderCompatibility scope={scope}>{children}</ReaderCompatibility>
    </ReaderStoreContext.Provider>
  );
}
