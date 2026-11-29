import { unrefTimer } from '@/utils/timers';
import type { BookMetadata, EpubChapter, Highlight } from '@/types/reader';
import { exportFormatters } from '@/utils/exportFormatters';

export { escapeMarkdownText } from '@/utils/exportFormatters';
import { sanitizeFilename } from '@/utils/htmlUtils';

const REVOKE_URL_DELAY_MS = 120000;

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

export function exportHighlightsToMarkdown(
  book: BookMetadata,
  highlights: Highlight[],
  chapters: readonly Pick<EpubChapter, 'href' | 'title' | 'order'>[] = [],
): boolean {
  if (!book || highlights.length === 0) return false;

  const formatter = exportFormatters.markdown;
  const text = formatter.format({
    groups: [{ book, highlights, chapters }],
    exportedAt: new Date(),
  });
  downloadText(text, `${sanitizeFilename(book.title)}_读书笔记.md`, formatter.mimeType);
  return true;
}

export function downloadText(text: string, filename: string, mimeType: string): void {
  downloadBlob(new Blob([text], { type: mimeType }), filename);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.style.display = 'none';
  a.href = url;
  a.download = filename;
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
}
