import { FolderSearch, Pencil } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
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
    ? 'inline-flex size-6 items-center justify-center rounded-full active:rounded-m3e-xs text-m3e-on-surface hover:bg-m3e-state-hover focus-visible:outline-2 focus-visible:outline-m3e-primary cursor-pointer'
    : 'inline-flex h-7 w-7 items-center justify-center rounded-m3e-xs first:rounded-l-full last:rounded-r-full active:rounded-m3e-sm text-m3e-on-surface hover:bg-m3e-state-hover active:bg-m3e-state-pressed transition-[border-radius,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary cursor-pointer';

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
      className={cn(
        inLibrary
          ? 'flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100 [@media(hover:none)]:opacity-100'
          : 'inline-flex h-8 items-center gap-0.5 rounded-full border border-m3e-outline-variant/65 bg-m3e-container-low/90 p-0.5',
      )}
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
