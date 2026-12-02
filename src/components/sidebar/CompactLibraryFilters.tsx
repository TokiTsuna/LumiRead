import { SlidersHorizontal } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
import { SidebarSearchField } from '@/components/sidebar/primitives/SidebarSearchField';
import { cn, m3eChip, M3E_POPOVER_CLASSES } from '@/components/ui/m3e';
import { bookMetadataSchema } from '@/schemas/reader';
import {
  LIBRARY_SORT_LABELS,
  READING_STATUS_LABELS,
  type LibraryFilter,
  type LibrarySort,
} from '@/utils/libraryFilter';

export interface LibraryFiltersProps {
  value: LibraryFilter;
  onChange: (filter: LibraryFilter) => void;
  availableTags: readonly (readonly [key: string, label: string])[];
}

function isLibrarySort(value: string): value is LibrarySort {
  return Object.hasOwn(LIBRARY_SORT_LABELS, value);
}

const CONTROL =
  'min-w-0 rounded-full border border-m3e-outline-variant/75 bg-m3e-container-low px-3 py-1.5 text-xs text-m3e-on-surface focus:border-m3e-primary focus:outline-none [color-scheme:light_dark]';

export function CompactLibraryFilters({
  value,
  onChange,
  availableTags,
}: LibraryFiltersProps): ReactNode {
  const [filterAnchor, setFilterAnchor] = useState<HTMLButtonElement | null>(null);
  const selectedTags = value.tags ?? [];
  const tagOptions = [
    ...availableTags,
    ...selectedTags
      .filter(tag => !availableTags.some(([key]) => key === tag))
      .map(tag => [tag, tag] as const),
  ];
  const formatControl = (
    <select
      aria-label="按格式筛选"
      value={value.format ?? ''}
      onChange={event =>
        onChange({
          ...value,
          format: bookMetadataSchema.shape.format.safeParse(event.target.value).data,
        })
      }
      className={CONTROL}
    >
      <option value="">全部格式</option>
      <option value="epub">EPUB</option>
      <option value="markdown">MD</option>
      <option value="txt">TXT</option>
      <option value="html">HTML</option>
    </select>
  );
  const statusControl = (
    <select
      aria-label="按阅读状态筛选"
      value={value.status ?? ''}
      onChange={event =>
        onChange({
          ...value,
          status: bookMetadataSchema.shape.readingStatus.safeParse(event.target.value).data,
        })
      }
      className={CONTROL}
    >
      <option value="">全部状态</option>
      {Object.entries(READING_STATUS_LABELS).map(([status, label]) => (
        <option key={status} value={status}>
          {label}
        </option>
      ))}
    </select>
  );
  const sortControl = (
    <select
      aria-label="书架排序"
      value={value.sort ?? 'recent'}
      onChange={event => {
        const sort = event.target.value;
        if (isLibrarySort(sort)) onChange({ ...value, sort });
      }}
      className={cn(CONTROL, 'h-6 rounded-m3e-sm bg-m3e-container-high/80 px-2 py-0 text-[11px]')}
    >
      {Object.entries(LIBRARY_SORT_LABELS).map(([sort, label]) => (
        <option key={sort} value={sort}>
          {label}
        </option>
      ))}
    </select>
  );
  const tagControl = tagOptions.length ? (
    <details className="min-w-0">
      <summary aria-label="按标签筛选" className={`${CONTROL} cursor-pointer`}>
        标签{selectedTags.length ? ` (${selectedTags.length})` : ''}
      </summary>
      <fieldset className="mt-1.5 flex max-h-32 flex-col gap-1 overflow-y-auto rounded-m3e-md border border-m3e-outline-variant/65 bg-m3e-container-low p-2.5 text-xs text-m3e-on-surface">
        <legend className="sr-only">筛选标签</legend>
        {tagOptions.map(([key, label]) => (
          <label key={key} className="flex items-center gap-1.5 break-all">
            <input
              type="checkbox"
              className="accent-m3e-primary"
              checked={selectedTags.includes(key)}
              onChange={event =>
                onChange({
                  ...value,
                  tags: event.target.checked
                    ? [...selectedTags, key]
                    : selectedTags.filter(tag => tag !== key),
                })
              }
            />
            {label}
          </label>
        ))}
      </fieldset>
    </details>
  ) : null;
  const resetButton =
    value.query || value.format || value.status || selectedTags.length ? (
      <button
        type="button"
        className="px-2 py-1.5 text-xs text-m3e-primary underline underline-offset-2 cursor-pointer"
        onClick={() => onChange({ sort: value.sort })}
      >
        清空筛选
      </button>
    ) : null;

  const filterCount =
    Number(Boolean(value.format)) + Number(Boolean(value.status)) + selectedTags.length;
  return (
    <div role="group" aria-label="书架筛选与排序" className="flex min-w-0 flex-col gap-1.5">
      <SidebarSearchField
        label="搜索书架"
        placeholder="搜索书名、作者、标签"
        value={value.query ?? ''}
        onChange={query => onChange({ ...value, query })}
        clearLabel="清空书架搜索"
      />
      <div className="flex items-center gap-1.5">
        {sortControl}
        <button
          type="button"
          aria-haspopup="dialog"
          aria-expanded={Boolean(filterAnchor)}
          className={m3eChip({
            selected: filterCount > 0,
            className: 'h-6 px-2 py-0 text-[11px]',
          })}
          onClick={event => setFilterAnchor(filterAnchor ? null : event.currentTarget)}
        >
          <SlidersHorizontal aria-hidden="true" className="size-3" />
          筛选
          {filterCount ? <span className="font-mono tabular-nums">{filterCount}</span> : null}
        </button>
      </div>
      {filterAnchor ? (
        <AnchoredPopover
          anchor={filterAnchor}
          label="筛选书架"
          onClose={() => setFilterAnchor(null)}
          portal
          className={cn(M3E_POPOVER_CLASSES, 'w-60 p-2.5')}
        >
          <p className="mb-2 pr-10 text-xs font-semibold">筛选书架</p>
          <div className="flex flex-wrap gap-1.5">
            {formatControl}
            {statusControl}
            {tagControl}
            {resetButton}
          </div>
        </AnchoredPopover>
      ) : null}
    </div>
  );
}
