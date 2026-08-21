import { BookMetadata, SearchMatch, EpubChapter } from '../types/reader';

export function searchDocument(
  book: BookMetadata,
  plainText: string | undefined,
  chapters: EpubChapter[] | undefined,
  query: string
): SearchMatch[] {
  if (!query.trim()) return [];
  const results: SearchMatch[] = [];
  const lower = query.toLowerCase();

  if (book.format === 'markdown' && plainText) {
    let pos = 0;
    let matchIdx = 0;
    while ((pos = plainText.toLowerCase().indexOf(lower, pos)) !== -1) {
      const start = Math.max(0, pos - 40);
      const end = Math.min(plainText.length, pos + query.length + 40);
      const snippet = (start > 0 ? '...' : '') + plainText.slice(start, end) + (end < plainText.length ? '...' : '');
      results.push({
        id: `search-md-${matchIdx++}`,
        snippet,
        matchIndex: pos,
        rawText: query,
      });
      pos += query.length;
      if (results.length >= 60) break;
    }
  } else if (book.format === 'epub' && chapters) {
    let matchIdx = 0;
    chapters.forEach((ch, chIdx) => {
      const tempDiv = document.createElement('div');
      tempDiv.innerHTML = ch.htmlContent;
      const text = tempDiv.textContent || '';
      let pos = 0;
      while ((pos = text.toLowerCase().indexOf(lower, pos)) !== -1) {
        const start = Math.max(0, pos - 40);
        const end = Math.min(text.length, pos + query.length + 40);
        const snippet = (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
        results.push({
          id: `search-epub-${chIdx}-${matchIdx++}`,
          chapterIndex: chIdx,
          chapterTitle: ch.title,
          snippet,
          matchIndex: pos,
          rawText: query,
        });
        pos += query.length;
        if (results.length >= 60) break;
      }
    });
  }

  return results;
}
