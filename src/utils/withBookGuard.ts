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

export interface BookGuard {
  run: (mutateFn: () => Promise<void>) => Promise<void>;
}

export function createBookGuard<T>(config: BookGuardConfig<T>): BookGuard {
  return {
    async run(mutateFn: () => Promise<void>): Promise<void> {
      const bookId = config.getBookId();
      if (!bookId) return;

      await mutateFn();
      if (config.getBookId() !== bookId) return;

      const updated = await config.refetch(bookId);
      if (config.getBookId() !== bookId) return;

      config.setState(updated);
    },
  };
}
