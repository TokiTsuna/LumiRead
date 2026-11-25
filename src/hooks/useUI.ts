import { use, useContext } from 'react';
import {
  UIContext,
  UIStoreContext,
  type UIActions,
  type UIContextType,
  type UIState,
} from '@/contexts/UIContext';
import { useStoreSelector } from '@/state/createStore';

export function useUI(): UIContextType {
  const context = useContext(UIContext);
  if (!context) {
    throw new Error('useUI must be used within a UIProvider');
  }
  return context;
}

export function useOptionalUIActions(): UIActions | undefined {
  const scope = useContext(UIStoreContext);
  return scope ? scope.actions : use(UIContext);
}

export function useUIActions(): UIActions {
  const actions = useOptionalUIActions();
  if (!actions) throw new Error('useUIActions must be used within a UIProvider');
  return actions;
}

export function useUISelector<T>(
  selector: (state: UIState) => T,
  equal?: (a: T, b: T) => boolean,
): T;
export function useUISelector<T>(
  selector: (state: UIState) => T,
  equal: ((a: T, b: T) => boolean) | undefined,
  fallback: T,
): T;
export function useUISelector<T>(
  selector: (state: UIState) => T,
  equal?: (a: T, b: T) => boolean,
  fallback?: T,
): T {
  const scope = useContext(UIStoreContext);
  const legacy = scope ? undefined : use(UIContext);
  return useStoreSelector(scope?.store, selector, equal, () => {
    if (legacy) return selector({ ...legacy, selection: legacy.textSelection });
    if (fallback !== undefined) return fallback;
    throw new Error('useUISelector must be used within a UIProvider');
  });
}
