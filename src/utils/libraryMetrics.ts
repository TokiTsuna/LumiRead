import type { BookMetadata, ReadingStatus } from '@/types/reader';
import { deriveReadingStatus, type LibraryFilter } from '@/utils/libraryFilter';

export interface ReadingStatusCounts extends Record<ReadingStatus, number> {
  total: number;
}

export function countReadingStatuses(books: readonly BookMetadata[]): ReadingStatusCounts {
  const counts = { total: books.length, unread: 0, reading: 0, finished: 0 };
  for (const book of books) counts[deriveReadingStatus(book)]++;
  return counts;
}

export function hasLibraryFilters(filter: LibraryFilter): boolean {
  return Boolean(filter.query?.trim() || filter.format || filter.status || filter.tags?.length);
}

export function getBookProgressPercent(book: BookMetadata): number {
  if (book.readingStatus === 'finished') return 100;
  return Number.isFinite(book.readingProgress)
    ? Math.round(Math.min(100, Math.max(0, book.readingProgress)))
    : 0;
}

function isInProgress(book: BookMetadata): boolean {
  return (
    book.readingStatus === 'reading' || (book.readingProgress > 0 && book.readingProgress < 100)
  );
}

export function selectContinueReading(books: readonly BookMetadata[]): BookMetadata[] {
  return books
    .filter(book => Number.isFinite(book.lastReadAt) && book.lastReadAt > 0)
    .sort(
      (a, b) => Number(isInProgress(b)) - Number(isInProgress(a)) || b.lastReadAt - a.lastReadAt,
    )
    .slice(0, 4);
}

export function formatLastRead(lastReadAt: number, now = Date.now()): string {
  if (!Number.isFinite(lastReadAt) || lastReadAt <= 0) return '暂无阅读记录';
  const minutes = Math.floor((now - lastReadAt) / 60_000);
  if (minutes < 1) return '刚刚读过';
  if (minutes < 60) return `${minutes} 分钟前读过`;
  if (minutes < 1440) return `${Math.floor(minutes / 60)} 小时前读过`;
  if (minutes < 43_200) return `${Math.floor(minutes / 1440)} 天前读过`;
  return `${new Date(lastReadAt).toLocaleDateString('zh-CN')} 读过`;
}
