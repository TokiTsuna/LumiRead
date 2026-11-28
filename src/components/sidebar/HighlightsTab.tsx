import { useState, type ReactElement } from 'react';
import { Download, Highlighter, PenLine, Pencil, Trash2 } from 'lucide-react';
import { cn, m3eButton, m3eChip } from '@/components/ui/m3e';
import { VirtualSidebarList } from './VirtualSidebarList';
import { HighlightPopover } from '@/components/HighlightPopover';
import type { HighlightPatch } from '@/controllers/annotationsController';
import type { Highlight } from '@/types/reader';
import { formatSidebarDate, highlightColorBorderClass, highlightColorDotClass } from './tocUtils';
import { SidebarTabPane } from './primitives/SidebarTabPane';
import { SidebarMetaStrip } from './primitives/SidebarMetaStrip';
import { SidebarSearchField } from './primitives/SidebarSearchField';
import { SidebarEmptyState } from './primitives/SidebarEmptyState';
import { SidebarListItem } from './primitives/SidebarListItem';
import { SIDEBAR_REVEAL_ACTION, SidebarRowAction } from './primitives/SidebarRowActions';

const COLORS = [
  { id: 'yellow', label: '荧光黄' },
  { id: 'green', label: '清新绿' },
  { id: 'blue', label: '湖水蓝' },
  { id: 'pink', label: '淡粉红' },
  { id: 'purple', label: '罗兰紫' },
] as const;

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

export function HighlightsTab({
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
}: HighlightsTabProps): ReactElement {
  const [editor, setEditor] = useState<{ id: string; anchor: HTMLElement } | null>(null);
  const editingHighlight = highlights.find(highlight => highlight.id === editor?.id);
  return (
    <SidebarTabPane
      toolbar={
        <>
          <SidebarSearchField
            label="检索高亮与批注"
            placeholder="检索高亮与批注"
            value={query}
            onChange={onQueryChange}
          />
          <div className="flex items-center justify-between gap-1">
            <div role="group" aria-label="按高亮颜色筛选笔记" className="flex items-center gap-0.5">
              <button
                type="button"
                aria-pressed={colorFilter === 'all'}
                onClick={() => onColorFilterChange('all')}
                className={m3eChip({
                  selected: colorFilter === 'all',
                  className:
                    'h-6 whitespace-nowrap px-1.5 py-0 text-[11px] focus-visible:-outline-offset-2',
                })}
              >
                全部
              </button>
              {COLORS.map(({ id, label }) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={colorFilter === id}
                  aria-label={label}
                  title={label}
                  className={m3eChip({
                    selected: colorFilter === id,
                    className:
                      'size-6 justify-center rounded-full px-0 py-0 focus-visible:-outline-offset-2',
                  })}
                  onClick={() => onColorFilterChange(id)}
                >
                  <span
                    aria-hidden="true"
                    className={cn('size-2.5 rounded-full', highlightColorDotClass(id))}
                  />
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={onExport}
              title="导出高亮与批注"
              className={m3eButton({
                variant: 'tonal',
                size: 'sm',
                className:
                  'h-6 shrink-0 gap-1 whitespace-nowrap px-2 py-0 text-[11px] motion-reduce:active:scale-100',
              })}
            >
              <Download aria-hidden="true" className="size-3" />
              导出
            </button>
          </div>
        </>
      }
      metaStrip={<SidebarMetaStrip>{filteredHighlights.length} 条笔记</SidebarMetaStrip>}
    >
      {filteredHighlights.length ? (
        <VirtualSidebarList
          items={filteredHighlights}
          label="高亮笔记"
          rowHeight={110}
          variableHeight
          rowGapClassName="pb-1.5"
          renderRow={highlight => (
            <SidebarListItem variant="card" className="group relative flex flex-wrap">
              <button
                type="button"
                onClick={() => onSelectHighlight(highlight)}
                className="w-full min-w-0 cursor-pointer rounded-m3e-md p-2.5 text-left text-xs focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary"
              >
                <span className="mb-1.5 flex items-center gap-1.5 font-mono text-[10px] text-m3e-on-surface-variant">
                  <span
                    aria-hidden="true"
                    className={cn('size-2 rounded-full', highlightColorDotClass(highlight.color))}
                  />
                  {formatSidebarDate(highlight.createdAt)}
                </span>
                <span
                  className={cn(
                    'block line-clamp-3 border-l-2 pl-2 leading-relaxed',
                    highlightColorBorderClass(highlight.color),
                  )}
                >
                  {formatText ? formatText(highlight.text) : highlight.text}
                </span>
                {highlight.note ? (
                  <span className="mt-2 flex items-start gap-1.5 text-[11px] text-m3e-on-surface-variant">
                    <PenLine className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
                    <span className="min-w-0 break-words">{highlight.note}</span>
                  </span>
                ) : null}
              </button>
              <div
                className={cn(
                  'absolute right-1.5 top-0.5 flex items-center gap-0.5 rounded-full bg-m3e-container-high transition-opacity duration-m3e-effects [@media(hover:none)]:static [@media(hover:none)]:ml-auto [@media(hover:none)]:mr-1.5 [@media(hover:none)]:mb-1.5 [@media(hover:none)]:bg-transparent',
                  SIDEBAR_REVEAL_ACTION,
                )}
              >
                <SidebarRowAction
                  onClick={event => setEditor({ id: highlight.id, anchor: event.currentTarget })}
                  title="编辑高亮"
                  aria-label="编辑高亮"
                >
                  <Pencil aria-hidden="true" className="size-3" />
                </SidebarRowAction>
                <SidebarRowAction
                  danger
                  onClick={() => onRequestDeleteHighlight(highlight)}
                  className={SIDEBAR_REVEAL_ACTION}
                  title="删除高亮"
                  aria-label="删除高亮"
                >
                  <Trash2 aria-hidden="true" className="size-3" />
                </SidebarRowAction>
              </div>
            </SidebarListItem>
          )}
        />
      ) : (
        <SidebarEmptyState
          icon={Highlighter}
          title={highlights.length ? '没有匹配的高亮' : '暂无笔记'}
          description={highlights.length ? undefined : '划词即可添加高亮与笔记'}
        />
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
    </SidebarTabPane>
  );
}
