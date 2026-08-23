import { contextBridge, ipcRenderer } from 'electron';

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

let openFileHandler: ((payload: ElectronFilePayload) => void) | null = null;
const pendingQueue: ElectronFilePayload[] = [];
const MAX_PENDING_QUEUE = 3;

// Top-level listener so initial app:openFile events are never dropped before React mounts
ipcRenderer.on('app:openFile', (_event, payload: ElectronFilePayload) => {
  if (openFileHandler) {
    openFileHandler(payload);
  } else {
    if (pendingQueue.length >= MAX_PENDING_QUEUE) {
      pendingQueue.shift();
    }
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
    const handler = (_: any, isMaximized: boolean) => callback(isMaximized);
    ipcRenderer.on('window:stateChange', handler);
    return () => {
      ipcRenderer.removeListener('window:stateChange', handler);
    };
  },

  onOpenFile: (callback: (payload: ElectronFilePayload) => void) => {
    openFileHandler = callback;
    while (pendingQueue.length > 0) {
      const item = pendingQueue.shift();
      if (item) {
        callback(item);
      }
    }
    return () => {
      if (openFileHandler === callback) {
        openFileHandler = null;
      }
    };
  },

  openNativeFileDialog: () => {
    return ipcRenderer.invoke('dialog:openFile');
  },

  openExternal: (url: string) => {
    return ipcRenderer.invoke('shell:openExternal', url);
  },
});
