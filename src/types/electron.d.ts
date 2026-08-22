export interface ElectronFilePayload {
  name: string;
  path: string;
  content?: string;
  data?: ArrayBuffer;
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
