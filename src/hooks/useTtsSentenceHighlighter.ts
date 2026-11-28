import { use, useContext, useEffect, useMemo, useRef, type RefObject } from 'react';
import { TTSContext, TTSStoreContext } from '@/contexts/TTSContext';
import { splitTextIntoSentences, type TtsState } from '@/services/tts';
import { revealFoldScope } from '@/utils/readerNavigation';
import { scrollReaderElement } from '@/utils/readerScroll';
import { walkReadingTextNodes } from '@/utils/ttsPosition';

interface UseTtsSentenceHighlighterOptions {
  contentRef: RefObject<HTMLElement | null>;
  containerRef: RefObject<HTMLElement | null>;
  contentVersion?: string;
  chapterIndex?: number;
  isPaginated?: boolean;
  goToPage?: (page: number) => void;
  /** Standalone viewers/tests can supply state without a TTSProvider. */
  ttsState?: TtsState;
}

interface TextSpan {
  node: Text;
  start: number;
  end: number;
}

/** 轻量级句子偏移描述符：不常驻实时 DOM Range，避免每次 DOM 变更触发数千 Range 重排。 */
interface SentenceDescriptor {
  start: number;
  end: number;
  blockEl: HTMLElement;
}

interface IndexedDocument {
  root: HTMLElement;
  version?: string;
  sentences: readonly string[];
  textStartOffset: number;
  spans: TextSpan[];
  targets: (SentenceDescriptor | null)[];
}

const BLOCK_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, h5, h6, td, th, div, section';
const compact = (text: string): string => text.replace(/\s+/gu, '');

function rawOffset(text: string, compactOffset: number): number {
  let count = 0;
  for (let offset = 0; offset < text.length; offset++) {
    if (/\s/u.test(text[offset])) continue;
    if (count++ === compactOffset) return offset;
  }
  return text.length;
}

/** 二分定位包含指定紧凑偏移的 TextSpan。 */
function findSpanIndex(
  spans: readonly TextSpan[],
  compactOffset: number,
  exclusiveEnd = false,
): number {
  let lo = 0;
  let hi = spans.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    const span = spans[mid];
    if (exclusiveEnd ? compactOffset <= span.start : compactOffset < span.start) {
      hi = mid - 1;
    } else if (exclusiveEnd ? compactOffset > span.end : compactOffset >= span.end) {
      lo = mid + 1;
    } else {
      return mid;
    }
  }
  return -1;
}

/** 仅对当前朗读的 1 句临时构造 Range，读完即弃，不在内存中保留实时 Range。 */
function createTemporarySentenceRange(
  doc: Document,
  spans: readonly TextSpan[],
  target: SentenceDescriptor,
): Range | null {
  const firstIdx = findSpanIndex(spans, target.start, false);
  const lastIdx = findSpanIndex(spans, target.end, true);
  if (firstIdx < 0 || lastIdx < 0) return null;
  const first = spans[firstIdx];
  const last = spans[lastIdx];
  if (!first.node.isConnected || !last.node.isConnected) return null;
  const range = doc.createRange();
  range.setStart(first.node, rawOffset(first.node.data, target.start - first.start));
  range.setEnd(last.node, rawOffset(last.node.data, target.end - last.start));
  return range;
}

/** 索引已挂载正文文本节点并输出轻量偏移描述符（不创建任何 live Range）。 */
function indexSentences(
  root: HTMLElement,
  sentences: readonly string[],
  epub: boolean,
  textStartOffset: number,
): { spans: TextSpan[]; targets: (SentenceDescriptor | null)[] } {
  const spans: TextSpan[] = [];
  const parts: string[] = [];
  let length = 0;
  walkReadingTextNodes(root, epub ? 'epub' : 'markdown', node => {
    const text = compact(node.textContent ?? '');
    if (!text) return;
    spans.push({ node, start: length, end: length + text.length });
    parts.push(text);
    length += text.length;
  });

  const corpus = parts.join('');
  let cursor = textStartOffset;
  let spanIndex = 0;
  const targets = sentences.map(sentence => {
    const needle = compact(sentence);
    const start = needle ? corpus.indexOf(needle, cursor) : -1;
    if (start < 0) return null;
    const end = start + needle.length;
    cursor = end;
    while (spanIndex < spans.length && spans[spanIndex].end <= start) spanIndex++;
    const first = spans[spanIndex];
    const blockEl = first?.node.parentElement?.closest<HTMLElement>(BLOCK_SELECTOR);
    if (!first || !blockEl || !root.contains(blockEl)) return null;
    return { start, end, blockEl };
  });
  return { spans, targets };
}

function followSentence(
  target: SentenceDescriptor,
  spans: readonly TextSpan[],
  container: HTMLElement,
  content: HTMLElement,
  isPaginated: boolean,
  goToPage?: (page: number) => void,
): void {
  // 先展开折叠章节或闭合 details，确保后续几何测量与滚动定位到可见区域。
  revealFoldScope(target.blockEl);

  if (!isPaginated && target.blockEl.checkVisibility?.({ contentVisibilityAuto: true }) === false) {
    target.blockEl.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    return;
  }

  const range = createTemporarySentenceRange(content.ownerDocument, spans, target);
  // A long paragraph may span several columns: use the spoken sentence's fragment.
  const rect = range?.getClientRects?.()[0] ?? target.blockEl.getBoundingClientRect();
  const viewport = container.getBoundingClientRect();
  if (!isPaginated && rect.width === 0 && rect.height === 0) {
    target.blockEl.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
    return;
  }
  if (isPaginated) {
    if (!goToPage || container.clientWidth <= 0) return;
    if (rect.left >= viewport.left && rect.right <= viewport.right) return;
    const reversed = container.dataset?.writingMode === 'vertical-rl';
    const gap = reversed
      ? 0
      : Number.parseFloat(
          content.ownerDocument.defaultView?.getComputedStyle(content).columnGap ?? '0',
        ) || 0;
    const step = container.clientWidth + gap;
    const offset = reversed
      ? viewport.right - rect.right - container.scrollLeft
      : rect.left - viewport.left + container.scrollLeft;
    goToPage(Math.max(0, Math.floor(offset / step)));
  } else if (
    container.dataset?.writingMode === 'vertical-rl'
      ? rect.right > viewport.right || rect.left < viewport.left
      : viewport.height > 0 &&
        (rect.top < viewport.top + viewport.height * 0.15 ||
          rect.bottom > viewport.bottom - viewport.height * 0.15)
  ) {
    scrollReaderElement(target.blockEl, { behavior: 'smooth', block: 'center' }, container);
  }
}

export function useTtsSentenceHighlighter({
  contentRef,
  containerRef,
  contentVersion,
  chapterIndex,
  isPaginated = false,
  goToPage,
  ttsState: suppliedState,
}: UseTtsSentenceHighlighterOptions): void {
  const scope = useContext(TTSStoreContext);
  // 真实应用中 TTSStoreContext 始终存在，绝不订阅 TTSContext，实现 0 Viewer 重渲染。
  const legacy = scope || suppliedState ? undefined : use(TTSContext);
  const legacyState = suppliedState ?? legacy?.ttsState;
  const legacyPosition = legacy?.readingPosition;
  const fallbackText = suppliedState?.currentText ?? '';
  const fallbackSentences = useMemo(() => splitTextIntoSentences(fallbackText), [fallbackText]);
  const cache = useRef<IndexedDocument | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const container = containerRef.current;
    if (!root || !container) return;
    let activeTarget: SentenceDescriptor | null = null;
    const updateSentence = (follow = true): void => {
      activeTarget?.blockEl.removeAttribute('data-tts-active');
      activeTarget = null;
      const playback = suppliedState ? undefined : scope?.store.getState();
      const state = playback?.ttsState ?? legacyState;
      const position = playback?.readingPosition ?? legacyPosition;
      if (!state?.isPlaying || !state.currentSentence) return;
      // Samples have no document position. A different EPUB chapter must not match repeated text.
      if (!suppliedState && !position) return;
      if (position?.chapterIndex != null && position.chapterIndex !== chapterIndex) return;
      const sentences = position?.sentences ?? fallbackSentences;
      const sentenceIndex = position?.sentenceIndex ?? state.currentSentenceIndex;
      const textStartOffset = position?.textStartOffset ?? 0;
      if (
        !cache.current ||
        cache.current.root !== root ||
        cache.current.version !== contentVersion ||
        cache.current.sentences !== sentences ||
        cache.current.textStartOffset !== textStartOffset
      ) {
        const indexed = indexSentences(
          root,
          sentences,
          chapterIndex !== undefined,
          textStartOffset,
        );
        cache.current = {
          root,
          version: contentVersion,
          sentences,
          textStartOffset,
          spans: indexed.spans,
          targets: indexed.targets,
        };
      }
      const target = cache.current.targets[sentenceIndex];
      if (!target || !root.contains(target.blockEl)) return;
      activeTarget = target;
      target.blockEl.setAttribute('data-tts-active', 'true');
      if (follow && !state.isPaused) {
        followSentence(target, cache.current.spans, container, root, isPaginated, goToPage);
      }
    };
    const refreshTextNodes = (): void => {
      // Local marks preserve body elements but split/merge the Text nodes backing offsets.
      cache.current = null;
      if (contentRef.current === root) updateSentence(false);
    };
    root.addEventListener('lumi-text-decorations-change', refreshTextNodes);
    updateSentence();
    let previous = scope?.store.getState();
    const unsubscribe = suppliedState
      ? undefined
      : scope?.store.subscribe(() => {
          const next = scope.store.getState();
          if (
            next.ttsState === previous?.ttsState &&
            next.readingPosition === previous.readingPosition
          )
            return;
          previous = next;
          updateSentence();
        });
    return () => {
      unsubscribe?.();
      root.removeEventListener('lumi-text-decorations-change', refreshTextNodes);
      activeTarget?.blockEl.removeAttribute('data-tts-active');
    };
  }, [
    contentRef,
    containerRef,
    contentVersion,
    chapterIndex,
    isPaginated,
    goToPage,
    scope,
    suppliedState,
    legacyState,
    legacyPosition,
    fallbackSentences,
  ]);
}
