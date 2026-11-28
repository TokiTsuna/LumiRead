import { useLayoutEffect, useMemo, useRef, type ReactNode } from 'react';
import { useVirtualList } from '@/hooks/useVirtualList';

interface VirtualSidebarListProps<T extends { id: string }> {
  items: readonly T[];
  rowHeight: number;
  label: string;
  variableHeight?: boolean;
  rowGapClassName?: string;
  scrollToKeyRequest?: { key: string; nonce: number };
  renderRow(item: T): ReactNode;
}

export function VirtualSidebarList<T extends { id: string }>({
  items,
  label,
  rowHeight,
  variableHeight,
  rowGapClassName = 'pb-2',
  scrollToKeyRequest,
  renderRow,
}: VirtualSidebarListProps<T>) {
  const keys = useMemo(() => items.map(item => item.id), [items]);
  const { viewportRef, onScroll, start, end, before, after, observeRow, scrollToKey } =
    useVirtualList(keys, rowHeight, variableHeight);
  const lastRequest = useRef<typeof scrollToKeyRequest>(undefined);
  useLayoutEffect(() => {
    if (!scrollToKeyRequest) return;
    const { key, nonce } = scrollToKeyRequest;
    if (lastRequest.current?.key === key && lastRequest.current.nonce === nonce) return;
    if (scrollToKey(key)) lastRequest.current = scrollToKeyRequest;
  }, [scrollToKey, scrollToKeyRequest]);

  return (
    <div ref={viewportRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto">
      <ul role="list" aria-label={label} className="pl-2.5 pr-2">
        {before > 0 ? <li aria-hidden="true" style={{ height: before }} /> : null}
        {items.slice(start, end).map((item, index) => (
          <li
            key={item.id}
            className={variableHeight ? rowGapClassName : undefined}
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
