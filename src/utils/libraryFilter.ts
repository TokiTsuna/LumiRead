import { mergePersistedProgress, type ProgressState } from '@/state/progressStore';
import type { BookFormat, BookMetadata, ReadingStatus } from '@/types/reader';

export type LibrarySort = 'recent' | 'added' | 'title' | 'author' | 'progress';

export const LIBRARY_SORT_LABELS: Record<LibrarySort, string> = {
  recent: '最近阅读',
  added: '最近添加',
  title: '书名',
  author: '作者',
  progress: '阅读进度',
};

export const READING_STATUS_LABELS: Record<ReadingStatus, string> = {
  unread: '未读',
  reading: '在读',
  finished: '已读完',
};

export interface LibraryFilter {
  query?: string;
  format?: BookFormat;
  status?: ReadingStatus;
  tags?: readonly string[];
  sort?: LibrarySort;
}

export function normalizeLibraryText(value: string): string {
  return value.normalize('NFKC').trim().toLowerCase();
}

export function deriveReadingStatus(book: BookMetadata): ReadingStatus {
  if (book.readingStatus) return book.readingStatus;
  if (book.readingProgress >= 100) return 'finished';
  return book.readingProgress > 0 ? 'reading' : 'unread';
}

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
const byTitle = (a: BookMetadata, b: BookMetadata) => collator.compare(a.title, b.title);
const comparators: Record<LibrarySort, (a: BookMetadata, b: BookMetadata) => number> = {
  recent: (a, b) => b.lastReadAt - a.lastReadAt,
  added: (a, b) => b.addedAt - a.addedAt,
  title: byTitle,
  author: (a, b) =>
    Number(!a.author) - Number(!b.author) || collator.compare(a.author ?? '', b.author ?? ''),
  progress: (a, b) => b.readingProgress - a.readingProgress,
};

export function filterAndSortBooks(
  books: readonly BookMetadata[],
  { query = '', format, status, tags = [], sort = 'recent' }: LibraryFilter = {},
  persisted: ProgressState['persistedByBookId'] = {},
): BookMetadata[] {
  const terms = normalizeLibraryText(query).split(/\s+/).filter(Boolean);
  const selectedTags = tags.map(normalizeLibraryText);
  return books
    .map(book => mergePersistedProgress(book, persisted[book.id]))
    .filter(book => {
      if ((format && book.format !== format) || (status && deriveReadingStatus(book) !== status))
        return false;
      if (
        selectedTags.length &&
        !selectedTags.every(tag => book.tags?.some(value => normalizeLibraryText(value) === tag))
      )
        return false;
      if (!terms.length) return true;
      const searchable = [book.title, book.author ?? '', ...(book.tags ?? [])].map(
        normalizeLibraryText,
      );
      return terms.every(term => searchable.some(field => field.includes(term)));
    })
    .sort(
      (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || comparators[sort](a, b) || byTitle(a, b),
    );
}
