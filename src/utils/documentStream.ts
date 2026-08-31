import { Highlight } from '../types/reader';
import { decodeHtmlEntities, buildEntityMap, escapeHtml, HTML_TAG_SPLIT_REGEX } from './htmlUtils';
import { sanitizeSafe } from './sanitizeFactory';
import { PROTECT_PATTERNS, SEARCH_BLOCK_SEPARATOR } from './protectTokens';
import { EPUB_DOMPURIFY_CONFIG, MARKDOWN_DOMPURIFY_CONFIG } from './sanitizeConfig';

const VALID_HIGHLIGHT_COLORS = new Set(['yellow', 'green', 'blue', 'pink', 'purple']);

/**
 * Rendered-only decorations emitted by the markdown renderer (heading anchor
 * '#', the footnote section heading, back-reference '↩' arrows). They must
 * never enter the search/match corpus (L7), on either side: markdownParser
 * plainText/searchText extraction and the corpus built here. The rendered
 * HTML itself always keeps them.
 */
export const RENDER_DECORATION_PATTERNS: RegExp[] = [
  /<span\b[^>]*class="[^"]*(?<![\w-])heading-anchor(?![\w-])[^"]*"[^>]*>[^<]*<\/span>/gi,
  /<a\b[^>]*class="[^"]*(?<![\w-])footnote-backref(?![\w-])[^"]*"[^>]*>[^<]*<\/a>/gi,
  /<h4\b[^>]*>\s*脚注 \/ Footnotes\s*<\/h4>/gi,
];

interface MarkRange {
  start: number;
  end: number;
  tagOpen: string;
  tagClose: string;
  priority: number;
}

interface TextSegInfo {
  segIndex: number;
  raw: string;
  decoded: string;
  map: { start: number; end: number }[];
  docStart: number;
  docEnd: number;
}

const BLOCK_TAGS = new Set([
  'p',
  'div',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'li',
  'ul',
  'ol',
  'blockquote',
  'section',
  'article',
  'header',
  'footer',
  'nav',
  'aside',
  'main',
  'table',
  'thead',
  'tbody',
  'tfoot',
  'tr',
  'th',
  'td',
  'dt',
  'dd',
  'figure',
  'figcaption',
  'hr',
  'pre',
  'address',
  'br',
  'fieldset',
  'form',
  'legend',
  'details',
  'summary',
  'canvas',
  'video',
  'audio',
]);

function containsBlockTag(tags: string[]): boolean {
  for (const tag of tags) {
    const match = tag.match(/^<\/?([a-zA-Z0-9]+)/);
    if (match && BLOCK_TAGS.has(match[1].toLowerCase())) {
      return true;
    }
  }
  return false;
}

const EPUB_PROTECT_REGEX =
  /(<svg[\s\S]*?<\/svg>|<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<pre[\s\S]*?<\/pre>|<code[\s\S]*?<\/code>)/gi;

/**
 * Extract clean match corpus from raw HTML, preserving block boundaries with '\n'
 * while keeping inline tags contiguous, and stripping protected verbatim blocks.
 */
export function buildMatchCorpus(html: string, format: 'markdown' | 'epub' = 'markdown'): string {
  if (!html) return '';

  const protectRegex = format === 'epub' ? EPUB_PROTECT_REGEX : PROTECT_PATTERNS;
  let protCounter = 0;
  let protectedHtml = html.replace(
    protectRegex,
    () => `${SEARCH_BLOCK_SEPARATOR}<!--__LUMI_PROT_${protCounter++}__-->`,
  );

  // L7: rendered decorations never enter the corpus (markdown only — the
  // decorations are emitted by the markdown renderer).
  if (format === 'markdown') {
    for (const pattern of RENDER_DECORATION_PATTERNS) {
      protectedHtml = protectedHtml.replace(pattern, '');
    }
  }

  const segments = protectedHtml.split(HTML_TAG_SPLIT_REGEX);
  let corpus = '';
  let pendingTags: string[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg) continue;
    if (seg.startsWith('<')) {
      pendingTags.push(seg);
      continue;
    }

    const decoded = decodeHtmlEntities(seg);
    if (!decoded) continue;

    if (corpus.length > 0 && containsBlockTag(pendingTags)) {
      corpus += '\n';
    }
    corpus += decoded;
    pendingTags = [];
  }

  return corpus;
}

/**
 * Count the occurrences of targetText within a corpus string up to its end.
 */
export function countMatchesInCorpus(corpus: string, targetText: string): number {
  const decodedTarget = decodeHtmlEntities(targetText.trim());
  if (!decodedTarget) return 0;
  const escapedTarget = decodedTarget
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    .replace(/\s+/g, '\\s+');
  const targetRegex = new RegExp(escapedTarget, 'gi');
  let count = 0;
  let m: RegExpExecArray | null;
  while ((m = targetRegex.exec(corpus)) !== null) {
    count++;
    if (m[0].length === 0) break;
  }
  return count;
}

// Markdown re-sanitization config comes from sanitizeConfig single source of
// truth (M10), shared with markdownParser.parseMarkdown — do NOT inline a copy
// here; historical drift between the two copies caused real regressions.
const MARKDOWN_SANITIZE_CONFIG = MARKDOWN_DOMPURIFY_CONFIG;

// EPUB 高亮注入后的二次净化配置（M33）：从 EPUB_DOMPURIFY_CONFIG 派生时
// 必须保留 BLOCK_REMOTE_RESOURCES——旧派生丢失了该开关，二次净化会放行
// 远程资源（违背"完全离线"承诺与 CSP img-src 限制）。当前首次净化已剥离
// 远程资源所以暂无实际影响，但这是防御深度，必须有测试锁定。
const EPUB_SANITIZE_CONFIG = {
  ADD_TAGS: Array.from(new Set([...EPUB_DOMPURIFY_CONFIG.ADD_TAGS, 'mark'])),
  ADD_ATTR: Array.from(
    new Set([...EPUB_DOMPURIFY_CONFIG.ADD_ATTR, 'data-highlight-id', 'data-search-index', 'title']),
  ),
  ALLOWED_URI_REGEXP: EPUB_DOMPURIFY_CONFIG.ALLOWED_URI_REGEXP,
  BLOCK_REMOTE_RESOURCES: true,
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
  expectedMatchCount?: number,
): string {
  if (!html) return '';

  const hasHighlights = highlights && highlights.length > 0;
  const hasSearch = activeSearchQuery && activeSearchQuery.trim().length >= 1;

  if (!hasHighlights && !hasSearch) {
    return html;
  }

  // Check for unbalanced protection tokens
  const startMatches = html.match(/data-lumi-protect-start=/g);
  const endMatches = html.match(/data-lumi-protect-end=/g);
  if ((startMatches?.length || 0) !== (endMatches?.length || 0)) {
    console.warn(
      `[LumiRead protect] Unbalanced protection tokens detected: start=${startMatches?.length || 0}, end=${endMatches?.length || 0}`,
    );
  }

  // 1. Protect special verbatim blocks
  const protectRegex = format === 'epub' ? EPUB_PROTECT_REGEX : PROTECT_PATTERNS;
  const protectedBlocks: string[] = [];
  const protectedHtml = html.replace(protectRegex, match => {
    const token = `<!--__LUMI_PROT_${protectedBlocks.length}__-->`;
    protectedBlocks.push(match);
    return `${SEARCH_BLOCK_SEPARATOR}${token}`;
  });

  // 1.6 L7: lift rendered decorations out of the corpus while keeping them in
  // the final output (symmetric to the protected blocks above).
  const decorationBlocks: string[] = [];
  let corpusHtml = protectedHtml;
  if (format === 'markdown') {
    for (const pattern of RENDER_DECORATION_PATTERNS) {
      corpusHtml = corpusHtml.replace(pattern, match => {
        decorationBlocks.push(match);
        return `<!--__LUMI_DECOR_${decorationBlocks.length - 1}__-->`;
      });
    }
  }

  // 2. Split HTML by robust tags pattern
  const segments = corpusHtml.split(HTML_TAG_SPLIT_REGEX);
  const textSegInfos: TextSegInfo[] = [];
  let fullDecodedDoc = '';
  let pendingTags: string[] = [];

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg) continue;
    if (seg.startsWith('<')) {
      pendingTags.push(seg);
      continue;
    }
    const { decoded, map } = buildEntityMap(seg);
    let docStart = fullDecodedDoc.length;
    if (fullDecodedDoc.length > 0 && containsBlockTag(pendingTags)) {
      fullDecodedDoc += '\n';
      docStart = fullDecodedDoc.length;
    }
    fullDecodedDoc += decoded;
    const docEnd = fullDecodedDoc.length;
    pendingTags = [];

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
    priority: number,
  ) => {
    for (const segInfo of textSegInfos) {
      if (segInfo.docEnd <= matchDocStart || segInfo.docStart >= matchDocEnd) {
        continue;
      }
      const overlapDocStart = Math.max(matchDocStart, segInfo.docStart);
      const overlapDocEnd = Math.min(matchDocEnd, segInfo.docEnd);
      const localStart = overlapDocStart - segInfo.docStart;
      const localEnd = overlapDocEnd - segInfo.docStart;

      if (localStart < localEnd && localStart >= 0 && localEnd <= segInfo.map.length) {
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
      const escapedTarget = decodedTarget
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s+');
      const targetRegex = new RegExp(escapedTarget, 'gi');
      let m: RegExpExecArray | null;

      while ((m = targetRegex.exec(fullDecodedDoc)) !== null) {
        const matchDocStart = m.index;
        const matchDocEnd = matchDocStart + m[0].length;
        const currentOccur = highlightOccurrenceTracker.get(h.id) || 0;
        highlightOccurrenceTracker.set(h.id, currentOccur + 1);

        const shouldInject =
          h.occurrenceIndex !== undefined ? currentOccur === h.occurrenceIndex : true;

        if (shouldInject) {
          const color = VALID_HIGHLIGHT_COLORS.has(h.color) ? h.color : 'yellow';
          const safeNote = escapeHtml(h.note || '高亮标记');
          const safeId = escapeHtml(h.id);
          addMarkToSegments(
            matchDocStart,
            matchDocEnd,
            `<mark class="hl-${color} cursor-pointer transition-all" data-highlight-id="${safeId}" title="${safeNote}">`,
            '</mark>',
            1,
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
      const escapedQuery = decodedSearch
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        .replace(/\s+/g, '\\s+');
      const searchRegex = new RegExp(escapedQuery, 'gi');
      let m: RegExpExecArray | null;

      const maxLimit = expectedMatchCount !== undefined ? expectedMatchCount : 60;
      const searchMatches: { start: number; end: number; idx: number }[] = [];

      // Collect at most the cap we will actually render, while still counting all
      // matches so the mismatch warning can report the true total. This bounds
      // memory even when a huge chapter has tens of thousands of matches.
      while ((m = searchRegex.exec(fullDecodedDoc)) !== null) {
        const matchDocStart = m.index;
        const matchDocEnd = matchDocStart + m[0].length;
        const idx = searchIndex++;

        if (searchMatches.length < maxLimit) {
          searchMatches.push({ start: matchDocStart, end: matchDocEnd, idx });
        }

        if (m[0].length === 0) break;
      }

      // Requirement 2: Fallback check & truncation (宁缺勿错位)。
      // 截断机制：expectedMatchCount 存在时 maxLimit 即为其值（L351），收集
      // 与注入均被限制在该数量内；不一致时以 searchDocument 的计数为准。
      // 告警是语料漂移的 tripwire：两侧语料自 M2 起同源（cleanHtml），
      // 正常情况计数必然一致，出现不一致应排查对齐问题而非依赖截断兜底。
      if (expectedMatchCount !== undefined && searchIndex !== expectedMatchCount) {
        console.warn(
          `[LumiRead search] Injected mark count (${searchIndex}) does not match searchDocument result count (${expectedMatchCount}). Truncating to min(${searchIndex}, ${expectedMatchCount}) to prevent index shift.`,
        );
      }

      const allowedCount = Math.min(searchMatches.length, maxLimit);

      for (let i = 0; i < allowedCount; i++) {
        const match = searchMatches[i];
        addMarkToSegments(
          match.start,
          match.end,
          `<mark class="search-highlight" data-search-index="${match.idx}">`,
          '</mark>',
          2,
        );
      }
    }
  }

  // 5. Reconstruct segments with marks
  for (const segInfo of textSegInfos) {
    const marks = segMarksMap.get(segInfo.segIndex);
    if (!marks || marks.length === 0) continue;

    // Higher-priority marks (search=2) win over overlapping lower-priority
    // marks (highlights=1). Process high-priority marks first, then clip every
    // lower-priority mark around already-accepted marks so only the truly
    // overlapped part is removed (partial overlaps keep their prefix/suffix).
    marks.sort((a, b) => b.priority - a.priority || a.start - b.start || b.end - a.end);

    const nonOverlapping: MarkRange[] = [];
    for (const mark of marks) {
      if (mark.start < 0 || mark.end > segInfo.raw.length) continue;

      let pieces: MarkRange[] = [{ ...mark }];
      for (const existing of nonOverlapping) {
        const nextPieces: MarkRange[] = [];
        for (const piece of pieces) {
          if (piece.end <= existing.start || piece.start >= existing.end) {
            nextPieces.push(piece);
          } else {
            if (piece.start < existing.start) {
              nextPieces.push({ ...piece, end: existing.start });
            }
            if (piece.end > existing.end) {
              nextPieces.push({ ...piece, start: existing.end });
            }
          }
        }
        pieces = nextPieces;
        if (pieces.length === 0) break;
      }

      nonOverlapping.push(...pieces);
    }

    nonOverlapping.sort((a, b) => a.start - b.start || a.end - b.end);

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

  // 6.5 L7: restore rendered decorations that were lifted out of the corpus
  decorationBlocks.forEach((block, idx) => {
    const token = `<!--__LUMI_DECOR_${idx}__-->`;
    resultHtml = resultHtml.replace(token, () => block);
  });

  // The separator only exists to keep search matches from crossing protected
  // blocks; it must never appear in the rendered output.
  resultHtml = resultHtml.split(SEARCH_BLOCK_SEPARATOR).join('');

  const sanitizeConfig = format === 'epub' ? EPUB_SANITIZE_CONFIG : MARKDOWN_SANITIZE_CONFIG;
  return sanitizeSafe(resultHtml, sanitizeConfig);
}
