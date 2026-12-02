import { useContext, useEffect, useRef, useState } from 'react';
import { AlertTriangle, Check, Download, Upload } from 'lucide-react';
import { SettingsCard } from '@/components/settings/SettingsCard';
import { SettingsChoices } from '@/components/settings/SettingsChoices';
import { cn, m3eButton } from '@/components/ui/m3e';
import { ReaderStoreContext } from '@/contexts/ReaderContext';
import { UIStoreContext } from '@/contexts/UIContext';
import {
  MAX_LIBRARY_BACKUP_BYTES,
  MAX_LIBRARY_BACKUP_RECORDS,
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
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);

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
    if (inFlight.current) return;
    inFlight.current = true;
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
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function selectBackup(file: File): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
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
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function restoreBackup(): Promise<void> {
    if (!preview || inFlight.current) return;
    inFlight.current = true;
    setRestoring(true);
    setError('');
    setStatus('');
    let resumeSettings: (() => void) | undefined;
    let resumeReader: (() => void) | undefined;
    try {
      resumeSettings = settings?.prepareForBackupRestore();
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
      inFlight.current = false;
      setRestoring(false);
    }
  }

  const disabled = busy || restoring;
  return (
    <div className="space-y-5">
      <SettingsCard title="本地存储" target="storage">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-sm font-medium">本地 IndexedDB 存储</p>
          <p className="font-mono text-xs tabular-nums text-m3e-on-surface-variant">
            {usage === undefined
              ? '正在读取空间占用…'
              : usage === null
                ? '空间占用暂不可用'
                : `已用 ${formatBytes(usage.usedBytes)} / 总配额 ${formatBytes(usage.quotaBytes)}（${usage.percentage}%）`}
          </p>
        </div>
        {usage ? (
          <div
            role="progressbar"
            aria-label="本地存储使用率"
            aria-valuenow={Math.min(100, Math.max(0, usage.percentage))}
            className="h-2 w-full overflow-hidden rounded-full bg-m3e-container-highest"
          >
            <div
              className="h-full rounded-full bg-m3e-primary motion-safe:transition-[width] motion-safe:duration-m3e-effects"
              style={{ width: `${Math.min(100, Math.max(0, usage.percentage))}%` }}
            />
          </div>
        ) : null}
        <p className="text-xs text-m3e-on-surface-variant">
          阅读数据保存在此设备上，LumiRead 可离线使用。
        </p>
      </SettingsCard>
      <SettingsCard title="全库便携备份" target="exportBackup">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="max-w-md space-y-1">
            <p className="text-sm font-medium">导出全库便携备份</p>
            <p className="text-xs leading-relaxed text-m3e-on-surface-variant">
              备份包含书架、阅读进度、高亮、批注、书签和设置。换设备后可重新打开原文件关联正文。
            </p>
            <p className="font-mono text-xs tabular-nums text-m3e-on-surface-variant">
              单份备份上限 {MAX_LIBRARY_BACKUP_BYTES / 1024 ** 2} MiB /{' '}
              {MAX_LIBRARY_BACKUP_RECORDS.toLocaleString('en-US')} 条记录
            </p>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={exportBackup}
            className={m3eButton({ variant: 'filled', size: 'sm' })}
          >
            <Download aria-hidden="true" className="size-4" />
            导出全库备份
          </button>
        </div>
        {status === '已导出备份' ? (
          <p
            role="status"
            className="flex items-center gap-2 rounded-m3e-sm bg-m3e-tertiary-container px-3 py-2 text-xs text-m3e-on-tertiary-container"
          >
            <Check aria-hidden="true" className="size-4" />
            {status}
          </p>
        ) : null}
      </SettingsCard>

      <SettingsCard title="从备份文件还原" target="restoreBackup">
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,application/json"
          aria-label="选择备份文件"
          disabled={disabled}
          hidden
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void selectBackup(file);
          }}
        />
        <div
          data-settings-backup-drop
          className={cn(
            'rounded-m3e-sm border border-dashed px-3 py-4 transition-colors',
            dragging
              ? 'border-m3e-primary bg-m3e-primary-container text-m3e-on-primary-container'
              : 'border-m3e-outline bg-m3e-container-low',
          )}
          onDragOver={event => {
            if (!event.dataTransfer.types.includes('Files')) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
            if (!disabled) setDragging(true);
          }}
          onDragLeave={event => {
            if (!(
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            )) {
              setDragging(false);
            }
          }}
          onDrop={event => {
            event.preventDefault();
            event.stopPropagation();
            setDragging(false);
            if (disabled || inFlight.current || !event.dataTransfer.files.length) return;
            if (event.dataTransfer.files.length !== 1) {
              setError('请一次选择一个备份文件');
              return;
            }
            void selectBackup(event.dataTransfer.files[0]);
          }}
        >
          {preview ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="break-all text-sm font-medium">{preview.filename}</p>
                  <p className="text-xs text-m3e-on-surface-variant">
                    {preview.books} 本书 · {preview.highlights} 条高亮 · {preview.bookmarks} 个书签
                    · {preview.settings ? '含设置' : '无设置'}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={disabled}
                  onClick={() => fileInputRef.current?.click()}
                  className={m3eButton({ variant: 'tonal', size: 'sm' })}
                >
                  重新选择
                </button>
              </div>
              <SettingsChoices
                label="恢复方式"
                value={mode}
                disabled={disabled}
                onChange={setMode}
                options={[
                  { value: 'merge', label: '合并导入' },
                  { value: 'replace', label: '覆盖导入' },
                ]}
              />
              {mode === 'replace' ? (
                <p className="flex items-start gap-2 rounded-m3e-sm bg-m3e-error-container px-3 py-2 text-xs font-medium text-m3e-on-error-container">
                  <AlertTriangle aria-hidden="true" className="size-4 shrink-0" />
                  覆盖将移除备份中缺少的书籍及其离线副本，并替换现有高亮、书签和设置。
                </p>
              ) : null}
              <button
                type="button"
                disabled={disabled}
                onClick={restoreBackup}
                className={m3eButton({
                  variant: mode === 'replace' ? 'filled' : 'tonal',
                  tone: mode === 'replace' ? 'danger' : 'default',
                  size: 'sm',
                })}
              >
                {restoring ? '正在还原…' : mode === 'replace' ? '确认覆盖导入' : '确认合并导入'}
              </button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 text-center">
              <Upload aria-hidden="true" className="size-5 text-m3e-primary" />
              <p className="text-sm font-medium">点击选择或拖入 .json 备份文件</p>
              <button
                type="button"
                disabled={disabled}
                onClick={() => fileInputRef.current?.click()}
                className={m3eButton({ variant: 'tonal', size: 'sm' })}
              >
                选择备份文件
              </button>
            </div>
          )}
        </div>
        {status && status !== '已导出备份' ? (
          <p
            role="status"
            className="rounded-m3e-sm bg-m3e-tertiary-container px-3 py-2 text-xs text-m3e-on-tertiary-container"
          >
            {status}
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="rounded-m3e-sm bg-m3e-error-container px-3 py-2 text-xs font-medium text-m3e-on-error-container"
          >
            {error}
          </p>
        ) : null}
      </SettingsCard>
    </div>
  );
}
