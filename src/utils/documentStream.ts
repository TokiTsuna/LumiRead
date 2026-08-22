import { Highlight } from '../types/reader';
import { decodeHtmlEntities, buildEntityMap, escapeHtml } from './htmlUtils';
import { sanitizeSafe } from './sanitizeFactory';

export const VALID_HIGHLIGHT_COLORS = new Set(['yellow', 'green', 'blue', 'pink', 'purple']);

export interface MarkRange {
  start: number;
  end: number;
  tagOpen: string;
  tagClose: string;
  priority: number;
}

export interface TextSegInfo {
  segIndex: number;
  raw: string;
  decoded: string;
  map: { start: number; end: number }[];
  docStart: number;
  docEnd: number;
}

/**
 * Appends a decoded text segment to fullDecodedDoc with a newline delimiter in between.
 * Invariant: The '\n' delimiter falls strictly between segments (in the inter-segment gap)
 * and is not included within any segment's [docStart, docEnd) range, preserving entityMap accuracy.
 */
export function appendSegment(
  doc: string,
  decoded: string
): { nextDoc: string; docStart: number; docEnd: number } {
  let nextDoc = doc;
  if (nextDoc.length > 0) {
    nextDoc += '\n';
  }
  const docStart = nextDoc.length;
  nextDoc += decoded;
  const docEnd = nextDoc.length;
  return { nextDoc, docStart, docEnd };
}

const MARKDOWN_PROTECT_REGEX =
  /(<!--LUMI_(?:MERMAID|CODE|KATEX)_START-->[\s\S]*?<!--LUMI_(?:MERMAID|CODE|KATEX)_END-->|<span[^>]*data-lumi-protect-start="[^"]+"[^>]*>[\s\S]*?<span[^>]*data-lumi-protect-end="[^"]+"[^>]*><\/span>|<div class="lumi-mermaid-container[\s\S]*?<\/div>\s*<\/div>\s*<\/div>|<div class="code-block-wrapper[\s\S]*?<\/div>|<pre[\s\S]*?<\/pre>|<svg[\s\S]*?<\/svg>|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>)/gi;

const EPUB_PROTECT_REGEX =
  /(<svg[\s\S]*?<\/svg>|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/gi;

const MARKDOWN_SANITIZE_CONFIG = {
  ADD_TAGS: [
    'svg', 'path', 'span', 'div', 'button', 'pre', 'code', 'table', 'thead', 'tbody', 'tr', 'th', 'td',
    'math', 'annotation', 'mark', 'details', 'summary', 'sup', 'input', 'ol', 'li', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6'
  ],
  ADD_ATTR: [
    'id', 'class', 'style', 'data-code', 'data-mermaid-code', 'data-mermaid-rendered', 'data-line', 'data-highlight-id', 'data-search-index',
    'data-lumi-protect', 'data-lumi-protect-start', 'data-lumi-protect-end',
    'fill', 'viewBox', 'stroke', 'stroke-width', 'stroke-linecap', 'stroke-linejoin', 'd', 'align', 'colspan', 'rowspan',
    'title', 'open', 'type', 'checked', 'data-wikilink-doc', 'data-wikilink-heading', 'data-heading-level', 'data-heading-id',
    'data-footnote-ref', 'data-footnote-backref'
  ],
  FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
  FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'onfocus', 'onblur', 'formaction'],
  ALLOW_DATA_ATTR: true,
};

export const EPUB_ALLOWED_URI_REGEXP =
  /^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|blob):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i;

const EPUB_SANITIZE_CONFIG = {
  ADD_TAGS: ['mark', 'svg', 'image', 'path', 'g'],
  ADD_ATTR: [
    'class',
    'data-highlight-id',
    'data-search-index',
    'title',
    'src',
    'href',
    'xlink:href',
    'id',
    'style',
    'viewBox',
    'width',
    'height',
    'xmlns',
  ],
  ALLOWED_URI_REGEXP: EPUB_ALLOWED_URI_REGEXP,
};

/**
 * Universal safe HTML highlight and search marker injection algorithm
 * Protects verbatim/code blocks, splits HTML tags, aligns entity offsets, and sanitizes output.
 */
export function injectHighlightsSafely(
  html: string,
  highlights: Highlight[],
  activeSearchQuery?: string,
  format: 'markdown' | 'epub' = 'markdown',
  expectedMatchCount?: number
): string {
  if (!html) return '';

  const hasHighlights = highlights && highlights.length > 0;
  const hasSearch = activeSearchQuery && activeSearchQuery.trim().length >= 1;

  if (!hasHighlights && !hasSearch) {
    return html;
  }

  // 1. Protect special verbatim blocks
  const protectRegex = format === 'epub' ? EPUB_PROTECT_REGEX : MARKDOWN_PROTECT_REGEX;
  const protectedBlocks: string[] = [];
  const protectedHtml = html.replace(protectRegex, match => {
    const token = `<!--__LUMI_PROT_${protectedBlocks.length}__-->`;
    protectedBlocks.push(match);
    return token;
  });

  // 2. Split HTML by tags: /(<[^>]+>)/g
  const segments = protectedHtml.split(/(<[^>]+>)/g);
  const textSegInfos: TextSegInfo[] = [];
  let fullDecodedDoc = '';

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg || seg.startsWith('<')) {
      continue;
    }
    const { decoded, map } = buildEntityMap(seg);
    const { nextDoc, docStart, docEnd } = appendSegment(fullDecodedDoc, decoded);
    fullDecodedDoc = nextDoc;
    textSegInfos.push({
      segIndex: i,
      raw: seg,
      decoded,
      map,
      docStart,
      docEnd,
    });
  }

  if (textSegInfos.length === 0) {
    return html;
  }

  const validHighlights = (highlights || []).filter(h => h.text && h.text.trim().length >= 1);
  const cleanSearchQuery = (activeSearchQuery || '').trim();

  const segMarksMap = new Map<number, MarkRange[]>();
  const addMarkToSegments = (
    matchDocStart: number,
    matchDocEnd: number,
    tagOpen: string,
    tagClose: string,
    priority: number
  ) => {
    for (const segInfo of textSegInfos) {
      if (segInfo.docEnd <= matchDocStart || segInfo.docStart >= matchDocEnd) {
        continue;
      }
      const overlapDocStart = Math.max(matchDocStart, segInfo.docStart);
      const overlapDocEnd = Math.min(matchDocEnd, segInfo.docEnd);
      const localStart = overlapDocStart - segInfo.docStart;
      const localEnd = overlapDocEnd - segInfo.docStart;

      if (localStart < segInfo.map.length && localEnd - 1 < segInfo.map.length) {
        const rawStart = segInfo.map[localStart].start;
        const rawEnd = segInfo.map[localEnd - 1].end;
        if (rawStart < rawEnd) {
          if (!segMarksMap.has(segInfo.segIndex)) {
            segMarksMap.set(segInfo.segIndex, []);
          }
          segMarksMap.get(segInfo.segIndex)!.push({
            start: rawStart,
            end: rawEnd,
            tagOpen,
            tagClose,
            priority,
          });
        }
      }
    }
  };

  // 3. Match User Annotations / Highlights
  const highlightOccurrenceTracker = new Map<string, number>();
  for (const h of validHighlights) {
    const decodedTarget = decodeHtmlEntities(h.text.trim());
    if (decodedTarget) {
      const escapedTarget = decodedTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      const targetRegex = new RegExp(escapedTarget, 'gi');
      let m: RegExpExecArray | null;

      while ((m = targetRegex.exec(fullDecodedDoc)) !== null) {
        const matchDocStart = m.index;
        const matchDocEnd = matchDocStart + m[0].length;
        const currentOccur = highlightOccurrenceTracker.get(h.id) || 0;
        highlightOccurrenceTracker.set(h.id, currentOccur + 1);

        const shouldInject = h.occurrenceIndex !== undefined ? currentOccur === h.occurrenceIndex : true;

        if (shouldInject) {
          const color = VALID_HIGHLIGHT_COLORS.has(h.color) ? h.color : 'yellow';
          const safeNote = escapeHtml(h.note || '高亮标记');
          const safeId = escapeHtml(h.id);
          addMarkToSegments(
            matchDocStart,
            matchDocEnd,
            `<mark class="hl-${color} cursor-pointer transition-all" data-highlight-id="${safeId}" title="${safeNote}">`,
            '</mark>',
            1
          );
        }
        if (m[0].length === 0) break;
      }
    }
  }

  // 4. Match Search Query
  let searchIndex = 0;
  if (cleanSearchQuery.length >= 1) {
    const decodedSearch = decodeHtmlEntities(cleanSearchQuery);
    if (decodedSearch) {
      const escapedQuery = decodedSearch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
      const searchRegex = new RegExp(escapedQuery, 'gi');
      let m: RegExpExecArray | null;

      const searchMatches: { start: number; end: number; idx: number }[] = [];

      while ((m = searchRegex.exec(fullDecodedDoc)) !== null) {
        const matchDocStart = m.index;
        const matchDocEnd = matchDocStart + m[0].length;
        const idx = searchIndex++;

        searchMatches.push({ start: matchDocStart, end: matchDocEnd, idx });

        if (m[0].length === 0) break;
      }

      // Requirement 2: Fallback check & truncation (宁缺勿错位)
      if (expectedMatchCount !== undefined && searchIndex !== expectedMatchCount) {
        console.warn(
          `[LumiRead search] Injected mark count (${searchIndex}) does not match searchDocument result count (${expectedMatchCount}). Truncating to min(${searchIndex}, ${expectedMatchCount}) to prevent index shift.`
        );
      }

      const maxLimit = expectedMatchCount !== undefined ? expectedMatchCount : 60;
      const allowedCount = Math.min(searchMatches.length, maxLimit);

      for (let i = 0; i < allowedCount; i++) {
        const match = searchMatches[i];
        addMarkToSegments(
          match.start,
          match.end,
          `<mark class="search-highlight bg-yellow-300 dark:bg-yellow-500/60 font-bold px-0.5 rounded-xs animate-pulse" data-search-index="${match.idx}">`,
          '</mark>',
          2
        );
      }
    }
  }

  // 5. Reconstruct segments with marks
  for (const segInfo of textSegInfos) {
    const marks = segMarksMap.get(segInfo.segIndex);
    if (!marks || marks.length === 0) continue;

    marks.sort((a, b) => a.start - b.start || b.priority - a.priority || b.end - a.end);

    const nonOverlapping: MarkRange[] = [];
    let lastEnd = 0;
    for (const mark of marks) {
      if (mark.start >= lastEnd && mark.end <= segInfo.raw.length) {
        nonOverlapping.push(mark);
        lastEnd = mark.end;
      }
    }

    let rebuilt = '';
    let cursor = 0;
    for (const mark of nonOverlapping) {
      rebuilt += segInfo.raw.slice(cursor, mark.start);
      rebuilt += mark.tagOpen + segInfo.raw.slice(mark.start, mark.end) + mark.tagClose;
      cursor = mark.end;
    }
    rebuilt += segInfo.raw.slice(cursor);

    segments[segInfo.segIndex] = rebuilt;
  }

  let resultHtml = segments.join('');

  // 6. Restore protected blocks
  protectedBlocks.forEach((block, idx) => {
    const token = `<!--__LUMI_PROT_${idx}__-->`;
    resultHtml = resultHtml.replace(token, () => block);
  });

  const sanitizeConfig = format === 'epub' ? EPUB_SANITIZE_CONFIG : MARKDOWN_SANITIZE_CONFIG;
  return sanitizeSafe(resultHtml, sanitizeConfig);
}
