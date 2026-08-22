import { BookMetadata, SearchMatch, EpubChapter } from '../types/reader';

export function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, '\u00A0')
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      const code = parseInt(hex, 16);
      try {
        return !isNaN(code) ? String.fromCodePoint(code) : _;
      } catch {
        return _;
      }
    })
    .replace(/&#([0-9]+);/g, (_, dec) => {
      const code = parseInt(dec, 10);
      try {
        return !isNaN(code) ? String.fromCodePoint(code) : _;
      } catch {
        return _;
      }
    });
}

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
    const text = decodeHtmlEntities(plainText);
    let pos = 0;
    let matchIdx = 0;
    while ((pos = text.toLowerCase().indexOf(lower, pos)) !== -1) {
      const start = Math.max(0, pos - 40);
      const end = Math.min(text.length, pos + query.length + 40);
      const snippet = (start > 0 ? '...' : '') + text.slice(start, end) + (end < text.length ? '...' : '');
      const idx = matchIdx++;
      results.push({
        id: `search-md-${idx}`,
        snippet,
        matchIndex: idx,
        rawText: query,
      });
      pos += query.length;
      if (results.length >= 60) break;
    }
  } else if (book.format === 'epub' && chapters) {
    for (let chIdx = 0; chIdx < chapters.length; chIdx++) {
      const ch = chapters[chIdx];
      // Fast text stripping and HTML entity decoding
      const rawText = ch.htmlContent.replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>|<[^>]+>/gi, ' ').replace(/\s+/g, ' ');
      const text = decodeHtmlEntities(rawText);
      let pos = 0;
      let chMatchIdx = 0;
      while ((pos = text.toLowerCase().indexOf(lower, pos)) !== -1) {
        const start = Math.max(0, pos - 40);
        const end = Math.min(text.length, pos + query.length + 40);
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
        pos += query.length;
        if (results.length >= 60) break;
      }
      if (results.length >= 60) break;
    }
  }

  return results;
}
