import type { TocItem } from '@/types/reader';

import type { TextRules } from '@/utils/textCleanupRules';

export interface PlainTextParseOptions {
  textReplaceRules?: TextRules;
  heuristicUnwrap?: boolean;
  cjkCornerQuotes?: boolean;
}

export type DocumentWorkerRequest =
  | { format: 'markdown'; source: string | ArrayBuffer; options?: PlainTextParseOptions }
  | { format: 'html'; source: string | ArrayBuffer }
  | { format: 'txt'; source: string | ArrayBuffer; options?: PlainTextParseOptions };

export interface RawDocument {
  rawHtmlChunks: string[];
  sectionStarts: number[];
  paragraphJoins: number[];
  toc: TocItem[];
  frontmatter: Record<string, unknown> | null;
  hasMath: boolean;
}

export type DocumentWorkerResponse =
  { result: RawDocument } | { error: { name: string; message: string } };

const CHUNK_LENGTH = 32 * 1024;
const VOID = new Set(
  'area base br col embed hr img input link meta param source track wbr'.split(' '),
);
const RAW_TEXT = new Set(
  'script style title textarea iframe xmp noembed noframes noscript plaintext'.split(' '),
);

const BOUNDARY = new Set(
  'p div ol ul li blockquote section article header footer nav aside main table pre figure hr address details form'.split(
    ' ',
  ),
);

interface BlockStart {
  offset: number;
  heading: number;
}

/** Find balanced, independent fragment boundaries. Ambiguous raw HTML stays together. */
function topLevelBlocks(html: string): BlockStart[] {
  const tags =
    /<!--[\s\S]*?-->|<![^>]*>|<(\/?)([a-z][\w:-]*)(?=[\s/>])(?:"[^"]*"|'[^']*'|[^'">])*>/gi;
  const stack: string[] = [];
  const blocks: BlockStart[] = [];
  let protectedDepth = 0;
  for (let match = tags.exec(html); match; match = tags.exec(html)) {
    if (!match[2]) {
      if (/^<!doctype\b/i.test(match[0]) || !match[0].startsWith('<!--')) return [];
      continue;
    }
    const tag = match[2].toLowerCase();
    if (tag === 'html' || tag === 'head' || tag === 'body' || tag === 'plaintext') return [];
    if (match[1]) {
      if (stack.pop() !== tag) return [];
      continue;
    }
    if (stack.length === 0) {
      if (/\bdata-lumi-protect-end=/.test(match[0])) {
        protectedDepth = Math.max(0, protectedDepth - 1);
      } else if (protectedDepth === 0) {
        const heading = /^h[1-6]$/.test(tag) ? Number(tag[1]) : 7;
        if (heading !== 7 || BOUNDARY.has(tag)) blocks.push({ offset: match.index, heading });
      }
      if (/\bdata-lumi-protect-start=/.test(match[0])) protectedDepth++;
    }
    if (RAW_TEXT.has(tag)) {
      const end = new RegExp('</' + tag + '\\s*>', 'gi');
      end.lastIndex = tags.lastIndex;
      if (!end.exec(html)) return [];
      tags.lastIndex = end.lastIndex;
    } else if (
      !VOID.has(tag) &&
      !(
        /\/>$/.test(match[0]) &&
        (tag === 'svg' || tag === 'math' || stack.includes('svg') || stack.includes('math'))
      )
    ) {
      stack.push(tag);
    }
  }
  return stack.length === 0 && protectedDepth === 0 ? blocks : [];
}

/** Split a long escaped text node without cutting entities or UTF-16 surrogate pairs. */
function appendHtmlChunk(chunks: string[], paragraphJoins: number[], html: string): void {
  const paragraph = html.length > CHUNK_LENGTH && /^(\s*)<p>([^<]*)<\/p>(\s*)$/.exec(html);
  if (!paragraph) {
    chunks.push(html);
    return;
  }
  const [, prefix, text, suffix] = paragraph;
  const entity = /&(?:[a-z\d]+|#[xX]?[\da-f]+);/gi;
  let reference = entity.exec(text);
  let begin = 0;
  while (text.length - begin > CHUNK_LENGTH) {
    let cut = begin + CHUNK_LENGTH;
    while (reference && reference.index < cut) {
      cut = Math.max(cut, entity.lastIndex);
      reference = entity.exec(text);
    }
    if (text.charCodeAt(cut - 1) >= 0xd800 && text.charCodeAt(cut - 1) <= 0xdbff) cut++;
    chunks.push(`${begin === 0 ? prefix : ''}<p>${text.slice(begin, cut)}</p>`);
    paragraphJoins.push(chunks.length);
    begin = cut;
  }
  chunks.push(`<p>${text.slice(begin)}</p>${suffix}`);
}

/** Sanitization chunks can break between blocks; Markdown sections can only break outside fold subtrees. */
export function chunkDocumentHtml(
  html: string,
  format: DocumentWorkerRequest['format'],
): Pick<RawDocument, 'rawHtmlChunks' | 'sectionStarts' | 'paragraphJoins'> {
  if (!html) return { rawHtmlChunks: [], sectionStarts: [], paragraphJoins: [] };
  const blocks = topLevelBlocks(html);
  const minHeading = blocks.reduce((level, block) => Math.min(level, block.heading), 7);
  const rawHtmlChunks: string[] = [];
  const paragraphJoins: number[] = [];
  const sectionStarts = [0];
  let start = 0;
  for (const block of blocks) {
    if (block.offset <= start) continue;
    const headingBoundary = block.heading === minHeading && minHeading !== 7;
    const sizeBoundary = block.offset - start >= CHUNK_LENGTH;
    if (!headingBoundary && !sizeBoundary) continue;
    const prefix = html.slice(start, block.offset);
    if (start === 0 && !prefix.trim()) continue;
    appendHtmlChunk(rawHtmlChunks, paragraphJoins, prefix);
    if (headingBoundary || format === 'txt' || minHeading === 7) {
      sectionStarts.push(rawHtmlChunks.length);
    }
    start = block.offset;
  }
  appendHtmlChunk(rawHtmlChunks, paragraphJoins, html.slice(start));
  return { rawHtmlChunks, sectionStarts, paragraphJoins };
}
