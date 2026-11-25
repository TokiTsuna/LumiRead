import { use, useContext } from 'react';
import {
  ProgressStateContext,
  ProgressSetContext,
  ProgressStoreContext,
  SetProgressFn,
} from '../contexts/ProgressContext';
import { useStoreSelector } from '@/state/createStore';
import type { ProgressState } from '@/state/progressStore';

const EMPTY_PERSISTED: ProgressState['persistedByBookId'] = {};

export function useProgressSelector<T>(
  selector: (state: ProgressState) => T,
  equal?: (a: T, b: T) => boolean,
): T {
  const scope = useContext(ProgressStoreContext);
  const legacy = scope ? 0 : (use(ProgressStateContext) ?? 0);
  return useStoreSelector(scope?.store, selector, equal, () =>
    selector({ currentPercent: legacy, persistedByBookId: EMPTY_PERSISTED }),
  );
}

/**
 * Hook for consuming reading progress state (BottomBar only).
 */
export function useProgress(): { readingProgress: number } {
  return { readingProgress: useProgressSelector(state => state.currentPercent) };
}

/**
 * Hook for consuming reading progress setter (stable callback reference, zero re-renders on progress change).
 */
export function useProgressSetter(): SetProgressFn {
  const scope = useContext(ProgressStoreContext);
  const context = scope ? scope.actions.setReadingProgress : use(ProgressSetContext);
  if (context === undefined) {
    throw new Error('useProgressSetter must be used within a ProgressProvider');
  }
  return context;
}
