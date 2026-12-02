import { useContext } from 'react';
import { UpdateContext } from '@/contexts/UpdateContext';
import { UNSUPPORTED_UPDATE_STATE, type UpdateController } from '@/controllers/updateController';
import { useStoreSelector } from '@/state/createStore';
import type { UpdateMachineState } from '@/types/updater';

export function useOptionalUpdateActions(): UpdateController['actions'] | undefined {
  return useContext(UpdateContext)?.actions;
}

export function useUpdateActions(): UpdateController['actions'] {
  const actions = useOptionalUpdateActions();
  if (!actions) throw new Error('useUpdateActions must be used within an UpdateProvider');
  return actions;
}

export function useOptionalUpdateSelector<T>(
  selector: (state: UpdateMachineState) => T,
): T | undefined {
  const scope = useContext(UpdateContext);
  return useStoreSelector(scope?.store, selector, undefined, () => undefined);
}

export function useUpdateSelector<T>(selector: (state: UpdateMachineState) => T): T {
  const scope = useContext(UpdateContext);
  return useStoreSelector(scope?.store, selector, undefined, () =>
    selector(UNSUPPORTED_UPDATE_STATE),
  );
}
