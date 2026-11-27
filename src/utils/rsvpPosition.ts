import type { TextSelectionData } from '@/types/reader';
import type { ReaderViewportHandle } from '@/types/viewport';
import { buildTextNodeIndex } from '@/utils/documentStream';
import { SEARCH_BLOCK_SEPARATOR } from '@/utils/protectTokens';
import {
  getReaderPageStep,
  getReaderScrollMetrics,
  normalizeScrollRatio,
} from '@/utils/readerScroll';
import { forEachCorpusMatch } from '@/utils/textMatches';
import { getVisibleTextOffset } from '@/utils/ttsPosition';

export interface RsvpSource {
  text: string;
  startOffset: number;
  content: HTMLElement;
}

const EXCLUDED_TEXT =
  '[hidden], [aria-hidden="true"], [data-reader-fold-hidden], math, .katex, .footnote-backref';
const normalizeWhitespace = (text: string): string => text.replace(/\s+/gu, ' ').trim();

function getSelectionOffset(corpus: string, selection?: TextSelectionData): number | undefined {
  if (!selection) return undefined;
  const { range, text } = selection;
  if (
    range &&
    normalizeWhitespace(corpus.slice(range.startOffset, range.endOffset)) ===
      normalizeWhitespace(text)
  ) {
    return range.startOffset;
  }
  let remaining = selection.occurrenceIndex ?? 0;
  let offset: number | undefined;
  forEachCorpusMatch(corpus, text, start => {
    if (remaining-- === 0) offset = start;
  });
  return offset;
}

function getViewportMetrics(viewport: ReaderViewportHandle, container: HTMLElement) {
  return getReaderScrollMetrics(
    container,
    viewport.readingMode === 'paginated' ? 'horizontal' : 'vertical',
  );
}

/** Snapshot the live corpus at launch. Its coordinates match TextSelectionData and the DOM index. */
export function captureRsvpSource(
  viewport: ReaderViewportHandle,
  selection?: TextSelectionData,
): RsvpSource | null {
  const container = viewport.getScrollContainer();
  const content = viewport.getContentElement();
  if (!container || !content || content.hidden) return null;
  const { corpus, segments } = buildTextNodeIndex(content, viewport.format);
  const bounds = container.getBoundingClientRect();
  const hasLayout = bounds.width > 0 && bounds.height > 0;
  let startOffset = getSelectionOffset(corpus, selection);
  let end = 0;
  const parts: string[] = [];
  for (const segment of segments) {
    const { node, start } = segment;
    const excluded = node.parentElement?.closest(EXCLUDED_TEXT);
    if (startOffset === undefined && hasLayout && !excluded && node.data.trim()) {
      const visibleOffset = getVisibleTextOffset(node, bounds);
      if (visibleOffset != null) startOffset = start + visibleOffset;
    }
    // Mask invisible text and normalize inline line breaks without changing selection offsets.
    parts.push(
      corpus.slice(end, start).replaceAll(SEARCH_BLOCK_SEPARATOR, '\n'),
      excluded ? ' '.repeat(node.length) : node.data.replace(/[\r\n]/gu, ' '),
    );
    end = segment.end;
  }
  const text = parts.join('');
  const { offset, extent, size } = getViewportMetrics(viewport, container);
  const fallbackRatio =
    size > 0 ? normalizeScrollRatio(offset / (extent + size)) : viewport.getScrollRatio();
  return text.trim()
    ? { text, startOffset: startOffset ?? Math.floor(text.length * fallbackRatio), content }
    : null;
}

/** Resolve the displayed word in the current layout, including its column in paginated mode. */
export function getRsvpTargetRatio(
  viewport: ReaderViewportHandle,
  source: RsvpSource,
  charOffset: number,
): number | undefined {
  const container = viewport.getScrollContainer();
  const { content } = source;
  if (
    !container ||
    viewport.getContentElement() !== content ||
    !content.isConnected ||
    content.hidden
  )
    return undefined;
  const { extent, offset, horizontal } = getViewportMetrics(viewport, container);
  if (extent <= 0) return undefined;

  // Highlight wrappers can be replaced while the modal is open, so resolve fresh Text nodes.
  const { segments } = buildTextNodeIndex(content, viewport.format);
  const segment = segments.find(item => item.start <= charOffset && charOffset < item.end);
  if (!segment) return undefined;
  const range = content.ownerDocument.createRange();
  const start = charOffset - segment.start;
  range.setStart(segment.node, start);
  range.setEnd(segment.node, start + 1);
  const rect = Array.from(range.getClientRects?.() ?? []).find(
    box => box.width > 0 && box.height > 0,
  );
  if (!rect) return normalizeScrollRatio(charOffset / source.text.length);

  const bounds = container.getBoundingClientRect();
  const coordinate = offset + (horizontal ? rect.left - bounds.left : rect.top - bounds.top);
  const pageStep = horizontal ? getReaderPageStep(container, content) : 0;
  const target = pageStep > 0 ? Math.floor((coordinate + 0.5) / pageStep) * pageStep : coordinate;
  return normalizeScrollRatio(target / extent);
}
