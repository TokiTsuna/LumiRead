import { useProviderScope } from '@/hooks/useProviderScope';
import { useEffect, useLayoutEffect } from 'react';
import {
  createBookContentLoader,
  type UseBookContentLoaderOptions,
} from '@/controllers/bookContentLoader';

export { applyLatestProgress } from '@/controllers/bookContentLoader';
export type {
  BookContentStateActions,
  BookLoadOptions,
  BookOpenCommit,
  LatestBookProgress,
  ResolveLatestProgress,
  UseBookContentLoaderOptions,
} from '@/controllers/bookContentLoader';

export function useBookContentLoader(
  options: UseBookContentLoaderOptions,
): Pick<ReturnType<typeof createBookContentLoader>, 'loadEpubBlob' | 'loadMarkdownContent'> {
  const loader = useProviderScope(() => createBookContentLoader(options));
  useLayoutEffect(() => loader.syncReaderState(options.readerState), [loader, options.readerState]);
  useEffect(() => {
    loader.start();
    return loader.dispose;
  }, [loader]);
  return loader;
}
