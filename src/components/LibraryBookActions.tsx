import { Pencil, Pin } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { BookMetadata, BookMetadataPatch } from '@/types/reader';
import { showToast } from '@/utils/toastBus';

interface LibraryBookActionsProps {
  book: BookMetadata;
  onEdit: (id: string) => void;
  onUpdate: (id: string, patch: BookMetadataPatch) => Promise<boolean>;
}

const BUTTON =
  'inline-flex size-7 shrink-0 items-center justify-center hover:bg-current/10 focus-visible:outline-current';

export function LibraryBookActions({ book, onEdit, onUpdate }: LibraryBookActionsProps): ReactNode {
  const [savingPin, setSavingPin] = useState(false);
  const togglePin = async () => {
    if (savingPin) return;
    setSavingPin(true);
    try {
      if (!(await onUpdate(book.id, { pinned: !book.pinned })))
        showToast('无法更新这本书的置顶状态');
    } catch (error) {
      console.warn('无法更新书籍置顶状态', error);
      showToast('置顶状态保存失败，请重试');
    } finally {
      setSavingPin(false);
    }
  };
  return (
    <>
      <button
        type="button"
        aria-label={`置顶《${book.title}》`}
        aria-pressed={Boolean(book.pinned)}
        aria-disabled={savingPin || undefined}
        title={book.pinned ? '取消置顶' : '置顶'}
        className={`${BUTTON} ${book.pinned ? 'theme-invert' : ''}`}
        onClick={() => void togglePin()}
      >
        <Pin aria-hidden="true" className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label={`编辑《${book.title}》`}
        aria-haspopup="dialog"
        title="编辑书籍资料"
        className={BUTTON}
        onClick={() => onEdit(book.id)}
      >
        <Pencil aria-hidden="true" className="size-3.5" />
      </button>
    </>
  );
}
