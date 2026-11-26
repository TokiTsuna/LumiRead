import { useState } from 'react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
import { cn, m3eButton } from '@/components/ui/m3e';
import type { HighlightPatch } from '@/controllers/annotationsController';
import type { Highlight } from '@/types/reader';
import { copyTextToClipboard } from '@/utils/clipboard';
import { showToast } from '@/utils/toastBus';

interface HighlightPopoverProps {
  anchor: HTMLElement;
  highlight: Highlight;
  onUpdate(id: string, patch: HighlightPatch): Promise<boolean>;
  onDelete(highlight: Highlight): void;
  onClose(): void;
}

const COLORS = [
  { id: 'yellow', label: '黄色', className: 'bg-yellow-400' },
  { id: 'green', label: '绿色', className: 'bg-emerald-400' },
  { id: 'blue', label: '蓝色', className: 'bg-blue-400' },
  { id: 'pink', label: '粉色', className: 'bg-pink-400' },
  { id: 'purple', label: '紫色', className: 'bg-purple-400' },
] as const;

export function getClickedHighlight(
  target: EventTarget | null,
  content: HTMLElement | null,
): HTMLElement | null {
  if (!content || !(target instanceof Element) || window.getSelection()?.toString().trim())
    return null;
  const mark = target.closest<HTMLElement>('mark[data-highlight-id]');
  return mark && content.contains(mark) ? mark : null;
}

export function HighlightPopover({
  anchor,
  highlight,
  onUpdate,
  onDelete,
  onClose,
}: HighlightPopoverProps) {
  const [note, setNote] = useState(highlight.note ?? '');
  const [saving, setSaving] = useState(false);

  const saveNote = async () => {
    setSaving(true);
    try {
      if (await onUpdate(highlight.id, { note: note.trim() })) showToast('已保存批注');
    } finally {
      setSaving(false);
    }
  };

  return (
    <AnchoredPopover anchor={anchor} label="高亮详情" onClose={onClose}>
      <blockquote className="mb-3 mr-8 max-h-24 overflow-auto whitespace-pre-wrap break-words rounded-m3e-sm border-l-2 border-m3e-primary/70 bg-m3e-container-low/80 px-2.5 py-2 text-xs leading-relaxed text-m3e-on-surface">
        {highlight.text}
      </blockquote>
      <div role="group" aria-label="高亮颜色" className="mb-3 flex items-center gap-2">
        {COLORS.map(color => {
          const isSelected = highlight.color === color.id;
          return (
            <button
              key={color.id}
              type="button"
              title={color.label}
              aria-label={color.label}
              aria-pressed={isSelected}
              onClick={() => void onUpdate(highlight.id, { color: color.id })}
              className={cn(
                'size-6 border border-black/25 transition-[border-radius,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast hover:scale-110 active:scale-95 cursor-pointer',
                color.className,
                isSelected
                  ? 'rounded-[6px] ring-2 ring-m3e-primary ring-offset-2 ring-offset-m3e-container-high'
                  : 'rounded-full active:rounded-[6px]',
              )}
            />
          );
        })}
      </div>
      <form
        onSubmit={event => {
          event.preventDefault();
          void saveNote();
        }}
      >
        <label className="block">
          <span className="mb-1.5 block text-xs font-medium text-m3e-on-surface-variant">批注</span>
          <textarea
            value={note}
            onChange={event => setNote(event.target.value)}
            className="block w-full resize-y rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-low px-3 py-2 text-xs text-m3e-on-surface outline-none focus-visible:border-m3e-primary"
            rows={3}
          />
        </label>
        <div className="mt-3 flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            className={m3eButton({ variant: 'text', size: 'sm', className: 'px-2.5' })}
            onClick={async () => {
              showToast(
                (await copyTextToClipboard(highlight.text)) ? '已复制摘录' : '复制失败，请重试',
              );
            }}
          >
            复制摘录
          </button>
          <button
            type="button"
            className={m3eButton({
              variant: 'text',
              tone: 'danger',
              size: 'sm',
              className: 'px-2.5',
            })}
            onClick={() => onDelete(highlight)}
          >
            删除高亮
          </button>
          <button
            type="submit"
            disabled={saving || note.trim() === (highlight.note ?? '').trim()}
            className={m3eButton({ variant: 'filled', size: 'sm' })}
          >
            保存批注
          </button>
        </div>
      </form>
    </AnchoredPopover>
  );
}
