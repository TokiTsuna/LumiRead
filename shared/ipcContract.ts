/** ADR-0003 的离线副本上限，也是拖拽转交主进程读取的阈值。 */
export const LOCAL_BOOK_CACHE_LIMIT_BYTES = 10 * 1024 * 1024;

interface FileContentBase {
  name: string;
  /** 主进程解析出的本地绝对路径，用于书架定位。 */
  path: string;
  fileSize: number;
  /** 文件原始字节的 SHA-256。 */
  contentFingerprint: string;
}

export interface BinaryFileContent extends FileContentBase {
  isBinary: true;
  data: ArrayBuffer;
}

export interface TextFileContent extends FileContentBase {
  isBinary: false;
  content: string;
  /** 仅在不同于字节指纹时提供，用于兼容旧书架及浏览器导入的文本身份。 */
  legacyTextFingerprint?: string;
}

export type FileContentPayload = BinaryFileContent | TextFileContent;

export type PersistentFilePayload = FileContentPayload & {
  persistence: 'source';
  sourceToken: string;
};

export type SessionFilePayload = FileContentPayload & {
  persistence: 'session';
  sourceToken?: never;
};

export type ElectronFilePayload = PersistentFilePayload | SessionFilePayload;

export interface IpcInvokeChannels {
  'window:isMaximized': { args: []; result: boolean };
  'dialog:openFile': { args: []; result: ElectronFilePayload | null };
  'file:readSource': {
    args: [filePath: string, token: string];
    result: PersistentFilePayload | null;
  };
  'file:openDropped': { args: [filePath: string]; result: SessionFilePayload | null };
  'shell:openExternal': { args: [url: string]; result: void };
}

export interface IpcSendChannels {
  'window:minimize': [];
  'window:maximize': [];
  'window:close': [];
  'app:rendererReady': [];
}

export interface IpcPushEvents {
  'window:stateChange': [isMaximized: boolean];
  'app:openFile': [payload: ElectronFilePayload];
}

type Invoke<K extends keyof IpcInvokeChannels> = (
  ...args: IpcInvokeChannels[K]['args']
) => Promise<IpcInvokeChannels[K]['result']>;

type Send<K extends keyof IpcSendChannels> = (...args: IpcSendChannels[K]) => void;
type Subscribe<K extends keyof IpcPushEvents> = (
  callback: (...args: IpcPushEvents[K]) => void,
) => () => void;

export interface IElectronAPI {
  isElectron: true;
  platform: string;
  minimizeWindow: Send<'window:minimize'>;
  maximizeWindow: Send<'window:maximize'>;
  closeWindow: Send<'window:close'>;
  rendererReady: Send<'app:rendererReady'>;
  isWindowMaximized: Invoke<'window:isMaximized'>;
  onWindowStateChange: Subscribe<'window:stateChange'>;
  onOpenFile: Subscribe<'app:openFile'>;
  openNativeFileDialog: Invoke<'dialog:openFile'>;
  readSourceFile: Invoke<'file:readSource'>;
  openDroppedFile(file: File): Promise<SessionFilePayload | null>;
  openExternal: Invoke<'shell:openExternal'>;
}
