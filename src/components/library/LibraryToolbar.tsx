import type { ReactElement } from 'react';
import { Layers, LayoutGrid, List } from 'lucide-react';
import { LibraryFilters } from '@/components/LibraryFilters';
import { m3eChip, m3eConnectedGroup, m3eConnectedSegment } from '@/components/ui/m3e';
import type { useLibraryView } from '@/hooks/useLibraryView';
import type { ReadingStatusCounts } from '@/utils/libraryMetrics';

export type LibraryLayout = 'grid' | 'list';

interface LibraryToolbarProps {
  library: ReturnType<typeof useLibraryView>;
  counts: ReadingStatusCounts;
  view: LibraryLayout;
  onView: (view: LibraryLayout) => void;
  groupBySeries: boolean;
  onToggleGrouping: () => void;
}

const VIEWS = [
  { id: 'grid', label: '封面网格视图', Icon: LayoutGrid },
  { id: 'list', label: '列表视图', Icon: List },
] as const;

export function LibraryToolbar({
  library,
  counts,
  view,
  onView,
  groupBySeries,
  onToggleGrouping,
}: LibraryToolbarProps): ReactElement {
  return (
    <LibraryFilters
      value={library.filter}
      onChange={library.setFilter}
      availableTags={library.availableTags}
      counts={counts}
    >
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <button
          type="button"
          aria-label="按丛书分组"
          aria-pressed={groupBySeries}
          onClick={onToggleGrouping}
          className={m3eChip({ selected: groupBySeries, className: 'h-8 rounded-full' })}
        >
          <Layers aria-hidden="true" className="size-3.5" />
          按丛书分组
        </button>
        <div role="group" aria-label="书架视图" className={m3eConnectedGroup()}>
          {VIEWS.map(({ id, label, Icon }) => (
            <button
              key={id}
              type="button"
              aria-label={label}
              title={label}
              aria-pressed={view === id}
              onClick={() => onView(id)}
              className={m3eConnectedSegment({
                active: view === id,
                className: 'w-9 motion-reduce:active:scale-100',
              })}
            >
              <Icon aria-hidden="true" className="size-4" />
            </button>
          ))}
        </div>
      </div>
    </LibraryFilters>
  );
}
