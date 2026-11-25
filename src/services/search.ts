import { BookMetadata, SearchMatch, EpubChapter } from '../types/reader';
import { decodeHtmlEntities, hashHtmlContent } from '../utils/htmlUtils';
import { SEARCH_BLOCK_SEPARATOR } from '../utils/protectTokens';
import { buildMatchCorpus } from '../utils/documentStream';
import { forEachCorpusMatch } from '../utils/textMatches';
import type { EpubResourceSession } from '@/services/epubSession';

export { decodeHtmlEntities };

const chapterSearchCache = new Map<string, { corpus: string; title: string; bytes: number }>();
const sessionIds = new WeakMap<EpubResourceSession, number>();
const MAX_SEARCH_CACHE_BYTES = 24 * 1024 * 1024;
let nextSessionId = 0;
let searchCacheBytes = 0;

function cachedChapter(key: string): { corpus: string; title: string } | undefined {
  const cached = chapterSearchCache.get(key);
  if (cached) {
    chapterSearchCache.delete(key);
    chapterSearchCache.set(key, cached);
  }
  return cached;
}

function rememberChapter(key: string, chapter: EpubChapter): { corpus: string; title: string } {
  const existing = cachedChapter(key);
  if (existing) return existing;
  const corpus = buildMatchCorpus(chapter.htmlContent, 'epub');
  const bytes = (corpus.length + key.length + chapter.title.length) * 2 + 64;
  const entry = { corpus, title: chapter.title, bytes };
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

/** The exact search corpus uses the same offsets as EPUB search-mark injection. */
export function getCachedChapterPlainText(chapter: EpubChapter, bookId: string): string {
  const key = JSON.stringify([
    bookId,
    chapter.id,
    chapter.htmlContent.length,
    hashHtmlContent(chapter.htmlContent),
  ]);
  return (cachedChapter(key) ?? rememberChapter(key, chapter)).corpus;
}

/** Count all matches in one EPUB chapter, independently of Sidebar result caps. */
export function countChapterSearchMatches(
  chapter: EpubChapter,
  bookId: string,
  query: string,
): number {
  let count = 0;
  forEachCorpusMatch(getCachedChapterPlainText(chapter, bookId), query, () => {
    count++;
  });
  return count;
}

export function clearChapterSearchCache(): void {
  chapterSearchCache.clear();
  searchCacheBytes = 0;
}

export interface SearchDocumentOutcome {
  matches: SearchMatch[];
  /** True when real matches exist beyond the rendered cap. */
  truncated: boolean;
  /** Total real match count (counted only; no objects built beyond the caps). */
  totalMatched: number;
}

/** Markdown keeps the historical flat 60-match cap. */
const MAX_MARKDOWN_RESULTS = 60;
/**
 * EPUB layered caps: a single chapter may dominate the book, so stop building
 * objects after 20 per chapter and 60 per book. Counting still continues so the
 * Sidebar can report the real total instead of pretending the cap is the total.
 */
const MAX_EPUB_RESULTS = 60;
const MAX_EPUB_CHAPTER_RESULTS = 20;

/** Build a display snippet around one match; corpus whitespace collapses. */
function buildSnippet(text: string, start: number, end: number): string {
  const windowStart = Math.max(0, start - 40);
  const windowEnd = Math.min(text.length, end + 40);
  const body = text
    .slice(windowStart, windowEnd)
    .split(SEARCH_BLOCK_SEPARATOR)
    .join(' ')
    .replace(/\s+/g, ' ');
  return (windowStart > 0 ? '...' : '') + body + (windowEnd < text.length ? '...' : '');
}

function buildSearchOutcome(
  book: BookMetadata,
  plainText: string | undefined,
  chapters: EpubChapter[] | undefined,
  query: string,
  mdSearchText?: string,
): SearchDocumentOutcome {
  const cleanQuery = query.trim().replace(/\s+/g, ' ');
  if (!cleanQuery) {
    return { matches: [], truncated: false, totalMatched: 0 };
  }
  const matches: SearchMatch[] = [];
  let totalMatched = 0;

  if ((book.format === 'markdown' || book.format === 'txt') && plainText) {
    // C-16: mdSearchText is buildMatchCorpus(cleanHtml) — the very corpus the
    // injection side matches against — so count with the shared matcher directly
    // on it instead of toLowerCase()+indexOf (which used different Unicode case
    // folding). No extra whitespace collapse: the matcher normalizes whitespace
    // for comparison while offsets stay in corpus coordinates.
    const text = mdSearchText ?? plainText;
    forEachCorpusMatch(text, cleanQuery, (start, end) => {
      totalMatched++;
      if (matches.length < MAX_MARKDOWN_RESULTS) {
        const idx = matches.length;
        matches.push({
          id: `search-md-${idx}`,
          snippet: buildSnippet(text, start, end),
          matchIndex: idx,
          rawText: cleanQuery,
        });
      }
    });
  } else if (book.format === 'epub' && chapters) {
    for (let chIdx = 0; chIdx < chapters.length; chIdx++) {
      const ch = chapters[chIdx];
      // C-16: cached corpus === injection corpus (buildMatchCorpus(epub)), so
      // counting and data-search-index assignment cannot drift.
      const text = getCachedChapterPlainText(ch, book.id);
      let chMatchIdx = 0;
      forEachCorpusMatch(text, cleanQuery, (start, end) => {
        totalMatched++;
        // Per-chapter cap first, then the book-wide cap: later chapters stay
        // reachable instead of being starved by one match-heavy chapter.
        if (chMatchIdx < MAX_EPUB_CHAPTER_RESULTS && matches.length < MAX_EPUB_RESULTS) {
          matches.push({
            id: `search-epub-${chIdx}-${chMatchIdx}`,
            chapterIndex: chIdx,
            chapterTitle: ch.title,
            snippet: buildSnippet(text, start, end),
            matchIndex: chMatchIdx,
            rawText: cleanQuery,
          });
        }
        chMatchIdx++;
      });
    }
  }

  return { matches, truncated: totalMatched > matches.length, totalMatched };
}

/**
 * Renders search hits plus truncation metadata. `matches` never exceeds the
 * layered caps, while `totalMatched` reports the real total across the document.
 * `searchDocument` keeps its original signature/semantics as a thin wrapper.
 */
export function searchDocumentOutcome(
  book: BookMetadata,
  plainText: string | undefined,
  chapters: EpubChapter[] | undefined,
  query: string,
  mdSearchText?: string,
): SearchDocumentOutcome {
  return buildSearchOutcome(book, plainText, chapters, query, mdSearchText);
}

export function searchDocument(
  book: BookMetadata,
  plainText: string | undefined,
  chapters: EpubChapter[] | undefined,
  query: string,
  mdSearchText?: string,
): SearchMatch[] {
  return searchDocumentOutcome(book, plainText, chapters, query, mdSearchText).matches;
}

/** Scan one decompressed chapter at a time without retaining its HTML or materializing images. */
export async function searchEpubSessionOutcome(
  chapters: readonly EpubChapter[],
  session: EpubResourceSession,
  query: string,
  isCancelled: () => boolean = () => false,
  signal?: AbortSignal,
): Promise<SearchDocumentOutcome> {
  const cleanQuery = query.trim().replace(/\s+/g, ' ');
  const matches: SearchMatch[] = [];
  let totalMatched = 0;
  if (!cleanQuery) return { matches, totalMatched, truncated: false };
  let sessionId = sessionIds.get(session);
  if (sessionId === undefined) {
    sessionId = ++nextSessionId;
    sessionIds.set(session, sessionId);
  }
  const options = { priority: 'background', signal } as const;
  for (let index = 0; index < chapters.length; index++) {
    if (isCancelled()) return { matches: [], totalMatched: 0, truncated: false };
    signal?.throwIfAborted();
    const key = `session:${sessionId}:${index}`;
    let chapter = cachedChapter(key);
    if (!chapter) {
      const probe = await session.readChapterText(index, options);
      if (isCancelled()) return { matches: [], totalMatched: 0, truncated: false };
      if (probe !== null) {
        let candidate = false;
        forEachCorpusMatch(probe, cleanQuery, () => {
          candidate = true;
        });
        if (!candidate) continue;
      }
      const content = await session.readChapter(index, { ...options, resources: false });
      if (isCancelled()) return { matches: [], totalMatched: 0, truncated: false };
      chapter = rememberChapter(key, content);
    }
    const text = chapter.corpus;
    let matchIndex = 0;
    forEachCorpusMatch(text, cleanQuery, (start, end) => {
      totalMatched++;
      if (matchIndex < MAX_EPUB_CHAPTER_RESULTS && matches.length < MAX_EPUB_RESULTS) {
        matches.push({
          id: `search-epub-${index}-${matchIndex}`,
          chapterIndex: index,
          chapterTitle: chapter.title,
          snippet: buildSnippet(text, start, end),
          matchIndex,
          rawText: cleanQuery,
        });
      }
      matchIndex++;
    });
  }
  return { matches, totalMatched, truncated: totalMatched > matches.length };
}
