import { useEffect } from 'react';
import { useReader } from './useReader';

export function useElectronBridge() {
  const { openFilePayload } = useReader();

  useEffect(() => {
    if (typeof window === 'undefined' || !window.electronAPI?.onOpenFile) {
      return;
    }

    const unsubscribe = window.electronAPI.onOpenFile((payload) => {
      openFilePayload(payload).catch((err) =>
        console.error('Failed to handle Electron onOpenFile:', err)
      );
    });

    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [openFilePayload]);
}
