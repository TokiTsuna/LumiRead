export interface ElectronFilePayload {
  name: string;
  /** Optional absolute file path from the OS (Electron only). Used for stable shelf identity. */
  path?: string;
  sourceToken?: string;
  fileSize?: number;
  contentFingerprint?: string;
  content?: string;
  /** Binary payload; Electron copies it once when crossing the process boundary. */
  data?: ArrayBuffer;
  /** Optional fallback base64 string (web fallback) */
  dataBase64?: string;
  isBinary: boolean;
}

export interface IElectronAPI {
  isElectron: boolean;
  platform: string;
  minimizeWindow: () => void;
  maximizeWindow: () => void;
  closeWindow: () => void;
  isWindowMaximized: () => Promise<boolean>;
  onWindowStateChange: (callback: (isMaximized: boolean) => void) => () => void;
  onOpenFile: (callback: (payload: ElectronFilePayload) => void) => () => void;
  openNativeFileDialog: () => Promise<ElectronFilePayload | null>;
  readSourceFile?: (path: string, token: string) => Promise<ElectronFilePayload | null>;
  openDroppedFile?: (file: File) => Promise<ElectronFilePayload | null>;
  openExternal: (url: string) => Promise<void>;
}

declare global {
  interface Window {
    electronAPI?: IElectronAPI;
  }
}
