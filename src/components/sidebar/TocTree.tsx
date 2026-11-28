import { memo, useMemo, type ReactElement } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import type { TocItem } from '@/types/reader';
import { VirtualSidebarList } from './VirtualSidebarList';
import { formatTocNumber, type TocActiveState } from './tocUtils';

export interface TocTreeProps {
  items: TocItem[];
  activeFlags: Map<string, TocActiveState>;
  spoilerFreeToc: boolean;
  isUnread(id: string): boolean;
  collapsedItems: Record<string, boolean>;
  filtering: boolean;
  scrollToKeyRequest?: { key: string; nonce: number };
  onToggleCollapse: (id: string) => void;
  onSelect: (item: TocItem) => void;
}

interface TocRow {
  id: string;
  item: TocItem;
  level: number;
  prefix: string;
  hasChildren: boolean;
  siblingGroupHasParents: boolean;
  ancestorIds: readonly string[];
  terminatedAncestorIndices: number[];
}

// 15px steps keep each guide aligned with the center of its ancestor's chevron.
const TOC_INDENT = ['ml-0', 'ml-[15px]', 'ml-[30px]', 'ml-[45px]', 'ml-[60px]', 'ml-[75px]'];
const TOC_RAIL_LEFT = ['left-[11px]', 'left-[26px]', 'left-[41px]', 'left-[56px]', 'left-[71px]'];

function flattenTocRows(
  items: TocItem[],
  collapsedItems: Record<string, boolean>,
  filtering: boolean,
): TocRow[] {
  const rows: TocRow[] = [];
  function visit(
    children: TocItem[],
    level: number,
    parentPrefix: string,
    ancestorIds: readonly string[],
  ): void {
    const siblingGroupHasParents = children.some(item => Boolean(item.children?.length));
    children.forEach((item, index) => {
      const prefix = formatTocNumber(level, index, parentPrefix);
      const hasChildren = Boolean(item.children?.length);
      rows.push({
        id: item.id,
        item,
        level,
        prefix,
        hasChildren,
        siblingGroupHasParents,
        ancestorIds,
        terminatedAncestorIndices: [],
      });
      if (item.children?.length && (filtering || !collapsedItems[item.id])) {
        const nextAncestors =
          ancestorIds.length < TOC_RAIL_LEFT.length ? [...ancestorIds, item.id] : ancestorIds;
        visit(item.children, level + 1, prefix, nextAncestors);
      }
    });
  }
  visit(items, 1, '', []);
  // Compare adjacent visible rows so a guide ends at the last visible descendant.
  rows.forEach((row, index) => {
    const next = rows[index + 1];
    row.ancestorIds.forEach((id, railIndex) => {
      if (next?.ancestorIds[railIndex] !== id) row.terminatedAncestorIndices.push(railIndex);
    });
  });
  return rows;
}

export const TocTree = memo(function TocTree({
  items,
  activeFlags,
  spoilerFreeToc,
  isUnread,
  collapsedItems,
  filtering,
  scrollToKeyRequest,
  onToggleCollapse,
  onSelect,
}: TocTreeProps): ReactElement {
  const rows = useMemo(
    () => flattenTocRows(items, collapsedItems, filtering),
    [items, collapsedItems, filtering],
  );

  return (
    <VirtualSidebarList
      items={rows}
      label="目录章节"
      rowHeight={32}
      rowGapClassName=""
      scrollToKeyRequest={scrollToKeyRequest}
      renderRow={({
        item,
        level,
        prefix,
        hasChildren,
        siblingGroupHasParents,
        ancestorIds,
        terminatedAncestorIndices,
      }) => {
        const activeState = activeFlags.get(item.id);
        const direct = activeState?.direct ?? false;
        const descendant = activeState?.descendant ?? false;
        const collapsed = !filtering && Boolean(collapsedItems[item.id]);
        const blurTitle = spoilerFreeToc && isUnread(item.id);
        const focus = direct
          ? 'focus-visible:outline-m3e-on-primary-container'
          : 'focus-visible:outline-m3e-primary';
        const Chevron = collapsed ? ChevronRight : ChevronDown;

        return (
          <div data-toc-level={level} className="relative flex h-full items-stretch">
            {ancestorIds.map((id, index) => {
              const branch = activeFlags.get(id);
              return (
                <span
                  key={id}
                  aria-hidden="true"
                  data-toc-rail={index + 1}
                  className={cn(
                    'pointer-events-none absolute top-0 transition-colors duration-m3e-effects',
                    TOC_RAIL_LEFT[index],
                    terminatedAncestorIndices.includes(index)
                      ? 'bottom-[7px] rounded-b-full'
                      : 'bottom-0',
                    branch?.direct || branch?.descendant
                      ? 'w-[1.5px] bg-m3e-primary/70'
                      : 'w-px bg-m3e-outline-variant/75',
                  )}
                />
              );
            })}
            <div
              className={cn(
                'relative my-px flex h-[30px] min-w-0 flex-1 items-center rounded-m3e-sm transition-colors duration-m3e-effects',
                TOC_INDENT[Math.min(level, TOC_INDENT.length) - 1],
                level === 1
                  ? 'text-[12.5px] tracking-[-0.01em]'
                  : level === 2
                    ? 'text-xs'
                    : 'text-[11.5px]',
                direct
                  ? 'bg-m3e-primary-container font-semibold text-m3e-on-primary-container'
                  : cn(
                      'hover:bg-m3e-state-hover',
                      descendant || level === 1
                        ? 'font-semibold text-m3e-on-surface'
                        : level === 2
                          ? 'font-medium text-m3e-on-surface'
                          : 'text-m3e-on-surface-variant hover:text-m3e-on-surface',
                    ),
              )}
            >
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => onToggleCollapse(item.id)}
                  aria-label={collapsed ? '展开子节' : '折叠子节'}
                  aria-expanded={!collapsed}
                  className={cn(
                    'ml-px flex h-full w-5 shrink-0 cursor-pointer items-center justify-center rounded-l-m3e-sm focus-visible:outline-2 focus-visible:-outline-offset-2',
                    direct
                      ? 'text-m3e-on-primary-container'
                      : 'text-m3e-on-surface-variant hover:text-m3e-on-surface',
                    focus,
                  )}
                >
                  <Chevron className="size-3.5" aria-hidden="true" />
                </button>
              ) : siblingGroupHasParents ? (
                <span aria-hidden="true" className="ml-px w-5 shrink-0" />
              ) : null}
              <button
                type="button"
                onClick={() => onSelect(item)}
                aria-current={direct ? 'location' : undefined}
                className={cn(
                  'group/toc-title flex h-full min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-m3e-sm pr-2 text-left focus-visible:outline-2 focus-visible:-outline-offset-2',
                  siblingGroupHasParents ? 'pl-0.5' : 'pl-2',
                  focus,
                )}
              >
                {!filtering ? (
                  <span
                    className={cn(
                      'shrink-0 select-none font-mono text-[9.5px] tabular-nums',
                      direct
                        ? 'font-bold text-m3e-on-primary-container'
                        : descendant
                          ? 'font-bold text-m3e-primary'
                          : 'text-m3e-on-surface-variant',
                    )}
                  >
                    {prefix}
                  </span>
                ) : null}
                <span
                  className={cn(
                    'min-w-0 flex-1 truncate',
                    blurTitle &&
                      'select-none blur-[3.5px] transition-[filter] group-hover/toc-title:blur-none group-focus-visible/toc-title:blur-none',
                  )}
                  title={blurTitle ? undefined : item.title}
                >
                  {item.title}
                </span>
                {direct ? (
                  <span
                    aria-hidden="true"
                    className="size-[5px] shrink-0 rounded-full bg-m3e-on-primary-container"
                  />
                ) : null}
              </button>
            </div>
          </div>
        );
      }}
    />
  );
});
