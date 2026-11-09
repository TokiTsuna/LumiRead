import React from 'react';
import type { TocItem } from '../../types/reader';
import { TocTree } from './TocTree';
import type { TocActiveState } from './tocUtils';

export interface TocTabProps {
  toc: TocItem[];
  filteredToc: TocItem[];
  activeFlags: Map<string, TocActiveState>;
  collapsedItems: Record<string, boolean>;
  filterQuery: string;
  onFilterChange: (value: string) => void;
  onToggleCollapse: (id: string) => void;
  onSelect: (item: TocItem) => void;
}

/** B-34：目录 Tab 的筛选输入 + 目录树（纯展示，状态由 Sidebar 持有）。 */
export const TocTab: React.FC<TocTabProps> = ({
  toc,
  filteredToc,
  activeFlags,
  collapsedItems,
  filterQuery,
  onFilterChange,
  onToggleCollapse,
  onSelect,
}) => {
  const isFiltering = filterQuery.trim().length > 0;

  return (
    <div className="space-y-3">
      <div className="relative">
        <input
          type="text"
          placeholder="筛选章节..."
          aria-label="筛选目录章节"
          value={filterQuery}
          onChange={e => onFilterChange(e.target.value)}
          className="w-full px-2.5 py-1.5 bg-inherit border border-current/20 text-xs outline-none focus:border-current/80 placeholder:text-current/40"
        />
        {filterQuery && (
          <button
            type="button"
            onClick={() => onFilterChange('')}
            aria-label="清空筛选"
            className="absolute right-2 top-1/2 -translate-y-1/2 text-xs opacity-50 hover:opacity-100 cursor-pointer"
          >
            ✕
          </button>
        )}
      </div>

      {filteredToc.length > 0 ? (
        <TocTree
          items={filteredToc}
          activeFlags={activeFlags}
          collapsedItems={collapsedItems}
          filtering={isFiltering}
          onToggleCollapse={onToggleCollapse}
          onSelect={onSelect}
        />
      ) : (
        <div className="py-12 text-center text-xs opacity-40">
          {toc.length === 0 ? '暂无目录' : '未找到匹配章节'}
        </div>
      )}
    </div>
  );
};
