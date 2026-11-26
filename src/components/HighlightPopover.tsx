import { useState } from 'react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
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
      <blockquote className="mb-3 mr-7 max-h-24 overflow-auto whitespace-pre-wrap break-words border-l-2 border-current/30 pl-2">
        {highlight.text}
      </blockquote>
      <div role="group" aria-label="高亮颜色" className="mb-3 flex items-center gap-2">
        {COLORS.map(color => (
          <button
            key={color.id}
            type="button"
            title={color.label}
            aria-label={color.label}
            aria-pressed={highlight.color === color.id}
            onClick={() => void onUpdate(highlight.id, { color: color.id })}
            className={`h-5 w-5 border border-black/40 aria-pressed:ring-2 aria-pressed:ring-current aria-pressed:ring-offset-2 ring-offset-surface ${color.className}`}
          />
        ))}
      </div>
      <form
        onSubmit={event => {
          event.preventDefault();
          void saveNote();
        }}
      >
        <label className="block">
          <span className="mb-1 block text-xs">批注</span>
          <textarea
            value={note}
            onChange={event => setNote(event.target.value)}
            className="block w-full resize-y border border-current/30 bg-transparent p-1.5"
            rows={3}
          />
        </label>
        <div className="mt-3 flex items-center justify-between gap-2 text-xs">
          <button
            type="button"
            className="px-1 py-1 hover:underline"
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
            className="px-1 py-1 hover:underline"
            onClick={() => onDelete(highlight)}
          >
            删除高亮
          </button>
          <button
            type="submit"
            disabled={saving || note.trim() === (highlight.note ?? '').trim()}
            className="bg-accent px-2 py-1 text-on-accent disabled:opacity-50"
          >
            保存批注
          </button>
        </div>
      </form>
    </AnchoredPopover>
  );
}
