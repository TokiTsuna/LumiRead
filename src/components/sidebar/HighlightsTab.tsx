import React, { useState } from 'react';
import { VirtualSidebarList } from './VirtualSidebarList';
import { Download, Pencil, Trash2 } from 'lucide-react';
import { m3eButton } from '@/components/ui/m3e';
import { HighlightPopover } from '@/components/HighlightPopover';
import type { HighlightPatch } from '@/controllers/annotationsController';
import type { Highlight } from '../../types/reader';
import { formatSidebarDate, highlightColorDotClass } from './tocUtils';

export interface HighlightsTabProps {
  highlights: Highlight[];
  filteredHighlights: Highlight[];
  colorFilter: string;
  onColorFilterChange: (value: string) => void;
  query: string;
  onQueryChange: (value: string) => void;
  formatText?: (text: string) => string;
  onExport: () => void;
  onSelectHighlight: (highlight: Highlight) => void;
  onUpdateHighlight: (id: string, patch: HighlightPatch) => Promise<boolean>;
  onRequestDeleteHighlight: (highlight: Highlight) => void;
}

/** B-34：笔记（高亮）Tab；删除先经应用内确认（C-20）。 */
export const HighlightsTab: React.FC<HighlightsTabProps> = ({
  highlights,
  filteredHighlights,
  colorFilter,
  onColorFilterChange,
  query,
  onQueryChange,
  formatText,
  onExport,
  onSelectHighlight,
  onUpdateHighlight,
  onRequestDeleteHighlight,
}) => {
  const [editor, setEditor] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const editingHighlight = highlights.find(highlight => highlight.id === editor?.id);
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3">
      <input
        type="search"
        aria-label="检索高亮与批注"
        placeholder="检索高亮与批注"
        value={query}
        onChange={event => onQueryChange(event.target.value)}
        className="w-full rounded-full border border-m3e-outline-variant/75 bg-m3e-container-default px-3 py-1.5 text-xs text-m3e-on-surface outline-none transition-colors duration-m3e-effects ease-m3e-effects focus:border-m3e-primary focus:bg-m3e-surface placeholder:text-m3e-on-surface-variant"
      />
      <div className="flex items-center justify-between gap-2 pb-2.5 border-b border-m3e-outline-variant/45">
        <select
          value={colorFilter}
          onChange={e => onColorFilterChange(e.target.value)}
          aria-label="按高亮颜色筛选笔记"
          className="rounded-full border border-m3e-outline-variant/75 bg-m3e-container-default px-3 py-1 text-xs text-m3e-on-surface outline-none cursor-pointer focus-visible:outline-2 focus-visible:outline-m3e-primary [color-scheme:light_dark]"
        >
          <option value="all">全部颜色</option>
          <option value="yellow">荧光黄</option>
          <option value="green">清新绿</option>
          <option value="blue">湖水蓝</option>
          <option value="pink">淡粉红</option>
          <option value="purple">罗兰紫</option>
        </select>

        <button
          type="button"
          onClick={onExport}
          title="导出高亮与批注"
          className={m3eButton({ variant: 'tonal', size: 'sm', className: 'px-3 py-1 text-xs' })}
        >
          <Download aria-hidden="true" className="w-3 h-3" />
          <span>导出</span>
        </button>
      </div>

      {filteredHighlights.length > 0 ? (
        <VirtualSidebarList
          items={filteredHighlights}
          label="高亮笔记"
          rowHeight={110}
          variableHeight
          renderRow={highlight => (
            <div className="p-3 rounded-m3e-md border border-m3e-outline-variant/55 bg-m3e-container-default hover:bg-m3e-container-high hover:border-m3e-outline-variant transition-colors duration-m3e-effects ease-m3e-effects group text-xs relative text-m3e-on-surface">
              <div className="flex items-start justify-between gap-2">
                <button
                  type="button"
                  onClick={() => onSelectHighlight(highlight)}
                  className="min-w-0 flex-1 text-left cursor-pointer"
                >
                  <span className="flex items-center gap-1.5 mb-1.5 font-mono text-[10px]">
                    <span
                      aria-hidden="true"
                      className={`w-2 h-2 rounded-full ${highlightColorDotClass(highlight.color)}`}
                    />
                    <span className="text-m3e-on-surface-variant">
                      {formatSidebarDate(highlight.createdAt)}
                    </span>
                  </span>
                  <span className="block line-clamp-3 leading-relaxed pl-2 border-l-2 border-m3e-primary/60 text-m3e-on-surface">
                    {formatText ? formatText(highlight.text) : highlight.text}
                  </span>
                  {highlight.note && (
                    <span className="block mt-2 pt-1.5 border-t border-m3e-outline-variant/45 font-mono text-[11px] text-m3e-on-surface-variant">
                      ✍️ {highlight.note}
                    </span>
                  )}
                </button>
                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={event => setEditor({ id: highlight.id, anchor: event.currentTarget })}
                    className="inline-flex size-6 items-center justify-center rounded-full text-m3e-on-surface-variant hover:bg-m3e-state-hover hover:text-m3e-on-surface cursor-pointer"
                    title="编辑高亮"
                    aria-label="编辑高亮"
                  >
                    <Pencil aria-hidden="true" className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    onClick={() => onRequestDeleteHighlight(highlight)}
                    className="inline-flex size-6 items-center justify-center rounded-full opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 text-m3e-on-surface-variant hover:bg-m3e-error-container hover:text-m3e-on-error-container transition-[opacity,background-color,color] cursor-pointer"
                    title="删除高亮"
                    aria-label="删除高亮"
                  >
                    <Trash2 aria-hidden="true" className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          )}
        />
      ) : (
        <div className="py-12 text-center text-xs text-m3e-on-surface-variant">
          {highlights.length === 0 ? '划词文本即可快速添加荧光高亮与笔记' : '没有匹配的高亮'}
        </div>
      )}
      {editor && editingHighlight ? (
        <HighlightPopover
          key={editingHighlight.id}
          anchor={editor.anchor}
          highlight={editingHighlight}
          onUpdate={onUpdateHighlight}
          onDelete={highlight => {
            setEditor(null);
            onRequestDeleteHighlight(highlight);
          }}
          onClose={() => setEditor(null)}
        />
      ) : null}
    </div>
  );
};
