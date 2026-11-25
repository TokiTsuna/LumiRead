import { useId, useState } from 'react';
import { Copy, Download, X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { exportHighlights, type HighlightExportScope } from '@/controllers/annotationsController';
import { useReaderSelector } from '@/hooks/useReader';
import { shallowEqual } from '@/state/createStore';
import type { Highlight } from '@/types/reader';
import { exportFormatters, type HighlightExportFormat } from '@/utils/exportFormatters';
import { showToast } from '@/utils/toastBus';

interface ExportHighlightsModalProps {
  highlights: readonly Highlight[];
  filtered: readonly Highlight[];
  initialScope: HighlightExportScope;
  onClose: () => void;
}

const selectClass =
  'w-full border border-current/25 bg-inherit px-2 py-2 [color-scheme:light_dark]';
const buttonClass =
  'flex items-center gap-2 border border-current/25 px-3 py-2 enabled:cursor-pointer disabled:opacity-50';

function isExportFormat(value: string): value is HighlightExportFormat {
  return Object.hasOwn(exportFormatters, value);
}

export function ExportHighlightsModal({
  highlights,
  filtered,
  initialScope,
  onClose,
}: ExportHighlightsModalProps): React.ReactNode {
  const titleId = useId();
  const { currentBook, chapters } = useReaderSelector(
    state => ({ currentBook: state.currentBook, chapters: state.epubParseResult?.chapters }),
    shallowEqual,
  );
  const [format, setFormat] = useState<HighlightExportFormat>('markdown');
  const [scope, setScope] = useState(initialScope);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const empty = scope === 'book' ? !highlights.length : scope === 'filtered' && !filtered.length;

  async function runExport(action: 'download' | 'copy'): Promise<void> {
    setBusy(true);
    setError('');
    try {
      const success = await exportHighlights({
        scope,
        format,
        action,
        filtered,
        current: currentBook ? { book: currentBook, highlights, chapters } : undefined,
      });
      if (success) {
        showToast(action === 'copy' ? '已复制笔记到剪贴板' : '已导出笔记');
        onClose();
      } else {
        setError('此范围内没有可导出的高亮');
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : '笔记导出失败');
    } finally {
      setBusy(false);
    }
  }

  function close(): void {
    if (!busy) onClose();
  }

  return (
    <ModalShell
      isOpen
      modalId="export-highlights"
      onClose={close}
      titleId={titleId}
      panelClassName="w-full max-w-sm space-y-4 border-2 border-current p-5 text-sm shadow-xl"
    >
      <div className="flex items-center justify-between">
        <h2 id={titleId} className="font-bold">
          导出高亮与批注
        </h2>
        <button
          type="button"
          aria-label="关闭导出"
          disabled={busy}
          onClick={close}
          className={buttonClass}
        >
          <X className="size-4" />
        </button>
      </div>
      <label className="block space-y-1">
        <span>导出格式</span>
        <select
          className={selectClass}
          value={format}
          disabled={busy}
          onChange={event => {
            const value = event.target.value;
            if (isExportFormat(value)) setFormat(value);
          }}
        >
          {Object.entries(exportFormatters).map(([id, formatter]) => (
            <option key={id} value={id}>
              {formatter.label}
            </option>
          ))}
        </select>
      </label>
      <label className="block space-y-1">
        <span>导出范围</span>
        <select
          className={selectClass}
          value={scope}
          disabled={busy}
          onChange={event => {
            const value = event.target.value;
            if (value === 'filtered' || value === 'book' || value === 'library') {
              setScope(value);
              setError('');
            }
          }}
        >
          <option value="filtered" disabled={!currentBook}>
            当前筛选（{filtered.length}）
          </option>
          <option value="book" disabled={!currentBook}>
            当前书（{highlights.length}）
          </option>
          <option value="library">全库所有书</option>
        </select>
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          disabled={busy || empty}
          onClick={() => runExport('copy')}
          className={`${buttonClass} hover:bg-current/10`}
        >
          <Copy className="size-4" /> 复制到剪贴板
        </button>
        <button
          type="button"
          disabled={busy || empty}
          onClick={() => runExport('download')}
          className={`${buttonClass} bg-swiss-red text-white hover:bg-swiss-red/90`}
        >
          <Download className="size-4" /> 下载
        </button>
      </div>
    </ModalShell>
  );
}
