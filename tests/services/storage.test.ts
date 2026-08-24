import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import { StorageService } from '../../src/services/storage';
import { BookData, Highlight, Bookmark } from '../../src/types/reader';

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
}

test('93. StorageService 真实 IndexedDB 保存/进度/级联删除集成测试', async () => {
  await resetDatabase();

  const book: BookData = {
    id: 'book-integration-1',
    title: 'Integration Book',
    format: 'markdown',
    fileSize: 123,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Hello\n\nWorld',
  };

  await StorageService.saveBook(book);

  const meta = await StorageService.getBookMeta(book.id);
  assert.equal(meta?.title, 'Integration Book');
  assert.equal(meta?.format, 'markdown');

  const full = await StorageService.getBook(book.id);
  assert.equal(full?.rawContent, '# Hello\n\nWorld');

  await StorageService.updateProgress(book.id, 42.4, '10.5', 1);
  const updated = await StorageService.getBook(book.id);
  assert.equal(updated?.readingProgress, 42);
  assert.equal(updated?.currentLocation, '10.5');
  assert.equal(updated?.currentChapterIndex, 1);

  const highlight: Highlight = {
    id: 'hl-integration-1',
    bookId: book.id,
    text: 'Hello',
    color: 'yellow',
    createdAt: 2000,
  };
  const bookmark: Bookmark = {
    id: 'bm-integration-1',
    bookId: book.id,
    title: 'Chapter 1',
    location: '10',
    chapterIndex: 1,
    createdAt: 3000,
  };
  await StorageService.saveHighlight(highlight);
  await StorageService.saveBookmark(bookmark);

  assert.equal((await StorageService.getHighlights(book.id)).length, 1);
  assert.equal((await StorageService.getBookmarks(book.id)).length, 1);

  await StorageService.deleteBook(book.id);

  assert.equal(await StorageService.getBook(book.id), undefined);
  assert.equal(await StorageService.getBookMeta(book.id), undefined);
  assert.equal((await StorageService.getHighlights(book.id)).length, 0);
  assert.equal((await StorageService.getBookmarks(book.id)).length, 0);
});
