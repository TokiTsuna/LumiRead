import React, { memo } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type { TocItem } from '../../types/reader';
import { formatTocNumber, type TocActiveState } from './tocUtils';

export interface TocTreeProps {
  items: TocItem[];
  /** B-34：活跃态 Map 通过 props 传入，树内部不消费任何 Context。 */
  activeFlags: Map<string, TocActiveState>;
  spoilerFreeToc: boolean;
  unreadTocIds: ReadonlySet<string>;
  collapsedItems: Record<string, boolean>;
  filtering: boolean;
  onToggleCollapse: (id: string) => void;
  onSelect: (item: TocItem) => void;
}

interface TocListRowsProps extends TocTreeProps {
  level: number;
  parentPrefix: string;
}

/**
 * 递归目录行（模块级定义，不在 render 体内重建）。折叠按钮与行主体是兄弟
 * 节点，DOM 中永不出现 button 嵌套 button（B-35）。
 */
const TocListRows: React.FC<TocListRowsProps> = ({
  items,
  activeFlags,
  spoilerFreeToc,
  unreadTocIds,
  collapsedItems,
  filtering,
  onToggleCollapse,
  onSelect,
  level,
  parentPrefix,
}) => {
  if (!items || items.length === 0) return null;

  return (
    <ul
      className={`space-y-1 ${
        level > 1
          ? 'ml-3 pl-2.5 border-l-2 border-current opacity-95 transition-colors duration-150'
          : ''
      }`}
    >
      {items.map((item, idx) => {
        const activeState = activeFlags.get(item.id);
        const isDirectActive = activeState?.direct ?? false;
        const hasActiveDescendant = !isDirectActive && (activeState?.descendant ?? false);
        const isCollapsed = !filtering && !!collapsedItems[item.id];
        const hasChildren = item.children && item.children.length > 0;
        const currentPrefix = formatTocNumber(level, idx, parentPrefix);
        const isUnread = spoilerFreeToc && unreadTocIds.has(item.id);

        return (
          <li key={item.id} className="relative">
            <div
              className={`group flex items-center justify-between gap-2 py-1.5 px-2 rounded-sm transition-all duration-150 ${
                level === 1
                  ? isDirectActive
                    ? 'border-l-[3px] border-swiss-red bg-current/10 font-bold text-current shadow-sm text-xs'
                    : hasActiveDescendant
                      ? 'border-l-2 border-swiss-red/50 bg-current/4 font-semibold text-current text-xs'
                      : 'text-current font-semibold hover:bg-current/5 text-xs'
                  : level === 2
                    ? isDirectActive
                      ? 'border-l-2 border-swiss-red bg-current/10 font-bold text-swiss-red dark:text-rose-400 text-[11.5px]'
                      : hasActiveDescendant
                        ? 'border-l-2 border-swiss-red/40 bg-current/4 font-semibold text-current text-[11.5px]'
                        : 'text-current/85 hover:bg-current/5 hover:text-current font-medium text-[11.5px]'
                    : isDirectActive
                      ? 'border-l-2 border-swiss-red bg-current/10 font-bold text-swiss-red text-[11px]'
                      : hasActiveDescendant
                        ? 'border-l-2 border-swiss-red/30 bg-current/3 font-medium text-current text-[11px]'
                        : 'text-current/70 hover:bg-current/5 hover:text-current font-normal text-[11px]'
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
                className="group/toc-title flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
              >
                {!filtering && (
                  <span
                    className={`font-mono shrink-0 select-none ${
                      level === 1
                        ? isDirectActive
                          ? 'text-swiss-red font-bold text-[10px]'
                          : 'opacity-40 group-hover:opacity-80 text-[10px]'
                        : 'text-[9.5px] opacity-40 group-hover:opacity-75'
                    }`}
                  >
                    {currentPrefix}
                  </span>
                )}

                <span
                  className={`truncate tracking-tight ${
                    level === 1 ? 'leading-tight' : 'leading-snug'
                  } ${isUnread ? 'blur-[3.5px] hover:blur-none focus:blur-none group-hover/toc-title:blur-none group-focus-visible/toc-title:blur-none transition-all select-none' : ''}`}
                  title={isUnread ? undefined : item.title}
                >
                  {item.title}
                </span>

                {isDirectActive && level > 1 && (
                  <span className="ml-auto font-mono text-[8px] bg-swiss-red text-white px-1 py-0.5 rounded-sm font-bold shrink-0">
                    READING
                  </span>
                )}
              </button>
            </div>

            {hasChildren && !isCollapsed && (
              <TocListRows
                items={item.children!}
                activeFlags={activeFlags}
                spoilerFreeToc={spoilerFreeToc}
                unreadTocIds={unreadTocIds}
                collapsedItems={collapsedItems}
                filtering={filtering}
                onToggleCollapse={onToggleCollapse}
                onSelect={onSelect}
                level={level + 1}
                parentPrefix={currentPrefix}
              />
            )}
          </li>
        );
      })}
    </ul>
  );
};

/** B-34：目录树根节点 memo 化；activeFlags/collapsed 走 props，避免整栏重渲染。 */
export const TocTree: React.FC<TocTreeProps> = memo(function TocTree(props) {
  return <TocListRows {...props} activeFlags={props.activeFlags} level={1} parentPrefix="" />;
});
