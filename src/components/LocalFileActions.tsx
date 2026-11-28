import { FolderSearch, Pencil } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import type { BookMetadata } from '@/types/reader';
import {
  getLocalFileTarget,
  LOCAL_FILE_ACTION_LABELS,
  runLocalFileAction,
} from '@/utils/localFileActions';

interface LocalFileActionsProps {
  book: BookMetadata;
  sessionId?: string;
  inLibrary?: boolean;
}

export function LocalFileActions({ book, sessionId, inLibrary }: LocalFileActionsProps) {
  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
  if (!api?.isElectron) return null;
  const { format, title } = book;
  const target = getLocalFileTarget(book, sessionId);
  if (!target) return null;

  const { revealFile: revealLabel, openInExternalEditor: editLabel } = LOCAL_FILE_ACTION_LABELS;
  const bookLabel = inLibrary ? `《${title}》` : '';
  const buttonClass = inLibrary
    ? 'inline-flex size-6 items-center justify-center rounded-full active:rounded-m3e-xs text-m3e-on-surface hover:bg-m3e-state-hover focus-visible:outline-2 focus-visible:outline-m3e-primary cursor-pointer'
    : 'inline-flex h-7 w-7 items-center justify-center rounded-m3e-xs first:rounded-l-full last:rounded-r-full active:rounded-m3e-sm text-m3e-on-surface hover:bg-m3e-state-hover active:bg-m3e-state-pressed transition-[border-radius,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary cursor-pointer';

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
        onClick={() => void runLocalFileAction(api, target, 'revealFile')}
      >
        <FolderSearch aria-hidden="true" className="size-3.5" />
      </button>
      {format !== 'epub' ? (
        <button
          type="button"
          className={buttonClass}
          title={editLabel}
          aria-label={`${editLabel}${bookLabel}`}
          onClick={() => void runLocalFileAction(api, target, 'openInExternalEditor')}
        >
          <Pencil aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </div>
  );
}
