import type { IElectronAPI } from '../../shared/ipcContract';

export type { ElectronFilePayload, IElectronAPI } from '../../shared/ipcContract';

declare global {
  interface Window {
    electronAPI?: IElectronAPI;
  }
}
