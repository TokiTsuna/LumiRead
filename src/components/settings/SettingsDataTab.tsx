import { useContext, useEffect, useState, type ChangeEvent } from 'react';
import { m3eButton } from '@/components/ui/m3e';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import { UIStoreContext } from '@/contexts/UIContext';
import {
  MAX_LIBRARY_BACKUP_BYTES,
  parseLibraryBackup,
  serializeLibraryBackup,
  type LibraryBackupMode,
} from '@/services/libraryBackup';
import { StorageService } from '@/services/storage';
import { downloadText } from '@/utils/exporter';

interface SettingsDataTabProps {
  restoring: boolean;
  setRestoring: (restoring: boolean) => void;
}

interface BackupPreview {
  raw: string;
  filename: string;
  books: number;
  highlights: number;
  bookmarks: number;
  settings: boolean;
}

function formatBytes(bytes: number): string {
  const unit = bytes >= 1024 ** 3 ? 'GiB' : 'MiB';
  return `${(bytes / (unit === 'GiB' ? 1024 ** 3 : 1024 ** 2)).toLocaleString(undefined, { maximumFractionDigits: 2 })} ${unit}`;
}

export function SettingsDataTab({
  restoring,
  setRestoring,
}: SettingsDataTabProps): React.ReactNode {
  const reader = useContext(ReaderStoreContext);
  const settings = useContext(UIStoreContext)?.settings;
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof StorageService.getStorageUsage>>>();
  const [preview, setPreview] = useState<BackupPreview>();
  const [mode, setMode] = useState<LibraryBackupMode>('merge');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    if (!restoring) {
      void StorageService.getStorageUsage().then(estimate => {
        if (active) setUsage(estimate);
      });
    }
    return () => {
      active = false;
    };
  }, [restoring]);

  async function exportBackup(): Promise<void> {
    setBusy(true);
    setError('');
    setStatus('');
    try {
      settings?.flush();
      await reader?.flushPendingProgress();
      const backup = await StorageService.exportLibraryBackup();
      downloadText(
        serializeLibraryBackup(backup),
        `LumiRead-备份-${backup.exportedAt.slice(0, 10)}.json`,
        'application/json;charset=utf-8',
      );
      setStatus('已导出备份');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '备份导出失败');
    } finally {
      setBusy(false);
    }
  }

  async function selectBackup(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setPreview(undefined);
    setStatus('');
    setError('');
    setBusy(true);
    try {
      if (file.size > MAX_LIBRARY_BACKUP_BYTES) throw new Error('备份文件超过 25 MiB');
      const raw = await file.text();
      const backup = parseLibraryBackup(raw);
      setMode('merge');
      setPreview({
        raw,
        filename: file.name,
        books: backup.books.length,
        highlights: backup.highlights.length,
        bookmarks: backup.bookmarks.length,
        settings: backup.settings !== undefined,
      });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取备份文件');
    } finally {
      setBusy(false);
    }
  }

  async function restoreBackup(): Promise<void> {
    if (!preview) return;
    setRestoring(true);
    setError('');
    setStatus('');
    const resumeSettings = settings?.prepareForBackupRestore();
    let resumeReader: (() => void) | undefined;
    try {
      resumeReader = await reader?.prepareForBackupRestore();
      await StorageService.importLibraryBackup(preview.raw, mode);
      setPreview(undefined);
      const refreshed = await Promise.allSettled([
        reader?.refreshAfterBackupRestore(),
        settings?.refreshAfterBackupRestore(),
      ]);
      if (refreshed.some(result => result.status === 'rejected')) {
        setError('备份已还原，界面刷新失败，请重启阅读器');
      } else {
        setStatus('备份已还原');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '备份还原失败');
    } finally {
      resumeReader?.();
      resumeSettings?.();
      setRestoring(false);
    }
  }

  const disabled = busy || restoring;
  return (
    <div className="space-y-4">
      <section className="rounded-m3e-lg border border-m3e-outline-variant/60 bg-m3e-container-low p-4 space-y-2.5">
        <h3 className="text-sm font-bold text-m3e-on-surface">本地存储</h3>
        <p className="text-xs text-m3e-on-surface-variant">
          {usage === undefined
            ? '正在读取空间占用…'
            : usage === null
              ? '空间占用暂不可用'
              : `已用 ${formatBytes(usage.usedBytes)} / 总配额 ${formatBytes(usage.quotaBytes)}（${usage.percentage}%）`}
        </p>
        {usage ? (
          <div
            aria-hidden="true"
            className="h-1.5 w-full overflow-hidden rounded-full bg-m3e-container-highest"
          >
            <div
              className="h-full rounded-full bg-m3e-primary transition-[width] duration-m3e-effects"
              style={{ width: `${Math.min(100, Math.max(0, usage.percentage))}%` }}
            />
          </div>
        ) : null}
      </section>
      <section className="rounded-m3e-lg border border-m3e-outline-variant/60 bg-m3e-container-low p-4 space-y-3">
        <h3 className="text-sm font-bold text-m3e-on-surface">全库便携备份</h3>
        <p className="text-xs text-m3e-on-surface-variant">
          备份包含书架、阅读进度、高亮、批注、书签和设置。换设备后可重新打开原文件关联正文。
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={m3eButton({ variant: 'filled', size: 'sm' })}
            disabled={disabled}
            onClick={exportBackup}
          >
            导出全库备份
          </button>
          <input
            type="file"
            accept=".json,application/json"
            aria-label="选择备份文件"
            disabled={disabled}
            className="max-w-full text-xs text-m3e-on-surface-variant file:mr-2.5 file:cursor-pointer file:rounded-full file:border file:border-m3e-outline-variant file:bg-m3e-container-default file:px-3.5 file:py-1.5 file:text-xs file:font-medium file:text-m3e-on-surface hover:file:bg-m3e-state-hover"
            onChange={selectBackup}
          />
        </div>
        {preview ? (
          <div className="space-y-3 rounded-m3e-md border border-m3e-outline-variant/65 bg-m3e-container-default p-3.5">
            <p className="break-all font-medium text-m3e-on-surface">{preview.filename}</p>
            <p className="text-xs text-m3e-on-surface-variant">
              {preview.books} 本书 · {preview.highlights} 条高亮 · {preview.bookmarks} 个书签 ·{' '}
              {preview.settings ? '含设置' : '无设置'}
            </p>
            <label className="flex items-center gap-2 text-xs text-m3e-on-surface">
              恢复方式
              <select
                className="rounded-full border border-m3e-outline-variant bg-m3e-container-low px-3 py-1 text-xs text-m3e-on-surface [color-scheme:light_dark]"
                value={mode}
                disabled={disabled}
                onChange={event => setMode(event.target.value === 'replace' ? 'replace' : 'merge')}
              >
                <option value="merge">合并导入</option>
                <option value="replace">覆盖导入</option>
              </select>
            </label>
            {mode === 'replace' ? (
              <p className="rounded-m3e-sm bg-m3e-error-container px-3 py-2 text-xs font-medium text-m3e-on-error-container">
                覆盖将移除备份中缺少的书籍及其离线副本，并替换现有高亮、书签和设置。
              </p>
            ) : null}
            <button
              type="button"
              className={m3eButton({
                variant: mode === 'replace' ? 'filled' : 'tonal',
                tone: mode === 'replace' ? 'danger' : 'default',
                size: 'sm',
              })}
              disabled={disabled}
              onClick={restoreBackup}
            >
              {restoring ? '正在还原…' : mode === 'replace' ? '确认覆盖导入' : '确认合并导入'}
            </button>
          </div>
        ) : null}
        <p role="status" className="text-xs text-m3e-on-surface-variant">
          {status}
        </p>
        {error ? (
          <p
            role="alert"
            className="rounded-m3e-md bg-m3e-error-container px-3 py-2 text-xs font-medium text-m3e-on-error-container"
          >
            {error}
          </p>
        ) : null}
      </section>
    </div>
  );
}
