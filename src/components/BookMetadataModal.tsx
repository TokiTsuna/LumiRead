import { useId, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { BookCover } from '@/components/BookCover';
import { ModalShell } from '@/components/ModalShell';
import { m3eButton } from '@/components/ui/m3e';
import { bookMetadataPatchSchema, bookMetadataSchema, isoDateSchema } from '@/schemas/reader';
import type { BookMetadata, BookMetadataPatch } from '@/types/reader';
import { createCoverThumbnail } from '@/utils/coverThumbnail';
import { normalizeLibraryText, READING_STATUS_LABELS } from '@/utils/libraryFilter';
import { parseSeriesNumber } from '@/utils/seriesGrouping';

interface BookMetadataModalProps {
  book: BookMetadata;
  onClose: () => void;
  onSave: (bookId: string, patch: BookMetadataPatch) => Promise<boolean>;
}

const FIELD_CLASS =
  'w-full min-w-0 rounded-m3e-md border border-m3e-outline-variant/75 bg-m3e-container-low px-3 py-2 text-sm text-m3e-on-surface focus:border-m3e-primary focus:outline-none [color-scheme:light_dark]';
const IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp'];

function parseTags(input: string): string[] {
  const tags = new Map<string, string>();
  for (const value of input.split(/[,，、\n]/u)) {
    const tag = value.trim();
    const key = normalizeLibraryText(tag);
    if (key && !tags.has(key)) tags.set(key, tag);
  }
  return [...tags.values()];
}

export function BookMetadataModal({ book, onClose, onSave }: BookMetadataModalProps): ReactNode {
  const titleId = useId();
  const titleRef = useRef<HTMLInputElement>(null);
  const [initial] = useState(book);
  const [targetDate, setTargetDate] = useState(initial.targetFinishDate ?? '');
  const [cover, setCover] = useState<string>();
  const [preparing, setPreparing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function prepareCover(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!IMAGE_TYPES.includes(file.type)) {
      setError('封面请选择 PNG、JPEG 或 WebP 图片');
      return;
    }
    setPreparing(true);
    setError('');
    try {
      const thumbnail = await createCoverThumbnail(file);
      if (thumbnail) setCover(thumbnail);
      else setError('无法读取这张封面图片');
    } catch (error) {
      console.warn('无法生成封面缩略图', error);
      setError('无法读取这张封面图片');
    } finally {
      setPreparing(false);
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving || preparing) return;
    const form = new window.FormData(event.currentTarget);
    const title = String(form.get('title') ?? '').trim();
    const author = String(form.get('author') ?? '').trim() || undefined;
    const tags = parseTags(String(form.get('tags') ?? ''));
    const status = bookMetadataSchema.shape.readingStatus.safeParse(
      form.get('readingStatus') || undefined,
    );
    const pinned = form.has('pinned');
    const series = String(form.get('series') ?? '').trim() || undefined;
    const rawSeriesIndex = String(form.get('seriesIndex') ?? '').trim();
    let seriesIndex: number | undefined;
    if (rawSeriesIndex !== '') {
      const parsed = parseSeriesNumber(rawSeriesIndex);
      if (parsed === undefined) {
        setError('卷号必须为非负数字（支持小数如 2.5）');
        return;
      }
      seriesIndex = parsed;
    }
    const rawTargetDate = String(form.get('targetFinishDate') ?? '').trim();
    let targetFinishDate: string | undefined;
    if (rawTargetDate !== '') {
      const parsedDate = isoDateSchema.safeParse(rawTargetDate);
      if (!parsedDate.success) {
        setError('目标完成日期格式无效');
        return;
      }
      targetFinishDate = parsedDate.data;
    }
    if (!title) {
      setError('请输入书名');
      titleRef.current?.focus();
      return;
    }
    if (!bookMetadataSchema.shape.tags.safeParse(tags).success) {
      setError('最多输入 20 个标签，每个标签最多 40 个字符');
      return;
    }
    const patch = bookMetadataPatchSchema.parse({
      ...(title !== initial.title ? { title } : {}),
      ...(author !== (initial.author || undefined) ? { author } : {}),
      ...(JSON.stringify(tags) !== JSON.stringify(initial.tags ?? []) ? { tags } : {}),
      ...(series !== (initial.series?.trim() || undefined) ? { series } : {}),
      ...(seriesIndex !== initial.seriesIndex ? { seriesIndex } : {}),
      ...(targetFinishDate !== (initial.targetFinishDate || undefined) ? { targetFinishDate } : {}),
      ...(status.success && status.data !== initial.readingStatus
        ? { readingStatus: status.data }
        : {}),
      ...(pinned !== Boolean(initial.pinned) ? { pinned } : {}),
      ...(cover && cover !== initial.coverUrl ? { coverUrl: cover } : {}),
    });
    setSaving(true);
    setError('');
    try {
      if (!Object.keys(patch).length || (await onSave(initial.id, patch))) onClose();
      else setError('无法保存这本书的资料');
    } catch (error) {
      console.warn('无法保存书籍资料', error);
      setError('保存书籍资料失败，请重试');
    } finally {
      setSaving(false);
    }
  }

  const close = () => {
    if (!saving) onClose();
  };
  return (
    <ModalShell
      modalId={titleId}
      isOpen
      exitMs={0}
      onClose={close}
      titleId={titleId}
      initialFocusRef={titleRef}
      panelClassName="max-h-[90vh] w-full max-w-lg overflow-y-auto p-5 text-m3e-on-surface sm:p-6"
    >
      <h2 id={titleId} className="mb-5 text-lg font-extrabold tracking-tight">
        编辑书籍资料
      </h2>
      <form onSubmit={event => void submit(event)} className="space-y-4">
        <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-4 sm:grid-cols-[7rem_minmax(0,1fr)]">
          <div>
            <BookCover book={{ ...book, coverUrl: cover ?? book.coverUrl }} />
          </div>
          <div className="space-y-3">
            <label className="block space-y-1 text-xs font-semibold">
              <span>书名</span>
              <input
                ref={titleRef}
                name="title"
                defaultValue={initial.title}
                required
                className={FIELD_CLASS}
              />
            </label>
            <label className="block space-y-1 text-xs font-semibold">
              <span>作者</span>
              <input name="author" defaultValue={initial.author} className={FIELD_CLASS} />
            </label>
            <label className="block space-y-1 text-xs font-semibold">
              <span>自定义封面</span>
              <input
                type="file"
                accept={IMAGE_TYPES.join(',')}
                disabled={preparing || saving}
                onChange={event => void prepareCover(event)}
                className="block w-full text-xs text-m3e-on-surface-variant file:mr-2.5 file:cursor-pointer file:rounded-full file:border file:border-m3e-outline-variant file:bg-m3e-container-default file:px-3 file:py-1 file:text-xs file:font-medium file:text-m3e-on-surface hover:file:bg-m3e-state-hover"
              />
            </label>
          </div>
        </div>
        <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
          <label className="block space-y-1 text-xs font-semibold">
            <span>阅读状态</span>
            <select
              name="readingStatus"
              defaultValue={initial.readingStatus ?? ''}
              className={FIELD_CLASS}
            >
              <option value="">按阅读进度自动判断</option>
              {Object.entries(READING_STATUS_LABELS).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-1.5 py-2 text-xs font-semibold">
            <input
              name="pinned"
              type="checkbox"
              defaultChecked={initial.pinned}
              className="accent-m3e-primary"
            />
            置顶
          </label>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-xs font-semibold">
            <span>丛书</span>
            <input
              name="series"
              defaultValue={initial.series ?? ''}
              placeholder="如：三体"
              className={FIELD_CLASS}
            />
          </label>
          <label className="block space-y-1 text-xs font-semibold">
            <span>卷号</span>
            <input
              name="seriesIndex"
              type="number"
              min="0"
              step="any"
              defaultValue={initial.seriesIndex !== undefined ? String(initial.seriesIndex) : ''}
              placeholder="如：1 或 2.5"
              className={FIELD_CLASS}
            />
          </label>
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <label htmlFor={`${titleId}-target-date`} className="text-xs font-semibold">
              目标完成日期
            </label>
            {targetDate ? (
              <button
                type="button"
                onClick={() => setTargetDate('')}
                className="text-[11px] font-medium text-m3e-primary hover:underline cursor-pointer"
              >
                清除日期
              </button>
            ) : null}
          </div>
          <input
            id={`${titleId}-target-date`}
            name="targetFinishDate"
            type="date"
            value={targetDate}
            onChange={event => setTargetDate(event.target.value)}
            className={FIELD_CLASS}
          />
        </div>
        <label className="block space-y-1 text-xs font-semibold">
          <span>标签</span>
          <textarea
            name="tags"
            rows={2}
            defaultValue={initial.tags?.join(', ')}
            placeholder="用逗号或换行分隔"
            className={FIELD_CLASS}
          />
        </label>
        {preparing ? (
          <p role="status" className="text-xs text-m3e-on-surface-variant">
            正在处理封面…
          </p>
        ) : null}
        {error ? (
          <p
            role="alert"
            className="rounded-m3e-md bg-m3e-error-container px-3 py-2 text-xs font-semibold text-m3e-on-error-container"
          >
            {error}
          </p>
        ) : null}
        <div className="flex justify-end gap-2.5 border-t border-m3e-outline-variant/55 pt-4 text-sm">
          <button
            type="button"
            onClick={close}
            disabled={saving}
            className={m3eButton({ variant: 'outlined', size: 'sm' })}
          >
            取消
          </button>
          <button
            type="submit"
            disabled={preparing || saving}
            className={m3eButton({ variant: 'filled', size: 'sm' })}
          >
            {saving ? '正在保存…' : '保存'}
          </button>
        </div>
      </form>
    </ModalShell>
  );
}
