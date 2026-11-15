import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import { createOpenFileDispatcher } from './openFileDispatcher';
import type { ElectronFilePayload } from './openFileDispatcher';

// Re-exported so existing type imports from preload keep working.
export type { ElectronFilePayload } from './openFileDispatcher';

// Queue/subscription semantics live in openFileDispatcher (unit-tested module);
// preload only wires the ipcRenderer "app:openFile" primitive into it. The
// top-level listener ensures initial open-file events are never dropped before
// React mounts.
const openFileDispatcher = createOpenFileDispatcher();
ipcRenderer.on('app:openFile', (_event, payload: ElectronFilePayload) => {
  openFileDispatcher.dispatch(payload);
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
    return openFileDispatcher.subscribe(callback);
  },

  openNativeFileDialog: () => {
    return ipcRenderer.invoke('dialog:openFile');
  },

  readSourceFile: (filePath: string, token: string) =>
    ipcRenderer.invoke('file:readSource', filePath, token),

  openDroppedFile: (file: File) => {
    const filePath = webUtils.getPathForFile(file);
    return filePath ? ipcRenderer.invoke('file:openDropped', filePath) : Promise.resolve(null);
  },

  openExternal: (url: string) => {
    return ipcRenderer.invoke('shell:openExternal', url);
  },
});
