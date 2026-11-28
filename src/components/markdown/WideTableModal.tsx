import { useId, useMemo, useRef, type ReactNode } from 'react';
import { X } from 'lucide-react';
import { ModalShell } from '@/components/ModalShell';
import { m3eIconButton } from '@/components/ui/m3e';
import { replaceRenderDecorations } from '@/utils/documentStream';
import { MARKDOWN_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';
import { sanitizeSafe } from '@/utils/sanitizeFactory';

interface WideTableModalProps {
  tableHtml: string;
  onClose: () => void;
}

const TABLE_PREVIEW_CONFIG = {
  ...MARKDOWN_DOMPURIFY_CONFIG,
  FORBID_ATTR: [
    ...MARKDOWN_DOMPURIFY_CONFIG.FORBID_ATTR,
    'id',
    'href',
    'xlink:href',
    'tabindex',
    'data-lumi-asset-id',
    'data-tts-active',
    'data-highlight-id',
  ],
};

export function WideTableModal({ tableHtml, onClose }: WideTableModalProps): ReactNode {
  const titleId = useId();
  const closeRef = useRef<HTMLButtonElement>(null);
  const markup = useMemo(
    () => ({
      __html: sanitizeSafe(
        replaceRenderDecorations(tableHtml, () => '', 'markdown'),
        TABLE_PREVIEW_CONFIG,
      ),
    }),
    [tableHtml],
  );

  return (
    <ModalShell
      modalId="wide-table"
      isOpen
      onClose={onClose}
      exitMs={0}
      titleId={titleId}
      initialFocusRef={closeRef}
      overlayClassName="p-4 backdrop-blur-md"
      panelClassName="flex h-[calc(100dvh-2rem)] w-full flex-col overflow-hidden text-m3e-on-surface"
    >
      <div className="flex shrink-0 items-center justify-between gap-3 border-b border-m3e-outline-variant/60 bg-m3e-container-low/90 px-5 py-3.5">
        <h2 id={titleId} className="text-sm font-semibold tracking-tight">
          全屏宽表
        </h2>
        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          title="关闭 (Esc)"
          aria-label="关闭"
          className={m3eIconButton({ variant: 'tonal', size: 'sm' })}
        >
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      <div
        className="reader-content wide-table-scroll min-h-0 flex-1 overflow-auto overscroll-contain bg-m3e-container-low focus-visible:-outline-offset-2 focus-visible:outline focus-visible:outline-m3e-primary"
        role="region"
        aria-label="表格内容"
        tabIndex={0}
        dangerouslySetInnerHTML={markup}
      />
    </ModalShell>
  );
}
