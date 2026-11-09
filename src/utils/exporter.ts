import { BookMetadata, Highlight } from '../types/reader';
import { sanitizeFilename } from './htmlUtils';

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
 * structure into the exported note. Newlines are normalized first and then
 * escaped, so a multi-line EPUB `<dc:creator>` cannot forge a heading.
 */
export function escapeMarkdownText(text: string): string {
  if (!text) return '';
  return text
    .replace(/\r\n?/g, '\n')
    .replace(/\\/g, '\\\\')
    .replace(/[#*_[\]<>|]/g, '\\$&')
    .replace(/\n/g, '\\n');
}

export function exportHighlightsToMarkdown(book: BookMetadata, highlights: Highlight[]): boolean {
  if (!book || highlights.length === 0) return false;

  let mdText = `# 《${escapeMarkdownText(book.title)}》 读书笔记与划词摘录\n\n`;
  mdText += `- **作者**：${book.author ? escapeMarkdownText(book.author) : '未知'}\n`;
  mdText += `- **格式**：${book.format.toUpperCase()}\n`;
  mdText += `- **导出时间**：${new Date().toLocaleString()}\n`;
  mdText += `- **高亮总数**：${highlights.length} 条\n\n---\n\n`;

  highlights.forEach((h, idx) => {
    const color = HIGHLIGHT_COLORS.has(h.color) ? h.color.toUpperCase() : 'YELLOW';
    mdText += `### 摘录 ${idx + 1} [${color}]\n\n`;
    const quotedText = (h.text || '')
      .split(/\r?\n/)
      .map(line => `> ${line}`)
      .join('\n');
    mdText += `${quotedText}\n\n`;
    if (h.note) {
      const formattedNote = h.note
        .split(/\r?\n/)
        .map(line => `> ✍️ ${line}`)
        .join('\n');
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
  const nodeTimer = timer as unknown as { unref?: () => void };
  if (typeof nodeTimer.unref === 'function') nodeTimer.unref();
  pendingRevokeTimers.add(timer);
  return true;
}
