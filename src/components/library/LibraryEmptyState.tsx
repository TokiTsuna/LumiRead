import { useId, useState, type DragEvent, type ReactElement } from 'react';
import { ArrowUpRight } from 'lucide-react';
import { BookCover } from '@/components/BookCover';
import { LumiSagaLogo } from '@/components/library/LumiSagaLogo';
import { cn, m3eButton } from '@/components/ui/m3e';
import { showToast } from '@/utils/toastBus';
import { useShelfImportActions } from '@/hooks/useShelfImportActions';

interface LibraryEmptyStateProps {
  onOpenFile: () => void;
  onDropFile: (file: File) => void;
  onOpenSampleMd: () => void;
  onOpenSampleEpub: () => void;
}

export function LibraryEmptyState({
  onOpenFile,
  onDropFile,
  onOpenSampleMd,
  onOpenSampleEpub,
}: LibraryEmptyStateProps): ReactElement {
  const [isDragOver, setIsDragOver] = useState(false);
  const shelfImports = useShelfImportActions();
  const hintId = useId();
  const actionId = useId();

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    event.stopPropagation();
    setIsDragOver(false);
    const { files } = event.dataTransfer;
    if (files.length > 1) showToast('一次仅支持打开一个文件，已打开第一个');
    if (files[0]) onDropFile(files[0]);
  }

  const samples = [
    {
      title: 'Markdown 导读示例',
      coverTitle: 'Markdown 导读',
      format: 'markdown',
      onOpen: onOpenSampleMd,
    },
    {
      title: '《孙子兵法》EPUB 示例',
      coverTitle: '孙子兵法',
      format: 'epub',
      onOpen: onOpenSampleEpub,
    },
  ] as const;

  return (
    <div className="mx-auto max-w-2xl space-y-7 px-4 pb-12 pt-20 text-center sm:pt-24">
      <LumiSagaLogo />
      <div
        data-library-drop-zone=""
        onDragOver={event => {
          event.preventDefault();
          setIsDragOver(true);
        }}
        onDragLeave={event => {
          if (
            event.relatedTarget instanceof Node &&
            event.currentTarget.contains(event.relatedTarget)
          )
            return;
          setIsDragOver(false);
        }}
        onDrop={handleDrop}
        className="group relative w-full"
      >
        <div
          role="button"
          tabIndex={0}
          aria-label="打开文件"
          aria-labelledby={actionId}
          aria-describedby={hintId}
          data-library-home-focus=""
          data-drag-active={isDragOver ? 'true' : undefined}
          data-m3e-motion="spatial"
          onClick={onOpenFile}
          onKeyDown={event => {
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            onOpenFile();
          }}
          className={cn(
            'absolute inset-0 cursor-pointer rounded-m3e-xl border-2 border-dashed transition-colors duration-m3e-spatial-fast ease-m3e-spatial-fast focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
            isDragOver
              ? 'border-m3e-primary bg-m3e-primary-container'
              : 'border-m3e-outline bg-m3e-container-low hover:bg-m3e-container-default',
          )}
        />
        <div
          className={cn(
            'pointer-events-none relative flex flex-col items-center gap-3.5 border-2 border-transparent px-6 py-10',
            isDragOver && 'text-m3e-on-primary-container',
          )}
        >
          <span
            className={cn(
              'grid size-14 place-items-center rounded-[18px] border shadow-m3e-1 group-hover:rounded-[14px] motion-safe:transition-[border-radius,background-color,color] duration-m3e-spatial-fast ease-m3e-spatial-fast',
              isDragOver
                ? 'rounded-[14px] border-transparent bg-m3e-primary text-m3e-on-primary'
                : 'border-m3e-outline-variant/75 bg-m3e-container-high',
            )}
          >
            <svg aria-hidden="true" className="size-7" viewBox="0 0 24 24" fill="none">
              <path
                d="M5 15.5v1.75A2.75 2.75 0 0 0 7.75 20h8.5A2.75 2.75 0 0 0 19 17.25V15.5"
                stroke="currentColor"
                strokeOpacity="0.55"
                strokeWidth="1.85"
                strokeLinecap="round"
              />
              <g
                className={cn(
                  'motion-safe:transition-transform motion-safe:group-hover:-translate-y-0.5 duration-m3e-spatial-fast ease-m3e-spatial-fast',
                  isDragOver && 'motion-safe:-translate-y-0.5',
                )}
                stroke={isDragOver ? 'currentColor' : 'var(--m3e-primary)'}
                strokeWidth="2.1"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M12 15V5.5" />
                <path d="M7.75 9.75 12 5.5l4.25 4.25" />
              </g>
            </svg>
          </span>
          <p id={hintId} className="text-sm font-semibold tracking-tight sm:text-base">
            {isDragOver ? '松开即可导入并开始阅读' : '拖拽书籍或文档至此，或点击选取文件'}
          </p>
          <span id={actionId} className={m3eButton({ variant: 'filled' })}>
            选取本地文件
          </span>
        </div>
      </div>
      {shelfImports.items.map(item => (
        <button
          key={item.id}
          type="button"
          className={m3eButton({ variant: 'tonal' })}
          aria-haspopup="dialog"
          onClick={item.onSelect}
        >
          {item.label}
        </button>
      ))}
      {shelfImports.dialog}
      <section aria-label="内置示例" className="space-y-3">
        <h2 className="text-sm font-medium text-m3e-on-surface-variant">或从内置示例开始体验</h2>
        <div className="grid grid-cols-2 gap-3">
          {samples.map(({ onOpen, coverTitle, ...book }) => (
            <button
              key={book.format}
              type="button"
              onClick={onOpen}
              className="group flex min-w-0 cursor-pointer items-center gap-2 rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-low px-2.5 py-2 text-left text-xs font-bold hover:bg-m3e-container-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary sm:gap-3 sm:px-3 sm:text-sm"
            >
              <span className="w-8 shrink-0 sm:w-10">
                <BookCover book={{ ...book, title: coverTitle }} size="sm" />
              </span>
              <span className="min-w-0 flex-1 break-words">{book.title}</span>
              <ArrowUpRight
                aria-hidden="true"
                className="hidden size-4 shrink-0 text-m3e-primary sm:block"
              />
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
