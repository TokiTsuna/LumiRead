import React from 'react';
import { VirtualSidebarList } from './VirtualSidebarList';
import { Download, Trash2 } from 'lucide-react';
import type { Highlight } from '../../types/reader';
import { formatSidebarDate, highlightColorDotClass } from './tocUtils';

export interface HighlightsTabProps {
  highlights: Highlight[];
  filteredHighlights: Highlight[];
  colorFilter: string;
  onColorFilterChange: (value: string) => void;
  onExport: () => void;
  onSelectHighlight: (highlight: Highlight) => void;
  onRequestDeleteHighlight: (highlight: Highlight) => void;
}

/** B-34：笔记（高亮）Tab；删除先经应用内确认（C-20）。 */
export const HighlightsTab: React.FC<HighlightsTabProps> = ({
  highlights,
  filteredHighlights,
  colorFilter,
  onColorFilterChange,
  onExport,
  onSelectHighlight,
  onRequestDeleteHighlight,
}) => (
  <div className="flex min-h-0 flex-1 flex-col gap-3">
    <div className="flex items-center justify-between gap-2 pb-2 border-b border-current/15">
      <select
        value={colorFilter}
        onChange={e => onColorFilterChange(e.target.value)}
        aria-label="按高亮颜色筛选笔记"
        className="bg-inherit border border-current/20 px-2 py-1 text-xs outline-none cursor-pointer [color-scheme:light_dark]"
      >
        <option value="all">全部颜色</option>
        <option value="yellow">荧光黄</option>
        <option value="green">清新绿</option>
        <option value="blue">湖水蓝</option>
        <option value="pink">淡粉红</option>
        <option value="purple">罗兰紫</option>
      </select>

      {highlights.length > 0 && (
        <button
          type="button"
          onClick={onExport}
          title="导出笔记为 Markdown"
          className="flex items-center gap-1 px-2 py-1 border border-current/20 hover:bg-current/10 text-xs cursor-pointer font-mono"
        >
          <Download className="w-3 h-3" />
          <span>导出</span>
        </button>
      )}
    </div>

    {filteredHighlights.length > 0 ? (
      <VirtualSidebarList
        items={filteredHighlights}
        label="高亮笔记"
        rowHeight={110}
        variableHeight
        renderRow={highlight => (
          <div className="p-2.5 border border-current/15 hover:border-current/40 hover:bg-current/5 transition-all group text-xs relative">
            <div className="flex items-start justify-between gap-2">
              <button
                type="button"
                onClick={() => onSelectHighlight(highlight)}
                className="min-w-0 flex-1 text-left cursor-pointer"
              >
                <span className="flex items-center gap-1.5 mb-1.5 font-mono text-[10px]">
                  <span
                    className={`w-2 h-2 rounded-full ${highlightColorDotClass(highlight.color)}`}
                  />
                  <span className="opacity-50">{formatSidebarDate(highlight.createdAt)}</span>
                </span>
                <span className="block line-clamp-3 leading-relaxed opacity-90 pl-1 border-l-2 border-current/30">
                  {highlight.text}
                </span>
                {highlight.note && (
                  <span className="block mt-2 pt-1.5 border-t border-current/10 font-mono text-[11px] opacity-75">
                    ✍️ {highlight.note}
                  </span>
                )}
              </button>
              <button
                type="button"
                onClick={() => onRequestDeleteHighlight(highlight)}
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 [@media(hover:none)]:opacity-100 hover:text-red-500 transition-opacity"
                title="删除高亮"
                aria-label="删除高亮"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}
      />
    ) : (
      <div className="py-12 text-center text-xs opacity-40">
        {highlights.length === 0 ? '划词文本即可快速添加荧光高亮与笔记' : '无该颜色高亮'}
      </div>
    )}
  </div>
);
