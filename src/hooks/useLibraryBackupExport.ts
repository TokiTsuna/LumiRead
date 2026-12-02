import { useCallback, useContext } from 'react';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import { UIStoreContext } from '@/contexts/UIContext';
import { serializeLibraryBackup } from '@/services/libraryBackup';
import { StorageService } from '@/services/storage';
import { downloadText } from '@/utils/exporter';

export interface LibraryBackupExport {
  json: string;
  fileName: string;
}

export function useLibraryBackupExport(): (portable?: boolean) => Promise<LibraryBackupExport> {
  const settings = useContext(UIStoreContext)?.settings;
  const reader = useContext(ReaderStoreContext);
  return useCallback(
    async (portable = false) => {
      settings?.flush();
      await reader?.flushPendingProgress();
      const backup = await StorageService.exportLibraryBackup();
      return {
        json: serializeLibraryBackup(backup, portable),
        fileName: `LumiRead-备份-${backup.exportedAt.slice(0, 10)}.json`,
      };
    },
    [settings, reader],
  );
}

export function downloadLibraryBackup(backup: LibraryBackupExport): void {
  downloadText(backup.json, backup.fileName, 'application/json;charset=utf-8');
}
