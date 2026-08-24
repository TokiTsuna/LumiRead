/**
 * withBookGuard.ts - Curried async mutation + re-fetch wrapper with bookId race guard.
 *
 * Ensures that state mutation and refetch only commit if the active bookId has not changed.
 */

export interface BookGuardConfig<T> {
  getBookId: () => string | undefined;
  refetch: (bookId: string) => Promise<T>;
  setState: (data: T) => void;
}

export type BookGuardStatus =
  'success' | 'mutate_error' | 'refetch_error' | 'book_switched' | 'no_book';

export interface BookGuardResult {
  ok: boolean;
  status: BookGuardStatus;
  error?: unknown;
}

export interface BookGuard {
  run: (mutateFn: () => Promise<void>) => Promise<BookGuardResult>;
}

export function createBookGuard<T>(config: BookGuardConfig<T>): BookGuard {
  return {
    async run(mutateFn: () => Promise<void>): Promise<BookGuardResult> {
      const bookId = config.getBookId();
      if (!bookId) return { ok: false, status: 'no_book', error: new Error('No active bookId') };

      try {
        await mutateFn();
      } catch (err) {
        console.error('BookGuard mutateFn error:', err);
        return { ok: false, status: 'mutate_error', error: err };
      }
      if (config.getBookId() !== bookId) {
        return { ok: true, status: 'book_switched' };
      }

      try {
        const updated = await config.refetch(bookId);
        if (config.getBookId() !== bookId) {
          return { ok: true, status: 'book_switched' };
        }
        config.setState(updated);
        return { ok: true, status: 'success' };
      } catch (err) {
        console.error('BookGuard refetch error:', err);
        return { ok: false, status: 'refetch_error', error: err };
      }
    },
  };
}
