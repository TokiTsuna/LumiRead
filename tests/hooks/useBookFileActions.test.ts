import test from 'node:test';
import assert from 'node:assert/strict';
import { BookData, BookMetadata } from '../../src/types/reader';
import { applyBookMetaProgress, buildBookToSave } from '../../src/hooks/useBookFileActions';

function makeFullBook(overrides: Partial<BookData> = {}): BookData {
  return {
    id: 'book-select',
    title: 'Select Book',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 10,
    currentLocation: '10',
    currentChapterIndex: 0,
    rawContent: '# Select',
    ...overrides,
  };
}

function makeMeta(overrides: Partial<BookMetadata> = {}): BookMetadata {
  return {
    id: 'book-select',
    title: 'Select Book',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 10,
    ...overrides,
  };
}

test('applyBookMetaProgress 以 bookMeta 的最新进度覆盖 books 中的旧进度', () => {
  const fullBook = makeFullBook();
  const meta = makeMeta({
    readingProgress: 90,
    currentLocation: '90',
    currentChapterIndex: 3,
    lastReadAt: 9999,
  });

  const merged = applyBookMetaProgress(fullBook, meta);

  assert.equal(merged.readingProgress, 90, '进度以 bookMeta 为准');
  assert.equal(merged.currentLocation, '90');
  assert.equal(merged.currentChapterIndex, 3);
  assert.equal(merged.lastReadAt, 9999, 'lastReadAt 以 bookMeta 为准');
  assert.equal(merged.rawContent, '# Select', 'books 大字段内容保留');
  assert.notEqual(merged, fullBook, '必须返回副本而非原地修改');
  // 输入不可变：books 记录保持旧值
  assert.equal(fullBook.readingProgress, 10);
  assert.equal(fullBook.lastReadAt, 1000);
});

test('applyBookMetaProgress 在 bookMeta 缺失可选进度字段时保留 books 旧值', () => {
  const fullBook = makeFullBook({ currentLocation: '12', currentChapterIndex: 1 });
  const meta = makeMeta({ readingProgress: 40, lastReadAt: 2000 });

  const merged = applyBookMetaProgress(fullBook, meta);

  assert.equal(merged.readingProgress, 40);
  assert.equal(merged.currentLocation, '12', 'bookMeta 未记录位置时保留 books 旧位置');
  assert.equal(merged.currentChapterIndex, 1);
});

test('applyBookMetaProgress 在 bookMeta 缺失时原样返回 books 记录', () => {
  const fullBook = makeFullBook();
  assert.equal(applyBookMetaProgress(fullBook, undefined), fullBook);
});

test('buildBookToSave 合并 liveBook 与 pendingProgress 且不修改已交给 setCurrentBook 的状态对象', () => {
  const fullBook = makeFullBook();
  const liveBook = makeMeta({
    readingProgress: 40,
    currentLocation: '40',
    currentChapterIndex: 2,
  });
  const pending = {
    bookId: 'book-select',
    progress: 60,
    currentLocation: '60',
    chapterIndex: 4,
  };
  const now = 123456;

  const bookToSave = buildBookToSave(fullBook, liveBook, pending, now);

  // pendingProgress 是最新写入意图，必须优先于 liveBook
  assert.equal(bookToSave.readingProgress, 60);
  assert.equal(bookToSave.currentLocation, '60');
  assert.equal(bookToSave.currentChapterIndex, 4);
  assert.equal(bookToSave.lastReadAt, now, '保存副本刷新 lastReadAt');
  assert.equal(bookToSave.rawContent, '# Select', '内容字段完整保留');

  // M2：状态对象保持不可变，保存用副本
  assert.notEqual(bookToSave, fullBook);
  assert.equal(fullBook.readingProgress, 10, '原状态对象的进度不被原地修改');
  assert.equal(fullBook.lastReadAt, 1000, '原状态对象的 lastReadAt 不被原地修改');
  assert.equal(fullBook.currentLocation, '10');
});

test('buildBookToSave 仅合并 id 匹配的 liveBook', () => {
  const fullBook = makeFullBook();
  const otherBookLive = makeMeta({ id: 'book-other', readingProgress: 99 });
  const now = 123456;

  const bookToSave = buildBookToSave(fullBook, otherBookLive, null, now);

  assert.equal(bookToSave.readingProgress, 10, '其他书籍的 liveBook 不得混入');
  assert.equal(bookToSave.lastReadAt, now);
});

test('buildBookToSave 在 liveBook 与 pending 均缺失时仍返回带新 lastReadAt 的副本', () => {
  const fullBook = makeFullBook();
  const now = 654321;

  const bookToSave = buildBookToSave(fullBook, null, null, now);

  assert.equal(bookToSave.readingProgress, 10);
  assert.equal(bookToSave.lastReadAt, now);
  assert.notEqual(bookToSave, fullBook);
  assert.equal(fullBook.lastReadAt, 1000);
});

test('buildBookToSave 在 liveBook 进度缺省时回退到 fullBook 进度', () => {
  const fullBook = makeFullBook({ readingProgress: 25 });
  const liveBook = makeMeta({ readingProgress: undefined as unknown as number });
  const now = 1;

  const bookToSave = buildBookToSave(fullBook, liveBook, null, now);

  assert.equal(bookToSave.readingProgress, 25, 'liveBook.readingProgress 缺省时保留原值');
});
