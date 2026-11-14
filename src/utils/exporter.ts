import { unrefTimer } from '@/utils/timers';
import type { BookMetadata, EpubChapter, Highlight } from '@/types/reader';
import { matchEpubHref } from '@/services/epubParser';
import { sanitizeFilename } from '@/utils/htmlUtils';

const REVOKE_URL_DELAY_MS = 120000;

// Persisted colors are a closed union, but legacy/dirty data can carry anything;
// anything outside the whitelist must not become a heading suffix.
const HIGHLIGHT_COLORS = new Set<Highlight['color']>(['yellow', 'green', 'blue', 'pink', 'purple']);

const pendingRevokeUrls = new Set<string>();
const pendingRevokeTimers = new Set<ReturnType<typeof setTimeout>>();

/**
 * Revoke every pending object URL and clear its revoke timer.
 * Runs on `beforeunload`; exported so tests can assert the pending sets are
 * emptied without dispatching a real page unload.
 */
export function flushPendingObjectUrls(): void {
  pendingRevokeTimers.forEach(clearTimeout);
  pendingRevokeTimers.clear();
  pendingRevokeUrls.forEach(url => {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  });
  pendingRevokeUrls.clear();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPendingObjectUrls);
}

/**
 * Escape free-form metadata (book title/author) so it cannot inject Markdown
 * structure into the exported note. Multi-line EPUB metadata stays on one line.
 */
export function escapeMarkdownText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\s*[\r\n\u2028\u2029]+\s*/g, ' ')
    .replace(/&/g, '&amp;')
    .replace(/[\\\x60*_[\]{}()<>#+\-.!|~=]/g, '\\$&');
}

function quoteMarkdownText(text: string, prefix = ''): string {
  return text
    .split(/\r\n?|\n|\u2028|\u2029/)
    .map(line => `> ${prefix}${escapeMarkdownText(line)}`)
    .join('\n');
}

export function exportHighlightsToMarkdown(
  book: BookMetadata,
  highlights: Highlight[],
  chapters: readonly Pick<EpubChapter, 'href' | 'title' | 'order'>[] = [],
): boolean {
  if (!book || highlights.length === 0) return false;

  let mdText = `# 《${escapeMarkdownText(book.title)}》 读书笔记与划词摘录\n\n`;
  mdText += `- **作者**：${book.author ? escapeMarkdownText(book.author) : '未知'}\n`;
  mdText += `- **格式**：${book.format.toUpperCase()}\n`;
  mdText += `- **导出时间**：${new Date().toLocaleString()}\n`;
  mdText += `- **高亮总数**：${highlights.length} 条\n\n---\n\n`;

  const orderedChapters = [...chapters].sort((a, b) => a.order - b.order);
  const orderedHighlights = highlights
    .map(highlight => {
      const offset = highlight.range?.startOffset;
      const chapterIndex = orderedChapters.findIndex(chapter =>
        matchEpubHref(chapter.href, highlight.chapterHref),
      );
      return {
        highlight,
        chapter: orderedChapters[chapterIndex],
        chapterIndex: chapterIndex < 0 ? Infinity : chapterIndex,
        offset: offset !== undefined && Number.isFinite(offset) ? offset : Infinity,
        createdAt: Number.isFinite(highlight.createdAt) ? highlight.createdAt : Infinity,
      };
    })
    .sort(
      (a, b) => a.chapterIndex - b.chapterIndex || a.offset - b.offset || a.createdAt - b.createdAt,
    );

  orderedHighlights.forEach(({ highlight: h, chapter }, idx) => {
    const color = HIGHLIGHT_COLORS.has(h.color) ? h.color.toUpperCase() : 'YELLOW';
    mdText += `### 摘录 ${idx + 1} [${color}]\n\n`;
    const chapterTitle = chapter?.title || h.chapterHref;
    if (chapterTitle) mdText += `**章节**：${escapeMarkdownText(chapterTitle)}\n\n`;
    const quotedText = quoteMarkdownText(h.text || '');
    mdText += `${quotedText}\n\n`;
    if (h.note) {
      const formattedNote = quoteMarkdownText(h.note, '✍️ ');
      mdText += `**批注**：\n${formattedNote}\n\n`;
    }
    const markedAt = new Date(h.createdAt);
    const markedAtText = Number.isFinite(markedAt.getTime()) ? markedAt.toLocaleString() : '未知';
    mdText += `*标记时间：${markedAtText}*\n\n---\n\n`;
  });

  const blob = new Blob([mdText], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  const safeTitle = sanitizeFilename(book.title);
  a.download = `${safeTitle}_读书笔记.md`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);

  pendingRevokeUrls.add(url);
  const timer = setTimeout(() => {
    pendingRevokeTimers.delete(timer);
    pendingRevokeUrls.delete(url);
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore
    }
  }, REVOKE_URL_DELAY_MS);
  // Node returns a Timeout object and a ref'd 120s timer would keep the whole
  // test process alive after the export case finishes; browsers return a
  // numeric id without unref, so the export behavior is unchanged there.
  unrefTimer(timer);
  pendingRevokeTimers.add(timer);
  return true;
}
