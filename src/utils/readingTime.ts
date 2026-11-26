import { getEpubChapterPlainText, type EpubChapterPlainTextSource } from '@/utils/htmlUtils';
import type { EpubChapter } from '@/types/reader';

export const DEFAULT_READING_SPEED_CPM = 300;
const MIN_WORDS_PER_BYTE = 0.06;
const MAX_WORDS_PER_BYTE = 0.35;
const DEFAULT_WORDS_PER_BYTE = 0.15;

/** Count each Han character and each English word or number. */
export function countWords(text: string): number {
  let count = 0;
  const tokens = /\p{Script=Han}|[a-zA-Z0-9_-]+/gu;
  while (tokens.exec(text)) count++;
  return count;
}

export function estimateReadingMinutes(words: number, cpm = DEFAULT_READING_SPEED_CPM): number {
  if (!Number.isFinite(words) || words <= 0) return 0;
  const speed = Number.isFinite(cpm) && cpm > 0 ? cpm : DEFAULT_READING_SPEED_CPM;
  return Math.ceil(words / speed);
}

function countChapter(chapter: EpubChapterPlainTextSource, bookId?: string): number {
  return countWords(getEpubChapterPlainText(chapter, bookId));
}

/** Measure only resident HTML. Lazy descriptors contribute their declared ZIP bytes. */
export function estimateEpubChapterWords(
  chapters: readonly EpubChapter[],
  activeChapter?: EpubChapter,
  bookId?: string,
): number[] {
  let sampleWords = 0;
  let sampleBytes = 0;
  const residentWords = chapters.map(chapter => {
    const loaded = activeChapter?.order === chapter.order ? activeChapter : chapter;
    if (loaded === chapter && !chapter.htmlContent && chapter.estimatedBytes !== undefined)
      return undefined;
    const words = countChapter(loaded, bookId);
    const bytes = chapter.estimatedBytes ?? loaded.estimatedBytes ?? 0;
    sampleWords += bytes > 0 ? words : 0;
    sampleBytes += bytes;
    return words;
  });
  const ratio =
    sampleBytes > 0
      ? Math.max(MIN_WORDS_PER_BYTE, Math.min(MAX_WORDS_PER_BYTE, sampleWords / sampleBytes))
      : DEFAULT_WORDS_PER_BYTE;
  return residentWords.map(
    (words, index) => words ?? Math.ceil((chapters[index].estimatedBytes ?? 0) * ratio),
  );
}

export function estimateEpubBookWords(
  chapters: readonly EpubChapter[],
  activeChapter?: EpubChapter,
  bookId?: string,
): number {
  return estimateEpubChapterWords(chapters, activeChapter, bookId).reduce(
    (total, words) => total + words,
    0,
  );
}
