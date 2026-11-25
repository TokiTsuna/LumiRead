import { useRef } from 'react';

export function useProviderScope<T>(createScope: () => T): T {
  const ref = useRef<{ scope: T } | null>(null);
  if (ref.current === null) ref.current = { scope: createScope() };
  // The initialization-only ref holds a stable store and actions. Selectors read snapshots.
  // eslint-disable-next-line react-hooks/refs
  return ref.current.scope;
}
