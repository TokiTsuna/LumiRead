import { useMemo, type ReactNode } from 'react';
import { copyTextToClipboard } from '@/utils/clipboard';
import { formatMermaidDiagnostic, renderMermaidErrorHtml } from '@/utils/mermaidTemplates';
import { MARKDOWN_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { showToast } from '@/utils/toastBus';

interface MermaidErrorPanelProps {
  error: string;
  code: string;
  onRetry(): void;
}

export function MermaidErrorPanel({ error, code, onRetry }: MermaidErrorPanelProps): ReactNode {
  const markup = useMemo(
    () => ({
      __html: sanitizeSafe(renderMermaidErrorHtml(error, code), MARKDOWN_DOMPURIFY_CONFIG),
    }),
    [error, code],
  );

  return (
    <div
      className="mermaid-error-panel min-h-0 flex-1 overflow-auto p-6"
      onClick={event => {
        if (!(event.target instanceof Element)) return;
        if (event.target.closest('.lumi-mermaid-retry-btn')) onRetry();
        if (event.target.closest('.lumi-mermaid-copy-error-btn')) {
          void copyTextToClipboard(formatMermaidDiagnostic(code, error)).then(copied => {
            showToast(copied ? '已复制源码与报错' : '复制失败，请重试');
          });
        }
      }}
      dangerouslySetInnerHTML={markup}
    />
  );
}
