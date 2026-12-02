import { createContext, useEffect, type ReactNode } from 'react';
import { createUpdateController, type UpdateController } from '@/controllers/updateController';
import { downloadLibraryBackup, useLibraryBackupExport } from '@/hooks/useLibraryBackupExport';
import { useProviderScope } from '@/hooks/useProviderScope';
import { probeLocalDbVersion } from '@/services/storage';
import type { IElectronAPI } from '@/types/electron';
import { showToast } from '@/utils/toastBus';

export const UpdateContext = createContext<UpdateController | undefined>(undefined);

export function UpdateProvider({
  children,
  api,
}: {
  children?: ReactNode;
  api?: Partial<IElectronAPI>;
}) {
  const exportBackup = useLibraryBackupExport();
  const controller = useProviderScope(() =>
    createUpdateController({
      api: api ?? (typeof window === 'undefined' ? undefined : window.electronAPI),
      exportBackup,
      savePortable: downloadLibraryBackup,
      probeDbVersion: probeLocalDbVersion,
      notify: showToast,
    }),
  );
  useEffect(() => controller.start(), [controller]);
  return <UpdateContext.Provider value={controller}>{children}</UpdateContext.Provider>;
}
