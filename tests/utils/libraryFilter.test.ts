import assert from 'node:assert/strict';
import test from 'node:test';
import type { BookMetadata } from '@/types/reader';
import { deriveReadingStatus, filterAndSortBooks } from '@/utils/libraryFilter';

const books: BookMetadata[] = [
  {
    id: 'a',
    title: 'Zebra',
    author: 'Ada',
    format: 'epub',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 3,
    readingProgress: 0,
    tags: ['Fiction', 'Travel'],
  },
  {
    id: 'b',
    title: 'Alpine',
    author: 'Zoe',
    format: 'markdown',
    fileSize: 1,
    addedAt: 2,
    lastReadAt: 4,
    readingProgress: 30,
    tags: ['Fiction'],
  },
  {
    id: 'c',
    title: 'Brook',
    author: 'Bo',
    format: 'txt',
    fileSize: 1,
    addedAt: 3,
    lastReadAt: 2,
    readingProgress: 100,
    pinned: true,
  },
];

test('BookMetadata 阅读状态优先，其余书籍从进度推导阅读状态', () => {
  assert.equal(deriveReadingStatus(books[0]), 'unread');
  assert.equal(deriveReadingStatus(books[1]), 'reading');
  assert.equal(deriveReadingStatus(books[2]), 'finished');
  assert.equal(deriveReadingStatus({ ...books[2], readingStatus: 'unread' }), 'unread');
});

test('书架搜索及格式、阅读状态与所有选中标签取交集，使用合并后的进度', () => {
  const persisted = { a: { bookId: 'a', progress: 100, updatedAt: 8 } };
  const filter = {
    query: 'ada TRAVEL',
    format: 'epub',
    status: 'finished',
    tags: ['fiction', 'Travel'],
  } as const;
  const result = filterAndSortBooks(books, filter, persisted);
  assert.deepEqual(
    result.map(book => [book.id, book.readingProgress]),
    [['a', 100]],
  );
  assert.deepEqual(filterAndSortBooks(books, filter), []);
  assert.deepEqual(filterAndSortBooks(books, { ...filter, tags: ['missing'] }, persisted), []);
  assert.deepEqual(filterAndSortBooks(books, { ...filter, format: 'markdown' }, persisted), []);
});

test('五种书架排序均置顶优先，近期阅读与进度排序使用最新快照', () => {
  const ids = (sort: NonNullable<Parameters<typeof filterAndSortBooks>[1]>['sort']) =>
    filterAndSortBooks(books, { sort }).map(book => book.id);
  assert.deepEqual(ids('recent'), ['c', 'b', 'a']);
  assert.deepEqual(ids('added'), ['c', 'b', 'a']);
  assert.deepEqual(ids('title'), ['c', 'b', 'a']);
  assert.deepEqual(ids('author'), ['c', 'a', 'b']);
  assert.deepEqual(ids('progress'), ['c', 'b', 'a']);
  const persisted = { a: { bookId: 'a', progress: 60, updatedAt: 8 } };
  for (const sort of ['recent', 'progress'] as const) {
    assert.deepEqual(
      filterAndSortBooks(books, { sort }, persisted).map(book => book.id),
      ['c', 'a', 'b'],
    );
  }
  assert.deepEqual(
    books.map(book => book.id),
    ['a', 'b', 'c'],
  );
});
