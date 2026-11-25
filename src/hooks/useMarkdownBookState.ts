import { useCallback, useRef } from 'react';

// Bound synchronous JSON work; oversized state stays available in memory.
const MAX_STORED_STATE_LENGTH = 256 * 1024;

function reportStorageFailure(error: unknown): void {
  if (import.meta.env.DEV) console.warn('[LumiRead] Markdown state uses memory fallback', error);
}

/** 删除书籍时移除 Markdown 的本地折叠和任务勾选状态。 */
export function clearMarkdownBookState(bookId: string): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(`lumiread:folds:${bookId}`);
    window.localStorage.removeItem(`lumiread:tasks:${bookId}`);
  } catch (error) {
    reportStorageFailure(error);
  }
}

function readState<Key extends string | number>(
  storageKey: string | null,
  isStateKey: (value: unknown) => value is Key,
): Map<Key, boolean> {
  if (storageKey === null || typeof window === 'undefined') return new Map();
  try {
    const serialized = window.localStorage.getItem(storageKey);
    if (serialized === null) return new Map();
    if (serialized.length > MAX_STORED_STATE_LENGTH) throw new Error('Markdown state is too large');
    const entries: unknown = JSON.parse(serialized);
    if (!Array.isArray(entries)) throw new Error('Invalid Markdown state');
    const state = new Map<Key, boolean>();
    for (const entry of entries) {
      if (
        !Array.isArray(entry) ||
        entry.length !== 2 ||
        !isStateKey(entry[0]) ||
        typeof entry[1] !== 'boolean'
      ) {
        throw new Error('Invalid Markdown state entry');
      }
      state.set(entry[0], entry[1]);
    }
    return state;
  } catch (error) {
    reportStorageFailure(error);
    return new Map();
  }
}

/**
 * Loads on first restore/change, including calls from a viewer's layout effect.
 * Per-book maps also retain changes across book switches when storage is full
 * or unavailable; only identified books are written to localStorage.
 */
export function useMarkdownBookState<Key extends string | number>(
  kind: 'tasks' | 'folds',
  bookId: string | number | undefined,
  isStateKey: (value: unknown) => value is Key,
): { getState(): Map<Key, boolean>; persistState(): void } {
  const bookStatesRef = useRef(new Map<string | null, Map<Key, boolean>>());
  const storageKey = bookId === undefined ? null : `lumiread:${kind}:${bookId}`;

  const getState = useCallback((): Map<Key, boolean> => {
    const cached = bookStatesRef.current.get(storageKey);
    if (cached) return cached;
    const state = readState(storageKey, isStateKey);
    bookStatesRef.current.set(storageKey, state);
    return state;
  }, [storageKey, isStateKey]);

  const persistState = useCallback(() => {
    if (storageKey === null || typeof window === 'undefined') return;
    try {
      const serialized = JSON.stringify(Array.from(getState()));
      if (serialized.length > MAX_STORED_STATE_LENGTH)
        throw new Error('Markdown state is too large');
      window.localStorage.setItem(storageKey, serialized);
    } catch (error) {
      reportStorageFailure(error);
    }
  }, [storageKey, getState]);

  return { getState, persistState };
}
