import React from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { TocItem } from '../../types/reader';
import { TocTree } from './TocTree';
import type { TocActiveState } from './tocUtils';

export interface TocTabProps {
  toc: TocItem[];
  filteredToc: TocItem[];
  activeFlags: Map<string, TocActiveState>;
  spoilerFreeToc: boolean;
  unreadTocIds: ReadonlySet<string>;
  onToggleSpoilerFreeToc: () => void;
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
  spoilerFreeToc,
  unreadTocIds,
  onToggleSpoilerFreeToc,
  collapsedItems,
  filterQuery,
  onFilterChange,
  onToggleCollapse,
  onSelect,
}) => {
  const isFiltering = filterQuery.trim().length > 0;

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <input
            type="text"
            placeholder="筛选章节..."
            aria-label="筛选目录章节"
            value={filterQuery}
            onChange={e => onFilterChange(e.target.value)}
            className="w-full pl-2.5 pr-7 py-1.5 bg-inherit border border-current/20 text-xs outline-none focus:border-current/80 placeholder:text-current/40"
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
        <button
          type="button"
          aria-label="防剧透模式"
          aria-pressed={spoilerFreeToc}
          title="防剧透模式：模糊当前阅读进度之后的未读章节标题"
          onClick={onToggleSpoilerFreeToc}
          className={`shrink-0 p-1.5 border transition-colors cursor-pointer focus-visible:outline focus-visible:outline-1 focus-visible:outline-current ${
            spoilerFreeToc
              ? 'border-current bg-current/10'
              : 'border-current/20 hover:border-current hover:bg-current/5'
          }`}
        >
          {spoilerFreeToc ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>

      {filteredToc.length > 0 ? (
        <TocTree
          items={filteredToc}
          activeFlags={activeFlags}
          spoilerFreeToc={spoilerFreeToc}
          unreadTocIds={unreadTocIds}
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
