import { buildTextNodeIndex } from '@/utils/documentStream';
import { TEXT_DECORATIONS_CHANGE_EVENT } from '@/utils/domHighlights';

const HIGHLIGHT_NAME = 'lumi-bionic';
const WORD_RUNS =
  /\p{Script=Han}+|(?:\p{Script=Latin}\p{M}*)+(?:['’](?:\p{Script=Latin}\p{M}*)+)*/gu;
const LATIN_LETTERS = /\p{Script=Latin}\p{M}*/gu;
const HAN = /^\p{Script=Han}/u;

export function* wordPrefixes(corpus: string): Generator<{ start: number; end: number }> {
  const chinese =
    typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter('zh', { granularity: 'word' })
      : undefined;
  for (const { 0: word, index } of corpus.matchAll(WORD_RUNS)) {
    if (HAN.test(word)) {
      if (!chinese) continue;
      for (const { segment, index: offset, isWordLike } of chinese.segment(word)) {
        const first = segment.match(HAN)?.[0];
        if (isWordLike && first && segment.length > first.length) {
          yield { start: index + offset, end: index + offset + first.length };
        }
      }
    } else {
      const letters = [...word.matchAll(LATIN_LETTERS)];
      const last = letters[Math.ceil(letters.length * 0.4) - 1];
      yield { start: index, end: index + last.index + last[0].length };
    }
  }
}

function addWordPrefixes(
  root: HTMLElement,
  format: 'markdown' | 'epub',
  highlight: Highlight,
): void {
  const { corpus, segments } = buildTextNodeIndex(root, format);
  let cursor = 0;
  for (const { start, end } of wordPrefixes(corpus)) {
    while (segments[cursor]?.end <= start) cursor++;
    for (let i = cursor; i < segments.length && segments[i].start < end; i++) {
      const segment = segments[i];
      const range = root.ownerDocument.createRange();
      range.setStart(segment.node, Math.max(start, segment.start) - segment.start);
      range.setEnd(segment.node, Math.min(end, segment.end) - segment.start);
      highlight.add(range);
    }
  }
}

/** Read the current Text nodes after the decoration layer has split or restored its marks. */
export function installBionicHighlight(root: HTMLElement, format: 'markdown' | 'epub'): () => void {
  const view = root.ownerDocument.defaultView;
  const registry = view?.CSS?.highlights;
  const Highlight = view?.Highlight;
  if (!registry || typeof Highlight !== 'function') return () => {};

  let registered: Highlight | undefined;
  const rebuild = (): void => {
    const highlight = new Highlight();
    addWordPrefixes(root, format, highlight);
    registry.set(HIGHLIGHT_NAME, highlight);
    registered = highlight;
  };

  rebuild();
  root.addEventListener(TEXT_DECORATIONS_CHANGE_EVENT, rebuild);
  return () => {
    root.removeEventListener(TEXT_DECORATIONS_CHANGE_EVENT, rebuild);
    if (registry.get(HIGHLIGHT_NAME) === registered) registry.delete(HIGHLIGHT_NAME);
  };
}
