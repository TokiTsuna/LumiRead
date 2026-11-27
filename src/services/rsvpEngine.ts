export const MIN_RSVP_WPM = 150;
export const MAX_RSVP_WPM = 900;
export const DEFAULT_RSVP_WPM = 300;

export interface RsvpToken {
  text: string;
  /** UTF-16 boundaries of the highlighted character in the displayed token. */
  orpIndex: number;
  orpLength: number;
  /** Start of the word in the original corpus, before adding display punctuation. */
  offset: number;
  pauseMultiplier: number;
  endsSentence: boolean;
}

const HAN = /^\p{Script=Han}/u;
const GLYPHS = /[\p{L}\p{N}]\p{M}*/gu;
const WORD_RUNS =
  /(?:\p{Script=Han}\p{M}*)+|[0-9]+(?:[.,][0-9]+)+|(?:(?!\p{Script=Han})[\p{L}\p{N}]\p{M}*)+(?:['’-](?:(?!\p{Script=Han})[\p{L}\p{N}]\p{M}*)+)*/gu;

function* chineseWords(word: string, segmenter: Intl.Segmenter | undefined) {
  if (segmenter) {
    for (const { segment, index, isWordLike } of segmenter.segment(word)) {
      if (isWordLike) yield { segment, index };
    }
  } else {
    // Unicode mode keeps supplementary Han characters and variation marks intact.
    for (const match of word.matchAll(/(?:\p{Script=Han}\p{M}*){1,2}/gu)) {
      yield { segment: match[0], index: match.index };
    }
  }
}

function* words(text: string): Generator<{ word: string; offset: number }> {
  const segmenter =
    typeof Intl.Segmenter === 'function'
      ? new Intl.Segmenter('zh', { granularity: 'word' })
      : undefined;
  for (const { 0: word, index } of text.matchAll(WORD_RUNS)) {
    if (HAN.test(word)) {
      for (const { segment, index: offset } of chineseWords(word, segmenter)) {
        yield { word: segment, offset: index + offset };
      }
    } else {
      yield { word, offset: index };
    }
  }
}

function orpPosition(length: number, chinese: boolean): number {
  if (chinese) return Math.floor((length - 1) / 2);
  if (length <= 1) return 0;
  if (length <= 5) return 1;
  if (length <= 9) return 2;
  return length <= 13 ? 3 : 4;
}

function finishToken(token: RsvpToken | undefined, gap: string): void {
  if (!token) return;
  token.text += gap.replace(/\s+/gu, '');
  const paragraph = /[\r\n\u2029]/u.test(gap);
  const sentence = /[.!?。！？…]/u.test(gap);
  token.endsSentence = paragraph || sentence;
  token.pauseMultiplier = paragraph ? 2.2 : sentence ? 1.8 : /[,，、;；:：]/u.test(gap) ? 1.3 : 1;
}

export function tokenizeRsvp(text: string): RsvpToken[] {
  const tokens: RsvpToken[] = [];
  let end = 0;
  for (const { word, offset } of words(text)) {
    const gap = text.slice(end, offset);
    const opening =
      gap.match(/[“‘（《〈「『【(\[{«]+$/u)?.[0] ??
      gap.match(end === 0 ? /(?:^|\s)(["']+)$/u : /\s(["']+)$/u)?.[1] ??
      '';
    finishToken(tokens[tokens.length - 1], gap.slice(0, gap.length - opening.length));
    const glyphs = Array.from(word.matchAll(GLYPHS));
    const focus = glyphs[orpPosition(glyphs.length, HAN.test(word))];
    tokens.push({
      text: opening + word,
      orpIndex: opening.length + focus.index,
      orpLength: focus[0].length,
      offset,
      pauseMultiplier: 1,
      endsSentence: false,
    });
    end = offset + word.length;
  }
  finishToken(tokens[tokens.length - 1], text.slice(end));
  return tokens;
}

export function getRsvpTokenDuration(token: RsvpToken, wpm: number): number {
  const speed = Number.isFinite(wpm)
    ? Math.max(MIN_RSVP_WPM, Math.min(MAX_RSVP_WPM, wpm))
    : DEFAULT_RSVP_WPM;
  return (60_000 / speed) * token.pauseMultiplier;
}

export function seekRsvp(
  tokens: readonly RsvpToken[],
  cursor: number,
  direction: -1 | 1,
  bySentence = false,
): number {
  const last = Math.max(0, tokens.length - 1);
  if (!bySentence) return Math.max(0, Math.min(last, cursor + direction * 5));
  if (direction === 1) {
    for (let i = cursor; i < last; i++) {
      if (tokens[i].endsSentence) return i + 1;
    }
    return last;
  }
  // Two boundaries back is the start of the previous sentence.
  let boundaries = 0;
  for (let i = Math.min(cursor - 1, last); i >= 0; i--) {
    if (tokens[i]?.endsSentence && ++boundaries === 2) return i + 1;
  }
  return 0;
}
