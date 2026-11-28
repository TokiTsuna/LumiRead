import { useState } from 'react';
import { AnchoredPopover } from '@/components/AnchoredPopover';
import { m3eButton } from '@/components/ui/m3e';
import { isoDateSchema } from '@/schemas/reader';
import {
  addDaysToIsoDate,
  formatReadingQuotaLabel,
  type ReadingQuotaResult,
} from '@/utils/readingQuota';

interface ReadingQuotaPopoverProps {
  anchor: HTMLElement;
  targetFinishDate?: string;
  quota: ReadingQuotaResult | null;
  onSave(targetFinishDate: string | undefined): Promise<void> | void;
  onClose(): void;
}

const PRESET_DAYS = [7, 14, 30] as const;

export function ReadingQuotaPopover({
  anchor,
  targetFinishDate,
  quota,
  onSave,
  onClose,
}: ReadingQuotaPopoverProps) {
  const [dateValue, setDateValue] = useState(targetFinishDate ?? addDaysToIsoDate(7));
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function commitDate(nextDate: string | undefined): Promise<void> {
    if (saving) return;
    if (nextDate !== undefined && !isoDateSchema.safeParse(nextDate).success) {
      setError('请选择有效的目标日期');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onSave(nextDate);
      onClose();
      anchor.focus({ preventScroll: true });
    } catch {
      setError('保存阅读目标失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  return (
    <AnchoredPopover anchor={anchor} label="设定目标完成日期" onClose={onClose}>
      <h2 className="mb-2 pr-8 text-sm font-semibold tracking-tight text-m3e-on-surface">
        阅读配额预算
      </h2>
      {quota ? (
        <p className="mb-3 rounded-m3e-md border border-m3e-outline-variant/55 bg-m3e-container-low px-2.5 py-2 text-xs text-m3e-on-surface">
          <span className="block font-medium">{formatReadingQuotaLabel(quota)}</span>
          <span className="mt-0.5 block text-[11px] text-m3e-on-surface-variant">
            {quota.isFinished
              ? '本书已读完'
              : quota.isOverdue
                ? '目标日期已过期，建议今日完成剩余进度'
                : `距截止日还剩 ${quota.daysRemaining} 天`}
          </span>
        </p>
      ) : (
        <p className="mb-3 text-xs text-m3e-on-surface-variant">
          设定目标完成日期后，将按剩余字数与阅读速度实时估算每日阅读配额。
        </p>
      )}
      <form
        onSubmit={event => {
          event.preventDefault();
          void commitDate(dateValue.trim() || undefined);
        }}
        className="space-y-3"
      >
        <label className="block space-y-1 text-xs">
          <span className="font-medium text-m3e-on-surface-variant">目标完成日期</span>
          <input
            type="date"
            data-popover-focus
            value={dateValue}
            onChange={event => {
              setDateValue(event.target.value);
              setError('');
            }}
            className="w-full rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-low px-3 py-1.5 text-sm text-m3e-on-surface outline-none focus-visible:border-m3e-primary [color-scheme:light_dark]"
          />
        </label>
        <div className="flex flex-wrap gap-1.5">
          {PRESET_DAYS.map(days => (
            <button
              key={days}
              type="button"
              onClick={() => {
                setDateValue(addDaysToIsoDate(days));
                setError('');
              }}
              className="rounded-full border border-m3e-outline-variant/70 bg-m3e-container-low px-2.5 py-1 text-[11px] text-m3e-on-surface-variant hover:bg-m3e-state-hover hover:text-m3e-on-surface cursor-pointer"
            >
              +{days} 天
            </button>
          ))}
        </div>
        {error ? (
          <p role="alert" className="text-xs font-medium text-m3e-on-error-container">
            {error}
          </p>
        ) : null}
        <div className="flex items-center justify-end gap-2 pt-1">
          {targetFinishDate ? (
            <button
              type="button"
              disabled={saving}
              onClick={() => void commitDate(undefined)}
              className={m3eButton({ variant: 'outlined', size: 'sm' })}
            >
              清除目标
            </button>
          ) : null}
          <button
            type="submit"
            disabled={saving}
            className={m3eButton({ variant: 'filled', size: 'sm' })}
          >
            保存
          </button>
        </div>
      </form>
    </AnchoredPopover>
  );
}
