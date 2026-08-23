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
  openExternal: (url: string) => Promise<void>;
}

declare global {
  interface Window {
    electronAPI?: IElectronAPI;
  }
}
