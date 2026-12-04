import type {
  BuildInfo,
  PostUpdateNotice,
  PreUpdateBackupResult,
  UpdateBranchSummary,
  UpdateCheckOptions,
  UpdateCheckResult,
  UpdateDownloadProgress,
  UpdateInstallOptions,
  UpdaterConfig,
  UpdaterConfigPatch,
  UpdateStateSnapshot,
} from './updateContract';
import type { PluginResult } from './pluginManifest';
import type {
  PluginDispatch,
  PluginDispatchResponse,
  PluginImportPreview,
  PluginAuditEntry,
  PluginConfig,
  PluginPolicySnapshot,
  SecretMeta,
  SecretTarget,
} from './pluginPolicyContract';

export const PLUGIN_IPC_CHANNELS = [
  'plugins:getState',
  'plugins:acceptDisclaimerAndEnable',
  'plugins:setNetworkEnabled',
  'plugins:setPluginEnabled',
  'plugins:updatePluginConfig',
  'plugins:revokeDisclaimer',
  'plugins:clearPluginData',
  'plugins:getAuditLog',
  'plugins:execute',
  'plugins:cancel',
  'plugins:chooseVault',
  'plugins:finishCleanup',
  'plugins:previewImport',
  'plugins:confirmImport',
  'secrets:set',
  'secrets:delete',
  'secrets:has',
  'secrets:listMeta',
] as const;
export type PluginIpcChannel = (typeof PLUGIN_IPC_CHANNELS)[number];
type PolicyChange = { revision: number };
type InstanceChange = PolicyChange & { pluginId: string };
type CredentialChange = PolicyChange & { target: SecretTarget };
type PolicyResult = PluginResult<PluginPolicySnapshot>;

/** ADR-0003 的离线副本上限。 */
export const LOCAL_BOOK_CACHE_LIMIT_BYTES = 10 * 1024 * 1024;
/** Allows 128 MiB of quoted-printable data with MIME line folding and headers. */
export const MAX_HTML_ARCHIVE_FILE_BYTES = 400 * 1024 * 1024;
export const BOOK_ASSET_SCHEME = 'lumiread-asset';
export const CLIPBOARD_PNG_MAX_BYTES = 64 * 1024 * 1024;
export const CLIPBOARD_PNG_MAX_PIXELS = 32 * 1024 * 1024;

interface FileContentBase {
  name: string;
  /** 主进程解析出的本地绝对路径，用于书架定位。 */
  path: string;
  fileSize: number;
  /** 文件原始字节的 SHA-256。 */
  contentFingerprint: string;
  sessionId?: string;
  /** Runtime-only path of the source below its authorized Vault root. */
  vaultRelativePath?: string;
}

export interface VaultHandle {
  id: string;
  realPath: string;
  name: string;
  token?: string;
}

export interface VaultEntry {
  path: string;
  kind: 'file' | 'directory';
}

export interface VaultTree {
  entries: VaultEntry[];
  truncated: boolean;
  expandedWatchOnly: boolean;
}

export interface BinaryFileContent extends FileContentBase {
  isBinary: true;
  data: ArrayBuffer;
  diskEpub?: never;
}

export interface DiskEpubSource {
  sessionId: string;
  fileSize: number;
  entries: { name: string; estimatedBytes: number }[];
}

export interface DiskEpubFileContent extends FileContentBase {
  isBinary: true;
  sessionId: string;
  diskEpub: DiskEpubSource;
  data?: never;
  /** 首次导入的小书可保存离线副本，阅读始终使用 diskEpub。 */
  offlineArchive?: ArrayBuffer;
}

export interface TextFileContent extends FileContentBase {
  isBinary: false;
  content: string;
  /** 仅在不同于字节指纹时提供，用于兼容旧书架及浏览器导入的文本身份。 */
  legacyTextFingerprint?: string;
}

export type FileContentPayload = BinaryFileContent | DiskEpubFileContent | TextFileContent;

export type PersistentFilePayload = FileContentPayload & {
  persistence: 'source';
  sourceToken: string;
};

export type SessionFilePayload = FileContentPayload & {
  persistence: 'session';
  sourceToken?: never;
};

export type ElectronFilePayload = PersistentFilePayload | SessionFilePayload;

export type LocalFileTarget =
  { kind: 'source'; path: string; token: string } | { kind: 'session'; sessionId: string };

export interface IpcInvokeChannels {
  'plugins:getState': { args: []; result: PolicyResult };
  'plugins:acceptDisclaimerAndEnable': {
    args: [change: PolicyChange & { version: number; hash: string }];
    result: PolicyResult;
  };
  'plugins:setNetworkEnabled': {
    args: [change: PolicyChange & { enabled: boolean }];
    result: PolicyResult;
  };
  'plugins:setPluginEnabled': {
    args: [change: InstanceChange & { enabled: boolean }];
    result: PolicyResult;
  };
  'plugins:updatePluginConfig': {
    args: [change: InstanceChange & { config: PluginConfig }];
    result: PolicyResult;
  };
  'plugins:revokeDisclaimer': { args: [change: PolicyChange]; result: PolicyResult };
  'plugins:clearPluginData': { args: [change: InstanceChange]; result: PolicyResult };
  'plugins:getAuditLog': { args: []; result: PluginResult<PluginAuditEntry[]> };
  'plugins:execute': {
    args: [change: PluginDispatch];
    result: PluginResult<PluginDispatchResponse>;
  };
  'plugins:cancel': { args: [requestId: string]; result: PluginResult<void> };
  'plugins:chooseVault': { args: [change: InstanceChange]; result: PolicyResult };
  'plugins:finishCleanup': { args: [change: InstanceChange]; result: PolicyResult };
  'plugins:previewImport': {
    args: [change: PolicyChange];
    result: PluginResult<PluginImportPreview>;
  };
  'plugins:confirmImport': {
    args: [change: PolicyChange & { receipt: string }];
    result: PolicyResult;
  };
  'secrets:set': { args: [change: CredentialChange]; result: PluginResult<SecretMeta> };
  'secrets:delete': { args: [change: CredentialChange]; result: PluginResult<void> };
  'secrets:has': { args: [target: SecretTarget]; result: PluginResult<boolean> };
  'secrets:listMeta': { args: [pluginId: string]; result: PluginResult<SecretMeta[]> };
  'window:isMaximized': { args: []; result: boolean };
  'window:setAlwaysOnTop': { args: [pinned: boolean]; result: boolean };
  'window:isAlwaysOnTop': { args: []; result: boolean };
  'dialog:openFile': { args: []; result: ElectronFilePayload | null };
  'dialog:openFolder': { args: []; result: VaultHandle | null };
  'vault:reopen': { args: [realPath: string, token: string]; result: VaultHandle | null };
  'vault:listTree': { args: [id: string, expanded: string[]]; result: VaultTree | null };
  'vault:openFile': { args: [id: string, relativePath: string]; result: SessionFilePayload | null };
  'vault:close': { args: [id: string]; result: void };
  'document:exportPdf': { args: [defaultFilename: string]; result: string | null };
  'file:readSource': {
    args: [filePath: string, token: string];
    result: PersistentFilePayload | null;
  };
  'file:openDropped': { args: [filePath: string]; result: SessionFilePayload | null };
  'file:openRelativeMarkdown': {
    args: [sessionId: string, relPath: string];
    result: ElectronFilePayload | null;
  };
  'source:reload': { args: [sessionId: string]; result: ElectronFilePayload | null };
  'source:watch': { args: [sessionId: string]; result: void };
  'book:activate': { args: [sessionId: string | null]; result: void };
  'book:release': { args: [sessionId: string]; result: void };
  'window:setBackground': { args: [color: string]; result: void };
  'shell:openExternal': { args: [url: string]; result: void };
  'shell:revealFile': { args: [target: LocalFileTarget]; result: boolean };
  'shell:openInExternalEditor': { args: [target: LocalFileTarget]; result: boolean };
  'clipboard:writePng': { args: [png: ArrayBuffer]; result: boolean };
  'app:getBuildInfo': { args: []; result: BuildInfo };
  'update:getConfig': { args: []; result: UpdaterConfig };
  'update:setConfig': { args: [patch: UpdaterConfigPatch]; result: UpdaterConfig };
  'update:setAuthToken': { args: [token: string | null]; result: UpdaterConfig };
  'update:listBranches': { args: []; result: UpdateBranchSummary[] };
  'update:check': { args: [options?: UpdateCheckOptions]; result: UpdateCheckResult };
  'update:download': { args: []; result: UpdateStateSnapshot };
  'update:cancelDownload': { args: []; result: void };
  'update:savePreUpdateBackup': { args: [backupJson: string]; result: PreUpdateBackupResult };
  'update:installAndRestart': { args: [options?: UpdateInstallOptions]; result: boolean };
  'update:revealStagedAsset': { args: []; result: boolean };
  'update:revealBackupFolder': { args: []; result: boolean };
  'update:consumePostUpdateNotice': { args: []; result: PostUpdateNotice | null };
  'update:readPendingBackup': { args: []; result: string | null };
}

export interface IpcSendChannels {
  'window:minimize': [];
  'window:maximize': [];
  'window:close': [];
  'app:rendererReady': [];
}

export interface IpcPushEvents {
  'plugins:state': [state: PluginPolicySnapshot];
  'plugins:text': [requestId: string, text: string];
  'update:stateChange': [state: UpdateStateSnapshot];
  'update:downloadProgress': [progress: UpdateDownloadProgress];
  'window:stateChange': [isMaximized: boolean];
  'app:openFile': [payload: ElectronFilePayload];
  'source:changed': [sessionId: string];
  'vault:changed': [id: string];
  'book:epubBudgetExceeded': [
    sessionId: string,
    details: import('./epubBudget').EpubBudgetExceededErrorDetails,
  ];
}

type Invoke<K extends keyof IpcInvokeChannels> = (
  ...args: IpcInvokeChannels[K]['args']
) => Promise<IpcInvokeChannels[K]['result']>;

type Send<K extends keyof IpcSendChannels> = (...args: IpcSendChannels[K]) => void;
type Subscribe<K extends keyof IpcPushEvents> = (
  callback: (...args: IpcPushEvents[K]) => void,
) => () => void;

export interface IElectronAPI {
  plugins?: {
    getState: Invoke<'plugins:getState'>;
    acceptDisclaimerAndEnable: Invoke<'plugins:acceptDisclaimerAndEnable'>;
    setNetworkEnabled: Invoke<'plugins:setNetworkEnabled'>;
    setPluginEnabled: Invoke<'plugins:setPluginEnabled'>;
    updatePluginConfig: Invoke<'plugins:updatePluginConfig'>;
    revokeDisclaimer: Invoke<'plugins:revokeDisclaimer'>;
    clearPluginData: Invoke<'plugins:clearPluginData'>;
    getAuditLog: Invoke<'plugins:getAuditLog'>;
    execute: Invoke<'plugins:execute'>;
    cancel: Invoke<'plugins:cancel'>;
    chooseVault: Invoke<'plugins:chooseVault'>;
    finishCleanup: Invoke<'plugins:finishCleanup'>;
    previewImport: Invoke<'plugins:previewImport'>;
    confirmImport: Invoke<'plugins:confirmImport'>;
    onState: (callback: (...args: IpcPushEvents['plugins:state']) => void) => () => void;
    onText: (callback: (...args: IpcPushEvents['plugins:text']) => void) => () => void;
  };
  secrets?: {
    set: Invoke<'secrets:set'>;
    delete: Invoke<'secrets:delete'>;
    has: Invoke<'secrets:has'>;
    listMeta: Invoke<'secrets:listMeta'>;
  };
  isElectron: true;
  platform: string;
  minimizeWindow: Send<'window:minimize'>;
  maximizeWindow: Send<'window:maximize'>;
  closeWindow: Send<'window:close'>;
  rendererReady: Send<'app:rendererReady'>;
  isWindowMaximized: Invoke<'window:isMaximized'>;
  setAlwaysOnTop: Invoke<'window:setAlwaysOnTop'>;
  isAlwaysOnTop: Invoke<'window:isAlwaysOnTop'>;
  onWindowStateChange: Subscribe<'window:stateChange'>;
  onOpenFile: Subscribe<'app:openFile'>;
  openNativeFileDialog: Invoke<'dialog:openFile'>;
  openNativeFolderDialog?: Invoke<'dialog:openFolder'>;
  reopenVault?: Invoke<'vault:reopen'>;
  listVaultTree?: Invoke<'vault:listTree'>;
  openVaultFile?: Invoke<'vault:openFile'>;
  closeVault?: Invoke<'vault:close'>;
  onVaultChanged?: Subscribe<'vault:changed'>;
  exportPdf: Invoke<'document:exportPdf'>;
  readSourceFile: Invoke<'file:readSource'>;
  openDroppedFile(file: File): Promise<SessionFilePayload | null>;
  openRelativeMarkdown?: Invoke<'file:openRelativeMarkdown'>;
  reloadSource?: Invoke<'source:reload'>;
  watchSource?: Invoke<'source:watch'>;
  activateBookSession?: Invoke<'book:activate'>;
  releaseBookSession?: Invoke<'book:release'>;
  setWindowBackground?: Invoke<'window:setBackground'>;
  onSourceChanged?: Subscribe<'source:changed'>;
  onEpubBudgetExceeded?: Subscribe<'book:epubBudgetExceeded'>;
  openExternal: Invoke<'shell:openExternal'>;
  revealFile: Invoke<'shell:revealFile'>;
  openInExternalEditor: Invoke<'shell:openInExternalEditor'>;
  writeClipboardPng?: Invoke<'clipboard:writePng'>;
  getBuildInfo?: Invoke<'app:getBuildInfo'>;
  getUpdaterConfig?: Invoke<'update:getConfig'>;
  setUpdaterConfig?: Invoke<'update:setConfig'>;
  setUpdaterAuthToken?: Invoke<'update:setAuthToken'>;
  listUpdateBranches?: Invoke<'update:listBranches'>;
  checkForUpdates?: Invoke<'update:check'>;
  downloadUpdate?: Invoke<'update:download'>;
  cancelUpdateDownload?: Invoke<'update:cancelDownload'>;
  savePreUpdateBackup?: Invoke<'update:savePreUpdateBackup'>;
  installUpdateAndRestart?: Invoke<'update:installAndRestart'>;
  revealStagedUpdateAsset?: Invoke<'update:revealStagedAsset'>;
  revealUpdateBackupFolder?: Invoke<'update:revealBackupFolder'>;
  consumePostUpdateNotice?: Invoke<'update:consumePostUpdateNotice'>;
  readPendingUpdateBackup?: Invoke<'update:readPendingBackup'>;
  onUpdateStateChange?: Subscribe<'update:stateChange'>;
  onUpdateDownloadProgress?: Subscribe<'update:downloadProgress'>;
}
