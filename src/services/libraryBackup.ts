import { libraryBackupSchema, type LibraryBackup } from '@/schemas/reader';
import type { BookMetadata } from '@/types/reader';

export const MAX_LIBRARY_BACKUP_BYTES = 25 * 1024 * 1024;
export const MAX_PORTABLE_LIBRARY_BACKUP_BYTES = 100 * 1024 * 1024;
export const MAX_LIBRARY_BACKUP_RECORDS = 100_000;
export type LibraryBackupMode = 'merge' | 'replace';

function checkSize(text: string, limit: number): void {
  if (text.length > limit || new TextEncoder().encode(text).byteLength > limit) {
    throw new Error(`备份文件超过 ${limit / 1024 ** 2} MiB`);
  }
}

function checkCount(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  const counts = ['books', 'highlights', 'bookmarks'].map(key => {
    const rows: unknown = Reflect.get(value, key);
    return Array.isArray(rows) ? rows.length : 0;
  });
  if (counts.reduce((total, count) => total + count, 0) > MAX_LIBRARY_BACKUP_RECORDS) {
    throw new Error('备份文件超过 100,000 条记录');
  }
}

export function serializeLibraryBackup(backup: LibraryBackup, portable = false): string {
  checkCount(backup);
  const normalized = libraryBackupSchema.parse(backup);
  const json = JSON.stringify({ ...normalized, books: normalized.books.map(portableBookMetadata) });
  checkSize(json, portable ? MAX_PORTABLE_LIBRARY_BACKUP_BYTES : MAX_LIBRARY_BACKUP_BYTES);
  return json;
}

function uniqueIds(rows: readonly { id: string }[]): Set<string> {
  const ids = new Set<string>();
  for (const { id } of rows) {
    if (!id || ids.has(id)) throw new Error('备份包含空白或重复的记录 ID');
    ids.add(id);
  }
  return ids;
}

export function parseLibraryBackup(raw: unknown, portable = false): LibraryBackup {
  if (typeof raw !== 'string') checkCount(raw);
  const json = typeof raw === 'string' ? raw : JSON.stringify(raw);
  if (json === undefined) throw new Error('备份格式无效');
  checkSize(json, portable ? MAX_PORTABLE_LIBRARY_BACKUP_BYTES : MAX_LIBRARY_BACKUP_BYTES);
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new Error('备份文件不是有效的 JSON');
  }
  checkCount(value);

  const result = libraryBackupSchema.safeParse(value);
  if (!result.success) throw new Error('备份格式无效或版本不受支持');
  const { books, highlights, bookmarks } = result.data;
  const bookIds = uniqueIds(books);
  uniqueIds(highlights);
  uniqueIds(bookmarks);
  if (
    highlights.some(row => !bookIds.has(row.bookId)) ||
    bookmarks.some(row => !bookIds.has(row.bookId))
  ) {
    throw new Error('备份包含缺少书籍的高亮或书签');
  }
  return result.data;
}

export function portableBookMetadata(book: BookMetadata): BookMetadata {
  const { sourceToken: _sourceToken, sourcePath: _sourcePath, coverUrl, ...metadata } = book;
  return coverUrl && !/^blob:/i.test(coverUrl) ? { ...metadata, coverUrl } : metadata;
}

export function isCompatibleBook(local: BookMetadata, incoming: BookMetadata): boolean {
  return (
    local.format === incoming.format &&
    (!local.contentFingerprint ||
      !incoming.contentFingerprint ||
      local.contentFingerprint === incoming.contentFingerprint)
  );
}

function mergeBookProgress(local: BookMetadata, incoming: BookMetadata): BookMetadata {
  const merged = { ...local };
  if (incoming.lastReadAt > local.lastReadAt) {
    merged.lastReadAt = incoming.lastReadAt;
    merged.readingProgress = incoming.readingProgress;
    merged.currentLocation = incoming.currentLocation;
    merged.currentChapterIndex = incoming.currentChapterIndex;
  }
  if ((incoming.totalReadingSeconds ?? 0) > (local.totalReadingSeconds ?? 0))
    merged.totalReadingSeconds = incoming.totalReadingSeconds;
  if (
    incoming.finishedAt !== undefined &&
    (local.finishedAt === undefined || incoming.finishedAt < local.finishedAt)
  )
    merged.finishedAt = incoming.finishedAt;
  return merged;
}

function bookFingerprint(book: BookMetadata): string | undefined {
  return book.contentFingerprint ? `${book.format}:${book.contentFingerprint}` : undefined;
}

function availableId(id: string, occupied: (id: string) => boolean): string {
  let suffix = 1;
  while (occupied(`${id}~${suffix}`)) suffix++;
  return `${id}~${suffix}`;
}

export function mergeBackupBooks(
  localBooks: readonly BookMetadata[],
  incomingBooks: readonly BookMetadata[],
  occupiedIds: ReadonlySet<string>,
): { books: BookMetadata[]; bookIds: Map<string, string> } {
  const localById = new Map(localBooks.map(book => [book.id, book]));
  const byFingerprint = new Map<string, string>();
  for (const book of localBooks) {
    const fingerprint = bookFingerprint(book);
    if (fingerprint && !byFingerprint.has(fingerprint)) byFingerprint.set(fingerprint, book.id);
  }
  const reservedIds = new Set(incomingBooks.map(book => book.id));
  const books = new Map<string, BookMetadata>();
  const bookIds = new Map<string, string>();
  for (const incomingRaw of incomingBooks) {
    const incoming = portableBookMetadata(incomingRaw);
    const fingerprint = bookFingerprint(incoming);
    const sameId = localById.get(incoming.id);
    const fingerprintMatch = fingerprint && byFingerprint.get(fingerprint);
    const matchingId =
      (sameId && fingerprint && bookFingerprint(sameId) === fingerprint
        ? sameId.id
        : fingerprintMatch) ||
      (sameId && isCompatibleBook(sameId, incoming) ? sameId.id : undefined);
    const id =
      matchingId ??
      (occupiedIds.has(incoming.id) || sameId
        ? availableId(
            incoming.id,
            candidate =>
              reservedIds.has(candidate) || localById.has(candidate) || occupiedIds.has(candidate),
          )
        : incoming.id);
    const local = localById.get(id);
    const merged = local ? mergeBookProgress(local, incoming) : { ...incoming, id };
    localById.set(id, merged);
    if (fingerprint && !byFingerprint.has(fingerprint)) byFingerprint.set(fingerprint, id);
    books.set(id, merged);
    bookIds.set(incoming.id, id);
  }
  return { books: [...books.values()], bookIds };
}

export function mergeBackupAnnotations<T extends { id: string; bookId: string }>(
  local: readonly T[],
  incoming: readonly T[],
  bookIds: ReadonlyMap<string, string>,
): T[] {
  const owners = new Map(local.map(row => [row.id, row.bookId]));
  const reserved = new Set(incoming.map(row => row.id));
  return incoming.map(row => {
    const bookId = bookIds.get(row.bookId) ?? row.bookId;
    const owner = owners.get(row.id);
    const id =
      owner === undefined || owner === bookId
        ? row.id
        : availableId(row.id, candidate => {
            const existing = owners.get(candidate);
            return reserved.has(candidate) || (existing !== undefined && existing !== bookId);
          });
    owners.set(id, bookId);
    return { ...row, id, bookId };
  });
}
