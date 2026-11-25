import { useMemo, type ReactNode } from 'react';
import { useVirtualList } from '@/hooks/useVirtualList';

interface VirtualSidebarListProps<T extends { id: string }> {
  items: readonly T[];
  rowHeight: number;
  label: string;
  variableHeight?: boolean;
  renderRow(item: T): ReactNode;
}

export function VirtualSidebarList<T extends { id: string }>({
  items,
  label,
  rowHeight,
  variableHeight,
  renderRow,
}: VirtualSidebarListProps<T>) {
  const keys = useMemo(() => items.map(item => item.id), [items]);
  const { viewportRef, onScroll, start, end, before, after, observeRow } = useVirtualList(
    keys,
    rowHeight,
    variableHeight,
  );
  return (
    <div ref={viewportRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
      <ul role="list" aria-label={label}>
        {before > 0 ? <li aria-hidden="true" style={{ height: before }} /> : null}
        {items.slice(start, end).map((item, index) => (
          <li
            key={item.id}
            className={variableHeight ? 'pb-2' : undefined}
            data-virtual-row=""
            aria-posinset={start + index + 1}
            aria-setsize={items.length}
            ref={
              variableHeight
                ? element => (element ? observeRow(element, item.id) : undefined)
                : undefined
            }
            style={variableHeight ? undefined : { height: rowHeight }}
          >
            {renderRow(item)}
          </li>
        ))}
        {after > 0 ? <li aria-hidden="true" style={{ height: after }} /> : null}
      </ul>
    </div>
  );
}
