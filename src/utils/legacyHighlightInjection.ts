import type { Highlight } from '@/types/reader';
import {
  buildEntityMap,
  escapeHtml,
  HTML_TAG_SPLIT_REGEX,
  type EntityOffsetMap,
} from '@/utils/htmlUtils';
import { sanitizeSafe } from '@/utils/sanitizeFactory';
import { EPUB_SANITIZE_CONFIG, MARKDOWN_DOMPURIFY_CONFIG } from '@/utils/sanitizeConfig';
import { replaceProtectedBlocks, SEARCH_BLOCK_SEPARATOR } from '@/utils/protectTokens';
import { generateRandomPrefix } from '@/services/markdown/randomPrefix';
import { forEachCorpusMatch, forEachTextMatch } from '@/utils/textMatches';
import {
  containsBlockTag,
  MAX_HIGHLIGHT_TEXT_LENGTH,
  NON_CONTENT_BLOCK_PATTERN,
  replaceRenderDecorations,
} from '@/utils/documentStream';

const VALID_HIGHLIGHT_COLORS = new Set(['yellow', 'green', 'blue', 'pink', 'purple']);

interface MarkRange {
  start: number;
  end: number;
  tagOpen: string;
  tagClose: string;
  priority: number;
  /** B-12: highlight id, present only for user-highlight marks (priority 1). */
  highlightId?: string;
  createdAt?: number;
}

interface TextSegInfo {
  segIndex: number;
  raw: string;
  decoded: string;
  map: EntityOffsetMap;
  docStart: number;
  docEnd: number;
}

// Markdown re-sanitization config comes from sanitizeConfig single source of
// truth (M10), shared with markdownParser.parseMarkdown — do NOT inline a copy
// here; historical drift between the two copies caused real regressions.
const MARKDOWN_SANITIZE_CONFIG = MARKDOWN_DOMPURIFY_CONFIG;

export interface HighlightInjectionOptions {
  /** Only for HTML already sanitized by the format's parser/config. */
  skipReSanitize?: boolean;
}

/**
 * Universal safe HTML highlight and search marker injection algorithm
 * Protects verbatim/code blocks, splits HTML tags, aligns entity offsets, and sanitizes output.
 * Parser-sanitized input may opt out of the final full-document sanitization:
 * injected marks use fixed tags, allowlisted colors and escaped attributes.
 * EPUB expectedMatchCount is the uncapped chapter count, used only for corpus
 * diagnostics. Markdown retains its result-count rendering limit.
 */
export function injectHighlightsSafely(
  html: string,
  highlights: Highlight[],
  activeSearchQuery?: string,
  format: 'markdown' | 'epub' = 'markdown',
  expectedMatchCount?: number,
  options?: HighlightInjectionOptions,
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
  const tokenPrefix = generateRandomPrefix();
  const nonContentBlocks: string[] = [];
  // Raw-text elements may contain tag-looking strings. Lift them before the
  // generic protected-block scanner, without adding searchable separators.
  const contentHtml = html.replace(NON_CONTENT_BLOCK_PATTERN, block => {
    const token = `<!--__LUMI_${tokenPrefix}_NONCONTENT_${nonContentBlocks.length}__-->`;
    nonContentBlocks.push(block);
    return token;
  });
  const protectedBlocks: string[] = [];
  const protectedHtml = replaceProtectedBlocks(contentHtml, format, match => {
    const token = `<!--__LUMI_${tokenPrefix}_PROT_${protectedBlocks.length}__-->`;
    protectedBlocks.push(match);
    return `${SEARCH_BLOCK_SEPARATOR}${token}`;
  });

  // 1.6 L7: lift rendered decorations out of the corpus while keeping them in
  // the final output (symmetric to the protected blocks above).
  const decorationBlocks: string[] = [];
  const corpusHtml = replaceRenderDecorations(
    protectedHtml,
    match => {
      decorationBlocks.push(match);
      return `<!--__LUMI_${tokenPrefix}_DECOR_${decorationBlocks.length - 1}__-->`;
    },
    format,
  );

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

  // B-28: drop stale oversized highlights before building any match structure.
  // One aggregated warning keeps persisted dirty data observable without one
  // warning per injection.
  const rawHighlights = (highlights || []).filter(h => h.text && h.text.trim().length >= 1);
  const oversizedHighlights = rawHighlights.filter(h => h.text.length > MAX_HIGHLIGHT_TEXT_LENGTH);
  if (oversizedHighlights.length > 0) {
    console.warn(
      `[LumiRead highlights] Ignored ${oversizedHighlights.length} highlight(s) longer than ${MAX_HIGHLIGHT_TEXT_LENGTH} characters: ${oversizedHighlights
        .map(h => h.id)
        .join(', ')}`,
    );
  }
  const validHighlights = rawHighlights.filter(h => h.text.length <= MAX_HIGHLIGHT_TEXT_LENGTH);
  const cleanSearchQuery = (activeSearchQuery || '').trim();

  if (validHighlights.length === 0 && cleanSearchQuery.length < 1) {
    // Nothing eligible to inject: return the original markup untouched.
    return html;
  }

  const segMarksMap = new Map<number, MarkRange[]>();
  const addMarkToSegments = (
    matchDocStart: number,
    matchDocEnd: number,
    tagOpen: string,
    tagClose: string,
    priority: number,
    highlightId?: string,
    createdAt?: number,
  ) => {
    let low = 0;
    let high = textSegInfos.length;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (textSegInfos[middle].docEnd <= matchDocStart) low = middle + 1;
      else high = middle;
    }
    for (let index = low; index < textSegInfos.length; index++) {
      const segInfo = textSegInfos[index];
      if (segInfo.docStart >= matchDocEnd) break;
      if (segInfo.docEnd <= matchDocStart || segInfo.docStart >= matchDocEnd) {
        continue;
      }
      const overlapDocStart = Math.max(matchDocStart, segInfo.docStart);
      const overlapDocEnd = Math.min(matchDocEnd, segInfo.docEnd);
      const localStart = overlapDocStart - segInfo.docStart;
      const localEnd = overlapDocEnd - segInfo.docStart;

      if (localStart < localEnd && localStart >= 0 && localEnd <= segInfo.map.length) {
        const rawStart = segInfo.map.starts[localStart];
        const rawEnd = segInfo.map.ends[localEnd - 1];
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
            highlightId,
            createdAt,
          });
        }
      }
    }
  };

  // 3. Match User Annotations / Highlights
  // B-12: highlights clipped into empty fragments by higher-priority marks are
  // collected and reported once, so legacy dirty overlaps stay observable.
  const matchedHighlightIds = new Set<string>();
  const renderedHighlightIds = new Set<string>();
  const occurrences = new Int32Array(validHighlights.length);
  forEachTextMatch(
    fullDecodedDoc,
    // C-15: highlight text is already decoded (selection.toString()); do NOT
    // decode entities a second time or a literal "&amp;" highlight breaks.
    validHighlights.map(h => h.text.trim()),
    (pattern, start, end) => {
      const h = validHighlights[pattern];
      const occurrence = occurrences[pattern]++;
      if (h.occurrenceIndex !== undefined && occurrence !== h.occurrenceIndex) return;
      matchedHighlightIds.add(h.id);
      const color = VALID_HIGHLIGHT_COLORS.has(h.color) ? h.color : 'yellow';
      addMarkToSegments(
        start,
        end,
        `<mark class="hl-${color} cursor-pointer transition-all" data-highlight-id="${escapeHtml(h.id)}" title="${escapeHtml(h.note || '高亮标记')}">`,
        '</mark>',
        1,
        h.id,
        h.createdAt,
      );
    },
  );

  // 4. Match Search Query
  // C-16: reuse the exact single-query matcher as searchDocument counting so the
  // injected mark count and data-search-index can never drift (same canonical
  // case folding, same whitespace normalization, same non-overlapping advance).
  let searchIndex = 0;
  if (cleanSearchQuery.length >= 1) {
    // Sidebar caps must not suppress matches in the displayed EPUB chapter.
    // Keep Markdown's historical rendering cap separate from EPUB diagnostics.
    const maxLimit = format === 'epub' ? Infinity : (expectedMatchCount ?? 60);
    forEachCorpusMatch(fullDecodedDoc, cleanSearchQuery, (start, end) => {
      const idx = searchIndex++;
      if (idx >= maxLimit) return;
      addMarkToSegments(
        start,
        end,
        `<mark class="search-highlight" data-search-index="${idx}">`,
        '</mark>',
        2,
      );
    });

    // Compare real corpus totals, never a truncated EPUB Sidebar result count.
    if (expectedMatchCount !== undefined && searchIndex !== expectedMatchCount) {
      console.warn(
        format === 'epub'
          ? `[LumiRead search] Corpus match count (${searchIndex}) does not match expected chapter match count (${expectedMatchCount}).`
          : `[LumiRead search] Injected mark count (${searchIndex}) does not match searchDocument result count (${expectedMatchCount}). Truncating to min(${searchIndex}, ${expectedMatchCount}) to prevent index shift.`,
      );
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
    // Newer Highlight entries own the overlap; older ones keep their remaining
    // fragments. Search marks still have the highest priority.
    marks.sort(
      (a, b) =>
        b.priority - a.priority ||
        (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
        a.start - b.start ||
        b.end - a.end,
    );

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
      // B-12: a highlight that survives clipping in at least one piece will
      // render; one whose pieces are all removed is reported below.
      if (mark.highlightId && pieces.length > 0) {
        renderedHighlightIds.add(mark.highlightId);
      }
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

  // Legacy or overlapping Highlight entries can be fully covered by search
  // marks or newer Highlight entries. Report these together for observability.
  if (matchedHighlightIds.size > 0) {
    const clippedHighlightIds = [...matchedHighlightIds].filter(
      id => !renderedHighlightIds.has(id),
    );
    if (clippedHighlightIds.length > 0) {
      console.warn(
        `[LumiRead highlights] ${clippedHighlightIds.length} highlight(s) were fully clipped by higher-priority marks and will not render: ${clippedHighlightIds.join(', ')}`,
      );
    }
  }

  let resultHtml = segments.join('');

  // Restore only this invocation's tokens in one pass. Callback replacements
  // preserve literal '$&' and never interpret restored content as more tokens.
  resultHtml = resultHtml.replace(
    new RegExp(`<!--__LUMI_${tokenPrefix}_(PROT|DECOR)_(\\d+)__-->`, 'g'),
    (token, kind: string, index: string) =>
      (kind === 'PROT' ? protectedBlocks : decorationBlocks)[Number(index)] ?? token,
  );
  // Raw-text tokens may be inside a restored protected block (e.g. SVG).
  resultHtml = resultHtml.replace(
    new RegExp(`<!--__LUMI_${tokenPrefix}_NONCONTENT_(\\d+)__-->`, 'g'),
    (token, index: string) => nonContentBlocks[Number(index)] ?? token,
  );

  // The separator only exists to keep search matches from crossing protected
  // blocks; it must never appear in the rendered output.
  resultHtml = resultHtml.split(SEARCH_BLOCK_SEPARATOR).join('');

  if (options?.skipReSanitize === true) return resultHtml;

  const sanitizeConfig = format === 'epub' ? EPUB_SANITIZE_CONFIG : MARKDOWN_SANITIZE_CONFIG;
  return sanitizeSafe(resultHtml, sanitizeConfig);
}

export const injectEpubHighlightsSafely = (
  html: string,
  chapterHighlights: Highlight[],
  activeSearchQuery?: string,
  expectedMatchCount?: number,
  options?: HighlightInjectionOptions,
): string =>
  injectHighlightsSafely(
    html,
    chapterHighlights,
    activeSearchQuery,
    'epub',
    expectedMatchCount,
    options,
  );
