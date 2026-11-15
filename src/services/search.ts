import { BookMetadata, SearchMatch, EpubChapter } from '../types/reader';
import { decodeHtmlEntities } from '../utils/htmlUtils';
import { SEARCH_BLOCK_SEPARATOR } from '../utils/protectTokens';
import { buildMatchCorpus } from '../utils/documentStream';
import { forEachCorpusMatch } from '../utils/textMatches';
import type { EpubResourceSession } from '@/services/epubSession';

export { decodeHtmlEntities };

const chapterPlainTextCache = new Map<string, { html: string; text: string; bytes: number }>();
const MAX_SEARCH_CACHE_SIZE = 500;
const MAX_SEARCH_CACHE_BYTES = 8 * 1024 * 1024;
const MAX_SEARCH_ENTRY_BYTES = 512 * 1024;
let searchCacheBytes = 0;

/**
 * Cached search corpus for one EPUB chapter. C-16: this is
 * buildMatchCorpus(chapter.htmlContent, 'epub') — byte-identical to the corpus
 * used by injectHighlightsSafely for search-mark injection — so search counts
 * and injected `data-search-index` values always agree.
 */
export function getCachedChapterPlainText(chapter: EpubChapter, bookId: string): string {
  const cacheKey = JSON.stringify([bookId, chapter.id]);
  const cached = chapterPlainTextCache.get(cacheKey);
  if (cached?.html === chapter.htmlContent) {
    return cached.text;
  }
  if (cached) {
    searchCacheBytes -= cached.bytes;
    chapterPlainTextCache.delete(cacheKey);
  }
  const text = buildMatchCorpus(chapter.htmlContent, 'epub');
  const bytes = (text.length + chapter.htmlContent.length + cacheKey.length) * 2;
  if (bytes > MAX_SEARCH_ENTRY_BYTES) return text;
  while (
    chapterPlainTextCache.size >= MAX_SEARCH_CACHE_SIZE ||
    searchCacheBytes + bytes > MAX_SEARCH_CACHE_BYTES
  ) {
    const firstKey = chapterPlainTextCache.keys().next().value;
    if (firstKey === undefined) break;
    searchCacheBytes -= chapterPlainTextCache.get(firstKey)!.bytes;
    chapterPlainTextCache.delete(firstKey);
  }
  chapterPlainTextCache.set(cacheKey, { html: chapter.htmlContent, text, bytes });
  searchCacheBytes += bytes;
  return text;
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
  chapterPlainTextCache.clear();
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
): Promise<SearchDocumentOutcome> {
  const cleanQuery = query.trim().replace(/\s+/g, ' ');
  const matches: SearchMatch[] = [];
  let totalMatched = 0;
  if (!cleanQuery) return { matches, totalMatched, truncated: false };
  for (let index = 0; index < chapters.length; index++) {
    if (isCancelled()) return { matches: [], totalMatched: 0, truncated: false };
    const chapter = await session.readChapter(index, false);
    const text = buildMatchCorpus(chapter.htmlContent, 'epub');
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
