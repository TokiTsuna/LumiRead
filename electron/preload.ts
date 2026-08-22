import { contextBridge, ipcRenderer } from 'electron';

export interface ElectronFilePayload {
  name: string;
  path: string;
  content?: string;
  dataBase64?: string;
  isBinary: boolean;
}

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
    const handler = (_: any, payload: ElectronFilePayload) => callback(payload);
    ipcRenderer.on('app:openFile', handler);
    return () => {
      ipcRenderer.removeListener('app:openFile', handler);
    };
  },

  openNativeFileDialog: () => {
    return ipcRenderer.invoke('dialog:openFile');
  },

  openExternal: (url: string) => {
    return ipcRenderer.invoke('shell:openExternal', url);
  },
});
