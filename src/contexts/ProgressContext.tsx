import React, { createContext, useState, useEffect, useCallback, ReactNode } from 'react';
import { useReader } from '../hooks/useReader';

export type SetProgressFn = (progress: number | ((prev: number) => number)) => void;

export const ProgressStateContext = createContext<number | undefined>(undefined);
export const ProgressSetContext = createContext<SetProgressFn | undefined>(undefined);

export const ProgressProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const { currentBook } = useReader();
  const [readingProgress, setReadingProgressState] = useState<number>(0);

  // Sync initial progress when switching books
  useEffect(() => {
    setReadingProgressState(currentBook?.readingProgress || 0);
  }, [currentBook?.id]);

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
