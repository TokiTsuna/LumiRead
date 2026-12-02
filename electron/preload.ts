import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type {
  IElectronAPI,
  IpcInvokeChannels,
  IpcPushEvents,
  IpcSendChannels,
} from '../shared/ipcContract';
import { createOpenFileDispatcher, createTrustedDropGuard } from './openFileDispatcher';

function invoke<K extends keyof IpcInvokeChannels>(
  channel: K,
  ...args: IpcInvokeChannels[K]['args']
): Promise<IpcInvokeChannels[K]['result']> {
  return ipcRenderer.invoke(channel, ...args);
}

function send<K extends keyof IpcSendChannels>(channel: K, ...args: IpcSendChannels[K]): void {
  ipcRenderer.send(channel, ...args);
}

function onPush<K extends keyof IpcPushEvents>(
  channel: K,
  callback: (...args: IpcPushEvents[K]) => void,
): () => void {
  const handler = (_event: IpcRendererEvent, ...args: IpcPushEvents[K]) => callback(...args);
  ipcRenderer.on(channel, handler);
  return () => {
    ipcRenderer.removeListener(channel, handler);
  };
}

const openFileDispatcher = createOpenFileDispatcher();
onPush('app:openFile', payload => openFileDispatcher.dispatch(payload));

const trustedDrop = createTrustedDropGuard(file => webUtils.getPathForFile(file));
window.addEventListener('drop', trustedDrop.capture, true);

const electronAPI = {
  isElectron: true,
  platform: process.platform,
  minimizeWindow: () => send('window:minimize'),
  maximizeWindow: () => send('window:maximize'),
  closeWindow: () => send('window:close'),
  rendererReady: () => send('app:rendererReady'),
  isWindowMaximized: () => invoke('window:isMaximized'),
  setAlwaysOnTop: pinned => invoke('window:setAlwaysOnTop', pinned),
  isAlwaysOnTop: () => invoke('window:isAlwaysOnTop'),
  onWindowStateChange: callback => onPush('window:stateChange', callback),
  onOpenFile: callback => openFileDispatcher.subscribe(callback),
  openNativeFileDialog: () => invoke('dialog:openFile'),
  openNativeFolderDialog: () => invoke('dialog:openFolder'),
  reopenVault: (directory: string, token: string) => invoke('vault:reopen', directory, token),
  listVaultTree: (id: string, expanded: string[]) => invoke('vault:listTree', id, expanded),
  openVaultFile: (id: string, relative: string) => invoke('vault:openFile', id, relative),
  closeVault: (id: string) => invoke('vault:close', id),
  onVaultChanged: (callback: (...args: IpcPushEvents['vault:changed']) => void) =>
    onPush('vault:changed', callback),
  exportPdf: defaultFilename => invoke('document:exportPdf', defaultFilename),
  readSourceFile: (filePath, token) => invoke('file:readSource', filePath, token),
  openRelativeMarkdown: (id: string, relPath: string) =>
    invoke('file:openRelativeMarkdown', id, relPath),
  reloadSource: (id: string) => invoke('source:reload', id),
  watchSource: (id: string) => invoke('source:watch', id),
  activateBookSession: (id: string | null) => invoke('book:activate', id),
  releaseBookSession: (id: string) => invoke('book:release', id),
  setWindowBackground: (color: string) => invoke('window:setBackground', color),
  onSourceChanged: (callback: (...args: IpcPushEvents['source:changed']) => void) =>
    onPush('source:changed', callback),
  onEpubBudgetExceeded: (callback: (...args: IpcPushEvents['book:epubBudgetExceeded']) => void) =>
    onPush('book:epubBudgetExceeded', callback),
  openDroppedFile: async file => {
    const filePath = trustedDrop.takePath(file);
    return filePath ? invoke('file:openDropped', filePath) : null;
  },
  openExternal: url => invoke('shell:openExternal', url),
  revealFile: target => invoke('shell:revealFile', target),
  openInExternalEditor: target => invoke('shell:openInExternalEditor', target),
  writeClipboardPng: png =>
    navigator.userActivation.isActive ? invoke('clipboard:writePng', png) : Promise.resolve(false),
  getBuildInfo: () => invoke('app:getBuildInfo'),
  getUpdaterConfig: () => invoke('update:getConfig'),
  setUpdaterConfig: patch => invoke('update:setConfig', patch),
  setUpdaterAuthToken: token => invoke('update:setAuthToken', token),
  listUpdateBranches: () => invoke('update:listBranches'),
  checkForUpdates: options => invoke('update:check', options),
  downloadUpdate: () => invoke('update:download'),
  cancelUpdateDownload: () => invoke('update:cancelDownload'),
  savePreUpdateBackup: backupJson => invoke('update:savePreUpdateBackup', backupJson),
  installUpdateAndRestart: options => invoke('update:installAndRestart', options),
  revealStagedUpdateAsset: () => invoke('update:revealStagedAsset'),
  revealUpdateBackupFolder: () => invoke('update:revealBackupFolder'),
  consumePostUpdateNotice: () => invoke('update:consumePostUpdateNotice'),
  readPendingUpdateBackup: () => invoke('update:readPendingBackup'),
  onUpdateStateChange: callback => onPush('update:stateChange', callback),
  onUpdateDownloadProgress: callback => onPush('update:downloadProgress', callback),
} satisfies IElectronAPI;

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
