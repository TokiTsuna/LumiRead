import type { MarkdownParseResult } from '@/services/markdownParser';
import { countWords, estimateReadingMinutes } from '@/utils/readingTime';
import { buildMatchCorpus } from '@/utils/documentStream';
import { SEARCH_BLOCK_SEPARATOR } from '@/utils/protectTokens';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import {
  MARKDOWN_DOMPURIFY_CONFIG,
  MARKDOWN_NO_MATH_DOMPURIFY_CONFIG,
  TXT_DOMPURIFY_CONFIG,
} from '@/utils/sanitizeConfig';
import type {
  DocumentWorkerRequest,
  DocumentWorkerResponse,
  RawDocument,
} from './documentWorkerProtocol';

function requestRawDocument(
  request: DocumentWorkerRequest,
  signal?: AbortSignal,
): Promise<RawDocument> {
  signal?.throwIfAborted();
  if (typeof Worker === 'undefined') {
    return import('./renderDocument').then(({ renderDocument }) => renderDocument(request, signal));
  }
  let worker: Worker;
  try {
    worker = new Worker(new URL('./document.worker.ts', import.meta.url), { type: 'module' });
  } catch (error) {
    console.warn('无法启动文档 Worker，使用本地解析', error);
    return import('./renderDocument').then(({ renderDocument }) => renderDocument(request, signal));
  }
  return new Promise((resolve, reject) => {
    const close = () => {
      worker.terminate();
      signal?.removeEventListener('abort', abort);
    };
    const abort = () => {
      close();
      reject(signal?.reason);
    };
    signal?.addEventListener('abort', abort, { once: true });
    worker.onmessage = ({ data }: MessageEvent<DocumentWorkerResponse>) => {
      close();
      if ('result' in data) resolve(data.result);
      else reject(Object.assign(new Error(data.error.message), { name: data.error.name }));
    };
    worker.onerror = event => {
      close();
      reject(event.error ?? new Error(event.message || '文档 Worker 加载失败'));
    };
    worker.onmessageerror = () => {
      close();
      reject(new Error('无法读取文档 Worker 的结果'));
    };
    try {
      worker.postMessage(request, typeof request.source === 'string' ? [] : [request.source]);
    } catch (error) {
      close();
      reject(error);
    }
  });
}

const SANITIZE_SLICE_MS = 12;

async function sanitizeDocument(
  raw: RawDocument,
  format: DocumentWorkerRequest['format'],
  signal?: AbortSignal,
): Promise<string> {
  const config =
    format === 'txt'
      ? TXT_DOMPURIFY_CONFIG
      : format === 'html'
        ? (await import('./html-archive-sanitize')).HTML_ARCHIVE_DOMPURIFY_CONFIG
        : raw.hasMath
          ? MARKDOWN_DOMPURIFY_CONFIG
          : MARKDOWN_NO_MATH_DOMPURIFY_CONFIG;
  const result: string[] = [];
  const sections = new Set(raw.sectionStarts);
  const paragraphJoins = new Set(raw.paragraphJoins);
  let sliceStart = performance.now();
  for (let index = 0; index < raw.rawHtmlChunks.length; index++) {
    signal?.throwIfAborted();
    if (sections.has(index)) {
      if (index > 0) result.push('</section>');
      result.push('<section class="reader-section">');
    }
    let clean = sanitizeSafe(raw.rawHtmlChunks[index], config);
    if (paragraphJoins.has(index)) clean = clean.replace(/^<p>/, '');
    if (paragraphJoins.has(index + 1)) clean = clean.replace(/<\/p>$/, '');
    result.push(clean);
    if (
      index + 1 < raw.rawHtmlChunks.length &&
      performance.now() - sliceStart >= SANITIZE_SLICE_MS
    ) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      sliceStart = performance.now();
    }
  }
  if (result.length > 0) result.push('</section>');
  return result.join('');
}

const PLAIN_TEXT_SPACES = new RegExp(`[\\s${SEARCH_BLOCK_SEPARATOR}]+`, 'g');

export function finishDocument(
  html: string,
  { toc, frontmatter }: Pick<RawDocument, 'toc' | 'frontmatter'>,
): MarkdownParseResult {
  const searchHeadings: NonNullable<MarkdownParseResult['searchHeadings']> = [];
  const searchBlockBreaks: number[] = [];
  const searchText = buildMatchCorpus(html, 'markdown', {
    headings: searchHeadings,
    blockBreaks: searchBlockBreaks,
  });
  const plainText = searchText.replace(PLAIN_TEXT_SPACES, ' ').trim();
  const wordCount = countWords(plainText);
  return {
    html,
    toc,
    frontmatter,
    searchText,
    searchHeadings,
    searchBlockBreaks,
    plainText,
    wordCount,
    readingTimeMinutes: Math.max(1, estimateReadingMinutes(wordCount)),
  };
}

export async function parseDocument(
  request: DocumentWorkerRequest,
  signal?: AbortSignal,
): Promise<MarkdownParseResult> {
  const raw = await requestRawDocument(request, signal);
  signal?.throwIfAborted();
  if (raw.hasMath) await import('katex/dist/katex.min.css');
  const html = await sanitizeDocument(raw, request.format, signal);
  signal?.throwIfAborted();
  return finishDocument(html, raw);
}
