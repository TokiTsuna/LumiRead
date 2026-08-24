import { useContext } from 'react';
import {
  ProgressStateContext,
  ProgressSetContext,
  SetProgressFn,
} from '../contexts/ProgressContext';

/**
 * Hook for consuming reading progress state (BottomBar only).
 */
export function useProgress(): { readingProgress: number } {
  const context = useContext(ProgressStateContext);
  if (context === undefined) {
    throw new Error('useProgress must be used within a ProgressProvider');
  }
  return { readingProgress: context };
}

/**
 * Hook for consuming reading progress setter (stable callback reference, zero re-renders on progress change).
 */
export function useProgressSetter(): SetProgressFn {
  const context = useContext(ProgressSetContext);
  if (context === undefined) {
    throw new Error('useProgressSetter must be used within a ProgressProvider');
  }
  return context;
}
