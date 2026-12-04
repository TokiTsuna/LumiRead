import { useEffect, useEffectEvent } from 'react';
import { useReaderActions } from './useReader';
import type { ElectronFilePayload } from '@/types/electron';
import { showToast } from '../utils/toastBus';
import { vaultController } from '@/controllers/vaultController';

export function useElectronBridge() {
  const { openFilePayload } = useReaderActions();
  const open = useEffectEvent((payload: ElectronFilePayload) => {
    void openFilePayload(payload).catch(err => {
      console.error('Failed to handle Electron onOpenFile:', err);
      showToast('打开文件失败，请重试');
    });
  });

  useEffect(() => {
    const api = typeof window === 'undefined' ? undefined : window.electronAPI;
    if (!api) return;

    const unsubscribe = api.onOpenFile(payload => open(payload));
    let initialPluginState = true;
    const unsubscribePlugins = api.plugins?.onState?.(snapshot => {
      const initial = initialPluginState;
      initialPluginState = false;
      void import('@/plugins/plugin-runtime')
        .then(async runtime => {
          await runtime.applyPluginPolicy(snapshot);
          if (initial) await runtime.resumePluginCleanups(snapshot);
        })
        .catch(() => showToast('无法加载扩展状态'));
    });

    // 先安装接收器，再允许主进程派发积压的系统打开请求。
    api.rendererReady();
    const disconnectVault = vaultController.connect();
    return () => {
      unsubscribe();
      unsubscribePlugins?.();
      disconnectVault?.();
    };
  }, []);
}
