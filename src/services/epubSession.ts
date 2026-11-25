import type { EpubChapter } from '@/types/reader';

export interface EpubChapterContent {
  chapter: EpubChapter;
  resources: string[];
}

export interface EpubReadOptions {
  priority?: 'interactive' | 'background';
  signal?: AbortSignal;
}

export interface EpubChapterReadOptions extends EpubReadOptions {
  resources?: boolean;
}

export interface EpubResourceSession {
  readChapter(index: number, options?: EpubChapterReadOptions | boolean): Promise<EpubChapter>;
  /** Null indicates the chapter needs full HTML parsing for an exact result. */
  readChapterText(index: number, options?: EpubReadOptions): Promise<string | null>;
  retainChapter(index: number): void;
  dispose(): void;
  onFatalError(listener: (error: Error) => void): () => void;
}

const CLOSED = 'EPUB 阅读会话已关闭';
const PREEMPTED = Symbol('EPUB interactive read');

interface QueuedRead {
  run(signal: AbortSignal): Promise<void>;
  reject(reason: unknown): void;
  signal?: AbortSignal;
}

/** Only one entry inflates at a time. Interactive requests interrupt and requeue background work. */
export function createEpubReadQueue(): {
  run<T>(work: (signal: AbortSignal) => Promise<T>, options?: EpubReadOptions): Promise<T>;
  dispose(error?: Error): void;
} {
  const interactive: QueuedRead[] = [];
  const background: QueuedRead[] = [];
  let active: { controller: AbortController; background: boolean } | undefined;
  let closed: Error | undefined;

  function pump(): void {
    if (active || closed) return;
    const isBackground = interactive.length === 0;
    const job = (isBackground ? background : interactive).shift();
    if (!job) return;
    const controller = new AbortController();
    active = { controller, background: isBackground };
    const signal = job.signal
      ? AbortSignal.any([controller.signal, job.signal])
      : controller.signal;
    void job
      .run(signal)
      .catch(reason => {
        if (reason === PREEMPTED && !job.signal?.aborted && !closed) background.unshift(job);
        else job.reject(closed ?? (job.signal?.aborted ? job.signal.reason : reason));
      })
      .finally(() => {
        active = undefined;
        pump();
      });
  }

  return {
    run<T>(work: (signal: AbortSignal) => Promise<T>, options?: EpubReadOptions): Promise<T> {
      if (closed) return Promise.reject(closed);
      const signal = options?.signal;
      if (signal?.aborted) return Promise.reject(signal.reason);
      const isBackground = options?.priority === 'background';
      return new Promise<T>((resolve, reject) => {
        const queue = isBackground ? background : interactive;
        const abort = () => {
          const index = queue.indexOf(job);
          if (index !== -1) queue.splice(index, 1);
          finishReject(signal?.reason);
        };
        const finishReject = (reason: unknown) => {
          signal?.removeEventListener('abort', abort);
          reject(reason);
        };
        const job: QueuedRead = {
          signal,
          reject: finishReject,
          async run(workSignal) {
            const result = await work(workSignal);
            workSignal.throwIfAborted();
            signal?.removeEventListener('abort', abort);
            resolve(result);
          },
        };
        signal?.addEventListener('abort', abort, { once: true });
        queue.push(job);
        if (!isBackground && active?.background) active.controller.abort(PREEMPTED);
        pump();
      });
    },
    dispose(error = new Error(CLOSED)) {
      if (closed) return;
      closed = error;
      active?.controller.abort(error);
      for (const job of [...interactive.splice(0), ...background.splice(0)]) job.reject(error);
    },
  };
}

/** Retain the mounted chapter and pending replacement while text-only reads use the archive queue. */
export function createEpubResourceSession(
  read: (
    index: number,
    resources: boolean,
    options: EpubReadOptions,
  ) => Promise<EpubChapterContent>,
  release: (retainedUrls: ReadonlySet<string>) => void,
  closeArchive: () => void,
  readText: (index: number, options: EpubReadOptions) => Promise<string | null>,
  onArchiveFatal: EpubResourceSession['onFatalError'],
): EpubResourceSession {
  const cache = new Map<number, EpubChapterContent>();
  const fatalListeners = new Set<(error: Error) => void>();
  const lifetime = new AbortController();
  let tail = Promise.resolve();
  const prune = (): void => release(new Set([...cache.values()].flatMap(value => value.resources)));
  const dispose = (error = new Error(CLOSED)): void => {
    if (lifetime.signal.aborted) return;
    lifetime.abort(error);
    cache.clear();
    fatalListeners.clear();
    unsubscribeArchive();
    prune();
    closeArchive();
  };
  const reportFatal = (error: Error): void => {
    const listeners = [...fatalListeners];
    dispose(error);
    for (const listener of listeners) listener(error);
  };
  const unsubscribeArchive = onArchiveFatal(reportFatal);
  const run = async <T>(
    options: EpubReadOptions,
    work: (options: EpubReadOptions) => Promise<T>,
  ): Promise<T> => {
    const signal = options.signal
      ? AbortSignal.any([lifetime.signal, options.signal])
      : lifetime.signal;
    signal.throwIfAborted();
    try {
      const result = await work({ ...options, signal });
      signal.throwIfAborted();
      return result;
    } catch (error) {
      if (error instanceof Error && error.name === 'EpubBudgetExceededError') {
        reportFatal(error);
      }
      throw error;
    }
  };
  return {
    readChapter(index, input) {
      const options = typeof input === 'boolean' ? { resources: input } : (input ?? {});
      const resources = options.resources ?? true;
      if (!resources)
        return run(
          { priority: 'background', ...options },
          async resolved => (await read(index, false, resolved)).chapter,
        );
      const task = tail.then(() =>
        run(options, async resolved => {
          const cached = cache.get(index);
          if (cached) return cached.chapter;
          try {
            const result = await read(index, true, resolved);
            resolved.signal?.throwIfAborted();
            cache.set(index, result);
            while (cache.size > 2) cache.delete(cache.keys().next().value!);
            return result.chapter;
          } finally {
            prune();
          }
        }),
      );
      tail = task.then(
        () => {},
        () => {},
      );
      return task;
    },
    readChapterText(index, options) {
      return run({ priority: 'background', ...options }, resolved => readText(index, resolved));
    },
    retainChapter(index) {
      for (const cachedIndex of cache.keys()) if (cachedIndex !== index) cache.delete(cachedIndex);
      prune();
    },
    dispose: () => dispose(),
    onFatalError(listener) {
      fatalListeners.add(listener);
      return () => {
        fatalListeners.delete(listener);
      };
    },
  };
}

/** Release all Blob Object URLs created during EPUB parsing to prevent memory leaks. */
export function cleanupEpubBlobUrls(blobUrls: string[] | undefined): void {
  for (const url of blobUrls ?? []) {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // The URL may already have been revoked.
    }
  }
}
