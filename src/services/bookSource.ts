import type { BookData } from '@/types/reader';
import type { ElectronFilePayload } from '@/types/electron';
import { computeBufferFingerprint, computeTextFingerprintForFile } from '@/utils/fileFingerprint';

export const LOCAL_BOOK_CACHE_LIMIT_BYTES = 10 * 1024 * 1024;

export type BookSource = (
  { kind: 'text'; text: string } | { kind: 'epub'; data: Blob | ArrayBuffer | Uint8Array }
) & { cachedFallback?: boolean };

/** Keep v3 records compatible while omitting large bodies backed by a trusted local source. */
export function prepareBookForStorage(book: BookData): BookData {
  const { rawContent, epubBlob, ...metadata } = book;
  const bytes = Math.max(book.fileSize, epubBlob?.size ?? (rawContent?.length ?? 0) * 2);
  return book.sourcePath && book.sourceToken && bytes > LOCAL_BOOK_CACHE_LIMIT_BYTES
    ? metadata
    : book;
}

async function sourceFromPayload(
  payload: ElectronFilePayload,
  book: BookData,
): Promise<BookSource> {
  let source: BookSource;
  let fingerprint: string;
  if (book.format === 'epub' && payload.data) {
    source = { kind: 'epub', data: payload.data };
    fingerprint = payload.contentFingerprint ?? (await computeBufferFingerprint(payload.data));
  } else if (book.format !== 'epub' && payload.content !== undefined) {
    source = { kind: 'text', text: payload.content };
    fingerprint = await computeTextFingerprintForFile(
      payload.content,
      payload.name,
      payload.content.length,
    );
  } else {
    throw new Error('本地文件读取不完整，请重新打开该文件');
  }
  if (book.contentFingerprint && book.contentFingerprint !== fingerprint) {
    throw new Error('本地文件内容已变化，请重新打开文件，避免混用阅读进度和批注');
  }
  return source;
}

/** Prefer disk without cloning IndexedDB payloads; small cached files can still open offline. */
export async function readStoredBookSource(book: BookData): Promise<BookSource> {
  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
  if (book.sourcePath && book.sourceToken && api?.readSourceFile) {
    let payload: ElectronFilePayload | null = null;
    try {
      payload = await api.readSourceFile(book.sourcePath, book.sourceToken);
    } catch (error) {
      console.warn('Failed to reopen local book source:', error);
    }
    if (payload) return sourceFromPayload(payload, book);
  }
  if (book.format === 'epub' && book.epubBlob)
    return { kind: 'epub', data: book.epubBlob, cachedFallback: !!book.sourceToken };
  if (book.format !== 'epub' && typeof book.rawContent === 'string')
    return { kind: 'text', text: book.rawContent, cachedFallback: !!book.sourceToken };
  if (book.sourcePath) throw new Error('本地文件已移动、删除或无法访问，请使用“打开文件”重新定位');
  throw new Error('书籍数据不完整，请重新打开该文件');
}
