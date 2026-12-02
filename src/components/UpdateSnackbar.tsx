import { useEffect, type ReactNode } from 'react';
import { cn, m3eButton, M3E_UPDATE_TONES } from '@/components/ui/m3e';
import { useOptionalUIActions, useUISelector } from '@/hooks/useUI';
import { useOptionalUpdateActions, useUpdateSelector } from '@/hooks/useUpdate';
import { shouldShowUpdateNotice } from '@/types/updater';
import { showToast } from '@/utils/toastBus';

const NOTICE =
  'fixed bottom-5 right-4 z-40 w-[min(calc(100%-2rem),27rem)] space-y-3 rounded-m3e-lg border border-m3e-outline-variant/65 p-4 text-sm shadow-m3e-3 sm:right-6';

export function UpdateSnackbar({ rsvpActive = false }: { rsvpActive?: boolean }): ReactNode {
  const blocked =
    useUISelector(
      state =>
        state.isZenMode || state.isBossVeilOpen || state.isAnyModalOpen || state.isSettingsOpen,
      undefined,
      false,
    ) || rsvpActive;
  const state = useUpdateSelector(value => value);
  const actions = useOptionalUpdateActions();
  const ui = useOptionalUIActions();
  const notice = state.postUpdateNotice;
  useEffect(() => {
    if (blocked || notice?.status !== 'succeeded' || !actions) return;
    showToast(`已更新至 v${notice.currentBuild.appVersion} · ${notice.currentBuild.branch}`);
    actions.clearNotice();
  }, [blocked, notice, actions]);

  if (blocked || !actions) return null;
  if (notice && notice.status !== 'succeeded') {
    return (
      <aside data-print-hide role="alert" className={cn(NOTICE, M3E_UPDATE_TONES.warning)}>
        <div>
          <p className="font-semibold">
            {notice.status === 'rolled-back' ? '已回滚到上一版本' : '更新版本未能正常启动'}
          </p>
          <p className="text-xs">
            {notice.status === 'rolled-back'
              ? '书库备份可在备份目录中查看。'
              : '更新后的版本连续未完成健康启动。'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            className={m3eButton({ variant: 'outlined', size: 'sm' })}
            onClick={() => void actions.revealBackupFolder()}
          >
            打开备份目录
          </button>
          {notice.rollbackAvailable ? (
            <button
              type="button"
              className={m3eButton({ tone: 'danger', size: 'sm' })}
              onClick={() => void actions.rollback()}
            >
              恢复上一版本
            </button>
          ) : null}
          <button
            type="button"
            className={m3eButton({ variant: 'outlined', size: 'sm' })}
            onClick={actions.clearNotice}
          >
            关闭提示
          </button>
        </div>
      </aside>
    );
  }
  const candidate = state.candidate;
  if (!candidate || !shouldShowUpdateNotice(state)) return null;
  return (
    <aside data-print-hide role="status" className={cn(NOTICE, M3E_UPDATE_TONES.active)}>
      <div>
        <p className="font-semibold">新版本可用</p>
        <p className="text-xs">
          v{candidate.target.appVersion} · {candidate.target.branch} @{' '}
          {candidate.target.shortSha.slice(0, 7)}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={m3eButton({ size: 'sm' })}
          onClick={() => ui?.openSettings?.('updates', 'updateStatus')}
        >
          查看更新
        </button>
        <button
          type="button"
          className={m3eButton({ variant: 'outlined', size: 'sm' })}
          onClick={() => void actions.skipCommit()}
        >
          跳过此提交
        </button>
        <button
          type="button"
          className={m3eButton({ variant: 'outlined', size: 'sm' })}
          onClick={actions.snooze}
        >
          稍后提醒
        </button>
      </div>
    </aside>
  );
}
