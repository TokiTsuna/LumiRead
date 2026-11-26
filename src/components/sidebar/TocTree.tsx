import React, { memo, useMemo } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import type { TocItem } from '../../types/reader';
import { VirtualSidebarList } from './VirtualSidebarList';
import { formatTocNumber, type TocActiveState } from './tocUtils';

export interface TocTreeProps {
  items: TocItem[];
  /** B-34：活跃态 Map 通过 props 传入，树内部不消费任何 Context。 */
  activeFlags: Map<string, TocActiveState>;
  spoilerFreeToc: boolean;
  isUnread(id: string): boolean;
  collapsedItems: Record<string, boolean>;
  filtering: boolean;
  onToggleCollapse: (id: string) => void;
  onSelect: (item: TocItem) => void;
}

interface TocRow {
  id: string;
  item: TocItem;
  level: number;
  prefix: string;
}

const TOC_INDENT = ['', 'ml-3', 'ml-6', 'ml-9', 'ml-12', 'ml-16', 'ml-20', 'ml-24'];

export const TocTree: React.FC<TocTreeProps> = memo(function TocTree({
  items,
  activeFlags,
  spoilerFreeToc,
  isUnread,
  collapsedItems,
  filtering,
  onToggleCollapse,
  onSelect,
}) {
  const rows = useMemo(() => {
    const flattened: TocRow[] = [];
    const visit = (children: TocItem[], level: number, parentPrefix: string) => {
      children.forEach((item, index) => {
        const prefix = formatTocNumber(level, index, parentPrefix);
        flattened.push({ id: item.id, item, level, prefix });
        if (item.children?.length && (filtering || !collapsedItems[item.id])) {
          visit(item.children, level + 1, prefix);
        }
      });
    };
    visit(items, 1, '');
    return flattened;
  }, [items, collapsedItems, filtering]);

  return (
    <VirtualSidebarList
      items={rows}
      label="目录章节"
      rowHeight={34}
      renderRow={({ item, level, prefix }) => {
        const activeState = activeFlags.get(item.id);
        const isDirectActive = activeState?.direct ?? false;
        const hasActiveDescendant = !isDirectActive && (activeState?.descendant ?? false);
        const isCollapsed = !filtering && !!collapsedItems[item.id];
        const hasChildren = item.children && item.children.length > 0;
        const blurTitle = spoilerFreeToc && isUnread(item.id);

        return (
          <div
            data-toc-level={level}
            className={
              level === 1
                ? undefined
                : `${TOC_INDENT[Math.min(level - 1, TOC_INDENT.length - 1)]} pl-2.5 border-l-2 border-current opacity-95`
            }
          >
            <div
              className={cn(
                'group flex items-center justify-between gap-1.5 py-1 px-2.5 rounded-m3e-md transition-colors duration-m3e-effects ease-m3e-effects',
                isDirectActive
                  ? 'bg-m3e-primary-container text-m3e-on-primary-container font-semibold'
                  : hasActiveDescendant
                    ? 'bg-m3e-container-high text-m3e-on-surface font-semibold'
                    : 'text-m3e-on-surface hover:bg-m3e-state-hover',
                level === 1 ? 'text-xs' : level === 2 ? 'text-[11.5px]' : 'text-[11px]',
                !isDirectActive &&
                  !hasActiveDescendant &&
                  (level === 1 ? 'font-semibold' : level === 2 ? 'font-medium' : 'font-normal'),
              )}
            >
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => onToggleCollapse(item.id)}
                  className="p-0.5 rounded-full hover:bg-m3e-state-hover transition-colors shrink-0 cursor-pointer"
                  title={isCollapsed ? '展开子节' : '折叠子节'}
                  aria-label={isCollapsed ? '展开子节' : '折叠子节'}
                  aria-expanded={!isCollapsed}
                >
                  {isCollapsed ? (
                    <ChevronRight
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-m3e-on-surface-variant group-hover:text-m3e-on-surface"
                    />
                  ) : (
                    <ChevronDown
                      aria-hidden="true"
                      className="w-3.5 h-3.5 text-m3e-on-surface-variant group-hover:text-m3e-on-surface"
                    />
                  )}
                </button>
              ) : level > 1 ? (
                <span
                  aria-hidden="true"
                  className="font-mono text-[9px] text-m3e-on-surface-variant shrink-0 select-none"
                >
                  └
                </span>
              ) : null}

              <button
                type="button"
                onClick={() => onSelect(item)}
                aria-current={isDirectActive ? 'location' : undefined}
                className="group/toc-title flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
              >
                {!filtering && (
                  <span
                    className={cn(
                      'font-mono shrink-0 select-none',
                      level === 1 ? 'text-[10px]' : 'text-[9.5px]',
                      isDirectActive
                        ? 'text-m3e-on-primary-container font-bold'
                        : 'text-m3e-on-surface-variant',
                    )}
                  >
                    {prefix}
                  </span>
                )}

                <span
                  className={`truncate tracking-tight ${
                    level === 1 ? 'leading-tight' : 'leading-snug'
                  } ${blurTitle ? 'blur-[3.5px] hover:blur-none focus:blur-none group-hover/toc-title:blur-none group-focus-visible/toc-title:blur-none transition-all select-none' : ''}`}
                  title={blurTitle ? undefined : item.title}
                >
                  {item.title}
                </span>

                {isDirectActive && level > 1 && (
                  <span className="ml-auto font-mono text-[8px] bg-m3e-primary text-m3e-on-primary px-1.5 py-0.5 rounded-full font-bold shrink-0">
                    READING
                  </span>
                )}
              </button>
            </div>
          </div>
        );
      }}
    />
  );
});
