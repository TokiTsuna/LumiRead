import React from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import type { TocItem } from '../../types/reader';
import { TocTree } from './TocTree';
import type { TocActiveState } from './tocUtils';

export interface TocTabProps {
  toc: TocItem[];
  filteredToc: TocItem[];
  activeFlags: Map<string, TocActiveState>;
  spoilerFreeToc: boolean;
  isUnread(id: string): boolean;
  isFiltering: boolean;
  onToggleSpoilerFreeToc: () => void;
  collapsedItems: Record<string, boolean>;
  filterQuery: string;
  onFilterChange: (value: string) => void;
  onToggleCollapse: (id: string) => void;
  onSelect: (item: TocItem) => void;
  subView?: 'toc' | 'assets';
  onSubViewChange?: (view: 'toc' | 'assets') => void;
  assetsContent?: React.ReactNode;
}

/** B-34：目录 Tab 的筛选输入 + 目录树（纯展示，状态由 Sidebar 持有）。 */
export const TocTab: React.FC<TocTabProps> = ({
  toc,
  filteredToc,
  activeFlags,
  spoilerFreeToc,
  isUnread,
  isFiltering,
  onToggleSpoilerFreeToc,
  collapsedItems,
  filterQuery,
  onFilterChange,
  onToggleCollapse,
  onSelect,
  subView = 'toc',
  onSubViewChange,
  assetsContent,
}) => {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      {onSubViewChange ? (
        <div
          role="group"
          aria-label="大纲视图切换"
          className="grid grid-cols-2 gap-1 rounded-full border border-m3e-outline-variant/65 bg-m3e-container-default p-0.5 text-[11px]"
        >
          <button
            type="button"
            aria-pressed={subView !== 'assets'}
            onClick={() => onSubViewChange('toc')}
            className={cn(
              'rounded-full py-1 text-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary',
              subView !== 'assets'
                ? 'bg-m3e-secondary-container text-m3e-on-secondary-container font-semibold shadow-m3e-1'
                : 'text-m3e-on-surface-variant font-medium hover:text-m3e-on-surface hover:bg-m3e-state-hover',
            )}
          >
            目录大纲
          </button>
          <button
            type="button"
            aria-pressed={subView === 'assets'}
            onClick={() => onSubViewChange('assets')}
            className={cn(
              'rounded-full py-1 text-center transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary',
              subView === 'assets'
                ? 'bg-m3e-secondary-container text-m3e-on-secondary-container font-semibold shadow-m3e-1'
                : 'text-m3e-on-surface-variant font-medium hover:text-m3e-on-surface hover:bg-m3e-state-hover',
            )}
          >
            结构索引
          </button>
        </div>
      ) : null}

      {subView === 'assets' && assetsContent ? (
        assetsContent
      ) : (
        <>
          <div className="flex items-center gap-1.5">
            <div className="relative min-w-0 flex-1">
              <input
                type="text"
                placeholder="筛选章节..."
                aria-label="筛选目录章节"
                value={filterQuery}
                onChange={e => onFilterChange(e.target.value)}
                className="w-full rounded-full border border-m3e-outline-variant/75 bg-m3e-container-default pl-3 pr-7 py-1.5 text-xs text-m3e-on-surface outline-none transition-colors duration-m3e-effects ease-m3e-effects focus:border-m3e-primary focus:bg-m3e-surface placeholder:text-m3e-on-surface-variant"
              />
              {filterQuery && (
                <button
                  type="button"
                  onClick={() => onFilterChange('')}
                  aria-label="清空筛选"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex size-5 items-center justify-center rounded-full text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover cursor-pointer"
                >
                  <X aria-hidden="true" className="size-3" />
                </button>
              )}
            </div>
            <button
              type="button"
              aria-label="防剧透模式"
              aria-pressed={spoilerFreeToc}
              title="防剧透模式：模糊当前阅读进度之后的未读章节标题"
              onClick={onToggleSpoilerFreeToc}
              className={cn(
                'size-8 shrink-0 inline-flex items-center justify-center rounded-full active:rounded-m3e-sm border transition-[border-radius,background-color,color,border-color,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-m3e-primary',
                spoilerFreeToc
                  ? 'border-transparent bg-m3e-primary-container text-m3e-on-primary-container shadow-m3e-1'
                  : 'border-m3e-outline-variant/75 bg-m3e-container-default text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover',
              )}
            >
              {spoilerFreeToc ? (
                <EyeOff aria-hidden="true" strokeWidth={2.4} className="w-4 h-4 fill-current/20" />
              ) : (
                <Eye aria-hidden="true" strokeWidth={2} className="w-4 h-4" />
              )}
            </button>
          </div>

          {filteredToc.length > 0 ? (
            <TocTree
              items={filteredToc}
              activeFlags={activeFlags}
              spoilerFreeToc={spoilerFreeToc}
              isUnread={isUnread}
              collapsedItems={collapsedItems}
              filtering={isFiltering}
              onToggleCollapse={onToggleCollapse}
              onSelect={onSelect}
            />
          ) : (
            <div className="py-12 text-center text-xs text-m3e-on-surface-variant">
              {toc.length === 0 ? '暂无目录' : '未找到匹配章节'}
            </div>
          )}
        </>
      )}
    </div>
  );
};
