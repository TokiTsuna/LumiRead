import { decodeHtmlEntities, HTML_TAG_SPLIT_REGEX } from './htmlUtils';
import {
  isProtectedElement,
  replaceProtectedBlocks,
  SEARCH_BLOCK_SEPARATOR,
} from './protectTokens';
import { MAX_MATCH_PATTERN_LENGTH } from './textMatches';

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

export function containsBlockTag(tags: string[]): boolean {
  for (const tag of tags) {
    const match = tag.match(/^<\/?([a-zA-Z0-9]+)/);
    if (match && BLOCK_TAGS.has(match[1].toLowerCase())) {
      return true;
    }
  }
  return false;
}

export const NON_CONTENT_BLOCK_PATTERN =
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

const DECORATION_HINT_MARKDOWN = /data-lumi-decoration|heading-anchor|footnote-backref/i;
const DECORATION_HINT_EPUB = /data-lumi-decoration/i;
const ATTRIBUTE_PATTERN = /([^\s=/>]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

/** Preserve nested decorations as one unit, including elements added by viewer controls. */
export function replaceRenderDecorations(
  html: string,
  replacement: (block: string) => string,
  format: 'markdown' | 'epub',
): string {
  const hint = format === 'markdown' ? DECORATION_HINT_MARKDOWN : DECORATION_HINT_EPUB;
  if (!hint.test(html)) return html;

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
    if (!tagMatch || closing || !hint.test(segment)) {
      result.push(segment);
      continue;
    }
    const attributes = new Map<string, string>();
    const attributeText = segment.slice(tagMatch[0].length);
    ATTRIBUTE_PATTERN.lastIndex = 0;
    for (const attribute of attributeText.matchAll(ATTRIBUTE_PATTERN)) {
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
export interface SearchHeading {
  id: string;
  offset: number;
}

interface MatchCorpusOffsets {
  headings?: SearchHeading[];
  blockBreaks?: number[];
}

export function buildMatchCorpus(
  html: string,
  format: 'markdown' | 'epub' = 'markdown',
  offsets?: MatchCorpusOffsets,
): string {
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
      offsets?.blockBreaks?.push(corpus.length);
      corpus += '\n';
    }
    if (offsets?.headings) {
      for (const tag of pendingTags) {
        const heading = /^<h[1-6]\s[^>]*?\sdata-heading-id="([^"]+)"/i.exec(tag);
        if (heading)
          offsets.headings.push({ id: decodeHtmlEntities(heading[1]), offset: corpus.length });
      }
    }
    corpus += decoded;
    pendingTags = [];
  }

  return corpus;
}

export function getTextChapterRange(
  corpus: string,
  headings: readonly SearchHeading[] = [],
  activeId?: string | null,
): { start: number; end: number; index: number } {
  const index = Math.max(
    0,
    headings.findIndex(heading => heading.id === activeId),
  );
  return {
    index,
    start: index === 0 ? 0 : headings[index].offset,
    end: headings[index + 1]?.offset ?? corpus.length,
  };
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
  const { corpus, segments } = scanDomCorpus(null, format, undefined, true, root);
  return { corpus, segments };
}

/** Build selection offsets without cloning, serializing or reparsing body HTML. */
export function buildCorpusFromRange(
  range: Range,
  format: 'markdown' | 'epub' = 'markdown',
  prefixBoundary?: { node: Node; offset: number },
): RangeCorpusResult {
  const { corpus, prefixLength } = scanDomCorpus(range, format, prefixBoundary, false);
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
  range: Range | null,
  format: 'markdown' | 'epub',
  prefixBoundary?: { node: Node; offset: number },
  fullRoot = false,
  explicitRoot?: Element,
): RangeCorpusResult & { segments: TextNodeSegment[] } {
  const segments: TextNodeSegment[] = [];
  const empty = { corpus: '', prefixLength: 0, segments };
  if (!fullRoot && (!range || range.collapsed)) {
    return empty;
  }

  const root = explicitRoot ?? range!.commonAncestorContainer;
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
    if (fullRoot) return true;
    try {
      return range!.intersectsNode(node);
    } catch {
      return false;
    }
  };

  const appendTextNode = (text: Text): void => {
    const data = text.data;
    let start = 0;
    let end = data.length;
    if (!fullRoot && range) {
      if (text === range.startContainer) start = Math.min(Math.max(range.startOffset, 0), end);
      if (text === range.endContainer) end = Math.max(start, Math.min(range.endOffset, end));
    }
    if (end <= start) return;

    if (!boundaryRecorded && prefixBoundary !== undefined && text === prefixBoundary.node) {
      const cut = Math.min(Math.max(prefixBoundary.offset, start), end);
      writeText(data.slice(start, cut));
      recordBoundary();
      writeText(data.slice(cut, end));
      return;
    }
    writeText(data.slice(start, end));
    if (fullRoot) {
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
        } else if (BLOCK_TAGS.has(tag)) {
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
    !fullRoot &&
    range &&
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

export {
  injectHighlightsSafely,
  type HighlightInjectionOptions,
} from '@/utils/legacyHighlightInjection';
