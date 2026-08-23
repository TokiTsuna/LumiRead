import { BookMetadata, SearchMatch, EpubChapter } from '../types/reader';
import { decodeHtmlEntities, getEpubPlainText } from '../utils/htmlUtils';
import MiniSearch from 'minisearch';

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

const chapterSearchIndexCache = new Map<string, MiniSearch>();
const MAX_SEARCH_INDEX_CACHE_SIZE = 20;

function searchTokenizer(text: string): string[] {
  return text.toLowerCase().match(/[a-z0-9]+|[\u4e00-\u9fa5]/g) || [];
}

export function getChapterSearchIndex(bookId: string, chapters: EpubChapter[]): MiniSearch {
  const cached = chapterSearchIndexCache.get(bookId);
  if (cached) return cached;

  const mini = new MiniSearch({
    fields: ['title', 'text'],
    storeFields: ['index'],
    tokenize: searchTokenizer,
    processTerm: (term) => term,
  });

  const docs = chapters.map((ch, index) => ({
    id: String(index),
    title: ch.title,
    text: getCachedChapterPlainText(ch, bookId),
    index,
  }));
  mini.addAll(docs);

  if (chapterSearchIndexCache.size >= MAX_SEARCH_INDEX_CACHE_SIZE) {
    const oldestKey = chapterSearchIndexCache.keys().next().value;
    if (oldestKey) chapterSearchIndexCache.delete(oldestKey);
  }
  chapterSearchIndexCache.set(bookId, mini);
  return mini;
}

export function clearChapterSearchCache(): void {
  chapterPlainTextCache.clear();
  chapterSearchIndexCache.clear();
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
    const text = decodeHtmlEntities(plainText).replace(/\s+/g, ' ');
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
    const mini = getChapterSearchIndex(book.id, chapters);
    const miniHits = mini.search(cleanQuery);
    // Fall back to scanning all chapters when MiniSearch returns no candidate hits
    // (e.g. punctuation-only queries) so the linear search semantics stay unchanged.
    const candidateChapters = miniHits.length > 0 ? new Set(miniHits.map((r) => Number(r.id))) : null;

    for (let chIdx = 0; chIdx < chapters.length; chIdx++) {
      if (candidateChapters && !candidateChapters.has(chIdx)) continue;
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
