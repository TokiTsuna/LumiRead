import { useId, type ReactElement } from 'react';
import { Pin } from 'lucide-react';
import { BookCover } from '@/components/BookCover';
import { LibraryBookActions } from '@/components/LibraryBookActions';
import { LibraryProgress } from '@/components/library/LibraryProgress';
import type { BookMetadata, BookMetadataPatch } from '@/types/reader';
import { getBookProgressPercent } from '@/utils/libraryMetrics';
import { formatSeriesVolumeBadge } from '@/utils/seriesGrouping';

export interface LibraryBookCardProps {
  book: BookMetadata;
  onOpen: (id: string) => void;
  onEdit: (id: string) => void;
  onRemove: (book: BookMetadata) => void;
  onUpdate: (id: string, patch: BookMetadataPatch) => Promise<boolean>;
}

export function LibraryBookCard({
  book,
  onOpen,
  onEdit,
  onRemove,
  onUpdate,
}: LibraryBookCardProps): ReactElement {
  const progress = getBookProgressPercent(book);
  const detailsId = useId();
  const details = [book.author, formatSeriesVolumeBadge(book), book.tags?.[0]]
    .filter(Boolean)
    .join(' · ');

  return (
    <li className="group relative min-w-0">
      <span className="block rounded-[4px] shadow-m3e-1 transition-shadow duration-m3e-spatial-fast ease-m3e-spatial-fast group-hover:shadow-m3e-2 group-focus-within:shadow-m3e-2 motion-safe:transition-[transform,box-shadow] motion-safe:group-hover:-translate-y-1">
        <BookCover book={book} />
      </span>
      <button
        type="button"
        aria-label={`打开《${book.title}》`}
        aria-describedby={detailsId}
        onClick={() => onOpen(book.id)}
        title={book.title}
        className="library-open-book mt-2.5 block w-full text-left text-sm font-bold tracking-tight"
      >
        <span className="block truncate">{book.title}</span>
      </button>
      <span
        id={detailsId}
        className="mt-0.5 flex min-h-5 items-center justify-between gap-1.5 text-xs text-m3e-on-surface-variant"
      >
        <span title={details || undefined} className="min-w-0 truncate">
          {details}
        </span>
        <span
          className={
            progress === 100
              ? 'shrink-0 rounded-full bg-m3e-secondary-container px-1.5 py-0.5 text-[11px] font-semibold leading-none text-m3e-on-secondary-container'
              : 'shrink-0 font-mono tabular-nums'
          }
        >
          {progress === 100 ? '已读完' : progress === 0 ? '未读' : `${progress}%`}
        </span>
      </span>
      {progress > 0 && progress < 100 ? (
        <span className="mt-1 block">
          <LibraryProgress value={progress} />
        </span>
      ) : null}
      {book.pinned ? (
        <span
          title="已置顶"
          className="pointer-events-none absolute left-1.5 top-1.5 grid size-6 place-items-center rounded-full bg-m3e-primary-container text-m3e-on-primary-container shadow-m3e-1"
        >
          <Pin aria-hidden="true" className="size-3 fill-current" />
        </span>
      ) : null}
      <LibraryBookActions
        book={book}
        onEdit={onEdit}
        onUpdate={onUpdate}
        onRemove={onRemove}
        overlay
      />
    </li>
  );
}
