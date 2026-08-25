import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveInitialProgressSync } from '../../src/contexts/ProgressContext.tsx';
import { BookData } from '../../src/types/reader';

function makeBook(overrides: Partial<BookData> = {}): BookData {
  return {
    id: 'book-a',
    title: 'Book A',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 30,
    rawContent: '# A',
    ...overrides,
  };
}

test('首次打开书籍时同步初始进度', () => {
  const result = resolveInitialProgressSync(null, makeBook({ readingProgress: 30 }));
  assert.deepEqual(result, { shouldSync: true, progress: 30 });
});

test('L4：同一本书的对象更新（id 不变的新引用）不得覆盖用户当前阅读进度', () => {
  // 场景：两段式读取（getBook + getBookMeta）会生成新的 currentBook 引用，
  // 若 effect 依赖整个 currentBook 且无 id 去重，用户滚动中的进度会被旧快照冲掉。
  const refreshed = makeBook({ readingProgress: 90, lastReadAt: 2000 });
  const result = resolveInitialProgressSync('book-a', refreshed);
  assert.equal(result.shouldSync, false, '同 id 的对象更新必须被跳过');
});

test('切换到另一本书时同步其初始进度', () => {
  const bookB = makeBook({ id: 'book-b', readingProgress: 80 });
  const result = resolveInitialProgressSync('book-a', bookB);
  assert.deepEqual(result, { shouldSync: true, progress: 80 });
});

test('关闭书籍时进度清零', () => {
  const result = resolveInitialProgressSync('book-b', null);
  assert.deepEqual(result, { shouldSync: true, progress: 0 });
});

test('重复关闭（无书 → 无书）不重复触发同步', () => {
  const result = resolveInitialProgressSync(null, null);
  assert.equal(result.shouldSync, false);
});

test('readingProgress 缺省时回退为 0', () => {
  const book = makeBook({ readingProgress: undefined as unknown as number });
  const result = resolveInitialProgressSync(null, book);
  assert.deepEqual(result, { shouldSync: true, progress: 0 });
});
