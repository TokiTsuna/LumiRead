import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron';

export interface ElectronFilePayload {
  name: string;
  /** Optional absolute file path from the OS (Electron only). Used for stable shelf identity. */
  path?: string;
  content?: string;
  /** Primary zero-copy binary buffer for Electron IPC */
  data?: ArrayBuffer;
  /** Optional fallback base64 string (web fallback) */
  dataBase64?: string;
  isBinary: boolean;
}

const openFileHandlers = new Set<(payload: ElectronFilePayload) => void>();
const pendingQueue: ElectronFilePayload[] = [];

// Top-level listener so initial app:openFile events are never dropped before React mounts.
// Multiple subscribers are supported and the queue is unbounded: file-open events are rare
// and dropping them loses user intent, so prefer retaining them until a handler mounts.
ipcRenderer.on('app:openFile', (_event, payload: ElectronFilePayload) => {
  if (openFileHandlers.size > 0) {
    openFileHandlers.forEach((handler) => handler(payload));
  } else {
    pendingQueue.push(payload);
  }
});

contextBridge.exposeInMainWorld('electronAPI', {
  isElectron: true,
  platform: process.platform,

  minimizeWindow: () => {
    ipcRenderer.send('window:minimize');
  },

  maximizeWindow: () => {
    ipcRenderer.send('window:maximize');
  },

  closeWindow: () => {
    ipcRenderer.send('window:close');
  },

  isWindowMaximized: () => {
    return ipcRenderer.invoke('window:isMaximized');
  },

  onWindowStateChange: (callback: (isMaximized: boolean) => void) => {
    const handler = (_event: IpcRendererEvent, isMaximized: boolean) => callback(isMaximized);
    ipcRenderer.on('window:stateChange', handler);
    return () => {
      ipcRenderer.removeListener('window:stateChange', handler);
    };
  },

  onOpenFile: (callback: (payload: ElectronFilePayload) => void) => {
    openFileHandlers.add(callback);
    while (pendingQueue.length > 0) {
      const item = pendingQueue.shift();
      if (item) {
        callback(item);
      }
    }
    return () => {
      openFileHandlers.delete(callback);
    };
  },

  openNativeFileDialog: () => {
    return ipcRenderer.invoke('dialog:openFile');
  },

  openExternal: (url: string) => {
    return ipcRenderer.invoke('shell:openExternal', url);
  },
});
