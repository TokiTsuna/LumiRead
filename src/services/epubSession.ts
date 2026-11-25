import type { EpubChapter } from '@/types/reader';

export interface EpubChapterContent {
  chapter: EpubChapter;
  resources: string[];
}

export interface EpubResourceSession {
  readChapter(index: number, resources?: boolean): Promise<EpubChapter>;
  retainChapter(index: number): void;
  dispose(): void;
  onFatalError(listener: (error: Error) => void): () => void;
}

/** Serialize ZIP work and retain at most the mounted chapter and one pending replacement. */
export function createEpubResourceSession(
  read: (index: number, resources: boolean) => Promise<EpubChapterContent>,
  release: (retainedUrls: ReadonlySet<string>) => void,
  closeArchive: () => void,
): EpubResourceSession {
  const cache = new Map<number, EpubChapterContent>();
  const fatalListeners = new Set<(error: Error) => void>();
  let closed = false;
  let failure: unknown;
  let tail = Promise.resolve();
  const prune = (): void => release(new Set([...cache.values()].flatMap(value => value.resources)));
  const dispose = (): void => {
    if (closed) return;
    closed = true;
    cache.clear();
    fatalListeners.clear();
    prune();
    closeArchive();
  };
  return {
    readChapter(index, resources = true) {
      const task = tail.then(async () => {
        if (failure) throw failure;
        if (closed) throw new Error('EPUB 阅读会话已关闭');
        const cached = resources ? cache.get(index) : undefined;
        if (cached) return cached.chapter;
        try {
          const result = await read(index, resources);
          if (closed) {
            prune();
            throw new Error('EPUB 阅读会话已关闭');
          }
          if (resources) {
            cache.set(index, result);
            while (cache.size > 2) cache.delete(cache.keys().next().value!);
            prune();
          }
          return result.chapter;
        } catch (error) {
          if (error instanceof Error && error.name === 'EpubBudgetExceededError') {
            failure = error;
            const listeners = [...fatalListeners];
            dispose();
            for (const listener of listeners) listener(error);
          }
          throw error;
        }
      });
      tail = task.then(
        () => {},
        () => {},
      );
      return task;
    },
    retainChapter(index) {
      for (const cachedIndex of cache.keys()) if (cachedIndex !== index) cache.delete(cachedIndex);
      prune();
    },
    dispose,
    onFatalError(listener) {
      fatalListeners.add(listener);
      return () => {
        fatalListeners.delete(listener);
      };
    },
  };
}

/**
 * Release all Blob Object URLs created during EPUB parsing to prevent memory leaks
 */
export function cleanupEpubBlobUrls(blobUrls: string[] | undefined): void {
  if (!blobUrls || !blobUrls.length) return;
  blobUrls.forEach(url => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore if already revoked
    }
  });
}
