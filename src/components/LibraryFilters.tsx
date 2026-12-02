import { useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { ArrowDownUp, ChevronDown, Tags, X } from 'lucide-react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
import {
  CompactLibraryFilters,
  type LibraryFiltersProps,
} from '@/components/sidebar/CompactLibraryFilters';
import { SidebarSearchField } from '@/components/sidebar/primitives/SidebarSearchField';
import { M3EMenuPopover, type M3EMenuItem } from '@/components/ui/M3EMenuPopover';
import { m3eChip, m3eConnectedGroup, m3eSegmentedItem } from '@/components/ui/m3e';
import { BOOK_FORMAT_LABELS } from '@/utils/bookCoverStyle';
import { hasLibraryFilters, type ReadingStatusCounts } from '@/utils/libraryMetrics';
import { LIBRARY_SORT_LABELS, READING_STATUS_LABELS } from '@/utils/libraryFilter';

interface GalleryFiltersProps extends LibraryFiltersProps {
  counts?: ReadingStatusCounts;
  compact?: boolean;
  children?: ReactNode;
}

const STATUSES = ['reading', 'unread', 'finished'] as const;
const FORMATS = ['epub', 'markdown', 'txt', 'html'] as const;
const SORTS = ['recent', 'added', 'title', 'author', 'progress'] as const;

const CHIP = 'h-8 w-auto shrink-0 rounded-full px-3';
const CHIP_CONTENT = 'inline-flex items-center gap-1.5';

export function LibraryFilters({ compact, ...props }: GalleryFiltersProps): ReactElement {
  return compact ? <CompactLibraryFilters {...props} /> : <GalleryFilters {...props} />;
}

function FilterMenu({
  label,
  selected,
  children,
  items,
}: {
  label: string;
  selected?: boolean;
  children: ReactNode;
  items: readonly M3EMenuItem[];
}): ReactElement {
  return (
    <M3EMenuPopover
      ariaLabel={label}
      align="start"
      triggerClassName={m3eChip({ selected, className: CHIP })}
      triggerContent={
        <span className={CHIP_CONTENT}>
          {children}
          <ChevronDown className="size-3" />
        </span>
      }
      sections={[{ id: label, items }]}
    />
  );
}

function GalleryFilters({
  value,
  onChange,
  availableTags,
  counts,
  children,
}: GalleryFiltersProps): ReactElement {
  const [tagAnchor, setTagAnchor] = useState<HTMLButtonElement | null>(null);
  const tagDialogId = useId();
  const searchRef = useRef<HTMLInputElement>(null);
  const selectedTags = value.tags ?? [];
  const tagOptions = new Map(availableTags);
  for (const tag of selectedTags) if (!tagOptions.has(tag)) tagOptions.set(tag, tag);
  const activeFilters = [
    ...(value.query?.trim()
      ? [
          {
            id: 'query',
            label: value.query.trim(),
            remove: () => onChange({ ...value, query: '' }),
          },
        ]
      : []),
    ...(value.status
      ? [
          {
            id: 'status',
            label: READING_STATUS_LABELS[value.status],
            remove: () => onChange({ ...value, status: undefined }),
          },
        ]
      : []),
    ...(value.format
      ? [
          {
            id: 'format',
            label: BOOK_FORMAT_LABELS[value.format],
            remove: () => onChange({ ...value, format: undefined }),
          },
        ]
      : []),
    ...selectedTags.map(tag => ({
      id: `tag:${tag}`,
      label: tagOptions.get(tag) ?? tag,
      remove: () => onChange({ ...value, tags: selectedTags.filter(item => item !== tag) }),
    })),
  ];

  return (
    <div role="group" aria-label="书架筛选与排序" className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <div
          role="group"
          aria-label="按阅读状态筛选"
          className={m3eConnectedGroup('max-w-full flex-wrap')}
        >
          {[undefined, ...STATUSES].map(status => {
            const selected = status === value.status;
            return (
              <button
                key={status ?? 'all'}
                type="button"
                aria-pressed={selected}
                onClick={() => onChange({ ...value, status })}
                className={m3eSegmentedItem({
                  selected,
                  className: selected
                    ? 'bg-m3e-primary-container px-2.5 font-semibold text-m3e-on-primary-container md:enabled:active:px-2.5'
                    : 'px-2.5 md:enabled:active:px-2.5',
                })}
              >
                {status ? READING_STATUS_LABELS[status] : '全部'}
                {counts ? (
                  <span className="font-mono tabular-nums">{counts[status ?? 'total']}</span>
                ) : null}
              </button>
            );
          })}
        </div>
        <SidebarSearchField
          label="搜索书架"
          placeholder="搜索书名、作者、标签"
          value={value.query ?? ''}
          onChange={query => onChange({ ...value, query })}
          clearLabel="清空书架搜索"
          inputRef={searchRef}
          className="h-9 min-w-[min(100%,11rem)] border-m3e-outline pr-1.5 pl-3"
        />
        <FilterMenu
          label={value.format ? `按格式筛选，${BOOK_FORMAT_LABELS[value.format]}` : '按格式筛选'}
          selected={Boolean(value.format)}
          items={[undefined, ...FORMATS].map(format => ({
            id: format ?? 'all',
            label: format ? BOOK_FORMAT_LABELS[format] : '全部格式',
            kind: 'radio',
            checked: value.format === format,
            onSelect: () => onChange({ ...value, format }),
          }))}
        >
          {value.format ? BOOK_FORMAT_LABELS[value.format] : '格式'}
        </FilterMenu>
        <FilterMenu
          label={`书架排序，${LIBRARY_SORT_LABELS[value.sort ?? 'recent']}`}
          items={SORTS.map(sort => ({
            id: sort,
            label: LIBRARY_SORT_LABELS[sort],
            kind: 'radio',
            checked: (value.sort ?? 'recent') === sort,
            onSelect: () => onChange({ ...value, sort }),
          }))}
        >
          <ArrowDownUp className="size-3.5" />
          {LIBRARY_SORT_LABELS[value.sort ?? 'recent']}
        </FilterMenu>
        {tagOptions.size ? (
          <button
            type="button"
            aria-label={
              selectedTags.length ? `按标签筛选，标签 ${selectedTags.length}` : '按标签筛选'
            }
            aria-haspopup="dialog"
            aria-expanded={Boolean(tagAnchor)}
            aria-controls={tagAnchor ? tagDialogId : undefined}
            className={m3eChip({ selected: selectedTags.length > 0, className: CHIP })}
            onClick={event => setTagAnchor(tagAnchor ? null : event.currentTarget)}
          >
            <Tags aria-hidden="true" className="size-3.5" />
            标签
            {selectedTags.length ? (
              <span className="font-mono tabular-nums">{` ${selectedTags.length}`}</span>
            ) : null}
            <ChevronDown aria-hidden="true" className="size-3" />
          </button>
        ) : null}
        {children}
      </div>
      {tagAnchor && tagOptions.size ? (
        <AnchoredPopover
          id={tagDialogId}
          anchor={tagAnchor}
          label="筛选标签"
          onClose={() => setTagAnchor(null)}
          portal
          returnFocusOnTabExit
          className="w-64"
        >
          <fieldset className="space-y-1">
            <legend className="mb-2 pr-9 text-sm font-bold">筛选标签</legend>
            {Array.from(tagOptions, ([tag, label], index) => (
              <label
                key={tag}
                className="flex cursor-pointer items-center gap-2 rounded-m3e-sm px-2 py-1.5 hover:bg-m3e-state-hover"
              >
                <input
                  type="checkbox"
                  data-popover-focus={index === 0 ? '' : undefined}
                  checked={selectedTags.includes(tag)}
                  onChange={event =>
                    onChange({
                      ...value,
                      tags: event.target.checked
                        ? [...selectedTags, tag]
                        : selectedTags.filter(item => item !== tag),
                    })
                  }
                  className="size-4 shrink-0 accent-m3e-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
                />
                <span className="min-w-0 break-words">{label}</span>
              </label>
            ))}
          </fieldset>
        </AnchoredPopover>
      ) : null}
      {hasLibraryFilters(value) ? (
        <div role="group" aria-label="已启用的筛选" className="flex flex-wrap items-center gap-2">
          {activeFilters.map(({ id, label, remove }) => (
            <button
              key={id}
              type="button"
              aria-label={`移除筛选：${label}`}
              onClick={() => {
                searchRef.current?.focus();
                remove();
              }}
              className={m3eChip({ selected: true, className: 'min-w-0 max-w-full rounded-full' })}
            >
              <span className="truncate">{label}</span>
              <X aria-hidden="true" className="size-3 shrink-0" />
            </button>
          ))}
          <button
            type="button"
            onClick={() => {
              searchRef.current?.focus();
              onChange({ sort: value.sort });
            }}
            className="cursor-pointer rounded-full px-2 py-1 text-xs font-semibold text-m3e-primary hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary"
          >
            清空筛选
          </button>
        </div>
      ) : null}
    </div>
  );
}
