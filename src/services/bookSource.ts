import type { BookData, BookMetadata, BookSourceRef } from '@/types/reader';
import { LOCAL_BOOK_CACHE_LIMIT_BYTES, type ElectronFilePayload } from '../../shared/ipcContract';

export { LOCAL_BOOK_CACHE_LIMIT_BYTES };

export type BookSource = (
  { kind: 'text'; text: string } | { kind: 'epub'; data: Blob | ArrayBuffer | Uint8Array }
) & { cachedFallback?: boolean };

/** 会话级载荷只为大文件保存重定位元数据；历史无凭证记录不受影响。 */
export function shouldCacheBookContent(
  book: Pick<BookMetadata, 'sourcePath' | 'sourceToken' | 'fileSize'>,
  persistence?: ElectronFilePayload['persistence'],
): boolean {
  return !(
    book.sourcePath &&
    book.fileSize > LOCAL_BOOK_CACHE_LIMIT_BYTES &&
    (book.sourceToken || persistence === 'session')
  );
}

/** 继续使用 v3 记录，大文件的可信来源可替代离线正文。 */
export function prepareBookForStorage(book: BookData): BookData {
  const { rawContent, epubBlob, ...metadata } = book;
  const bytes = Math.max(book.fileSize, epubBlob?.size ?? (rawContent?.length ?? 0) * 2);
  return shouldCacheBookContent({ ...metadata, fileSize: bytes }) ? book : metadata;
}

function sourceFromPayload(payload: ElectronFilePayload, book: BookData): BookSource {
  if (
    (book.format === 'epub') !== payload.isBinary ||
    (payload.isBinary ? !payload.data : typeof payload.content !== 'string')
  ) {
    throw new Error('本地文件读取不完整，请重新打开该文件');
  }
  const legacyFingerprint = payload.isBinary ? undefined : payload.legacyTextFingerprint;
  if (
    book.contentFingerprint &&
    book.contentFingerprint !== payload.contentFingerprint &&
    book.contentFingerprint !== legacyFingerprint
  ) {
    throw new Error('本地文件内容已变化，请重新打开文件，避免混用阅读进度和批注');
  }
  return payload.isBinary
    ? { kind: 'epub', data: payload.data }
    : { kind: 'text', text: payload.content };
}

/** Prefer disk without cloning IndexedDB payloads; small cached files can still open offline. */
export async function readStoredBookSource(book: BookData): Promise<BookSource> {
  const api = typeof window === 'undefined' ? undefined : window.electronAPI;
  const sourceRef: BookSourceRef =
    book.sourcePath && book.sourceToken
      ? { kind: 'local', path: book.sourcePath, token: book.sourceToken }
      : { kind: 'cached' };
  if (sourceRef.kind === 'local' && api?.readSourceFile) {
    let payload: ElectronFilePayload | null = null;
    try {
      payload = await api.readSourceFile(sourceRef.path, sourceRef.token);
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
