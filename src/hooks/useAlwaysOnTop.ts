import { useEffect } from 'react';
import { createStore, useStoreSelector, type Store } from '@/state/createStore';
import type { IElectronAPI } from '@/types/electron';
import { showToast } from '@/utils/toastBus';

interface PinState {
  pinned: boolean | undefined;
  toggling: boolean;
}

const INITIAL_PIN: PinState = { pinned: undefined, toggling: false };
const pinStores = new WeakMap<IElectronAPI, Store<PinState>>();

function getPinStore(api: IElectronAPI): Store<PinState> {
  let store = pinStores.get(api);
  if (!store) {
    store = createStore(INITIAL_PIN);
    pinStores.set(api, store);
  }
  return store;
}

export async function toggleAlwaysOnTop(api: IElectronAPI): Promise<void> {
  const store = getPinStore(api);
  const initial = store.getState();
  if (initial.toggling) return;
  store.setState(state => ({ ...state, toggling: true }));
  let pinned = initial.pinned ?? false;
  try {
    pinned = await api.isAlwaysOnTop();
    pinned = await api.setAlwaysOnTop(!pinned);
  } catch (error) {
    console.error('无法切换窗口置顶', error);
    showToast('切换窗口置顶失败，请重试');
  } finally {
    store.setState(() => ({ pinned, toggling: false }));
  }
}

export function useAlwaysOnTop(api: IElectronAPI | undefined): {
  pinned: boolean;
  pending: boolean;
  togglePin: () => Promise<void>;
} {
  const store = api ? getPinStore(api) : undefined;
  const { pinned, toggling } = useStoreSelector(
    store,
    state => state,
    undefined,
    () => INITIAL_PIN,
  );

  useEffect(() => {
    if (!api || !store || store.getState() !== INITIAL_PIN) return;
    let mounted = true;
    void api
      .isAlwaysOnTop()
      .catch(error => {
        console.error('无法读取窗口置顶状态', error);
        return false;
      })
      .then(value => {
        if (mounted) {
          // A toggle may have superseded the initial IPC read.
          store.setState(state => (state === INITIAL_PIN ? { ...state, pinned: value } : state));
        }
      });
    return () => {
      mounted = false;
    };
  }, [api, store]);

  return {
    pinned: pinned ?? false,
    pending: pinned === undefined || toggling,
    togglePin: async () => {
      if (api && pinned !== undefined) await toggleAlwaysOnTop(api);
    },
  };
}
