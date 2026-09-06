import { BookMetadata, SearchMatch, EpubChapter } from '../types/reader';
import { decodeHtmlEntities, getEpubSearchText } from '../utils/htmlUtils';
import { SEARCH_BLOCK_SEPARATOR } from '../utils/protectTokens';

export { decodeHtmlEntities };

const chapterPlainTextCache = new Map<string, { html: string; text: string; bytes: number }>();
const MAX_SEARCH_CACHE_SIZE = 500;
const MAX_SEARCH_CACHE_BYTES = 8 * 1024 * 1024;
const MAX_SEARCH_ENTRY_BYTES = 512 * 1024;
let searchCacheBytes = 0;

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
  const text = getEpubSearchText(chapter.htmlContent);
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

export function clearChapterSearchCache(): void {
  chapterPlainTextCache.clear();
  searchCacheBytes = 0;
}

export function searchDocument(
  book: BookMetadata,
  plainText: string | undefined,
  chapters: EpubChapter[] | undefined,
  query: string,
  mdSearchText?: string,
): SearchMatch[] {
  const cleanQuery = query.trim().replace(/\s+/g, ' ');
  if (!cleanQuery) return [];
  const results: SearchMatch[] = [];
  const lower = cleanQuery.toLowerCase();
  const displayText = (text: string) => text.split(SEARCH_BLOCK_SEPARATOR).join(' ');

  if ((book.format === 'markdown' || book.format === 'txt') && plainText) {
    // parseMarkdown already decodes entities into plainText; decoding again
    // turns literal entity sequences like "&amp;lt;" into phantom "<" matches.
    // mdSearchText is the search-oriented text with protected-block separators.
    const text = (mdSearchText ?? plainText).replace(/\s+/g, ' ');
    const snippetSource = displayText(text);
    const lowerText = text.toLowerCase();
    let pos = 0;
    let matchIdx = 0;
    while ((pos = lowerText.indexOf(lower, pos)) !== -1) {
      const start = Math.max(0, pos - 40);
      const end = Math.min(text.length, pos + cleanQuery.length + 40);
      const snippet =
        (start > 0 ? '...' : '') +
        snippetSource.slice(start, end) +
        (end < text.length ? '...' : '');
      const idx = matchIdx++;
      results.push({
        id: `search-md-${idx}`,
        snippet,
        matchIndex: idx,
        rawText: cleanQuery,
      });
      pos += Math.max(1, cleanQuery.length);
      if (results.length >= 60) break;
    }
  } else if (book.format === 'epub' && chapters) {
    for (let chIdx = 0; chIdx < chapters.length; chIdx++) {
      const ch = chapters[chIdx];
      const text = getCachedChapterPlainText(ch, book.id);
      const snippetSource = displayText(text);
      const lowerText = text.toLowerCase();
      let pos = 0;
      let chMatchIdx = 0;
      while ((pos = lowerText.indexOf(lower, pos)) !== -1) {
        const start = Math.max(0, pos - 40);
        const end = Math.min(text.length, pos + cleanQuery.length + 40);
        const snippet =
          (start > 0 ? '...' : '') +
          snippetSource.slice(start, end) +
          (end < text.length ? '...' : '');
        const idx = chMatchIdx++;
        results.push({
          id: `search-epub-${chIdx}-${idx}`,
          chapterIndex: chIdx,
          chapterTitle: ch.title,
          snippet,
          matchIndex: idx,
          rawText: cleanQuery,
        });
        pos += Math.max(1, cleanQuery.length);
        if (results.length >= 60) break;
      }
      if (results.length >= 60) break;
    }
  }

  return results;
}
