import { use, useContext, useEffect, useMemo, useRef, type RefObject } from 'react';
import { TTSContext, TTSStoreContext } from '@/contexts/TTSContext';
import { splitTextIntoSentences, type TtsState } from '@/services/tts';
import { getProtectedSelectors } from '@/utils/protectTokens';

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

interface SentenceTarget {
  element: HTMLElement;
  range: Range;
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

/** Index text nodes once per rendered document, retaining the original Highlight DOM. */
function indexSentences(
  root: HTMLElement,
  sentences: readonly string[],
  epub: boolean,
  textStartOffset: number,
): (SentenceTarget | null)[] {
  const excluded = [
    ...getProtectedSelectors(epub ? 'epub' : 'markdown'),
    '.heading-anchor',
    '.footnote-backref',
    '[data-lumi-decoration="true"]',
    '[hidden]',
    '[aria-hidden="true"]',
  ].join(', ');
  const walker = root.ownerDocument.createTreeWalker(root, 4 /* SHOW_TEXT */);
  const spans: TextSpan[] = [];
  const parts: string[] = [];
  let length = 0;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(excluded)) continue;
    const text = compact(node.textContent ?? '');
    if (!text) continue;
    spans.push({ node: node as Text, start: length, end: length + text.length });
    parts.push(text);
    length += text.length;
  }
  const corpus = parts.join('');
  let cursor = textStartOffset;
  let spanIndex = 0;
  return sentences.map(sentence => {
    const needle = compact(sentence);
    const start = needle ? corpus.indexOf(needle, cursor) : -1;
    if (start < 0) return null;
    const end = start + needle.length;
    cursor = end;
    while (spanIndex < spans.length && spans[spanIndex].end <= start) spanIndex++;
    const first = spans[spanIndex];
    let lastIndex = spanIndex;
    while (lastIndex < spans.length - 1 && spans[lastIndex].end < end) lastIndex++;
    const last = spans[lastIndex];
    const element = first?.node.parentElement?.closest<HTMLElement>(BLOCK_SELECTOR);
    if (!first || !last || !element || !root.contains(element)) return null;
    const range = root.ownerDocument.createRange();
    range.setStart(first.node, rawOffset(first.node.data, start - first.start));
    range.setEnd(last.node, rawOffset(last.node.data, end - last.start));
    return { element, range };
  });
}

function followSentence(
  target: SentenceTarget,
  container: HTMLElement,
  content: HTMLElement,
  isPaginated: boolean,
  goToPage?: (page: number) => void,
): void {
  // A long paragraph may span several columns: use the spoken sentence's fragment.
  const rect = target.range.getClientRects?.()[0] ?? target.element.getBoundingClientRect();
  const viewport = container.getBoundingClientRect();
  if (isPaginated) {
    if (!goToPage || container.clientWidth <= 0) return;
    if (rect.left >= viewport.left && rect.right <= viewport.right) return;
    const gap =
      Number.parseFloat(
        content.ownerDocument.defaultView?.getComputedStyle(content).columnGap ?? '0',
      ) || 0;
    const step = container.clientWidth + gap;
    goToPage(Math.max(0, Math.floor((rect.left - viewport.left + container.scrollLeft) / step)));
  } else if (
    viewport.height > 0 &&
    (rect.top < viewport.top + viewport.height * 0.15 ||
      rect.bottom > viewport.bottom - viewport.height * 0.15)
  ) {
    target.element.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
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
  const legacy = scope || suppliedState ? undefined : use(TTSContext);
  const legacyState = suppliedState ?? legacy?.ttsState;
  const legacyPosition = legacy?.readingPosition;
  const fallbackText = suppliedState?.currentText ?? '';
  const fallbackSentences = useMemo(() => splitTextIntoSentences(fallbackText), [fallbackText]);
  const cache = useRef<{
    root: HTMLElement;
    version?: string;
    sentences: readonly string[];
    textStartOffset: number;
    targets: (SentenceTarget | null)[];
  } | null>(null);

  useEffect(() => {
    const root = contentRef.current;
    const container = containerRef.current;
    if (!root || !container) return;
    let activeTarget: SentenceTarget | null = null;
    const updateSentence = (follow = true): void => {
      activeTarget?.element.removeAttribute('data-tts-active');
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
        cache.current = {
          root,
          version: contentVersion,
          sentences,
          textStartOffset,
          targets: indexSentences(root, sentences, chapterIndex !== undefined, textStartOffset),
        };
      }
      const target = cache.current.targets[sentenceIndex];
      if (!target || !root.contains(target.element)) return;
      activeTarget = target;
      target.element.setAttribute('data-tts-active', 'true');
      if (follow && !state.isPaused) followSentence(target, container, root, isPaginated, goToPage);
    };
    const refreshTextNodes = (): void => {
      // Local marks preserve body elements but split/merge the Text nodes backing DOM Ranges.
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
      activeTarget?.element.removeAttribute('data-tts-active');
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
