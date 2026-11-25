import { FolderSearch, Pencil } from 'lucide-react';
import type { BookMetadata } from '@/types/reader';
import { showToast } from '@/utils/toastBus';
import type { LocalFileTarget } from '../../shared/ipcContract';

interface LocalFileActionsProps {
  book: BookMetadata;
  sessionId?: string;
  inLibrary?: boolean;
}

export function LocalFileActions({ book, sessionId, inLibrary }: LocalFileActionsProps) {
  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
  if (!api?.isElectron) return null;
  const { sourcePath, sourceToken, format, title } = book;
  const target: LocalFileTarget | undefined = sessionId
    ? { kind: 'session', sessionId }
    : sourcePath && sourceToken
      ? { kind: 'source', path: sourcePath, token: sourceToken }
      : undefined;
  if (!target) return null;

  const revealLabel = '在资源管理器中显示';
  const editLabel = '在外部编辑器中打开';
  const bookLabel = inLibrary ? `《${title}》` : '';
  const buttonClass = inLibrary
    ? 'inline-flex size-6 items-center justify-center hover:bg-current/10 focus-visible:outline-2 focus-visible:outline-current'
    : 'p-1.5 border border-current/20 hover:border-current/60 focus-visible:outline-2 focus-visible:outline-current';

  const run = async (
    action: 'revealFile' | 'openInExternalEditor',
    label: string,
  ): Promise<void> => {
    try {
      if (await api[action](target)) return;
    } catch (error) {
      console.error(label, error);
    }
    showToast(`${label}失败，请检查文件是否仍可访问`);
  };

  return (
    <div
      className={
        inLibrary
          ? 'flex opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100'
          : 'flex items-center gap-1.5'
      }
    >
      <button
        type="button"
        className={buttonClass}
        title={revealLabel}
        aria-label={`${revealLabel}${bookLabel}`}
        onClick={() => void run('revealFile', revealLabel)}
      >
        <FolderSearch aria-hidden="true" className="size-3.5" />
      </button>
      {format !== 'epub' ? (
        <button
          type="button"
          className={buttonClass}
          title={editLabel}
          aria-label={`${editLabel}${bookLabel}`}
          onClick={() => void run('openInExternalEditor', editLabel)}
        >
          <Pencil aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}
