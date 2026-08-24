import { BookMetadata, SearchMatch, EpubChapter } from '../types/reader';
import { decodeHtmlEntities, getEpubPlainText } from '../utils/htmlUtils';

export { decodeHtmlEntities };

const chapterPlainTextCache = new Map<string, string>();
const MAX_SEARCH_CACHE_SIZE = 500;

export function getCachedChapterPlainText(chapter: EpubChapter, bookId?: string): string {
  const cacheKey = bookId ? `${bookId}:${chapter.id}` : chapter.id;
  if (chapterPlainTextCache.has(cacheKey)) {
    return chapterPlainTextCache.get(cacheKey)!;
  }
  const text = getEpubPlainText(chapter.htmlContent);
  if (chapterPlainTextCache.size >= MAX_SEARCH_CACHE_SIZE) {
    const firstKey = chapterPlainTextCache.keys().next().value;
    if (firstKey) chapterPlainTextCache.delete(firstKey);
  }
  chapterPlainTextCache.set(cacheKey, text);
  return text;
}

export function clearChapterSearchCache(): void {
  chapterPlainTextCache.clear();
}

export function searchDocument(
  book: BookMetadata,
  plainText: string | undefined,
  chapters: EpubChapter[] | undefined,
  query: string
): SearchMatch[] {
  const cleanQuery = query.trim().replace(/\s+/g, ' ');
  if (!cleanQuery) return [];
  const results: SearchMatch[] = [];
  const lower = cleanQuery.toLowerCase();

  if (book.format === 'markdown' && plainText) {
    // parseMarkdown already decodes entities into plainText; decoding again
    // turns literal entity sequences like "&amp;lt;" into phantom "<" matches.
    const text = plainText.replace(/\s+/g, ' ');
    const lowerText = text.toLowerCase();
    let pos = 0;
    let matchIdx = 0;
    while ((pos = lowerText.indexOf(lower, pos)) !== -1) {
      const start = Math.max(0, pos - 40);
      const end = Math.min(text.length, pos + cleanQuery.length + 40);
      const snippet = (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
      const idx = matchIdx++;
      results.push({
        id: `search-md-${idx}`,
        snippet,
        matchIndex: idx,
        rawText: query,
      });
      pos += Math.max(1, cleanQuery.length);
      if (results.length >= 60) break;
    }
  } else if (book.format === 'epub' && chapters) {
    for (let chIdx = 0; chIdx < chapters.length; chIdx++) {
      const ch = chapters[chIdx];
      const text = getCachedChapterPlainText(ch, book.id);
      const lowerText = text.toLowerCase();
      let pos = 0;
      let chMatchIdx = 0;
      while ((pos = lowerText.indexOf(lower, pos)) !== -1) {
        const start = Math.max(0, pos - 40);
        const end = Math.min(text.length, pos + cleanQuery.length + 40);
        const snippet = (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
        const idx = chMatchIdx++;
        results.push({
          id: `search-epub-${chIdx}-${idx}`,
          chapterIndex: chIdx,
          chapterTitle: ch.title,
          snippet,
          matchIndex: idx,
          rawText: query,
        });
        pos += Math.max(1, cleanQuery.length);
        if (results.length >= 60) break;
      }
      if (results.length >= 60) break;
    }
  }

  return results;
}
