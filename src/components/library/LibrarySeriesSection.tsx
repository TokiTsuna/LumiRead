import { useId, type ReactElement, type ReactNode } from 'react';
import { ChevronDown } from 'lucide-react';
import { BookCover } from '@/components/BookCover';
import { LibraryProgress } from '@/components/library/LibraryProgress';
import { cn } from '@/components/ui/m3e';
import type { SeriesGroup } from '@/utils/seriesGrouping';

interface LibrarySeriesSectionProps {
  group: SeriesGroup;
  collapsed: boolean;
  onToggle: () => void;
  children: ReactNode;
}

const POSITIONS = ['left-0 -rotate-12', 'left-3 -rotate-3', 'left-6 rotate-6'];

export function LibrarySeriesSection({
  group,
  collapsed,
  onToggle,
  children,
}: LibrarySeriesSectionProps): ReactElement {
  const listId = useId();
  return (
    <section
      data-series-group={group.key}
      className="space-y-4 rounded-m3e-lg bg-m3e-container-low p-3 ring-1 ring-inset ring-m3e-outline-variant sm:p-4"
    >
      <button
        type="button"
        aria-expanded={!collapsed}
        aria-controls={listId}
        onClick={onToggle}
        className="flex min-h-12 w-full cursor-pointer items-center gap-2 rounded-m3e-sm px-2 text-left hover:bg-m3e-state-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary sm:gap-3"
      >
        {collapsed ? (
          <span aria-hidden="true" className="relative my-1 block h-12 w-14 shrink-0">
            {group.books.slice(0, 3).map((book, index) => (
              <span
                key={book.id}
                className={cn(
                  'absolute top-1 block w-7 rounded-[4px] shadow-m3e-2',
                  POSITIONS[index],
                )}
              >
                <BookCover book={book} size="sm" />
              </span>
            ))}
          </span>
        ) : null}
        <span className="min-w-0 flex-1 truncate text-sm font-bold" title={group.name}>
          {group.name}
        </span>
        <span className="w-fit max-w-[45%] shrink-0 space-y-1.5 font-mono text-[11px] tabular-nums text-m3e-on-surface-variant">
          <span className="block">
            已读 {group.finishedCount} / {group.totalCount} 册 · {group.averageProgress}%
          </span>
          <LibraryProgress value={group.averageProgress} />
        </span>
        <ChevronDown
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0 text-m3e-on-surface-variant motion-safe:transition-transform duration-m3e-spatial-fast ease-m3e-spatial-fast',
            collapsed && '-rotate-90',
          )}
        />
      </button>
      <div id={listId} hidden={collapsed}>
        {collapsed ? null : children}
      </div>
    </section>
  );
}
