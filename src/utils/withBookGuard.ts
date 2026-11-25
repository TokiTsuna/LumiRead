import { libraryWriteQueue } from '@/utils/writeQueue';

export interface BookSession {
  bookId: string;
  sessionEpoch: number;
}

export interface BookGuardConfig<T> {
  getBookSession: () => BookSession | undefined;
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

export type BookMutation = (signal: AbortSignal) => Promise<void>;

export interface BookGuard {
  run: (
    mutate: BookMutation,
    session?: BookSession,
    onRefetchError?: () => void,
  ) => Promise<BookGuardResult>;
}

export function isSameBookSession(
  expected: BookSession,
  current: BookSession | undefined,
): boolean {
  return expected.bookId === current?.bookId && expected.sessionEpoch === current.sessionEpoch;
}

export function createBookGuard<T>(config: BookGuardConfig<T>): BookGuard {
  return {
    async run(mutate, session = config.getBookSession(), onRefetchError): Promise<BookGuardResult> {
      if (!session) return { ok: false, status: 'no_book', error: new Error('No active bookId') };
      const isCurrent = () => isSameBookSession(session, config.getBookSession());
      if (!isCurrent()) return { ok: false, status: 'book_switched' };

      let mutated = false;
      try {
        const result = await libraryWriteQueue.run(async signal => {
          // 已接受的操作仍写入原书；切换会话只作废旧界面的快照。
          await mutate(signal);
          signal.throwIfAborted();
          mutated = true;
          if (!isCurrent()) return;
          return { snapshot: await config.refetch(session.bookId) };
        });
        if (!result || !isCurrent()) return { ok: true, status: 'book_switched' };
        config.setState(result.snapshot);
        return { ok: true, status: 'success' };
      } catch (error) {
        if (!mutated) {
          console.error('BookGuard mutation failed:', error);
          return { ok: false, status: 'mutate_error', error };
        }
        console.error('BookGuard refetch failed:', error);
        if (!isCurrent()) return { ok: true, status: 'book_switched' };
        onRefetchError?.();
        return { ok: false, status: 'refetch_error', error };
      }
    },
  };
}
