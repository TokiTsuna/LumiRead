import { useMemo, type ReactElement, type ReactNode } from 'react';
import { ChevronsDownUp, ChevronsUpDown, Crosshair, Eye, EyeOff, ListTree } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import type { TocItem } from '@/types/reader';
import { TocTree } from './TocTree';
import { collectCollapseAllTargets, type TocActiveState } from './tocUtils';
import { SidebarTabPane } from './primitives/SidebarTabPane';
import { SidebarSearchField } from './primitives/SidebarSearchField';
import { SidebarMetaStrip } from './primitives/SidebarMetaStrip';
import { SidebarEmptyState } from './primitives/SidebarEmptyState';
import { SidebarRowAction } from './primitives/SidebarRowActions';

export interface TocTabProps {
  toc: TocItem[];
  filteredToc: TocItem[];
  activeFlags: Map<string, TocActiveState>;
  activeTocId: string | null;
  onLocateActive: () => void;
  scrollToKeyRequest?: { key: string; nonce: number };
  spoilerFreeToc: boolean;
  isUnread(id: string): boolean;
  isFiltering: boolean;
  onToggleSpoilerFreeToc: () => void;
  collapsedItems: Record<string, boolean>;
  filterQuery: string;
  onFilterChange: (value: string) => void;
  onToggleCollapse: (id: string) => void;
  onSetCollapsedItems: (next: Record<string, boolean>) => void;
  onSelect: (item: TocItem) => void;
  subView: 'toc' | 'assets';
  onSubViewChange: (view: 'toc' | 'assets') => void;
  assetsCount: number;
  assetsContent: ReactNode;
}

const SUBVIEWS = [
  { id: 'toc', label: '目录大纲' },
  { id: 'assets', label: '结构索引' },
] as const;

export function TocTab({
  toc,
  filteredToc,
  activeFlags,
  activeTocId,
  onLocateActive,
  scrollToKeyRequest,
  spoilerFreeToc,
  isUnread,
  isFiltering,
  onToggleSpoilerFreeToc,
  collapsedItems,
  filterQuery,
  onFilterChange,
  onToggleCollapse,
  onSetCollapsedItems,
  onSelect,
  subView,
  onSubViewChange,
  assetsCount,
  assetsContent,
}: TocTabProps): ReactElement {
  const showToc = subView === 'toc';
  const collapseTargets = useMemo(() => collectCollapseAllTargets(toc), [toc]);
  const preservedRoot = toc.length === 1 && collapseTargets[0] !== toc[0].id ? toc[0].id : null;
  const allCollapsed =
    (!preservedRoot || !collapsedItems[preservedRoot]) &&
    collapseTargets.every(id => collapsedItems[id]);
  const BulkIcon = allCollapsed ? ChevronsUpDown : ChevronsDownUp;
  const SpoilerIcon = spoilerFreeToc ? EyeOff : Eye;

  return (
    <SidebarTabPane
      headerBar={
        <div className="flex h-7 shrink-0 items-center justify-between border-b border-m3e-outline-variant/40 px-2.5">
          <div
            role="group"
            aria-label="大纲视图切换"
            className="flex h-full items-stretch gap-2 text-[11px]"
          >
            {SUBVIEWS.map(({ id, label }) => {
              const selected = subView === id;
              return (
                <button
                  key={id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => onSubViewChange(id)}
                  className={cn(
                    'relative flex cursor-pointer items-center gap-1 px-0.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary',
                    selected
                      ? 'font-semibold text-m3e-on-surface after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:bg-m3e-primary'
                      : 'text-m3e-on-surface-variant hover:text-m3e-on-surface',
                  )}
                >
                  {label}
                  {id === 'assets' ? (
                    <span
                      className={cn(
                        'rounded-full px-1 font-mono text-[9px] tabular-nums',
                        selected
                          ? 'bg-m3e-secondary-container text-m3e-on-secondary-container'
                          : 'bg-m3e-container-high text-m3e-on-surface-variant',
                      )}
                    >
                      {assetsCount}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </div>
          {showToc ? (
            <div className="flex items-center">
              <SidebarRowAction
                aria-label="定位当前章节"
                title="定位当前章节"
                disabled={!activeTocId}
                onClick={onLocateActive}
              >
                <Crosshair aria-hidden="true" className="size-3.5" />
              </SidebarRowAction>
              {collapseTargets.length ? (
                <SidebarRowAction
                  aria-label={allCollapsed ? '全部展开' : '全部折叠'}
                  title={allCollapsed ? '全部展开' : '全部折叠'}
                  onClick={() => {
                    if (allCollapsed) {
                      onSetCollapsedItems({});
                      return;
                    }
                    const next = { ...collapsedItems };
                    if (preservedRoot) delete next[preservedRoot];
                    for (const id of collapseTargets) next[id] = true;
                    onSetCollapsedItems(next);
                  }}
                >
                  <BulkIcon aria-hidden="true" className="size-3.5" />
                </SidebarRowAction>
              ) : null}
            </div>
          ) : null}
        </div>
      }
      toolbarClassName="pb-0 pt-0"
      toolbar={
        showToc ? (
          <div className="flex h-7 items-center gap-1.5">
            <SidebarSearchField
              label="筛选目录章节"
              placeholder="筛选章节..."
              value={filterQuery}
              onChange={onFilterChange}
            />
            <button
              type="button"
              aria-label="防剧透模式"
              aria-pressed={spoilerFreeToc}
              onClick={onToggleSpoilerFreeToc}
              className={cn(
                'inline-flex h-7 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-[11px] transition-colors duration-m3e-effects focus-visible:outline-2 focus-visible:-outline-offset-2',
                spoilerFreeToc
                  ? 'bg-m3e-primary-container font-semibold text-m3e-on-primary-container focus-visible:outline-m3e-on-primary-container'
                  : 'bg-m3e-container-high/80 font-medium text-m3e-on-surface-variant hover:bg-m3e-state-hover hover:text-m3e-on-surface focus-visible:outline-m3e-primary',
              )}
            >
              <SpoilerIcon aria-hidden="true" className="size-[13px]" />
              防剧透
            </button>
          </div>
        ) : null
      }
      metaStrip={
        showToc && spoilerFreeToc ? (
          <SidebarMetaStrip
            className="border-0"
            action={
              <button
                type="button"
                className="shrink-0 cursor-pointer text-m3e-primary underline underline-offset-2"
                onClick={onToggleSpoilerFreeToc}
              >
                关闭
              </button>
            }
          >
            防剧透已开启 · 悬停预览未读章节
          </SidebarMetaStrip>
        ) : null
      }
    >
      {!showToc ? (
        assetsContent
      ) : filteredToc.length ? (
        <TocTree
          items={filteredToc}
          activeFlags={activeFlags}
          spoilerFreeToc={spoilerFreeToc}
          isUnread={isUnread}
          collapsedItems={collapsedItems}
          filtering={isFiltering}
          scrollToKeyRequest={scrollToKeyRequest}
          onToggleCollapse={onToggleCollapse}
          onSelect={onSelect}
        />
      ) : (
        <SidebarEmptyState
          icon={ListTree}
          title={toc.length === 0 ? '暂无目录' : '未找到匹配章节'}
        />
      )}
    </SidebarTabPane>
  );
}
