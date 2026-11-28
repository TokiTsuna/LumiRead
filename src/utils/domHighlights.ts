import type { Highlight } from '@/types/reader';
import { buildTextNodeIndex, MAX_HIGHLIGHT_TEXT_LENGTH } from '@/utils/documentStream';
import type { TextNodeIndex, TextNodeSegment } from '@/utils/documentStream';
import {
  forEachCorpusMatch,
  forEachTextMatch,
  normalizeSearchQuery,
  type CorpusMatch,
  type SearchOptions,
} from '@/utils/textMatches';

interface DecorationRange {
  start: number;
  end: number;
  highlight?: Highlight;
  searchIndex?: number;
  searchCurrent?: boolean;
}

interface VisibleRange extends DecorationRange {
  owner: DecorationRange;
}

type SelectionPoint =
  { corpusOffset: number } | { node: Node; offset: number; before?: ChildNode | null };

export interface ResolvedDomRange {
  startOffset: number;
  endOffset: number;
  text: string;
}

export interface TextDecorationLayer {
  readonly sourceCorpus?: string;
  readonly index: TextNodeIndex;
  readonly stats?: {
    readonly highlightMatchRuns: number;
    readonly searchMatchRuns: number;
  };
  update(
    highlights: Highlight[],
    query?: string,
    expectedMatchCount?: number,
    searchOptions?: SearchOptions,
    searchRanges?: readonly CorpusMatch[],
    textRange?: CorpusMatch,
    activeIndex?: number,
  ): void;
  clear(): void;
  /** 基于实时维护的 offsets WeakMap 在 O(1) 内反查 DOM 端点对应的语料偏移（兼容 splitText/<mark>）。 */
  resolveDomPoint(node: Node, offset: number, bias?: 'start' | 'end'): number | null;
  resolveDomRange(range: Range): ResolvedDomRange | null;
}

const COLORS = new Set(['yellow', 'green', 'blue', 'pink', 'purple']);
export const TEXT_DECORATIONS_CHANGE_EVENT = 'lumi-text-decorations-change';

function matchHighlights(corpus: string, highlights: Highlight[]): DecorationRange[] {
  const valid = highlights.filter(h => h.text.trim() && h.text.length <= MAX_HIGHLIGHT_TEXT_LENGTH);
  if (valid.length === 0) return [];
  const occurrences = new Int32Array(valid.length);
  const ranges: DecorationRange[] = [];
  forEachTextMatch(
    corpus,
    valid.map(h => h.text.trim()),
    (pattern, start, end) => {
      const highlight = valid[pattern];
      const occurrence = occurrences[pattern]++;
      if (highlight.occurrenceIndex === undefined || highlight.occurrenceIndex === occurrence) {
        ranges.push({ start, end, highlight });
      }
    },
  );
  return ranges;
}

function matchSearch(
  index: TextNodeIndex,
  query: string,
  limit: number,
  options?: SearchOptions,
  precomputed?: readonly CorpusMatch[],
  textRange?: CorpusMatch,
  extraIndex?: number,
): DecorationRange[] {
  if (!query) return [];
  const { corpus, segments } = index;
  if (precomputed) {
    const ranges = precomputed.slice(0, limit).map(({ start, end }, searchIndex) => ({
      start,
      end,
      searchIndex,
    }));
    const extra = extraIndex === undefined ? undefined : precomputed[extraIndex];
    if (extra && extraIndex !== undefined) ranges.push({ ...extra, searchIndex: extraIndex });
    return ranges;
  }
  const ranges: DecorationRange[] = [];
  let searchIndex = 0;
  const offset = textRange?.start ?? 0;
  const blockBreaks: number[] | undefined = options?.regex ? [] : undefined;
  if (blockBreaks) {
    let previousEnd = 0;
    for (const segment of segments) {
      for (
        let i = Math.max(previousEnd, offset);
        i < segment.start && i < (textRange?.end ?? corpus.length);
        i++
      ) {
        if (corpus[i] === '\n') blockBreaks.push(i - offset);
      }
      previousEnd = segment.end;
    }
  }
  forEachCorpusMatch(
    textRange ? corpus.slice(offset, textRange.end) : corpus,
    query,
    (start, end) => {
      if (searchIndex < limit || searchIndex === extraIndex)
        ranges.push({ start: start + offset, end: end + offset, searchIndex });
      searchIndex++;
    },
    options,
    blockBreaks,
  );
  return ranges;
}

function sameHighlights(previous: Highlight[] | null, next: Highlight[]): boolean {
  if (previous === next) return true;
  if (!previous || previous.length !== next.length) return false;
  for (let i = 0; i < previous.length; i++) {
    const a = previous[i];
    const b = next[i];
    if (
      a.id !== b.id ||
      a.text !== b.text ||
      a.color !== b.color ||
      a.note !== b.note ||
      a.occurrenceIndex !== b.occurrenceIndex ||
      a.createdAt !== b.createdAt
    ) {
      return false;
    }
  }
  return true;
}

function sameLocalRanges(
  a: DecorationRange[] | undefined,
  b: DecorationRange[] | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i];
    const y = b[i];
    if (
      x.start !== y.start ||
      x.end !== y.end ||
      x.searchIndex !== y.searchIndex ||
      x.searchCurrent !== y.searchCurrent ||
      x.highlight?.id !== y.highlight?.id ||
      x.highlight?.color !== y.highlight?.color ||
      x.highlight?.note !== y.highlight?.note
    ) {
      return false;
    }
  }
  return true;
}

/** A priority heap keeps many overlapping annotations from requiring pairwise clipping. */
function visibleRanges(ranges: DecorationRange[]): VisibleRange[] {
  if (ranges.length === 0) return [];
  ranges.sort(
    (a, b) =>
      Number(b.searchIndex !== undefined) - Number(a.searchIndex !== undefined) ||
      (b.highlight?.createdAt ?? 0) - (a.highlight?.createdAt ?? 0) ||
      a.start - b.start ||
      b.end - a.end,
  );
  const starts = ranges
    .map((range, rank) => ({ range, rank }))
    .sort((a, b) => a.range.start - b.range.start);
  const boundaries = [...new Set(ranges.flatMap(range => [range.start, range.end]))].sort(
    (a, b) => a - b,
  );
  const heap: number[] = [];
  const push = (rank: number): void => {
    let child = heap.length;
    heap.push(rank);
    while (child > 0) {
      const parent = (child - 1) >>> 1;
      if (heap[parent] <= rank) break;
      heap[child] = heap[parent];
      child = parent;
    }
    heap[child] = rank;
  };
  const pop = (): void => {
    const last = heap.pop();
    if (!heap.length || last === undefined) return;
    let parent = 0;
    while (parent * 2 + 1 < heap.length) {
      let child = parent * 2 + 1;
      if (child + 1 < heap.length && heap[child + 1] < heap[child]) child++;
      if (last <= heap[child]) break;
      heap[parent] = heap[child];
      parent = child;
    }
    heap[parent] = last;
  };
  const result: VisibleRange[] = [];
  let next = 0;
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = boundaries[i];
    const end = boundaries[i + 1];
    while (next < starts.length && starts[next].range.start <= start) push(starts[next++].rank);
    while (heap.length && ranges[heap[0]].end <= start) pop();
    const owner = ranges[heap[0]];
    if (!owner) continue;
    const previous = result.at(-1);
    if (previous?.owner === owner && previous.end === start) previous.end = end;
    else result.push({ ...owner, start, end, owner });
  }
  return result;
}

function makeMark(document: Document, range: DecorationRange): HTMLElement {
  const mark = document.createElement('mark');
  if (range.highlight) {
    const highlight = range.highlight;
    const color = COLORS.has(highlight.color) ? highlight.color : 'yellow';
    mark.className = `hl-${color} cursor-pointer transition-all`;
    mark.dataset.highlightId = highlight.id;
    mark.title = highlight.note || '高亮标记';
  } else {
    mark.className = 'search-highlight';
    mark.dataset.searchIndex = String(range.searchIndex);
    if (range.searchCurrent) mark.dataset.searchCurrent = '';
  }
  return mark;
}

/**
 * The corpus and original Text references belong to one mounted body. Only
 * changed segments are split/restored; headings, task inputs and hydrated diagrams stay put.
 */
export function createTextDecorationLayer(
  root: HTMLElement,
  format: 'markdown' | 'epub' = 'markdown',
  sourceCorpus?: string,
  convert?: (text: string) => string,
): TextDecorationLayer {
  const index = buildTextNodeIndex(root, format);
  const patches = new Map<TextNodeSegment, Text[]>();
  const segmentMarks = new Map<TextNodeSegment, HTMLElement[]>();
  const appliedRanges = new Map<TextNodeSegment, DecorationRange[]>();
  const ownedMarks = new Set<HTMLElement>();
  const offsets = new WeakMap<Node, number>();
  index.segments.forEach(segment => offsets.set(segment.node, segment.start));

  let cachedHighlights: Highlight[] | null = null;
  let cachedHighlightRanges: DecorationRange[] = [];
  let cachedQuery = '';
  let cachedOptionsKey = 0;
  let cachedPrecomputed: readonly CorpusMatch[] | undefined;
  let cachedTextRange: CorpusMatch | undefined;
  let cachedActiveIndex: number | undefined;
  let cachedExtraIndex: number | undefined;
  let cachedExpectedMatchCount: number | undefined = undefined;
  let cachedSearchRanges: DecorationRange[] = [];
  let initialized = false;
  const stats = { highlightMatchRuns: 0, searchMatchRuns: 0 };

  const restoreSegment = (segment: TextNodeSegment): void => {
    const marks = segmentMarks.get(segment);
    if (marks) {
      for (const mark of marks) {
        mark.replaceWith(...Array.from(mark.childNodes));
        ownedMarks.delete(mark);
      }
      segmentMarks.delete(segment);
    }
    const pieces = patches.get(segment);
    if (pieces) {
      // Coalesce only our splits. parent.normalize() could merge untouched
      // indexed siblings and invalidate their cached Text references.
      segment.node.appendData(pieces.map(piece => piece.data).join(''));
      for (const piece of pieces) {
        offsets.delete(piece);
        piece.remove();
      }
      patches.delete(segment);
    }
    offsets.set(segment.node, segment.start);
    appliedRanges.delete(segment);
  };

  const applySegment = (segment: TextNodeSegment, entries: DecorationRange[]): void => {
    let remainder = segment.node;
    let cursor = 0;
    const pieces: Text[] = [];
    const marks: HTMLElement[] = [];
    patches.set(segment, pieces);
    segmentMarks.set(segment, marks);
    appliedRanges.set(segment, entries);
    offsets.set(segment.node, segment.start);

    for (const range of entries) {
      const text = remainder.splitText(range.start - cursor);
      const tail = text.splitText(range.end - range.start);
      pieces.push(text, tail);
      offsets.set(text, segment.start + range.start);
      offsets.set(tail, segment.start + range.end);
      const mark = makeMark(root.ownerDocument, range);
      text.before(mark);
      mark.append(text);
      marks.push(mark);
      ownedMarks.add(mark);
      remainder = tail;
      cursor = range.end;
    }
  };

  const findFirstIndexedText = (node: Node): Text | null => {
    if (node.nodeType === 3) return offsets.has(node) ? (node as Text) : null;
    for (let child = node.firstChild; child; child = child.nextSibling) {
      const found = findFirstIndexedText(child);
      if (found) return found;
    }
    return null;
  };

  const findLastIndexedText = (node: Node): Text | null => {
    if (node.nodeType === 3) return offsets.has(node) ? (node as Text) : null;
    for (let child = node.lastChild; child; child = child.previousSibling) {
      const found = findLastIndexedText(child);
      if (found) return found;
    }
    return null;
  };

  const resolveDomPoint = (
    node: Node,
    offset: number,
    bias: 'start' | 'end' = 'start',
  ): number | null => {
    if (node.nodeType === 3) {
      const start = offsets.get(node);
      if (start === undefined) return null;
      return start + Math.max(0, Math.min(offset, (node as Text).length));
    }
    if (node.nodeType !== 1 || !root.contains(node)) return null;
    const childNodes = node.childNodes;
    const idx = Math.max(0, Math.min(offset, childNodes.length));
    if (bias === 'start') {
      for (let i = idx; i < childNodes.length; i++) {
        const text = findFirstIndexedText(childNodes[i]);
        if (text) return offsets.get(text) ?? null;
      }
      for (let i = idx - 1; i >= 0; i--) {
        const text = findLastIndexedText(childNodes[i]);
        if (text) {
          const start = offsets.get(text);
          return start !== undefined ? start + text.length : null;
        }
      }
      return null;
    }
    for (let i = idx - 1; i >= 0; i--) {
      const text = findLastIndexedText(childNodes[i]);
      if (text) {
        const start = offsets.get(text);
        return start !== undefined ? start + text.length : null;
      }
    }
    for (let i = idx; i < childNodes.length; i++) {
      const text = findFirstIndexedText(childNodes[i]);
      if (text) return offsets.get(text) ?? null;
    }
    return null;
  };

  const resolveDomRange = (range: Range): ResolvedDomRange | null => {
    const startOffset = resolveDomPoint(range.startContainer, range.startOffset, 'start');
    const endOffset = resolveDomPoint(range.endContainer, range.endOffset, 'end');
    if (startOffset === null || endOffset === null || endOffset < startOffset) return null;
    return {
      startOffset,
      endOffset,
      text: index.corpus.slice(startOffset, endOffset),
    };
  };

  const savePoint = (node: Node, offset: number): SelectionPoint => {
    const start = offsets.get(node);
    if (start !== undefined) return { corpusOffset: start + offset };
    if (node.nodeType !== 1) return { node, offset };
    const before = node.childNodes.item(offset);
    const nextStart = before ? offsets.get(before) : undefined;
    if (nextStart !== undefined) return { corpusOffset: nextStart };
    const ownedMark = ownedMarks.has(node as HTMLElement)
      ? (node as HTMLElement)
      : before && ownedMarks.has(before as HTMLElement)
        ? (before as HTMLElement)
        : undefined;
    if (ownedMark) {
      const text = ownedMark.firstChild;
      const textStart = text ? offsets.get(text) : undefined;
      if (text && textStart !== undefined) {
        return {
          corpusOffset:
            textStart + (node === ownedMark && !before ? (text.textContent?.length ?? 0) : 0),
        };
      }
    }
    // Base elements survive local decorations. Keep their child boundary by
    // identity so select-all also retains protected code and formula content.
    return { node, offset, before };
  };

  const selectionOffsets = (): { anchor: SelectionPoint; focus: SelectionPoint } | null => {
    const selection = root.ownerDocument.getSelection();
    const { anchorNode, focusNode } = selection ?? {};
    if (
      !selection ||
      !anchorNode ||
      !focusNode ||
      !root.contains(anchorNode) ||
      !root.contains(focusNode)
    )
      return null;
    return {
      anchor: savePoint(anchorNode, selection.anchorOffset),
      focus: savePoint(focusNode, selection.focusOffset),
    };
  };

  /** 二分查找定位包含 offset 的 TextNodeSegment（O(log S)），再在局部拆分片中定位精确 Text 节点。 */
  const pointAt = (offset: number): { node: Text; offset: number } | undefined => {
    const segments = index.segments;
    let lo = 0;
    let hi = segments.length - 1;
    let found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      const seg = segments[mid];
      if (offset < seg.start) {
        hi = mid - 1;
      } else if (offset > seg.end) {
        lo = mid + 1;
      } else {
        found = mid;
        break;
      }
    }
    if (found < 0) return undefined;
    const segment = segments[found];
    const pieces = patches.get(segment);
    if (!pieces) {
      const start = offsets.get(segment.node);
      if (start !== undefined && offset >= start && offset <= start + segment.node.length) {
        return { node: segment.node, offset: offset - start };
      }
      return undefined;
    }
    const candidates = [segment.node, ...pieces];
    for (let i = 0; i < candidates.length; i++) {
      const node = candidates[i];
      const start = offsets.get(node);
      if (start !== undefined && offset >= start && offset <= start + node.length) {
        return { node, offset: offset - start };
      }
    }
    return undefined;
  };

  const restorePoint = (point: SelectionPoint): { node: Node; offset: number } | undefined => {
    if ('corpusOffset' in point) return pointAt(point.corpusOffset);
    if (!root.contains(point.node)) return undefined;
    const offset =
      point.before === undefined
        ? point.offset
        : point.before === null
          ? point.node.childNodes.length
          : Array.from(point.node.childNodes).indexOf(point.before);
    return offset < 0 ? undefined : { node: point.node, offset };
  };

  const applyIncremental = (nextBySegment: Map<TextNodeSegment, DecorationRange[]>): void => {
    const toRestore: TextNodeSegment[] = [];
    const toApply: Array<[TextNodeSegment, DecorationRange[]]> = [];

    for (const [segment, prevEntries] of appliedRanges) {
      const nextEntries = nextBySegment.get(segment);
      if (!sameLocalRanges(prevEntries, nextEntries)) {
        toRestore.push(segment);
        if (nextEntries && nextEntries.length > 0) {
          toApply.push([segment, nextEntries]);
        }
      }
    }
    for (const [segment, nextEntries] of nextBySegment) {
      if (!appliedRanges.has(segment) && nextEntries.length > 0) {
        toApply.push([segment, nextEntries]);
      }
    }

    if (toRestore.length === 0 && toApply.length === 0) return;

    const selection = selectionOffsets();
    for (const segment of toRestore) restoreSegment(segment);
    for (const [segment, entries] of toApply) applySegment(segment, entries);
    if (selection) {
      const anchor = restorePoint(selection.anchor);
      const focus = restorePoint(selection.focus);
      if (anchor && focus)
        root.ownerDocument
          .getSelection()
          ?.setBaseAndExtent(anchor.node, anchor.offset, focus.node, focus.offset);
    }
    const EventConstructor = root.ownerDocument.defaultView?.Event;
    if (EventConstructor)
      root.dispatchEvent(new EventConstructor(TEXT_DECORATIONS_CHANGE_EVENT, { bubbles: true }));
  };

  const groupBySegment = (ranges: VisibleRange[]): Map<TextNodeSegment, DecorationRange[]> => {
    const bySegment = new Map<TextNodeSegment, DecorationRange[]>();
    let segmentIndex = 0;
    const segments = index.segments;
    for (const range of ranges) {
      while (segmentIndex < segments.length && segments[segmentIndex].end <= range.start)
        segmentIndex++;
      for (let i = segmentIndex; i < segments.length; i++) {
        const segment = segments[i];
        if (segment.start >= range.end) break;
        const start = Math.max(range.start, segment.start);
        const end = Math.min(range.end, segment.end);
        if (start >= end) continue;
        const local: DecorationRange = {
          ...range,
          start: start - segment.start,
          end: end - segment.start,
        };
        const entries = bySegment.get(segment);
        if (entries) entries.push(local);
        else bySegment.set(segment, [local]);
      }
    }
    return bySegment;
  };

  return {
    index,
    sourceCorpus,
    stats,
    resolveDomPoint,
    resolveDomRange,
    update(highlights, query, expectedMatchCount, options, precomputed, textRange, activeIndex) {
      const normalizedQuery = normalizeSearchQuery(query ?? '', options);
      const optionsKey =
        Number(Boolean(options?.caseSensitive)) |
        (Number(Boolean(options?.wholeWord)) << 1) |
        (Number(Boolean(options?.regex)) << 2) |
        (Number(options?.scope === 'chapter') << 3);
      const hlChanged = !initialized || !sameHighlights(cachedHighlights, highlights);
      const limit = format === 'epub' ? Infinity : (expectedMatchCount ?? 60);
      const extraIndex =
        activeIndex !== undefined && activeIndex >= limit ? activeIndex : undefined;
      const searchChanged =
        !initialized ||
        normalizedQuery !== cachedQuery ||
        optionsKey !== cachedOptionsKey ||
        precomputed !== cachedPrecomputed ||
        textRange !== cachedTextRange ||
        extraIndex !== cachedExtraIndex ||
        expectedMatchCount !== cachedExpectedMatchCount;
      if (!hlChanged && !searchChanged && activeIndex === cachedActiveIndex) return;
      cachedActiveIndex = activeIndex;

      initialized = true;
      if (hlChanged) {
        cachedHighlights = highlights.slice();
        cachedHighlightRanges = matchHighlights(sourceCorpus ?? index.corpus, highlights);
        if (sourceCorpus !== undefined && convert) {
          // Original occurrences stay anchored even when several spellings collapse together.
          const anchored = new Set(cachedHighlightRanges.map(range => range.highlight?.id));
          const remaining = highlights
            .filter(h => !anchored.has(h.id))
            .map(h => ({ ...h, text: convert(h.text) }));
          cachedHighlightRanges.push(...matchHighlights(index.corpus, remaining));
        }
        stats.highlightMatchRuns++;
      }
      if (searchChanged) {
        cachedQuery = normalizedQuery;
        cachedOptionsKey = optionsKey;
        cachedPrecomputed = precomputed;
        cachedTextRange = textRange;
        cachedExtraIndex = extraIndex;
        cachedExpectedMatchCount = expectedMatchCount;
        cachedSearchRanges = matchSearch(
          index,
          normalizedQuery,
          limit,
          options,
          precomputed,
          textRange,
          extraIndex,
        );
        stats.searchMatchRuns++;
      }

      const combined = [
        ...cachedHighlightRanges,
        ...cachedSearchRanges.map(range =>
          range.searchIndex === activeIndex ? { ...range, searchCurrent: true } : range,
        ),
      ];
      applyIncremental(groupBySegment(visibleRanges(combined)));
    },
    clear() {
      cachedHighlights = null;
      cachedHighlightRanges = [];
      cachedQuery = '';
      cachedOptionsKey = 0;
      cachedPrecomputed = undefined;
      cachedTextRange = undefined;
      cachedActiveIndex = undefined;
      cachedExtraIndex = undefined;
      cachedExpectedMatchCount = undefined;
      cachedSearchRanges = [];
      initialized = false;
      applyIncremental(new Map());
    },
  };
}
