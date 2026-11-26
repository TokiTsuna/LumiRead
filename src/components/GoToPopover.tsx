import { useId, useState } from 'react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
import { m3eButton } from '@/components/ui/m3e';

export type GoToMode = 'percent' | 'page' | 'chapter';

interface GoToPopoverProps {
  anchor: HTMLElement;
  progress: number;
  pageCount?: number;
  chapterCount: number;
  onJump(mode: GoToMode, value: number): void;
  onClose(): void;
}

export function GoToPopover({
  anchor,
  progress,
  pageCount,
  chapterCount,
  onJump,
  onClose,
}: GoToPopoverProps) {
  const [mode, setMode] = useState<GoToMode>('percent');
  const [value, setValue] = useState(String(progress));
  const id = useId();
  const min = mode === 'percent' ? 0 : 1;
  const max = mode === 'percent' ? 100 : mode === 'page' ? (pageCount ?? 1) : chapterCount;
  const fieldLabel = mode === 'percent' ? '百分比' : mode === 'page' ? '页码' : '章节号';

  return (
    <AnchoredPopover anchor={anchor} label="快速跳转" onClose={onClose}>
      <h2 className="mb-3 pr-8 text-sm font-semibold tracking-tight text-m3e-on-surface">
        快速跳转
      </h2>
      <form
        onSubmit={event => {
          event.preventDefault();
          const target = Number(value);
          if (
            !value ||
            !Number.isFinite(target) ||
            target < min ||
            target > max ||
            (mode !== 'percent' && !Number.isInteger(target))
          )
            return;
          onClose();
          anchor.focus({ preventScroll: true });
          onJump(mode, target);
        }}
      >
        <label className="mb-2.5 flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-m3e-on-surface-variant">跳转方式</span>
          <select
            value={mode}
            onChange={event => {
              const mode = event.target.value;
              if (mode === 'percent' || mode === 'page' || mode === 'chapter') {
                setMode(mode);
                setValue('');
              }
            }}
            className="rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-low px-3 py-1.5 text-sm text-m3e-on-surface [color-scheme:light_dark]"
          >
            <option value="percent">百分比</option>
            {pageCount !== undefined ? <option value="page">页码</option> : null}
            {chapterCount > 0 ? <option value="chapter">章节号</option> : null}
          </select>
        </label>
        <label className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium text-m3e-on-surface-variant">{fieldLabel}</span>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={min}
              max={max}
              step={mode === 'percent' ? 'any' : 1}
              required
              data-popover-focus
              aria-describedby={id}
              value={value}
              onChange={event => setValue(event.target.value)}
              onFocus={event => event.target.select()}
              className="w-24 rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-low px-3 py-1.5 text-sm text-m3e-on-surface outline-none focus-visible:border-m3e-primary"
            />
            <span id={id} className="text-xs text-m3e-on-surface-variant">
              {min}–{max}
              {mode === 'percent' ? '%' : ''}
            </span>
          </div>
        </label>
        {mode === 'page' && chapterCount > 1 ? (
          <p className="mt-2 text-xs text-m3e-on-surface-variant">当前章节的页码</p>
        ) : null}
        <div className="mt-4 flex justify-end">
          <button type="submit" className={m3eButton({ variant: 'filled', size: 'sm' })}>
            跳转
          </button>
        </div>
      </form>
    </AnchoredPopover>
  );
}
