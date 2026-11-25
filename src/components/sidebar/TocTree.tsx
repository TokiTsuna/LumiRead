import React, { memo, useMemo } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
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
              className={`group flex items-center justify-between gap-2 py-1.5 px-2 rounded-sm transition-all duration-150 ${
                level === 1
                  ? isDirectActive
                    ? 'border-l-[3px] border-accent bg-current/10 font-bold text-current shadow-sm text-xs'
                    : hasActiveDescendant
                      ? 'border-l-2 border-accent/50 bg-current/4 font-semibold text-current text-xs'
                      : 'text-current font-semibold hover:bg-current/5 text-xs'
                  : level === 2
                    ? isDirectActive
                      ? 'border-l-2 border-accent bg-current/10 font-bold text-accent text-[11.5px]'
                      : hasActiveDescendant
                        ? 'border-l-2 border-accent/40 bg-current/4 font-semibold text-current text-[11.5px]'
                        : 'text-current/90 hover:bg-current/5 hover:text-current font-medium text-[11.5px]'
                    : isDirectActive
                      ? 'border-l-2 border-accent bg-current/10 font-bold text-accent text-[11px]'
                      : hasActiveDescendant
                        ? 'border-l-2 border-accent/30 bg-current/3 font-medium text-current text-[11px]'
                        : 'text-current/85 hover:bg-current/5 hover:text-current font-normal text-[11px]'
              }`}
            >
              {hasChildren ? (
                <button
                  type="button"
                  onClick={() => onToggleCollapse(item.id)}
                  className="p-0.5 hover:bg-current/20 rounded transition-colors shrink-0 cursor-pointer"
                  title={isCollapsed ? '展开子节' : '折叠子节'}
                  aria-label={isCollapsed ? '展开子节' : '折叠子节'}
                  aria-expanded={!isCollapsed}
                >
                  {isCollapsed ? (
                    <ChevronRight className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
                  ) : (
                    <ChevronDown className="w-3.5 h-3.5 opacity-70 group-hover:opacity-100" />
                  )}
                </button>
              ) : level > 1 ? (
                <span className="font-mono text-[9px] opacity-35 shrink-0 select-none">└</span>
              ) : null}

              <button
                type="button"
                onClick={() => onSelect(item)}
                aria-current={isDirectActive ? 'location' : undefined}
                className="group/toc-title flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
              >
                {!filtering && (
                  <span
                    className={`font-mono shrink-0 select-none ${
                      level === 1
                        ? isDirectActive
                          ? 'text-accent font-bold text-[10px]'
                          : 'opacity-80 group-hover:opacity-100 text-[10px]'
                        : 'text-[9.5px] opacity-85 group-hover:opacity-100'
                    }`}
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
                  <span className="ml-auto font-mono text-[8px] bg-accent text-on-accent px-1 py-0.5 rounded-sm font-bold shrink-0">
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
