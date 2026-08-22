import { contextBridge, ipcRenderer } from 'electron';

export interface ElectronFilePayload {
  name: string;
  path: string;
  content?: string;
  dataBase64?: string;
  isBinary: boolean;
}

let openFileHandler: ((payload: ElectronFilePayload) => void) | null = null;
let pendingOpenFile: ElectronFilePayload | null = null;

// Top-level listener so initial app:openFile is never dropped before React mounts
ipcRenderer.on('app:openFile', (_event, payload: ElectronFilePayload) => {
  if (openFileHandler) {
    openFileHandler(payload);
  } else {
    pendingOpenFile = payload;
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
    if (pendingOpenFile) {
      callback(pendingOpenFile);
      pendingOpenFile = null;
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
