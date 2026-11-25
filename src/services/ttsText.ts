/**
 * B-22：整书朗读的文本构建器。
 *
 * `toggleTts` 过去在点击的同步路径上把「当前章到全书末尾」的 EPUB HTML
 * 逐章 `getEpubPlainText` 后 join：章节多/HTML 大时主线程被阻塞数百毫秒到
 * 数秒，且每次点击都重算。这里把构建拆成：
 *
 * - `buildRemainingBookText`：纯同步单步构建（带章节纯文本缓存与字符预算），
 *   便于单测「预算内按章抽取」「超预算停止点可预期」；
 * - `buildRemainingBookTextChunked`：按章切片 + 主动让出主线程的异步包装，
 *   `toggleTts` 用它避免把整本书塞进一个任务。
 *
 * 预算语义：累计纯文本长度达到 `budgetChars` 即停止追加后续章节；下一章会
 * 超过预算时也停止（首章本身超预算时仍保留，保证一定有可朗读内容）。
 * 不承诺跨章续接——超预算部分由调用方提示用户。
 */
import { getEpubChapterPlainText } from '@/utils/htmlUtils';
import { splitTextIntoSentences } from '@/services/tts';

export interface TtsChapterSource {
  id: string;
  href?: string;
  htmlContent: string;
  plainText?: string;
}

export interface TtsChapterRange {
  chapterIndex: number;
  startSentenceIndex: number;
  /** 不包含此索引，即 [startSentenceIndex, endSentenceIndex)。 */
  endSentenceIndex: number;
}

export interface RemainingBookText {
  text: string;
  /** 按章分句，保证没有句子跨越章节边界。 */
  sentences: string[];
  chapterRanges: TtsChapterRange[];
  /** 传入章节数组中第一个未纳入的索引（绝对下标）。 */
  nextChapterIndex: number;
  /** 实际追加进 text 的非空章节数。 */
  chaptersIncluded: number;
  /** 是否因为字符预算而提前停止。 */
  truncated: boolean;
}

export interface RemainingBookTextOptions {
  /** 缓存键前缀（通常传 currentBook.id），避免不同书的同名章节串缓存。 */
  bookId?: string;
}

export interface ChunkedBuildOptions extends RemainingBookTextOptions {
  budgetChars?: number;
  /** 每个宏任务最多处理的章节数。 */
  chaptersPerSlice?: number;
  /** 测试/特殊环境可注入的让出实现；默认 requestIdleCallback / setTimeout(0)。 */
  yieldBetweenSlices?: () => Promise<void>;
  loadChapter?: (index: number) => Promise<TtsChapterSource>;
  isCancelled?: () => boolean;
}

/** 与 fix prompt 一致的默认预算：约 200 万字符（远低于 50MB 整书上限）。 */
export const TTS_TEXT_BUDGET_CHARS = 2_000_000;

const DEFAULT_CHAPTERS_PER_SLICE = 8;

export interface TtsTextWindowOptions {
  progress?: number;
  /** 相对于整本纯文本的字符偏移，优先于进度。 */
  anchorCharOffset?: number;
  budgetChars?: number;
}

export interface TtsTextWindow {
  text: string;
  sentences: string[];
  startSentenceIndex: number;
  windowStart: number;
  windowEnd: number;
  /** 去除空白后的全文窗口起点，供伴读 DOM 索引使用。 */
  textStartOffset: number;
  /** 窗口之后仍有未纳入的正文。 */
  truncated: boolean;
}

/** 按原文字符位置找句子；跳过句间空白，并兼容分句器的 CRLF 归一化。 */
export function findSentenceIndexAtOffset(
  text: string,
  sentences: readonly string[],
  charOffset: number,
): number {
  const offset = Number.isFinite(charOffset) ? Math.max(0, Math.floor(charOffset)) : 0;
  const normalized = text.replace(/\r\n?/g, '\n');
  const normalizedOffset = text.slice(0, offset).replace(/\r\n?/g, '\n').length;
  let cursor = 0;
  for (let index = 0; index < sentences.length; index++) {
    const start = normalized.indexOf(sentences[index], cursor);
    if (start < 0) continue;
    cursor = start + sentences[index].length;
    if (normalizedOffset < cursor) return index;
  }
  return Math.max(0, sentences.length - 1);
}

/** 只对当前位置附近的预算窗口分句，起点始终用原文偏移映射。 */
export function buildTtsTextWindow(
  plainText: string,
  options: TtsTextWindowOptions = {},
): TtsTextWindow {
  const progress = options.progress ?? 0;
  const anchorCharOffset = options.anchorCharOffset;
  const requestedOffset =
    anchorCharOffset !== undefined && Number.isFinite(anchorCharOffset)
      ? anchorCharOffset
      : (Math.max(0, Math.min(100, Number.isFinite(progress) ? progress : 0)) / 100) *
        plainText.length;
  const anchor = Math.max(0, Math.min(plainText.length - 1, Math.floor(requestedOffset)));
  const budget = Math.max(0, Math.floor(options.budgetChars ?? TTS_TEXT_BUDGET_CHARS));
  // 留一条最长句（200 字）的回看空间；临近书尾时将窗口向前移，保证尾部可读。
  const lookBehind = Math.min(200, Math.max(0, budget - 1));
  const windowStart = Math.max(0, Math.min(anchor - lookBehind, plainText.length - budget));
  const windowEnd = Math.min(plainText.length, windowStart + budget);
  const text = plainText.slice(windowStart, windowEnd);
  const sentences = splitTextIntoSentences(text);
  let textStartOffset = windowStart;
  for (const match of plainText.matchAll(/\s+/gu)) {
    if (match.index >= windowStart) break;
    textStartOffset -= Math.min(match[0].length, windowStart - match.index);
  }
  return {
    text,
    sentences,
    startSentenceIndex: findSentenceIndexAtOffset(text, sentences, anchor - windowStart),
    windowStart,
    windowEnd,
    textStartOffset,
    truncated: windowEnd < plainText.length,
  };
}

/**
 * 从 `chapters[fromIndex]` 开始按顺序抽取纯文本，累计字符数达到/超过预算即停止。
 *
 * 章节纯文本通过 htmlUtils 的带上限缓存获取，因此同一章只解析一次；空章节
 * 会被跳过（仍计入 nextChapterIndex 的推进），不会产生多余分隔符。
 */
export function buildRemainingBookText(
  chapters: readonly TtsChapterSource[],
  fromIndex: number,
  budgetChars: number = TTS_TEXT_BUDGET_CHARS,
  options: RemainingBookTextOptions = {},
): RemainingBookText {
  const start = Math.max(0, Math.min(Math.floor(fromIndex), chapters.length));
  if (start >= chapters.length || budgetChars <= 0) {
    return {
      text: '',
      sentences: [],
      chapterRanges: [],
      nextChapterIndex: start,
      chaptersIncluded: 0,
      truncated: false,
    };
  }

  const parts: string[] = [];
  const sentences: string[] = [];
  const chapterRanges: TtsChapterRange[] = [];
  let used = 0;
  let included = 0;
  let cursor = start;
  let truncated = false;

  while (cursor < chapters.length) {
    const chapter = chapters[cursor];
    const text = chapter.plainText ?? getEpubChapterPlainText(chapter, options.bookId);

    if (text.length > 0) {
      // 首章即便超预算也保留，避免超大单章得到空文本；后续章节在越界前停止。
      if (used > 0 && used + text.length > budgetChars) {
        truncated = true;
        break;
      }
      parts.push(text);
      const startSentenceIndex = sentences.length;
      for (const sentence of splitTextIntoSentences(text)) sentences.push(sentence);
      chapterRanges.push({
        chapterIndex: cursor,
        startSentenceIndex,
        endSentenceIndex: sentences.length,
      });
      used += text.length;
      included += 1;
      if (used >= budgetChars) {
        cursor += 1;
        truncated = cursor < chapters.length;
        break;
      }
    }

    cursor += 1;
  }

  return {
    text: parts.join('\n\n'),
    sentences,
    chapterRanges,
    nextChapterIndex: cursor,
    chaptersIncluded: included,
    truncated,
  };
}

/**
 * 让出一个宏任务，给「准备中」提示与用户取消留出渲染机会。
 * requestIdleCallback 有 timeout 兜底，避免隐藏窗口/繁忙主线程下永不触发。
 */
export function yieldToMainThread(): Promise<void> {
  if (typeof window !== 'undefined' && typeof window.requestIdleCallback === 'function') {
    return new Promise<void>(resolve => {
      window.requestIdleCallback(() => resolve(), { timeout: 50 });
    });
  }
  return new Promise<void>(resolve => {
    setTimeout(resolve, 0);
  });
}

/**
 * 异步分片构建：每个宏任务最多解析 `chaptersPerSlice` 章，之间主动让出。
 * 返回值语义与 `buildRemainingBookText` 一致，用于整本 EPUB 朗读。
 */
export async function buildRemainingBookTextChunked(
  chapters: readonly TtsChapterSource[],
  fromIndex: number,
  options: ChunkedBuildOptions = {},
): Promise<RemainingBookText> {
  const {
    budgetChars = TTS_TEXT_BUDGET_CHARS,
    bookId,
    chaptersPerSlice = DEFAULT_CHAPTERS_PER_SLICE,
    yieldBetweenSlices = yieldToMainThread,
  } = options;

  const start = Math.max(0, Math.min(Math.floor(fromIndex), chapters.length));
  if (start >= chapters.length || budgetChars <= 0) {
    return {
      text: '',
      sentences: [],
      chapterRanges: [],
      nextChapterIndex: start,
      chaptersIncluded: 0,
      truncated: false,
    };
  }

  const sliceSize = options.loadChapter ? 1 : Math.max(1, Math.floor(chaptersPerSlice));
  const parts: string[] = [];
  const sentences: string[] = [];
  const chapterRanges: TtsChapterRange[] = [];
  let used = 0;
  let included = 0;
  let cursor = start;
  let truncated = false;

  while (cursor < chapters.length && used < budgetChars) {
    if (options.isCancelled?.()) throw new Error('朗读文本准备已取消');
    const sliceEnd = Math.min(cursor + sliceSize, chapters.length);
    const slice = options.loadChapter
      ? [await options.loadChapter(cursor)]
      : chapters.slice(cursor, sliceEnd);
    const result = buildRemainingBookText(slice, 0, budgetChars - used, { bookId });
    // 预算只计章节正文；片内新增的章间分隔符不占正文预算。
    const resultChars = result.text.length - Math.max(0, result.chaptersIncluded - 1) * 2;
    if (used > 0 && used + resultChars > budgetChars) {
      // 单步构建允许首个非空章超预算，但后续片的首章不能重复享受此豁免。
      cursor += result.chapterRanges[0].chapterIndex;
      truncated = true;
      break;
    }
    if (result.text) {
      parts.push(result.text);
      const sentenceOffset = sentences.length;
      for (const sentence of result.sentences) sentences.push(sentence);
      for (const range of result.chapterRanges) {
        chapterRanges.push({
          chapterIndex: cursor + range.chapterIndex,
          startSentenceIndex: sentenceOffset + range.startSentenceIndex,
          endSentenceIndex: sentenceOffset + range.endSentenceIndex,
        });
      }
      used += resultChars;
      included += result.chaptersIncluded;
    }
    cursor += result.nextChapterIndex;

    if (result.truncated) {
      truncated = true;
      break;
    }
    if (cursor < chapters.length) {
      await yieldBetweenSlices();
    }
  }

  const reachedEnd = cursor >= chapters.length;
  return {
    text: parts.join('\n\n'),
    sentences,
    chapterRanges,
    nextChapterIndex: cursor,
    chaptersIncluded: included,
    truncated: truncated || (!reachedEnd && cursor < chapters.length),
  };
}
