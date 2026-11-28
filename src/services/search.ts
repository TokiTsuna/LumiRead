import type { BookMetadata, SearchMatch, EpubChapter } from '@/types/reader';
import { decodeHtmlEntities, hashHtmlContent } from '../utils/htmlUtils';
import { SEARCH_BLOCK_SEPARATOR } from '../utils/protectTokens';
import { buildMatchCorpus } from '../utils/documentStream';
import {
  forEachCorpusMatch,
  normalizeSearchQuery,
  REGEX_MATCH_LIMIT,
  REGEX_TIME_LIMIT_MS,
  scanRegexCorpus,
  validateSearchQuery,
  type CorpusMatch,
  type RegexScanResult,
  type SearchOptions,
} from '@/utils/textMatches';
import { createRegexWorker } from '@/services/engine/searchWorkerClient';
import type { EpubResourceSession } from '@/services/epubSession';
import { isTextBookFormat } from '@/utils/bookMetadata';

export { decodeHtmlEntities };

interface CachedChapter {
  corpus: string;
  title: string;
  blockBreaks: number[];
  bytes: number;
}

const chapterSearchCache = new Map<string, CachedChapter>();
const sessionIds = new WeakMap<EpubResourceSession, number>();
const MAX_SEARCH_CACHE_BYTES = 24 * 1024 * 1024;
let nextSessionId = 0;
let searchCacheBytes = 0;

function cachedChapter(key: string): CachedChapter | undefined {
  const cached = chapterSearchCache.get(key);
  if (cached) {
    chapterSearchCache.delete(key);
    chapterSearchCache.set(key, cached);
  }
  return cached;
}

function rememberChapter(key: string, chapter: EpubChapter): CachedChapter {
  const existing = cachedChapter(key);
  if (existing) return existing;
  const blockBreaks: number[] = [];
  const corpus = buildMatchCorpus(chapter.htmlContent, 'epub', { blockBreaks });
  const bytes =
    (corpus.length + key.length + chapter.title.length) * 2 + blockBreaks.length * 8 + 64;
  const entry = { corpus, title: chapter.title, blockBreaks, bytes };
  if (bytes > MAX_SEARCH_CACHE_BYTES) return entry;
  while (searchCacheBytes + bytes > MAX_SEARCH_CACHE_BYTES) {
    const oldest = chapterSearchCache.entries().next().value;
    if (!oldest) break;
    searchCacheBytes -= oldest[1].bytes;
    chapterSearchCache.delete(oldest[0]);
  }
  chapterSearchCache.set(key, entry);
  searchCacheBytes += bytes;
  return entry;
}

function getCachedChapter(chapter: EpubChapter, bookId: string): CachedChapter {
  const key = JSON.stringify([
    bookId,
    chapter.id,
    chapter.htmlContent.length,
    hashHtmlContent(chapter.htmlContent),
  ]);
  return cachedChapter(key) ?? rememberChapter(key, chapter);
}

/** The exact search corpus uses the same offsets as EPUB search-mark injection. */
export function getCachedChapterPlainText(chapter: EpubChapter, bookId: string): string {
  return getCachedChapter(chapter, bookId).corpus;
}

/** Count all matches in one EPUB chapter, independently of Sidebar result caps. */
export function countChapterSearchMatches(
  chapter: EpubChapter,
  bookId: string,
  query: string,
  options?: SearchOptions,
): number {
  let count = 0;
  const { corpus, blockBreaks } = getCachedChapter(chapter, bookId);
  forEachCorpusMatch(
    corpus,
    query,
    () => {
      count++;
    },
    options,
    blockBreaks,
  );
  return count;
}

export function clearChapterSearchCache(): void {
  chapterSearchCache.clear();
  searchCacheBytes = 0;
}

/** Find a single chapter's ordinal without expanding the capped Sidebar list. */
export interface SearchLocation {
  chapterIndex?: number;
  count: number;
  ranges?: readonly CorpusMatch[];
}

export interface SearchDocumentOutcome {
  matches: SearchMatch[];
  truncated: boolean;
  totalMatched: number;
  locations?: SearchLocation[];
  limited?: boolean;
  textRange?: CorpusMatch;
}

interface SearchCorpus {
  text: string;
  chapterIndex?: number;
  title?: string;
  offset?: number;
  blockBreaks?: readonly number[];
}

interface SearchTextBounds {
  convert?: (text: string) => string;
  range?: CorpusMatch;
  blockBreaks?: readonly number[];
}

type SearchBook = Pick<BookMetadata, 'id' | 'format'> & Partial<BookMetadata>;

// The Sidebar renders a capped list; the stepper uses the actual chapter counts.
const MAX_RESULTS = 60;
const MAX_EPUB_CHAPTER_RESULTS = 20;

function buildSnippet(
  text: string,
  start: number,
  end: number,
): Pick<SearchMatch, 'snippet' | 'snippetMatch'> {
  const windowStart = Math.max(0, start - 40);
  // A regex may match most of a chapter; never copy that into a Sidebar row.
  const windowEnd = Math.min(text.length, end + 40, windowStart + 160);
  const raw = text.slice(windowStart, windowEnd).split(SEARCH_BLOCK_SEPARATOR).join(' ');
  const collapse = (value: string) => value.replace(/\s+/g, ' ');
  const prefix = windowStart > 0 ? '...' : '';
  const before = collapse(raw.slice(0, start - windowStart));
  const sharedSpace = before.endsWith(' ') && /^\s/.test(raw.slice(start - windowStart));
  return {
    snippet: prefix + collapse(raw) + (windowEnd < text.length ? '...' : ''),
    snippetMatch: {
      start: prefix.length + before.length - Number(sharedSpace),
      end: prefix.length + collapse(raw.slice(0, end - windowStart)).length,
    },
  };
}

function createOutcome(query: string, textRange?: CorpusMatch) {
  const outcome: SearchDocumentOutcome = { matches: [], totalMatched: 0, truncated: false };
  if (textRange) outcome.textRange = textRange;

  function add(corpus: SearchCorpus, options: SearchOptions, regexResult?: RegexScanResult): void {
    const { text, chapterIndex, title, offset = 0 } = corpus;
    let count = 0;
    const onMatch = (start: number, end: number) => {
      if (
        outcome.matches.length < MAX_RESULTS &&
        (chapterIndex === undefined || count < MAX_EPUB_CHAPTER_RESULTS)
      ) {
        outcome.matches.push({
          id:
            chapterIndex === undefined
              ? `search-md-${count}`
              : `search-epub-${chapterIndex}-${count}`,
          ...(chapterIndex === undefined ? {} : { chapterIndex, chapterTitle: title }),
          ...buildSnippet(text, start, end),
          matchIndex: count,
          rawText: options.regex ? query : query.replace(/\s+/g, ' '),
        });
      }
      count++;
    };
    if (regexResult) {
      for (const { start, end } of regexResult.ranges) onMatch(start, end);
      if (regexResult.limited) outcome.limited = true;
    } else {
      forEachCorpusMatch(text, query, onMatch, options);
    }
    if (!count) return;
    const ranges = regexResult?.ranges;
    (outcome.locations ??= []).push({
      chapterIndex,
      count,
      ranges:
        offset && ranges
          ? ranges.map(({ start, end }) => ({ start: start + offset, end: end + offset }))
          : ranges,
    });
    outcome.totalMatched += count;
    outcome.truncated = outcome.totalMatched > outcome.matches.length;
  }

  return { outcome, add };
}

function* chapterIndices(length: number, options: SearchOptions, current: number) {
  if (options.scope === 'chapter') {
    if (current >= 0 && current < length) yield current;
    return;
  }
  for (let index = 0; index < length; index++) yield index;
}

function* documentCorpora(
  book: SearchBook,
  plainText: string | undefined,
  chapters: readonly EpubChapter[] | undefined,
  mdSearchText: string | undefined,
  options: SearchOptions,
  currentChapterIndex: number,
  { range, blockBreaks, convert }: SearchTextBounds = {},
): Generator<SearchCorpus> {
  if (book.format === 'epub' && chapters) {
    for (const chapterIndex of chapterIndices(chapters.length, options, currentChapterIndex)) {
      const chapter = getCachedChapter(chapters[chapterIndex], book.id);
      yield {
        text: convert?.(chapter.corpus) ?? chapter.corpus,
        chapterIndex,
        title: convert?.(chapter.title) ?? chapter.title,
        blockBreaks: chapter.blockBreaks,
      };
    }
  } else if (isTextBookFormat(book.format)) {
    const source = mdSearchText ?? plainText ?? '';
    const text = convert?.(source) ?? source;
    yield range
      ? {
          text: text.slice(range.start, range.end),
          offset: range.start,
          blockBreaks: options.regex
            ? blockBreaks?.flatMap(offset =>
                offset >= range.start && offset < range.end ? [offset - range.start] : [],
              )
            : undefined,
        }
      : { text, blockBreaks };
  }
}

function syncRegexScanner(query: string, options: SearchOptions) {
  let budgetMs = REGEX_TIME_LIMIT_MS;
  return ({ text, blockBreaks }: SearchCorpus, maxMatches: number) => {
    const result = scanRegexCorpus(text, query, options, budgetMs, maxMatches, blockBreaks);
    budgetMs -= result.elapsedMs;
    return result;
  };
}

export function searchDocumentOutcome(
  book: SearchBook,
  plainText: string | undefined,
  chapters: EpubChapter[] | undefined,
  query: string,
  mdSearchText?: string,
  options: SearchOptions = {},
  currentChapterIndex = book.currentChapterIndex ?? 0,
  bounds?: SearchTextBounds,
): SearchDocumentOutcome {
  const cleanQuery = normalizeSearchQuery(query, options);
  const result = createOutcome(cleanQuery, bounds?.range);
  if (!cleanQuery || validateSearchQuery(cleanQuery, options)) return result.outcome;
  const scan = options.regex ? syncRegexScanner(cleanQuery, options) : undefined;
  for (const corpus of documentCorpora(
    book,
    plainText,
    chapters,
    mdSearchText,
    options,
    currentChapterIndex,
    bounds,
  )) {
    result.add(corpus, options, scan?.(corpus, REGEX_MATCH_LIMIT - result.outcome.totalMatched));
    if (result.outcome.limited) break;
  }
  return result.outcome;
}

export function searchDocument(
  book: SearchBook,
  plainText: string | undefined,
  chapters: EpubChapter[] | undefined,
  query: string,
  mdSearchText?: string,
  options?: SearchOptions,
  currentChapterIndex?: number,
  bounds?: SearchTextBounds,
): SearchMatch[] {
  return searchDocumentOutcome(
    book,
    plainText,
    chapters,
    query,
    mdSearchText,
    options,
    currentChapterIndex,
    bounds,
  ).matches;
}

async function scanCorpora(
  corpora: AsyncIterable<SearchCorpus> | Iterable<SearchCorpus>,
  query: string,
  options: SearchOptions,
  signal?: AbortSignal,
  textRange?: CorpusMatch,
): Promise<SearchDocumentOutcome> {
  const cleanQuery = normalizeSearchQuery(query, options);
  const result = createOutcome(cleanQuery, textRange);
  if (!cleanQuery || validateSearchQuery(cleanQuery, options)) return result.outcome;
  const syncScan =
    options.regex && typeof Worker === 'undefined'
      ? syncRegexScanner(cleanQuery, options)
      : undefined;
  let worker: ReturnType<typeof createRegexWorker> | undefined;
  try {
    for await (const corpus of corpora) {
      signal?.throwIfAborted();
      const maxMatches = REGEX_MATCH_LIMIT - result.outcome.totalMatched;
      let regexResult: RegexScanResult | undefined;
      if (syncScan) regexResult = syncScan(corpus, maxMatches);
      else if (options.regex) {
        worker ??= createRegexWorker(cleanQuery, options, signal);
        regexResult = await worker.scan(corpus.text, maxMatches, corpus.blockBreaks);
      }
      result.add(corpus, options, regexResult);
      if (result.outcome.limited) break;
    }
    return result.outcome;
  } finally {
    worker?.close();
  }
}

/** Interactive regex search uses a Worker so an individual RegExp.exec can be terminated. */
export function searchDocumentRegexOutcome(
  book: SearchBook,
  plainText: string | undefined,
  chapters: readonly EpubChapter[] | undefined,
  query: string,
  mdSearchText: string | undefined,
  options: SearchOptions,
  currentChapterIndex: number,
  signal: AbortSignal,
  bounds?: SearchTextBounds,
): Promise<SearchDocumentOutcome> {
  const corpora = documentCorpora(
    book,
    plainText,
    chapters,
    mdSearchText,
    options,
    currentChapterIndex,
    bounds,
  );
  return scanCorpora(corpora, query, options, signal, bounds?.range);
}

/** Scan one decompressed chapter at a time without retaining its HTML or materializing images. */
export async function searchEpubSessionOutcome(
  chapters: readonly EpubChapter[],
  session: EpubResourceSession,
  query: string,
  isCancelled: () => boolean = () => false,
  signal?: AbortSignal,
  options: SearchOptions = {},
  currentChapterIndex = 0,
  convert?: (text: string) => string,
): Promise<SearchDocumentOutcome> {
  let sessionId = sessionIds.get(session);
  if (sessionId === undefined) {
    sessionId = ++nextSessionId;
    sessionIds.set(session, sessionId);
  }
  const readOptions = { priority: 'background', signal } as const;
  async function* corpora(): AsyncGenerator<SearchCorpus> {
    for (const chapterIndex of chapterIndices(chapters.length, options, currentChapterIndex)) {
      if (isCancelled()) return;
      signal?.throwIfAborted();
      const key = `session:${sessionId}:${chapterIndex}`;
      let chapter = cachedChapter(key);
      if (!chapter) {
        if (!options.regex) {
          const probe = await session.readChapterText(chapterIndex, readOptions);
          if (isCancelled()) return;
          if (probe !== null) {
            // A literal probe has approximate boundaries. Only rule out a chapter
            // if even the broad, case-insensitive literal search misses.
            let candidate = false;
            forEachCorpusMatch(convert?.(probe) ?? probe, query, () => {
              candidate = true;
            });
            if (!candidate) continue;
          }
        }
        const content = await session.readChapter(chapterIndex, {
          ...readOptions,
          resources: false,
        });
        if (isCancelled()) return;
        chapter = rememberChapter(key, content);
      }
      yield {
        text: convert?.(chapter.corpus) ?? chapter.corpus,
        chapterIndex,
        title: convert?.(chapter.title) ?? chapter.title,
        blockBreaks: chapter.blockBreaks,
      };
    }
  }
  const outcome = await scanCorpora(corpora(), query, options, signal);
  return isCancelled() ? { matches: [], totalMatched: 0, truncated: false } : outcome;
}
