import { decodeTextBufferAsync } from '@/utils/textEncoding';
import {
  chunkDocumentHtml,
  type DocumentWorkerRequest,
  type RawDocument,
} from './documentWorkerProtocol';

export async function renderDocument(
  request: DocumentWorkerRequest,
  signal?: AbortSignal,
): Promise<RawDocument> {
  signal?.throwIfAborted();
  if (request.format === 'html') {
    const { renderHtmlArchive } = await import('./renderHtmlArchive');
    return renderHtmlArchive(request.source, signal);
  }
  const source =
    typeof request.source === 'string'
      ? request.source
      : (await decodeTextBufferAsync(request.source)).text;
  signal?.throwIfAborted();
  if (request.format === 'markdown') {
    const { renderMarkdown } = await import('./renderMarkdown');
    return renderMarkdown(source, signal, request.options?.textReplaceRules);
  }
  const { renderPlainText } = await import('./renderPlainText');
  signal?.throwIfAborted();
  const { html, toc } = renderPlainText(source, request.options);
  return { ...chunkDocumentHtml(html, 'txt'), toc, frontmatter: null, hasMath: false };
}
