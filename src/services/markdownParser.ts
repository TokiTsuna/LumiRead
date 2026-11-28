import type { Config } from 'dompurify';
import type { TocItem } from '@/types/reader';
import type { SearchHeading } from '@/utils/documentStream';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { parseDocument } from './engine/documentWorkerClient';
import { bookAssetUrl } from '../../shared/bookAssetPaths';
import { documentRelativeReference } from '@/utils/vaultPaths';

export { MARKDOWN_ALLOWED_URI_REGEXP, MARKDOWN_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';
export async function extractFrontmatter(markdown: string): Promise<{
  content: string;
  frontmatter: Record<string, unknown> | null;
}> {
  const renderer = await import('./engine/renderMarkdown');
  return renderer.extractFrontmatter(markdown);
}

export function sanitizeHtml(html: string, options?: Config): string {
  return sanitizeSafe(html, options);
}

export interface MarkdownParseResult {
  html: string;
  toc: TocItem[];
  wordCount: number;
  readingTimeMinutes: number;
  plainText: string;
  /** Search-oriented plain text with non-whitespace protected-block separators. */
  searchText: string;
  searchHeadings?: SearchHeading[];
  searchBlockBreaks?: number[];
  frontmatter: Record<string, unknown> | null;
  /** Runtime-only capability. Never stored in the bookshelf. */
  sourceSessionId?: string;
  vaultRelativePath?: string;
}

export async function parseMarkdown(
  source: string | ArrayBuffer,
  signal?: AbortSignal,
  sourceSessionId?: string,
  vaultRelativePath?: string,
  textReplaceRules?: import('@/utils/textCleanupRules').TextRules,
): Promise<MarkdownParseResult> {
  const result = await parseDocument(
    { format: 'markdown', source, options: { textReplaceRules } },
    signal,
  );
  if (!sourceSessionId || !result.html.includes('<img')) return result;
  const template = document.createElement('template');
  template.innerHTML = result.html;
  for (const image of template.content.querySelectorAll<HTMLImageElement>('img[src]')) {
    const raw = image.getAttribute('src') ?? '';
    if (/^(?:[a-z][\w+.-]*:|#)/i.test(raw)) continue;
    const ref = documentRelativeReference(raw, vaultRelativePath);
    if (ref) image.setAttribute('src', bookAssetUrl('md', sourceSessionId, ref.segments));
    else image.removeAttribute('src');
  }
  return { ...result, html: template.innerHTML };
}
