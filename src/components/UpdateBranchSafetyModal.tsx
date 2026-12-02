import { useId, useRef, useState, type ReactNode } from 'react';
import { ModalShell } from '@/components/ModalShell';
import { cn, m3eButton, M3E_UPDATE_TONES } from '@/components/ui/m3e';
import { useOptionalUpdateActions, useUpdateSelector } from '@/hooks/useUpdate';

export function UpdateBranchSafetyModal(): ReactNode {
  const state = useUpdateSelector(value => value);
  const actions = useOptionalUpdateActions();
  const title = useId();
  const description = useId();
  const cancel = useRef<HTMLButtonElement>(null);
  const [skip, setSkip] = useState(false);
  const { candidate, confirmation, backup, error, status, previewBranch } = state;
  if (!candidate || !confirmation || !actions) return null;
  const isInstall = confirmation === 'install';
  const working = backup.status === 'saving' || status === 'extracting' || status === 'installing';
  const failed = isInstall && backup.status === 'error';
  const close = () => {
    if (!working) actions.closeConfirmation();
  };
  return (
    <ModalShell
      modalId="update-branch-safety"
      isOpen
      onClose={close}
      exitMs={0}
      confirmDialog
      titleId={title}
      descriptionId={description}
      initialFocusRef={cancel}
      panelClassName="w-full max-w-lg max-h-[90dvh] overflow-auto space-y-4 p-5 text-m3e-on-surface"
    >
      <h2 id={title} className="text-lg font-semibold">
        {isInstall ? '确认安装更新' : `确认更新通道 ${candidate.target.branch}`}
      </h2>
      <div id={description} className="space-y-2 text-sm text-m3e-on-surface-variant">
        {previewBranch || candidate.status === 'branch-switch' ? (
          <p>目标分支是 {candidate.target.branch}，切换可能改变功能与本地数据的兼容性。</p>
        ) : null}
        {candidate.target.tier === 'experimental' ? (
          <p>实验分支可能出现启动、兼容性或阅读功能异常。</p>
        ) : null}
        {candidate.schemaDowngradeRequired ? (
          <p className={cn('rounded-m3e-sm p-3 font-medium', M3E_UPDATE_TONES.warning)}>
            此版本支持的数据库版本更低。安装后，较新的数据库需要重新安装高版本，或由你确认使用备份重置并恢复。
          </p>
        ) : null}
        <p>
          {isInstall
            ? '继续后会先保存设置和阅读进度，再写入更新前备份。备份包含书架元数据、标注、书签和设置。'
            : '安装前会再次确认并保存书库备份。'}
        </p>
      </div>
      {working ? (
        <p role="status">
          {backup.status === 'saving'
            ? '正在保存更新前备份…'
            : status === 'extracting'
              ? '正在解压更新…'
              : '正在安装更新…'}
        </p>
      ) : null}
      {status === 'extracting' ? (
        <div className="space-y-2">
          <progress aria-label="解压安装包" className="h-2 w-full accent-m3e-primary" />
          <button
            type="button"
            className={m3eButton({ variant: 'outlined', size: 'sm' })}
            onClick={() => void actions.cancelDownload()}
          >
            取消解压
          </button>
        </div>
      ) : null}
      {isInstall && backup.status === 'saved' ? (
        <p role="status" className={cn('rounded-m3e-sm px-3 py-2', M3E_UPDATE_TONES.stable)}>
          已保存更新前备份
        </p>
      ) : null}
      {failed ? (
        <div className={cn('space-y-2 rounded-m3e-sm p-3 text-sm', M3E_UPDATE_TONES.warning)}>
          <p role="alert">
            {backup.code === 'too-large' ? '自动备份超过 25 MiB。' : '无法写入更新前备份。'}{' '}
            {backup.message}
          </p>
          <label className="flex items-start gap-2">
            <input
              type="checkbox"
              checked={skip}
              onChange={event => setSkip(event.currentTarget.checked)}
              className="mt-1 shrink-0 accent-m3e-primary"
            />
            <span>我确认跳过自动备份并继续，了解数据恢复可能受限。</span>
          </label>
        </div>
      ) : null}
      {error ? (
        <p
          role="alert"
          className={cn('rounded-m3e-sm px-3 py-2 text-sm', M3E_UPDATE_TONES.warning)}
        >
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={working}
          onClick={() => void actions.exportPortableBackup()}
          className={m3eButton({ variant: 'outlined', size: 'sm' })}
        >
          另存便携副本 (.json)
        </button>
        <button
          type="button"
          onClick={() => void actions.revealBackupFolder()}
          className={m3eButton({ variant: 'text', size: 'sm' })}
        >
          打开备份目录
        </button>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <button
          ref={cancel}
          type="button"
          disabled={working}
          onClick={close}
          className={m3eButton({ variant: 'tonal', size: 'sm' })}
        >
          取消
        </button>
        {failed && skip ? (
          <button
            type="button"
            disabled={working}
            onClick={() => void actions.installWithBackup(true)}
            className={m3eButton({ tone: 'danger', size: 'sm' })}
          >
            跳过备份并安装
          </button>
        ) : null}
        <button
          type="button"
          disabled={working}
          onClick={() => void (isInstall ? actions.installWithBackup() : actions.download())}
          className={m3eButton({ size: 'sm' })}
        >
          {isInstall ? (failed ? '重试备份并安装' : '备份并安装') : '确认并下载'}
        </button>
      </div>
    </ModalShell>
  );
}
