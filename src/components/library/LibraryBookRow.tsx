import type { ReactElement } from 'react';
import { BookCover } from '@/components/BookCover';
import { LibraryBookActions } from '@/components/LibraryBookActions';
import type { LibraryBookCardProps } from '@/components/library/LibraryBookCard';
import { LibraryProgress } from '@/components/library/LibraryProgress';
import { BOOK_FORMAT_LABELS } from '@/utils/bookCoverStyle';
import { formatLastRead, getBookProgressPercent } from '@/utils/libraryMetrics';

export function LibraryBookRow({
  book,
  onOpen,
  onEdit,
  onRemove,
  onUpdate,
}: LibraryBookCardProps): ReactElement {
  const progress = getBookProgressPercent(book);
  return (
    <li className="relative flex min-w-0 items-center gap-2 rounded-m3e-sm border-b border-m3e-outline-variant/75 pr-1 hover:bg-m3e-state-hover">
      <div className="library-list-columns min-w-0 flex-1 py-2 pl-1 text-left">
        <span className="flex min-w-0 items-center gap-2.5">
          <span className="w-9 shrink-0">
            <BookCover book={book} size="sm" />
          </span>
          <span className="min-w-0">
            <button
              type="button"
              aria-label={`打开《${book.title}》`}
              onClick={() => onOpen(book.id)}
              title={book.title}
              className="library-open-book block max-w-full text-left text-sm font-bold"
            >
              <span className="block truncate">{book.title}</span>
            </button>
            {book.author ? (
              <span className="block truncate text-xs text-m3e-on-surface-variant">
                {book.author}
              </span>
            ) : null}
            {book.tags?.length ? (
              <span
                className="mt-0.5 block w-fit max-w-full truncate rounded-full bg-m3e-secondary-container px-1.5 text-[10px] leading-4 text-m3e-on-secondary-container"
                title={book.tags.join(' · ')}
              >
                {book.tags.join(' · ')}
              </span>
            ) : null}
          </span>
        </span>
        <span className="w-fit rounded-full bg-m3e-container-high px-1.5 py-0.5 font-mono text-[10px] font-bold text-m3e-on-surface-variant">
          {BOOK_FORMAT_LABELS[book.format]}
        </span>
        <span className="min-w-0 space-y-1.5 pr-2 text-xs text-m3e-on-surface-variant">
          <span className="block font-mono tabular-nums">{progress}%</span>
          <LibraryProgress value={progress} />
        </span>
        <span className="library-list-secondary hidden min-w-0 space-y-0.5 text-xs text-m3e-on-surface-variant">
          <span className="block truncate">{formatLastRead(book.lastReadAt)}</span>
          {book.wordCount ? (
            <span className="block truncate font-mono tabular-nums">
              {book.wordCount.toLocaleString('zh-CN')} 字
            </span>
          ) : null}
        </span>
      </div>
      <div className="relative z-10 flex shrink-0 gap-1">
        <LibraryBookActions book={book} onEdit={onEdit} onUpdate={onUpdate} onRemove={onRemove} />
      </div>
    </li>
  );
}
