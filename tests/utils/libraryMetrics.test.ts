import assert from 'node:assert/strict';
import test from 'node:test';
import type { BookMetadata } from '@/types/reader';
import {
  countReadingStatuses,
  formatLastRead,
  getBookProgressPercent,
  selectContinueReading,
} from '@/utils/libraryMetrics';

const book = (id: string, overrides: Partial<BookMetadata> = {}): BookMetadata => ({
  id,
  title: id,
  format: 'markdown',
  fileSize: 1,
  addedAt: 1,
  lastReadAt: 0,
  readingProgress: 0,
  ...overrides,
});

test('续读优先在读书籍，再按最近阅读排序，最多保留四册', () => {
  const books = [
    book('无记录', { readingProgress: 30 }),
    book('新书', { lastReadAt: 5 }),
    book('刚读完', { lastReadAt: 4, readingStatus: 'finished' }),
    book('部分进度', { lastReadAt: 2, readingProgress: 10 }),
    book('标记在读', { lastReadAt: 3, readingStatus: 'reading' }),
    book('较早读完', { lastReadAt: 1, readingProgress: 100 }),
  ];
  assert.deepEqual(
    selectContinueReading(books).map(({ id }) => id),
    ['标记在读', '部分进度', '新书', '刚读完'],
  );
  assert.deepEqual(countReadingStatuses(books), { unread: 1, reading: 3, finished: 2, total: 6 });
});

test('书架进度取整并兼容已读完标记，阅读时间使用简明相对时间', () => {
  assert.equal(getBookProgressPercent(book('进度', { readingProgress: 28.6 })), 29);
  assert.equal(
    getBookProgressPercent(book('完成', { readingProgress: 25, readingStatus: 'finished' })),
    100,
  );
  assert.equal(formatLastRead(1, 600_001), '10 分钟前读过');
  assert.equal(formatLastRead(0, 600_001), '暂无阅读记录');
});
