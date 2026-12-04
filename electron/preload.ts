import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron';
import type {
  IElectronAPI,
  IpcInvokeChannels,
  IpcPushEvents,
  IpcSendChannels,
  PluginIpcChannel,
} from '../shared/ipcContract';
import type { PluginResult } from '../shared/pluginManifest';
import { createOpenFileDispatcher, createTrustedDropGuard } from './openFileDispatcher';

// WebRTC sockets do not pass through Session.webRequest.
contextBridge.executeInMainWorld({
  func: () => {
    for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection']) {
      Object.defineProperty(globalThis, name, {
        value: undefined,
        configurable: false,
        writable: false,
      });
    }
  },
});

function invoke<K extends keyof IpcInvokeChannels>(
  channel: K,
  ...args: IpcInvokeChannels[K]['args']
): Promise<IpcInvokeChannels[K]['result']> {
  return ipcRenderer.invoke(channel, ...args);
}

function withActivation<K extends PluginIpcChannel>(
  channel: K,
  ...args: IpcInvokeChannels[K]['args']
): Promise<IpcInvokeChannels[K]['result'] | Extract<PluginResult<never>, { ok: false }>> {
  return navigator.userActivation.isActive
    ? invoke(channel, ...args)
    : Promise.resolve({ ok: false, code: 'denied' });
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
  plugins: {
    getState: () => invoke('plugins:getState'),
    acceptDisclaimerAndEnable: change =>
      withActivation('plugins:acceptDisclaimerAndEnable', change),
    setNetworkEnabled: change => withActivation('plugins:setNetworkEnabled', change),
    setPluginEnabled: change => withActivation('plugins:setPluginEnabled', change),
    updatePluginConfig: change => withActivation('plugins:updatePluginConfig', change),
    revokeDisclaimer: change => withActivation('plugins:revokeDisclaimer', change),
    clearPluginData: change => withActivation('plugins:clearPluginData', change),
    getAuditLog: () => invoke('plugins:getAuditLog'),
    execute: change => withActivation('plugins:execute', change),
    cancel: requestId => invoke('plugins:cancel', requestId),
    chooseVault: change => withActivation('plugins:chooseVault', change),
    finishCleanup: change => invoke('plugins:finishCleanup', change),
    previewImport: change => withActivation('plugins:previewImport', change),
    confirmImport: change => withActivation('plugins:confirmImport', change),
    onState: callback => onPush('plugins:state', callback),
    onText: callback => onPush('plugins:text', callback),
  },
  secrets: {
    set: change => withActivation('secrets:set', change),
    delete: change => withActivation('secrets:delete', change),
    has: target => invoke('secrets:has', target),
    listMeta: pluginId => invoke('secrets:listMeta', pluginId),
  },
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
