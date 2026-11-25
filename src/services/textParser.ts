import type { MarkdownParseResult } from '@/services/markdownParser';
import { TXT_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { finishDocument, parseDocument } from './engine/documentWorkerClient';
import type { PlainTextParseOptions } from './engine/documentWorkerProtocol';
import { renderPlainText } from './engine/renderPlainText';

export function parsePlainText(
  source: string,
  options?: PlainTextParseOptions,
): MarkdownParseResult {
  const { html, toc } = renderPlainText(source, options);
  return finishDocument(sanitizeSafe(html, TXT_DOMPURIFY_CONFIG), { toc, frontmatter: null });
}

export function parsePlainTextAsync(
  source: string | ArrayBuffer,
  options?: PlainTextParseOptions,
  signal?: AbortSignal,
): Promise<MarkdownParseResult> {
  return parseDocument({ format: 'txt', source, options }, signal);
}
