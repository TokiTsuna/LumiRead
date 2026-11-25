import { use, useContext } from 'react';
import {
  ReaderContext,
  ReaderStoreContext,
  type ReaderActions,
  type ReaderContextType,
  type ReaderState,
} from '@/contexts/ReaderContext';
import { readReaderState } from '@/controllers/bookSessionController';
import { useStoreSelector } from '@/state/createStore';

export function useReader(): ReaderContextType {
  const context = useContext(ReaderContext);
  if (!context) {
    throw new Error('useReader must be used within a ReaderProvider');
  }
  return context;
}

export function useOptionalReaderActions(): ReaderActions | undefined {
  const scope = useContext(ReaderStoreContext);
  return scope ? scope.actions : use(ReaderContext);
}

export function useReaderActions(): ReaderActions {
  const actions = useOptionalReaderActions();
  if (!actions) throw new Error('useReaderActions must be used within a ReaderProvider');
  return actions;
}

export function useReaderSelector<T>(
  selector: (state: ReaderState) => T,
  equal?: (a: T, b: T) => boolean,
): T {
  const scope = useContext(ReaderStoreContext);
  const legacy = scope ? undefined : use(ReaderContext);
  return useStoreSelector(
    scope?.store,
    state => selector(readReaderState(state)),
    equal,
    () => {
      if (!legacy) throw new Error('useReaderSelector must be used within a ReaderProvider');
      return selector({ ...legacy, activeDocument: null, chapterChangeSource: 'user' });
    },
  );
}

export function useOptionalReaderSelector<T>(selector: (state: ReaderState) => T): T | undefined {
  const scope = useContext(ReaderStoreContext);
  const legacy = scope ? undefined : use(ReaderContext);
  return useStoreSelector(
    scope?.store,
    state => selector(readReaderState(state)),
    undefined,
    () =>
      legacy
        ? selector({ ...legacy, activeDocument: null, chapterChangeSource: 'user' })
        : undefined,
  );
}

export function useCurrentBookSourceSessionId(): string | undefined {
  return useOptionalReaderSelector(
    state => state.mdParseResult?.sourceSessionId ?? state.epubParseResult?.sourceSessionId,
  );
}
