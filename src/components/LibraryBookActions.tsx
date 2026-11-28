import { Pencil, Pin } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@/components/ui/m3e';
import type { BookMetadata, BookMetadataPatch } from '@/types/reader';
import { showToast } from '@/utils/toastBus';
import { sidebarRowActionClass } from '@/components/sidebar/primitives/SidebarRowActions';

interface LibraryBookActionsProps {
  book: BookMetadata;
  onEdit: (id: string) => void;
  onUpdate: (id: string, patch: BookMetadataPatch) => Promise<boolean>;
  sidebar?: boolean;
  activeRow?: boolean;
}

const BUTTON =
  'inline-flex size-7 shrink-0 items-center justify-center rounded-full hover:bg-m3e-state-hover focus-visible:outline-2 focus-visible:outline-m3e-primary cursor-pointer transition-colors';

export function LibraryBookActions({
  book,
  onEdit,
  onUpdate,
  sidebar,
  activeRow,
}: LibraryBookActionsProps): ReactNode {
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
  const buttonClass = sidebar ? sidebarRowActionClass({ activeRow }) : BUTTON;
  return (
    <>
      <button
        type="button"
        aria-label={`置顶《${book.title}》`}
        aria-pressed={Boolean(book.pinned)}
        aria-disabled={savingPin || undefined}
        title={book.pinned ? '取消置顶' : '置顶'}
        className={cn(
          buttonClass,
          book.pinned &&
            (activeRow
              ? 'bg-m3e-on-primary-container/10'
              : 'bg-m3e-primary-container text-m3e-on-primary-container hover:bg-m3e-primary-container hover:text-m3e-on-primary-container active:bg-m3e-primary-container focus-visible:-outline-offset-2 focus-visible:outline-m3e-on-primary-container'),
        )}
        onClick={() => void togglePin()}
      >
        <Pin aria-hidden="true" className="size-3.5" />
      </button>
      <button
        type="button"
        aria-label={`编辑《${book.title}》`}
        aria-haspopup="dialog"
        title="编辑书籍资料"
        className={buttonClass}
        onClick={() => onEdit(book.id)}
      >
        <Pencil aria-hidden="true" className="size-3.5" />
      </button>
    </>
  );
}
