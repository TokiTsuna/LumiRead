import type { IElectronAPI } from '@/types/electron';
import type { BookMetadata } from '@/types/reader';
import { showToast } from '@/utils/toastBus';
import type { LocalFileTarget } from '../../shared/ipcContract';

export const LOCAL_FILE_ACTION_LABELS = {
  revealFile: '在资源管理器中显示',
  openInExternalEditor: '在外部编辑器中打开',
} as const;

export function getLocalFileTarget(
  { sourcePath, sourceToken }: BookMetadata,
  sessionId?: string,
): LocalFileTarget | undefined {
  if (sessionId) return { kind: 'session', sessionId };
  if (sourcePath && sourceToken) return { kind: 'source', path: sourcePath, token: sourceToken };
  return undefined;
}

export async function runLocalFileAction(
  api: IElectronAPI,
  target: LocalFileTarget,
  action: keyof typeof LOCAL_FILE_ACTION_LABELS,
): Promise<void> {
  const label = LOCAL_FILE_ACTION_LABELS[action];
  try {
    if (await api[action](target)) return;
  } catch (error) {
    console.error(label, error);
  }
  showToast(`${label}失败，请检查文件是否仍可访问`);
}
