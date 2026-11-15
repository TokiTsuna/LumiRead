import type { Highlight } from '@/types/reader';
import { buildTextNodeIndex, MAX_HIGHLIGHT_TEXT_LENGTH } from '@/utils/documentStream';
import type { TextNodeIndex, TextNodeSegment } from '@/utils/documentStream';
import { forEachCorpusMatch, forEachTextMatch } from '@/utils/textMatches';

interface DecorationRange {
  start: number;
  end: number;
  highlight?: Highlight;
  searchIndex?: number;
}

interface VisibleRange extends DecorationRange {
  owner: DecorationRange;
}

type SelectionPoint =
  { corpusOffset: number } | { node: Node; offset: number; before?: ChildNode | null };

export interface TextDecorationLayer {
  readonly index: TextNodeIndex;
  update(highlights: Highlight[], query?: string, expectedMatchCount?: number): void;
  clear(): void;
}

const COLORS = new Set(['yellow', 'green', 'blue', 'pink', 'purple']);
export const TEXT_DECORATIONS_CHANGE_EVENT = 'lumi-text-decorations-change';

function matchDecorations(
  corpus: string,
  highlights: Highlight[],
  query: string | undefined,
  format: 'markdown' | 'epub',
  expectedMatchCount: number | undefined,
): DecorationRange[] {
  const valid = highlights.filter(h => h.text.trim() && h.text.length <= MAX_HIGHLIGHT_TEXT_LENGTH);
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
  const limit = format === 'epub' ? Infinity : (expectedMatchCount ?? 60);
  let searchIndex = 0;
  forEachCorpusMatch(corpus, query ?? '', (start, end) => {
    if (searchIndex < limit) ranges.push({ start, end, searchIndex });
    searchIndex++;
  });
  return ranges;
}

/** A priority heap keeps many overlapping annotations from requiring pairwise clipping. */
function visibleRanges(ranges: DecorationRange[]): VisibleRange[] {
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
  }
  return mark;
}

/**
 * The corpus and original Text references belong to one mounted body. Only
 * matched text is split; headings, task inputs and hydrated diagrams stay put.
 */
export function createTextDecorationLayer(
  root: HTMLElement,
  format: 'markdown' | 'epub' = 'markdown',
): TextDecorationLayer {
  const index = buildTextNodeIndex(root, format);
  const patches = new Map<TextNodeSegment, Text[]>();
  const marks: HTMLElement[] = [];
  const offsets = new WeakMap<Node, number>();
  index.segments.forEach(segment => offsets.set(segment.node, segment.start));

  const restoreText = (): void => {
    for (const mark of marks) mark.replaceWith(...Array.from(mark.childNodes));
    marks.length = 0;
    for (const [segment, pieces] of patches) {
      // Coalesce only our splits. parent.normalize() could merge untouched
      // indexed siblings and invalidate their cached Text references.
      segment.node.appendData(pieces.map(piece => piece.data).join(''));
      for (const piece of pieces) piece.remove();
    }
    patches.clear();
  };

  const savePoint = (node: Node, offset: number): SelectionPoint => {
    const start = offsets.get(node);
    if (start !== undefined) return { corpusOffset: start + offset };
    if (node.nodeType !== 1) return { node, offset };
    const before = node.childNodes.item(offset);
    const nextStart = before ? offsets.get(before) : undefined;
    if (nextStart !== undefined) return { corpusOffset: nextStart };
    const ownedMark = marks.find(mark => mark === node || mark === before);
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

  const pointAt = (offset: number): { node: Text; offset: number } | undefined => {
    for (const segment of index.segments) {
      if (segment.end < offset || segment.start > offset) continue;
      for (const node of [segment.node, ...(patches.get(segment) ?? [])]) {
        const start = offsets.get(node)!;
        if (offset >= start && offset <= start + node.length)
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

  const mutate = (apply: () => void): void => {
    const selection = selectionOffsets();
    restoreText();
    apply();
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

  const decorate = (ranges: VisibleRange[]): void => {
    let segmentIndex = 0;
    const bySegment = new Map<TextNodeSegment, DecorationRange[]>();
    for (const range of ranges) {
      while (
        segmentIndex < index.segments.length &&
        index.segments[segmentIndex].end <= range.start
      )
        segmentIndex++;
      for (let i = segmentIndex; i < index.segments.length; i++) {
        const segment = index.segments[i];
        if (segment.start >= range.end) break;
        const start = Math.max(range.start, segment.start);
        const end = Math.min(range.end, segment.end);
        if (start >= end) continue;
        const local = { ...range, start: start - segment.start, end: end - segment.start };
        const entries = bySegment.get(segment);
        if (entries) entries.push(local);
        else bySegment.set(segment, [local]);
      }
    }
    for (const [segment, entries] of bySegment) {
      let remainder = segment.node;
      let cursor = 0;
      const pieces: Text[] = [];
      patches.set(segment, pieces);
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
        remainder = tail;
        cursor = range.end;
      }
    }
  };

  return {
    index,
    update: (highlights, query, expectedMatchCount) =>
      mutate(() => {
        decorate(
          visibleRanges(
            matchDecorations(index.corpus, highlights, query, format, expectedMatchCount),
          ),
        );
      }),
    clear: () => mutate(() => {}),
  };
}
