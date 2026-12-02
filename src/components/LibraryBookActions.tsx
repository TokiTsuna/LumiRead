import { FolderSearch, Pencil, Pin, SquareArrowOutUpRight, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { cn } from '@/components/ui/m3e';
import { M3EMenuPopover, type M3EMenuItem } from '@/components/ui/M3EMenuPopover';
import type { BookMetadata, BookMetadataPatch } from '@/types/reader';
import {
  getLocalFileTarget,
  LOCAL_FILE_ACTION_LABELS,
  runLocalFileAction,
} from '@/utils/localFileActions';
import { showToast } from '@/utils/toastBus';
import { sidebarRowActionClass } from '@/components/sidebar/primitives/SidebarRowActions';

interface LibraryBookActionsProps {
  book: BookMetadata;
  onEdit: (id: string) => void;
  onUpdate: (id: string, patch: BookMetadataPatch) => Promise<boolean>;
  sidebar?: boolean;
  activeRow?: boolean;
  onRemove?: (book: BookMetadata) => void;
  overlay?: boolean;
}

const BUTTON =
  'inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-m3e-container-lowest text-m3e-on-surface shadow-m3e-1 hover:bg-m3e-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary cursor-pointer transition-colors';
const OVERLAY =
  'absolute top-1.5 z-10 motion-safe:transition-[opacity,background-color] duration-m3e-effects [@media(hover:hover)]:pointer-events-none [@media(hover:hover)]:opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100';

export function LibraryBookActions({
  book,
  onEdit,
  onUpdate,
  sidebar,
  activeRow,
  onRemove,
  overlay,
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
  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
  const target = api?.isElectron ? getLocalFileTarget(book) : undefined;
  const localItems: M3EMenuItem[] = [];
  if (api && target && onRemove) {
    localItems.push({
      id: 'reveal',
      label: LOCAL_FILE_ACTION_LABELS.revealFile,
      icon: <FolderSearch className="size-4" />,
      onSelect: () => void runLocalFileAction(api, target, 'revealFile'),
    });
    if (book.format !== 'epub')
      localItems.push({
        id: 'external-editor',
        label: LOCAL_FILE_ACTION_LABELS.openInExternalEditor,
        icon: <SquareArrowOutUpRight className="size-4" />,
        onSelect: () => void runLocalFileAction(api, target, 'openInExternalEditor'),
      });
  }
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
          overlay && cn(OVERLAY, 'right-[2.875rem]'),
          book.pinned &&
            (activeRow
              ? 'bg-m3e-on-primary-container/10'
              : 'bg-m3e-primary-container text-m3e-on-primary-container hover:bg-m3e-primary-container hover:text-m3e-on-primary-container active:bg-m3e-primary-container focus-visible:-outline-offset-2 focus-visible:outline-m3e-on-primary-container'),
        )}
        onClick={() => void togglePin()}
      >
        <Pin aria-hidden="true" className="size-3.5" />
      </button>
      {onRemove ? (
        <M3EMenuPopover
          ariaLabel={`更多操作《${book.title}》`}
          triggerClassName={cn(
            BUTTON,
            'first:rounded-full last:rounded-full motion-reduce:active:scale-100',
            overlay &&
              cn(OVERLAY, 'right-1.5 aria-expanded:pointer-events-auto aria-expanded:opacity-100'),
          )}
          sections={[
            {
              id: 'book',
              items: [
                {
                  id: 'edit',
                  label: '编辑书籍资料',
                  icon: <Pencil className="size-4" />,
                  onSelect: () => onEdit(book.id),
                },
                {
                  id: 'pin',
                  label: book.pinned ? '取消置顶' : '置顶',
                  icon: <Pin className="size-4" />,
                  disabled: savingPin,
                  onSelect: () => void togglePin(),
                },
              ],
            },
            { id: 'local', items: localItems },
            {
              id: 'remove',
              items: [
                {
                  id: 'remove-book',
                  label: '从书架移出',
                  icon: <Trash2 className="size-4" />,
                  onSelect: () => onRemove(book),
                },
              ],
            },
          ]}
        />
      ) : (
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
      )}
    </>
  );
}
