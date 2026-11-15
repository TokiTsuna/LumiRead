import { Highlight } from '../types/reader';
import { decodeHtmlEntities, buildEntityMap, escapeHtml, HTML_TAG_SPLIT_REGEX } from './htmlUtils';
import { sanitizeSafe } from './sanitizeFactory';
import {
  isProtectedElement,
  replaceProtectedBlocks,
  SEARCH_BLOCK_SEPARATOR,
} from './protectTokens';
import { EPUB_SANITIZE_CONFIG, MARKDOWN_DOMPURIFY_CONFIG } from './sanitizeConfig';
import { generateRandomPrefix } from '@/services/markdown/randomPrefix';
import type { EntityOffsetMap } from './htmlUtils';
import { forEachCorpusMatch, forEachTextMatch, MAX_MATCH_PATTERN_LENGTH } from './textMatches';

const VALID_HIGHLIGHT_COLORS = new Set(['yellow', 'green', 'blue', 'pink', 'purple']);

/**
 * B-28: maximum persisted highlight text length (UTF-16 code units). Shared by
 * the selection hooks, useHighlights.handleAddHighlight and the injection-time
 * filter so an oversized selection can never build a gigantic match trie.
 * Single source of truth: textMatches.MAX_MATCH_PATTERN_LENGTH.
 */
export const MAX_HIGHLIGHT_TEXT_LENGTH = MAX_MATCH_PATTERN_LENGTH;

/**
 * Rendered-only decorations emitted by the markdown renderer (heading anchor
 * '#', the footnote section heading, back-reference '↩' arrows). They must
 * never enter the search/match corpus, on either side: markdownParser
 * plainText/searchText extraction and the corpus built here. The rendered
 * HTML itself always keeps them. Decoration attributes only control corpus
 * exclusion; user-authored markers never bypass HTML sanitization.
 */
export const RENDER_DECORATION_PATTERNS: RegExp[] = [
  /<span\b[^>]*class="[^"]*(?<![\w-])heading-anchor(?![\w-])[^"]*"[^>]*>[^<]*<\/span>/gi,
  /<a\b[^>]*class="[^"]*(?<![\w-])footnote-backref(?![\w-])[^"]*"[^>]*>[^<]*<\/a>/gi,
  // Sanitized headings use lowercase tags and double quotes; the marker value is case-sensitive.
  /<h4\b(?:"[^"]*"|'[^']*'|[^'">])*\sdata-lumi-decoration="true"(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?<\/h4>/g,
];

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

const NON_CONTENT_BLOCK_PATTERN =
  /<(style|script)\b(?:"[^"]*"|'[^']*'|[^'">])*>[\s\S]*?(?:<\/\1\s*>|$)/gi;

const VOID_TAGS = new Set([
  'area',
  'base',
  'br',
  'col',
  'embed',
  'hr',
  'img',
  'input',
  'link',
  'meta',
  'param',
  'source',
  'track',
  'wbr',
]);

/** Preserve nested decorations as one unit, including elements added by viewer controls. */
function replaceRenderDecorations(
  html: string,
  replacement: (block: string) => string,
  format: 'markdown' | 'epub',
): string {
  const segments = html.split(HTML_TAG_SPLIT_REGEX);
  const result: string[] = [];
  let activeTag: string | null = null;
  let depth = 0;
  let decoration = '';
  for (const segment of segments) {
    const tagMatch = segment.match(/^<(\/?)\s*([a-z][\w:-]*)\b/i);
    const tag = tagMatch?.[2].toLowerCase();
    const closing = tagMatch?.[1] === '/';
    const selfClosing = /\/\s*>$/.test(segment) || (tag !== undefined && VOID_TAGS.has(tag));
    if (activeTag !== null) {
      decoration += segment;
      if (tag === activeTag) {
        if (closing) depth--;
        else if (!selfClosing) depth++;
      }
      if (depth === 0) {
        result.push(replacement(decoration));
        activeTag = null;
        decoration = '';
      }
      continue;
    }
    if (!tagMatch || closing) {
      result.push(segment);
      continue;
    }
    const attributes = new Map<string, string>();
    const attributeText = segment.slice(tagMatch[0].length);
    const attributePattern = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
    for (const attribute of attributeText.matchAll(attributePattern)) {
      attributes.set(
        attribute[1].toLowerCase(),
        attribute[2] ?? attribute[3] ?? attribute[4] ?? '',
      );
    }
    const classes = (attributes.get('class') ?? '').split(/\s+/);
    const isDecoration =
      attributes.get('data-lumi-decoration') === 'true' ||
      (format === 'markdown' &&
        ((tag === 'span' && classes.includes('heading-anchor')) ||
          (tag === 'a' && classes.includes('footnote-backref'))));
    if (!isDecoration) result.push(segment);
    else if (selfClosing) result.push(replacement(segment));
    else {
      activeTag = tag ?? null;
      depth = 1;
      decoration = segment;
    }
  }
  if (decoration) result.push(replacement(decoration));
  return result.join('');
}

/**
 * Extract clean match corpus from raw HTML, preserving block boundaries with '\n'
 * while keeping inline tags contiguous, and stripping protected verbatim blocks.
 */
export function buildMatchCorpus(html: string, format: 'markdown' | 'epub' = 'markdown'): string {
  if (!html) return '';

  // Styles/scripts are absent from reading text, rather than searchable block
  // boundaries. Remove them before the protected-block separator pass.
  let protectedHtml = replaceProtectedBlocks(
    html.replace(NON_CONTENT_BLOCK_PATTERN, ''),
    format,
    () => SEARCH_BLOCK_SEPARATOR,
  );

  // Explicit viewer decorations never enter the corpus. Renderer-specific
  // class names are excluded only in Markdown so EPUB authors can use them.
  protectedHtml = replaceRenderDecorations(protectedHtml, () => '', format);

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

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const COMMENT_NODE = 8;

/**
 * DOM counterpart of RENDER_DECORATION_PATTERNS — rendered-only markdown
 * decorations must be skipped symmetrically when the corpus is built from the
 * live DOM (not from an HTML string).
 */
function isRenderDecorationElement(element: Element, format: 'markdown' | 'epub'): boolean {
  if (element.getAttribute('data-lumi-decoration') === 'true') return true;
  if (format !== 'markdown') return false;
  const tag = element.tagName.toLowerCase();
  if (tag === 'span' && element.classList.contains('heading-anchor')) return true;
  if (tag === 'a' && element.classList.contains('footnote-backref')) return true;
  return false;
}

export interface TextNodeSegment {
  node: Text;
  /** UTF-16 offsets in the match corpus; separators have no associated TextNode. */
  start: number;
  end: number;
}

export interface TextNodeIndex {
  corpus: string;
  segments: TextNodeSegment[];
}

export interface RangeCorpusResult {
  /** Match corpus for the range, identical to buildMatchCorpus(rangeHtml, format). */
  corpus: string;
  /**
   * Corpus length at the optional prefix boundary. When the range extends past
   * the selection start this is the offset where the selection begins, so one
   * traversal yields both the prefix offset and the extended corpus needed to
   * align occurrenceIndex with the global non-overlapping scan. Without a
   * boundary it equals corpus.length.
   */
  prefixLength: number;
}

/**
 * Index mounted body text once, using the same block and protection semantics
 * as selection ranges. Inline mark wrappers do not change corpus coordinates.
 */
export function buildTextNodeIndex(
  root: HTMLElement,
  format: 'markdown' | 'epub' = 'markdown',
): TextNodeIndex {
  const range = root.ownerDocument.createRange();
  range.selectNodeContents(root);
  const { corpus, segments } = scanDomCorpus(range, format, undefined, true);
  return { corpus, segments };
}

/** Build selection offsets without cloning, serializing or reparsing body HTML. */
export function buildCorpusFromRange(
  range: Range,
  format: 'markdown' | 'epub' = 'markdown',
  prefixBoundary?: { node: Node; offset: number },
): RangeCorpusResult {
  const { corpus, prefixLength } = scanDomCorpus(range, format, prefixBoundary);
  return { corpus, prefixLength };
}

interface ProtectionMarker {
  kind: string;
  closing: boolean;
}

function getProtectionMarker(node: Node): ProtectionMarker | null {
  if (node.nodeType === COMMENT_NODE) {
    const legacy = node.nodeValue?.match(/^LUMI_(MERMAID|CODE|KATEX)_(START|END)$/i);
    return legacy
      ? { kind: `comment-${legacy[1].toLowerCase()}`, closing: legacy[2].toUpperCase() === 'END' }
      : null;
  }
  if (node.nodeType !== ELEMENT_NODE) return null;
  const element = node as Element;
  if (element.tagName.toLowerCase() !== 'span') return null;
  const start = element.getAttribute('data-lumi-protect-start');
  if (start !== null) return { kind: start, closing: false };
  const end = element.getAttribute('data-lumi-protect-end');
  return end !== null ? { kind: end, closing: true } : null;
}

function scanDomCorpus(
  range: Range,
  format: 'markdown' | 'epub',
  prefixBoundary?: { node: Node; offset: number },
  collectNodes = false,
): RangeCorpusResult & { segments: TextNodeSegment[] } {
  const segments: TextNodeSegment[] = [];
  const empty = { corpus: '', prefixLength: 0, segments };
  if (range.collapsed) {
    return empty;
  }

  const root = range.commonAncestorContainer;
  const rootElement = root.nodeType === ELEMENT_NODE ? (root as Element) : root.parentElement;
  if (!rootElement) {
    return empty;
  }
  if (rootElement.closest('style, script')) return empty;
  if (isRenderDecorationElement(rootElement, format)) {
    return empty;
  }

  let corpus = '';
  let hasText = false;
  let pendingBlock = false;
  let prefixLength = 0;
  let boundaryRecorded = prefixBoundary === undefined;
  let activeProtection: string | null = null;

  const recordBoundary = (): void => {
    if (boundaryRecorded) return;
    // Materialize a pending block-boundary newline before recording: the
    // match corpus offsets the first selected character after that newline.
    if (hasText && pendingBlock) {
      corpus += '\n';
      pendingBlock = false;
    }
    prefixLength = corpus.length;
    boundaryRecorded = true;
  };

  const boundaryInside = (node: Node): boolean =>
    !boundaryRecorded &&
    prefixBoundary !== undefined &&
    (node === prefixBoundary.node || node.contains(prefixBoundary.node));

  const writeText = (value: string): void => {
    if (!value) return;
    if (hasText && pendingBlock) corpus += '\n';
    corpus += value;
    hasText = true;
    pendingBlock = false;
  };

  const intersectsRange = (node: Node): boolean => {
    try {
      return range.intersectsNode(node);
    } catch {
      return false;
    }
  };

  const appendTextNode = (text: Text): void => {
    const data = text.data;
    let start = 0;
    let end = data.length;
    if (text === range.startContainer) start = Math.min(Math.max(range.startOffset, 0), end);
    if (text === range.endContainer) end = Math.max(start, Math.min(range.endOffset, end));
    if (end <= start) return;

    if (!boundaryRecorded && prefixBoundary !== undefined && text === prefixBoundary.node) {
      const cut = Math.min(Math.max(prefixBoundary.offset, start), end);
      writeText(data.slice(start, cut));
      recordBoundary();
      writeText(data.slice(cut, end));
      return;
    }
    writeText(data.slice(start, end));
    if (collectNodes) {
      segments.push({ node: text, start: corpus.length - (end - start), end: corpus.length });
    }
  };

  const walk = (parent: Node): void => {
    if (!boundaryRecorded && prefixBoundary !== undefined && parent === prefixBoundary.node) {
      if (prefixBoundary.offset <= 0) recordBoundary();
    }
    let index = 0;
    for (let child = parent.firstChild; child; child = child.nextSibling, index++) {
      const marker = format === 'markdown' ? getProtectionMarker(child) : null;
      if (activeProtection !== null) {
        if (boundaryInside(child)) recordBoundary();
        if (marker?.closing && marker.kind === activeProtection) activeProtection = null;
        else if (child.nodeType === ELEMENT_NODE) walk(child);
      } else if (marker && !marker.closing) {
        activeProtection = marker.kind;
        if (intersectsRange(child)) writeText(SEARCH_BLOCK_SEPARATOR);
        if (boundaryInside(child)) recordBoundary();
      } else if (child.nodeType === TEXT_NODE) {
        if (intersectsRange(child)) appendTextNode(child as Text);
      } else if (child.nodeType === ELEMENT_NODE) {
        const element = child as Element;
        if (!intersectsRange(element)) continue;
        const tag = element.tagName.toLowerCase();
        if (tag === 'style' || tag === 'script') {
          if (boundaryInside(element)) recordBoundary();
        } else if (isProtectedElement(element, format)) {
          if (boundaryInside(element)) recordBoundary();
          if (hasText && pendingBlock) corpus += '\n';
          corpus += SEARCH_BLOCK_SEPARATOR;
          hasText = true;
          pendingBlock = false;
        } else if (isRenderDecorationElement(element, format)) {
          if (boundaryInside(element)) recordBoundary();
        } else if (BLOCK_TAGS.has(element.tagName.toLowerCase())) {
          if (hasText) pendingBlock = true;
          walk(element);
          if (hasText && activeProtection === null) pendingBlock = true;
        } else {
          walk(element);
        }
      }
      if (
        !boundaryRecorded &&
        prefixBoundary !== undefined &&
        parent === prefixBoundary.node &&
        prefixBoundary.offset === index + 1
      ) {
        recordBoundary();
      }
    }
  };

  // A boundary exactly at the range start means an empty prefix corpus.
  if (
    prefixBoundary !== undefined &&
    prefixBoundary.node === range.startContainer &&
    prefixBoundary.offset === range.startOffset
  ) {
    recordBoundary();
  }

  walk(rootElement);

  if (!boundaryRecorded) {
    prefixLength = corpus.length;
  }
  return { corpus, prefixLength, segments };
}

/**
 * Count the occurrences of targetText within a corpus string up to its end.
 *
 * C-15: targetText comes from selection.toString()/user input and is already
 * decoded text — decoding it again would turn a literal "&amp;" into "&" and
 * shift/zero the occurrence count. Only HTML corpora are entity-decoded, and
 * that happens exactly once in buildMatchCorpus/buildEntityMap.
 */
export function countMatchesInCorpus(corpus: string, targetText: string): number {
  const target = targetText.trim();
  if (!target) return 0;
  const escapedTarget = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+');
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
