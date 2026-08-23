import { useEffect } from 'react';
import { useReader } from './useReader';

export function useElectronBridge() {
  const { openFilePayload } = useReader();

  useEffect(() => {
    if (typeof window === 'undefined' || !window.electronAPI?.onOpenFile) {
      return;
    }

    const unsubscribe = window.electronAPI.onOpenFile((payload) => {
      openFilePayload(payload).catch((err) => {
        console.error('Failed to handle Electron onOpenFile:', err);
        alert('打开文件失败，请重试');
      });
    });

    return () => {
      if (typeof unsubscribe === 'function') {
        unsubscribe();
      }
    };
  }, [openFilePayload]);
}
