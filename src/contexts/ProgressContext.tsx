import { useProviderScope } from '@/hooks/useProviderScope';
import { createContext, use, useContext, useEffect, useLayoutEffect, type ReactNode } from 'react';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { useStoreSelector } from '@/state/createStore';
import { createProgressStore } from '@/state/progressStore';
import type { BookMetadata } from '@/types/reader';

export type SetProgressFn = (progress: number | ((prev: number) => number)) => void;

export const ProgressStateContext = createContext<number | undefined>(undefined);
export const ProgressSetContext = createContext<SetProgressFn | undefined>(undefined);

/** Adapter for an embedded provider whose host supplies the legacy numeric context. */
export function LegacyProgressBridge({
  onChange,
}: {
  onChange: (percent: number | undefined) => void;
}): null {
  const percent = useContext(ProgressStateContext);
  useLayoutEffect(() => onChange(percent), [percent, onChange]);
  return null;
}

export interface InitialProgressSync {
  shouldSync: boolean;
  progress: number;
}

/**
 * L4：effect 依赖数组曾只有 [currentBook?.id]，却读取了 currentBook?.readingProgress，
 * 依赖与读取值不一致。依赖改为整个 currentBook 后，同一本书的对象更新（如两段式
 * 读取产生的新引用）不得覆盖用户当前正在进行的阅读进度——仅在书籍切换（id
 * 变化）或关书时同步初始进度。
 */
export function resolveInitialProgressSync(
  lastSyncedBookId: string | null,
  currentBook: BookMetadata | null,
): InitialProgressSync {
  if (!currentBook) {
    return { shouldSync: lastSyncedBookId !== null, progress: 0 };
  }
  if (lastSyncedBookId === currentBook.id) {
    return { shouldSync: false, progress: 0 };
  }
  return { shouldSync: true, progress: currentBook.readingProgress || 0 };
}

function createProgressScope(store: ReturnType<typeof createProgressStore>) {
  const setReadingProgress: SetProgressFn = update => {
    store.setState(state => {
      const currentPercent = typeof update === 'function' ? update(state.currentPercent) : update;
      return Object.is(currentPercent, state.currentPercent) ? state : { ...state, currentPercent };
    });
  };
  let lastBook: string | null = null;
  return {
    store,
    actions: { setReadingProgress },
    syncBook(book: BookMetadata | null) {
      const { shouldSync, progress } = resolveInitialProgressSync(lastBook, book);
      if (!shouldSync) return;
      lastBook = book?.id ?? null;
      setReadingProgress(progress);
    },
  };
}

type ProgressScope = ReturnType<typeof createProgressScope>;
export const ProgressStoreContext = createContext<ProgressScope | undefined>(undefined);

function ProgressCompatibility({ scope, children }: { scope: ProgressScope; children: ReactNode }) {
  const percent = useStoreSelector(scope.store, state => state.currentPercent);
  return (
    <ProgressSetContext.Provider value={scope.actions.setReadingProgress}>
      <ProgressStateContext.Provider value={percent}>{children}</ProgressStateContext.Provider>
    </ProgressSetContext.Provider>
  );
}

export function ProgressProvider({ children }: { children: ReactNode }): ReactNode {
  const reader = useContext(ReaderStoreContext);
  const legacyBook = reader ? undefined : use(ReaderContext)?.currentBook;
  const scope = useProviderScope(() =>
    createProgressScope(reader?.progressStore ?? createProgressStore()),
  );

  useEffect(() => {
    if (!reader) {
      scope.syncBook(legacyBook ?? null);
      return;
    }
    const sync = () => scope.syncBook(reader.getState().currentBook);
    sync();
    return reader.store.subscribe(sync);
  }, [scope, reader, legacyBook]);

  return (
    <ProgressStoreContext.Provider value={scope}>
      <ProgressCompatibility scope={scope}>{children}</ProgressCompatibility>
    </ProgressStoreContext.Provider>
  );
}
