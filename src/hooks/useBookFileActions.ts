import { useProviderScope } from '@/hooks/useProviderScope';
import { createStore } from '@/state/createStore';
import { useEffect, useLayoutEffect } from 'react';
import {
  createBookFileActions,
  type UseBookFileActionsOptions as ControllerOptions,
} from '@/controllers/bookFileActions';
import type { BookMetadata } from '@/types/reader';

export { applyBookMetaProgress, buildBookToSave } from '@/controllers/bookFileActions';
export type {
  HandleFileLoadedOptions,
  PendingProgressSnapshot,
} from '@/controllers/bookFileActions';

export interface UseBookFileActionsOptions extends Omit<ControllerOptions, 'getShelfBooks'> {
  shelfBooks?: readonly BookMetadata[];
}

export function useBookFileActions(
  options: UseBookFileActionsOptions,
): Omit<ReturnType<typeof createBookFileActions>, 'dispose'> {
  const { shelf, actions } = useProviderScope(() => {
    const shelf = createStore(options.shelfBooks);
    const actions = createBookFileActions({ ...options, getShelfBooks: shelf.getState });
    return { shelf, actions };
  });
  useLayoutEffect(() => {
    shelf.setState(() => options.shelfBooks);
  }, [shelf, options.shelfBooks]);
  useEffect(() => actions.dispose, [actions]);
  return actions;
}
