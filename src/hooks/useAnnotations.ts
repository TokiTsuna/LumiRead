import { use, useContext } from 'react';
import {
  AnnotationsContext,
  AnnotationsStoreContext,
  type AnnotationsActions,
  type AnnotationsContextType,
  type AnnotationsState,
} from '@/contexts/AnnotationsContext';
import { useStoreSelector } from '@/state/createStore';

export function useAnnotations(): AnnotationsContextType {
  const context = useContext(AnnotationsContext);
  if (!context) {
    throw new Error('useAnnotations must be used within an AnnotationsProvider');
  }
  return context;
}

export function useAnnotationsActions(): AnnotationsActions {
  const scope = useContext(AnnotationsStoreContext);
  const actions = scope ? scope.actions : use(AnnotationsContext);
  if (!actions) throw new Error('useAnnotationsActions must be used within an AnnotationsProvider');
  return actions;
}

export function useAnnotationsSelector<T>(
  selector: (state: AnnotationsState) => T,
  equal?: (a: T, b: T) => boolean,
): T {
  const scope = useContext(AnnotationsStoreContext);
  const legacy = scope ? undefined : use(AnnotationsContext);
  return useStoreSelector(scope?.store, selector, equal, () => {
    if (!legacy)
      throw new Error('useAnnotationsSelector must be used within an AnnotationsProvider');
    return selector(legacy);
  });
}
