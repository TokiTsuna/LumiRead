import { useEffect } from 'react';
import { useReader } from './useReader';
import { showToast } from '../utils/toastBus';

export function useElectronBridge() {
  const { openFilePayload } = useReader();

  useEffect(() => {
    const api = typeof window === 'undefined' ? undefined : window.electronAPI;
    if (!api) return;

    const unsubscribe = api.onOpenFile(payload => {
      openFilePayload(payload).catch(err => {
        console.error('Failed to handle Electron onOpenFile:', err);
        showToast('打开文件失败，请重试');
      });
    });

    // 先安装接收器，再允许主进程派发积压的系统打开请求。
    api.rendererReady();
    return unsubscribe;
  }, [openFilePayload]);
}
