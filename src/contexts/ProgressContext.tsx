import React, { createContext, useState, useEffect, useCallback, useMemo, ReactNode } from 'react';
import { useReader } from '../hooks/useReader';

export interface ProgressContextType {
  readingProgress: number;
  setReadingProgress: (progress: number | ((prev: number) => number)) => void;
}

export const ProgressContext = createContext<ProgressContextType | undefined>(undefined);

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

  const value = useMemo(
    () => ({
      readingProgress,
      setReadingProgress,
    }),
    [readingProgress, setReadingProgress]
  );

  return <ProgressContext.Provider value={value}>{children}</ProgressContext.Provider>;
};
