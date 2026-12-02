import { app, dialog, net, safeStorage, shell } from 'electron';
import path from 'node:path';
import type {
  BuildInfo,
  UpdateDownloadProgress,
  UpdateStateSnapshot,
} from '../shared/updateContract';
import { createUpdateEngine } from './updateEngine';
import { createUpdateInstaller } from './updateInstaller';
import { UPDATE_PUBLIC_KEY } from './updatePolicy';
import { createUpdateStorage } from './updateStorage';
import { createUpdateTransport } from './updateTransport';

interface UpdateRuntimeOptions {
  userData: string;
  executablePath: string;
  portableLauncher: string | null;
  getBuildInfo(): BuildInfo;
  onState(state: UpdateStateSnapshot): void;
  onProgress(progress: UpdateDownloadProgress): void;
  onError(message: string, error: unknown): void;
}

export function createUpdateRuntime(options: UpdateRuntimeOptions) {
  const { userData, executablePath, portableLauncher, getBuildInfo, onState, onProgress, onError } =
    options;
  const storage = createUpdateStorage(userData, safeStorage, process.platform);
  const transport = createUpdateTransport((url, init) => net.fetch(url, init));
  const installer = createUpdateInstaller({
    storage,
    getBuildInfo,
    app,
    shell,
    executablePath,
    portableLauncher,
    portableScriptPath: path.join(app.getAppPath(), 'build', 'apply-portable.ps1'),
    logsDir: path.join(userData, 'logs'),
    onError,
    onCrashLoop(rollbackAvailable) {
      void dialog
        .showMessageBox({
          type: 'error',
          title: 'LumiRead 更新启动失败',
          message: '更新后的版本连续三次未完成正常启动。',
          buttons: rollbackAvailable ? ['保留当前版本', '恢复上一版本'] : ['关闭提示'],
          cancelId: 0,
          defaultId: 0,
        })
        .then(({ response }) => {
          if (rollbackAvailable && response === 1)
            return engine.installAndRestart({ rollback: true });
        })
        .catch(error => onError('无法显示更新恢复提示', error));
    },
  });
  const engine = createUpdateEngine({
    storage,
    getBuildInfo,
    installer,
    publicKey: UPDATE_PUBLIC_KEY || null,
    fetchImpl: transport.fetch,
    isOnline: () => net.isOnline(),
    resolveHost: async hostname =>
      (await net.resolveHost(hostname)).endpoints.map(endpoint => endpoint.address),
    onState,
    onProgress,
  });
  return {
    engine,
    transport,
    start: installer.start,
    rendererGone: installer.rendererGone,
    rendererReady(isHealthy: () => boolean) {
      if (!isHealthy()) return;
      installer.rendererReady(isHealthy);
    },
  };
}
