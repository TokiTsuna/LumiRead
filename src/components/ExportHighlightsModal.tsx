import { lazy, Suspense, useId, useState } from 'react';
import { Copy, Download, X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { m3eButton, m3eIconButton } from '@/components/ui/m3e';
import { exportHighlights, type HighlightExportScope } from '@/controllers/annotationsController';
import { useReaderSelector } from '@/hooks/useReader';
import { shallowEqual } from '@/state/createStore';
import type { Highlight } from '@/types/reader';
import { exportFormatters, type HighlightExportFormat } from '@/utils/exportFormatters';
import { showToast } from '@/utils/toastBus';
import { usePluginSlot } from '@/plugins/registry';

const PluginPushPanel = lazy(() =>
  import('@/plugins/plugin-push-panel').then(module => ({ default: module.PluginPushPanel })),
);

interface ExportHighlightsModalProps {
  highlights: readonly Highlight[];
  filtered: readonly Highlight[];
  initialScope: HighlightExportScope;
  onClose: () => void;
}

const selectClass =
  'w-full rounded-m3e-md border border-m3e-outline-variant bg-m3e-container-low px-3.5 py-2.5 text-sm text-m3e-on-surface transition-colors duration-m3e-effects ease-m3e-effects focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary disabled:opacity-50 [color-scheme:light_dark]';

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
  const targets = usePluginSlot('highlightPushTargets');
  const [targetId, setTargetId] = useState<string>();
  const target = targets.find(entry => entry.item.id === targetId);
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
      panelClassName="w-full max-w-md overflow-hidden text-sm text-m3e-on-surface"
    >
      <div className="flex items-center justify-between border-b border-m3e-outline-variant/60 bg-m3e-container-low/80 px-6 py-4">
        <h2 id={titleId} className="text-sm font-semibold tracking-tight text-m3e-on-surface">
          导出高亮与批注
        </h2>
        <button
          type="button"
          aria-label="关闭导出"
          disabled={busy}
          onClick={close}
          className={m3eIconButton({ variant: 'standard', size: 'sm' })}
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      <div className="px-6 py-5 space-y-4">
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-m3e-on-surface-variant">导出格式</span>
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
        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-m3e-on-surface-variant">导出范围</span>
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
        {error ? (
          <p
            role="alert"
            className="rounded-m3e-md bg-m3e-error-container px-3.5 py-2 text-xs font-medium text-m3e-on-error-container"
          >
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2.5 px-6 pb-5 pt-1">
        <button
          type="button"
          disabled={busy || empty}
          onClick={() => runExport('copy')}
          className={m3eButton({ variant: 'tonal', size: 'sm' })}
        >
          <Copy aria-hidden="true" className="size-3.5" /> 复制到剪贴板
        </button>
        <button
          type="button"
          disabled={busy || empty}
          onClick={() => runExport('download')}
          className={m3eButton({ variant: 'filled', size: 'sm' })}
        >
          <Download aria-hidden="true" className="size-3.5" /> 下载
        </button>
      </div>
      {target ? (
        <Suspense fallback={<p role="status">正在加载推送设置…</p>}>
          <PluginPushPanel
            key={`${target.generation}:${scope}`}
            action={target.item}
            selection={{
              scope,
              filtered,
              current: currentBook ? { book: currentBook, highlights, chapters } : undefined,
            }}
            onClose={() => setTargetId(undefined)}
          />
        </Suspense>
      ) : targets.length ? (
        <div className="flex flex-wrap gap-2 px-6 pb-5">
          {targets.map(({ item }) => (
            <button
              key={item.id}
              type="button"
              disabled={busy || empty}
              className={m3eButton({ variant: 'tonal', size: 'sm' })}
              onClick={() => setTargetId(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
      ) : null}
    </ModalShell>
  );
}
