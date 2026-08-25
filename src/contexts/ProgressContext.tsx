import React, { createContext, useState, useEffect, useCallback, useRef, ReactNode } from 'react';
import { useReader } from '../hooks/useReader';
import { BookMetadata } from '../types/reader';

export type SetProgressFn = (progress: number | ((prev: number) => number)) => void;

export const ProgressStateContext = createContext<number | undefined>(undefined);
export const ProgressSetContext = createContext<SetProgressFn | undefined>(undefined);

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

export const ProgressProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { currentBook } = useReader();
  const [readingProgress, setReadingProgressState] = useState<number>(0);
  const lastSyncedBookIdRef = useRef<string | null>(null);

  // Sync initial progress when switching books
  useEffect(() => {
    const { shouldSync, progress } = resolveInitialProgressSync(
      lastSyncedBookIdRef.current,
      currentBook ?? null,
    );
    if (!shouldSync) return;
    lastSyncedBookIdRef.current = currentBook?.id ?? null;
    setReadingProgressState(progress);
  }, [currentBook]);

  const setReadingProgress = useCallback((progress: number | ((prev: number) => number)) => {
    setReadingProgressState(progress);
  }, []);

  return (
    <ProgressSetContext.Provider value={setReadingProgress}>
      <ProgressStateContext.Provider value={readingProgress}>
        {children}
      </ProgressStateContext.Provider>
    </ProgressSetContext.Provider>
  );
};
