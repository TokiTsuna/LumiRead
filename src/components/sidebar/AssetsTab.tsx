import React, { useMemo, useState } from 'react';
import { Code2, Image, Sigma, Table2 } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import { VirtualSidebarList } from '@/components/sidebar/VirtualSidebarList';
import type { DocumentAsset, DocumentAssetFilter, DocumentAssetKind } from '@/utils/documentAssets';

export interface AssetsTabProps {
  assets: readonly DocumentAsset[];
  onSelectAsset: (asset: DocumentAsset) => void;
}

const FILTER_OPTIONS: ReadonlyArray<{ id: DocumentAssetFilter; label: string }> = [
  { id: 'all', label: '全部' },
  { id: 'code', label: '代码' },
  { id: 'figure', label: '图表' },
  { id: 'math', label: '公式' },
  { id: 'table', label: '表格' },
];

const KIND_ICONS: Record<DocumentAssetKind, React.ComponentType<{ className?: string }>> = {
  code: Code2,
  figure: Image,
  math: Sigma,
  table: Table2,
};

export const AssetsTab: React.FC<AssetsTabProps> = ({ assets, onSelectAsset }) => {
  const [filter, setFilter] = useState<DocumentAssetFilter>('all');

  const counts = useMemo(() => {
    const summary: Record<DocumentAssetFilter, number> = {
      all: assets.length,
      code: 0,
      figure: 0,
      math: 0,
      table: 0,
    };
    for (const asset of assets) {
      summary[asset.kind]++;
    }
    return summary;
  }, [assets]);

  const filteredAssets = useMemo(
    () => (filter === 'all' ? assets : assets.filter(asset => asset.kind === filter)),
    [assets, filter],
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div role="group" aria-label="资产类型筛选" className="flex flex-wrap items-center gap-1">
        {FILTER_OPTIONS.map(option => {
          const isActive = filter === option.id;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setFilter(option.id)}
              className={cn(
                'inline-flex items-center gap-1 rounded-full px-2 py-1 text-[10px] font-medium transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary',
                isActive
                  ? 'bg-m3e-primary-container text-m3e-on-primary-container font-semibold shadow-m3e-1'
                  : 'border border-m3e-outline-variant/65 bg-m3e-container-default text-m3e-on-surface-variant hover:text-m3e-on-surface hover:bg-m3e-state-hover',
              )}
            >
              <span>{option.label}</span>
              <span className="font-mono text-[9px] opacity-75 tabular-nums">
                {counts[option.id]}
              </span>
            </button>
          );
        })}
      </div>

      {filteredAssets.length > 0 ? (
        <VirtualSidebarList
          items={filteredAssets}
          rowHeight={52}
          label="结构化资产列表"
          renderRow={asset => {
            const Icon = KIND_ICONS[asset.kind];
            return (
              <button
                type="button"
                onClick={() => onSelectAsset(asset)}
                title={`${asset.title} (${asset.meta})`}
                className="flex h-[48px] w-full items-center gap-2.5 rounded-m3e-md border border-transparent px-2.5 py-1.5 text-left transition-colors hover:border-m3e-outline-variant/60 hover:bg-m3e-state-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary cursor-pointer"
              >
                <span className="flex size-7 shrink-0 items-center justify-center rounded-m3e-sm bg-m3e-container-high text-m3e-primary">
                  <Icon aria-hidden="true" className="size-3.5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-xs font-medium text-m3e-on-surface">
                    {asset.title}
                  </span>
                  <span className="block truncate font-mono text-[10px] text-m3e-on-surface-variant">
                    {asset.meta}
                  </span>
                </span>
              </button>
            );
          }}
        />
      ) : (
        <div className="py-12 text-center text-xs text-m3e-on-surface-variant">
          {assets.length === 0 ? '当前文档暂无结构化资产' : '当前分类暂无内容'}
        </div>
      )}
    </div>
  );
};
