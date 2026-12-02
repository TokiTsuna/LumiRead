import { useRef, useState, type ReactNode } from 'react';
import { cn, m3eButton, m3eCard, M3E_UPDATE_TONES } from '@/components/ui/m3e';
import { MAX_PORTABLE_LIBRARY_BACKUP_BYTES, parseLibraryBackup } from '@/services/libraryBackup';
import { restoreDowngradedDatabase, type DatabaseVersionMismatchError } from '@/services/storage';
import { openExternalHref } from '@/utils/linkNavigation';
import { UPDATE_REPOSITORY } from '../../shared/updateContract';

const RELEASE_URL = `https://github.com/${UPDATE_REPOSITORY}/releases`;

interface DatabaseRecoveryPageProps {
  problem: DatabaseVersionMismatchError;
}

export function DatabaseRecoveryPage({ problem }: DatabaseRecoveryPageProps): ReactNode {
  const api = window.electronAPI;
  const file = useRef<HTMLInputElement>(null);
  const inFlight = useRef(false);
  const [source, setSource] = useState<{
    json: string;
    name: string;
    books: number;
    portable: boolean;
  }>();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');

  async function chooseBackup(
    name: string,
    read: () => Promise<string | null | undefined>,
    portable: boolean,
  ): Promise<void> {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setStatus('');
    setConfirmed(false);
    setSource(undefined);
    try {
      const json = await read();
      if (!json) throw new Error('未找到更新前备份。请选择此前保存的 JSON 备份。');
      const backup = parseLibraryBackup(json, portable);
      setSource({ json, name, portable, books: backup.books.length });
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '无法读取备份');
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function restore(): Promise<void> {
    if (!source || !confirmed || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError('');
    setStatus('正在重置数据库并还原备份…');
    try {
      await restoreDowngradedDatabase(
        source.json,
        () => {
          setStatus('另一个窗口仍在使用数据库。请关闭其他 LumiRead 窗口或标签页，恢复将继续。');
        },
        source.portable,
      );
    } catch (cause) {
      setStatus('');
      setError(cause instanceof Error ? cause.message : '恢复失败，可使用同一份备份重试');
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <main className="h-screen overflow-auto bg-m3e-surface p-5 text-m3e-on-surface sm:p-10">
      <div className="mx-auto max-w-3xl space-y-4">
        <h1 className="text-2xl font-semibold">本地数据库需要恢复</h1>
        <p className={cn('rounded-m3e-md p-3 text-sm', M3E_UPDATE_TONES.warning)}>
          当前版本支持数据库 v{problem.supportedVersion}。
          {problem.diskVersion
            ? `磁盘上的数据库是 v${problem.diskVersion}。`
            : '检测到不兼容的数据库或未完成的恢复。'}
        </p>
        <section className={m3eCard({ variant: 'filled', className: 'space-y-3 p-4' })}>
          <h2 className="font-semibold">重新安装高版本（推荐）</h2>
          <p className="text-sm text-m3e-on-surface-variant">
            如果尚未执行重置，重新安装支持当前磁盘数据库的版本可以保留全部本地数据。
          </p>
          <div className="flex flex-wrap gap-2">
            <a
              href={RELEASE_URL}
              className={m3eButton({ size: 'sm' })}
              onClick={event => {
                event.preventDefault();
                openExternalHref(RELEASE_URL);
              }}
            >
              打开 GitHub Releases ↗
            </a>
            {api?.revealUpdateBackupFolder ? (
              <button
                type="button"
                className={m3eButton({ variant: 'outlined', size: 'sm' })}
                onClick={async () => {
                  try {
                    if (await api.revealUpdateBackupFolder?.()) return;
                  } catch {
                    /* report below */
                  }
                  setError('无法打开备份目录');
                }}
              >
                打开备份目录
              </button>
            ) : null}
          </div>
        </section>
        <section className={m3eCard({ variant: 'outlined', className: 'space-y-3 p-4' })}>
          <h2 className="font-semibold">重置本地数据库并从备份恢复</h2>
          <p className="text-sm text-m3e-on-surface-variant">
            恢复书架元数据、高亮、批注、书签和设置。现有本地数据库将被删除，离线书籍正文需重新关联。
          </p>
          <div className="flex flex-wrap gap-2">
            {api?.readPendingUpdateBackup ? (
              <button
                disabled={busy}
                type="button"
                className={m3eButton({ variant: 'tonal', size: 'sm' })}
                onClick={() =>
                  void chooseBackup('更新前备份', () => api.readPendingUpdateBackup!(), false)
                }
              >
                读取更新前备份
              </button>
            ) : null}
            <button
              disabled={busy}
              type="button"
              className={m3eButton({ variant: 'outlined', size: 'sm' })}
              onClick={() => file.current?.click()}
            >
              选择 JSON 备份文件
            </button>
            <input
              ref={file}
              type="file"
              hidden
              accept=".json,application/json"
              onChange={event => {
                const selected = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (selected)
                  void chooseBackup(
                    selected.name,
                    async () => {
                      if (selected.size > MAX_PORTABLE_LIBRARY_BACKUP_BYTES)
                        throw new Error('备份文件超过 100 MiB');
                      return selected.text();
                    },
                    true,
                  );
              }}
            />
          </div>
          {source ? (
            <div className="space-y-3 text-sm">
              <p role="status">
                已验证 {source.name}（{source.books} 本书）
              </p>
              <label className="flex items-start gap-2">
                <input
                  className="mt-1 accent-m3e-primary"
                  type="checkbox"
                  checked={confirmed}
                  disabled={busy}
                  onChange={event => setConfirmed(event.currentTarget.checked)}
                />
                我确认删除现有本地数据库，并使用选定备份还原。
              </label>
              <button
                type="button"
                disabled={busy || !confirmed}
                className={m3eButton({ tone: 'danger', size: 'sm' })}
                onClick={() => void restore()}
              >
                确认重置并还原
              </button>
            </div>
          ) : null}
        </section>
        {status ? (
          <p role="status" className="text-sm">
            {status}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className={cn('rounded-m3e-sm p-3 text-sm', M3E_UPDATE_TONES.warning)}>
            {error}
          </p>
        ) : null}
      </div>
    </main>
  );
}
