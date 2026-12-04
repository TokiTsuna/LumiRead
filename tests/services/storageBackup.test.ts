import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import test, { beforeEach } from 'node:test';
import {
  DatabaseVersionMismatchError,
  DEFAULT_SETTINGS,
  getDatabaseVersionMismatch,
  probeLocalDbVersion,
  restoreDowngradedDatabase,
  StorageService,
} from '@/services/storage';
import type { LibraryBackup } from '@/schemas/reader';
import type { BookData } from '@/types/reader';
import { serializeLibraryBackup } from '@/services/libraryBackup';
import { libraryWriteQueue, settingsWriteQueue } from '@/utils/writeQueue';

const book: BookData = {
  id: 'local-book',
  title: 'Portable book',
  format: 'markdown',
  fileSize: 50,
  addedAt: 1,
  lastReadAt: 10,
  readingProgress: 20,
  currentLocation: '20',
  contentFingerprint: 'portable-content',
  sourcePath: 'C:/Books/portable.md',
  sourceToken: 'local-credential',
  rawContent: 'Original document',
  coverUrl: 'blob:local-cover',
};

function backup(): LibraryBackup {
  const remoteId = 'remote-book';
  return {
    schemaVersion: 1,
    exportedAt: '2026-11-26T00:00:00.000Z',
    books: [
      {
        ...book,
        id: remoteId,
        lastReadAt: 30,
        readingProgress: 55,
        currentLocation: '55',
        currentChapterIndex: 3,
        totalReadingSeconds: 120,
        finishedAt: 25,
        sourcePath: '/remote/portable.md',
        sourceToken: 'untrusted-credential',
      },
    ],
    highlights: [{ id: 'hl', bookId: remoteId, text: 'Quote', color: 'blue', createdAt: 2 }],
    bookmarks: [{ id: 'bm', bookId: remoteId, title: 'Mark', location: '55', createdAt: 3 }],
    settings: { theme: 'dark' },
  };
}

beforeEach(async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.deleteDatabase('lumiread_database');
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error);
  });
});

test('Library backup exports reading data without device paths, plugin policy or credentials', async () => {
  await StorageService.saveBook(book);
  const { highlights, bookmarks } = backup();
  await StorageService.saveHighlight({ ...highlights[0], bookId: book.id });
  await StorageService.saveBookmark({ ...bookmarks[0], bookId: book.id });
  const settings = {
    ...DEFAULT_SETTINGS,
    fontSize: 25,
    pluginPolicy: { networkEnabled: true },
    serviceSecrets: { token: 'plugin-credential' },
  };
  await StorageService.saveSettings(settings);
  const result = await StorageService.exportLibraryBackup();
  assert.equal(result.schemaVersion, 1);
  assert.ok(Number.isFinite(Date.parse(result.exportedAt)));
  assert.deepEqual(
    result.books,
    [await StorageService.getBookMeta(book.id)].map(meta => {
      const { sourceToken: _token, sourcePath: _path, ...portable } = meta!;
      return portable;
    }),
  );
  assert.equal('rawContent' in result.books[0], false);
  assert.doesNotMatch(
    JSON.stringify(result),
    /pluginPolicy|serviceSecrets|plugin-credential|portable\.md/,
  );
  assert.equal(result.highlights[0]?.text, 'Quote');
  assert.equal(result.bookmarks[0]?.title, 'Mark');
  assert.equal(result.settings?.fontSize, 25);
});

test('Serializing a backup strips legacy paths and unrecognized plugin data from every section', () => {
  const input = { ...backup(), plugins: { networkEnabled: true }, secrets: { key: 'plugin-key' } };
  const json = serializeLibraryBackup(input);
  assert.doesNotMatch(
    json,
    /sourcePath|sourceToken|rawContent|plugin-key|networkEnabled|"plugins"|"secrets"/,
  );
  assert.match(json, /"readingProgress":55/);
});

test('Library backup merge remaps Highlight and Bookmark by contentFingerprint and keeps local source credentials', async () => {
  await StorageService.saveBook(book);
  await StorageService.importLibraryBackup(JSON.stringify(backup()), 'merge');
  const [merged] = await StorageService.getAllBooks();
  assert.equal(merged.id, book.id);
  assert.equal(merged.lastReadAt, 30);
  assert.equal(merged.readingProgress, 55);
  assert.equal(merged.currentLocation, '55');
  assert.equal(merged.currentChapterIndex, 3);
  assert.equal(merged.totalReadingSeconds, 120);
  assert.equal(merged.finishedAt, 25);
  assert.equal(merged.sourcePath, book.sourcePath);
  assert.equal(merged.sourceToken, book.sourceToken);
  assert.equal((await StorageService.getAllHighlights())[0]?.bookId, book.id);
  assert.equal((await StorageService.getAllBookmarks())[0]?.bookId, book.id);
  assert.equal(await StorageService.getBook('remote-book'), undefined);
  assert.equal((await StorageService.getBook(book.id))?.rawContent, book.rawContent);
  const older = backup();
  older.books[0].lastReadAt = 20;
  older.books[0].readingProgress = 95;
  older.books[0].totalReadingSeconds = 150;
  older.books[0].finishedAt = 23;
  await StorageService.importLibraryBackup(older, 'merge');
  assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 55);
  assert.equal((await StorageService.getBookMeta(book.id))?.totalReadingSeconds, 150);
  assert.equal((await StorageService.getBookMeta(book.id))?.finishedAt, 23);
  assert.equal((await StorageService.getAllHighlights()).length, 1);
});

test('Library backup replace waits for two write queues, prunes orphan payloads and ignores incoming tokens', async () => {
  const queuedSettings = settingsWriteQueue.run(signal =>
    StorageService.saveSettings({ ...DEFAULT_SETTINGS, theme: 'amber', fontSize: 31 }, signal),
  );
  const queuedBook = libraryWriteQueue.run(signal => StorageService.saveBook(book, signal));
  await StorageService.importLibraryBackup(backup(), 'replace');
  await Promise.all([queuedSettings, queuedBook]);
  assert.deepEqual(
    (await StorageService.getAllBooks()).map(item => item.id),
    ['remote-book'],
  );
  assert.equal(await StorageService.getBook(book.id), undefined);
  assert.equal(await StorageService.getBook('remote-book'), undefined);
  const restored = await StorageService.getBookMeta('remote-book');
  assert.equal(restored?.sourceToken, undefined);
  assert.equal(restored?.sourcePath, undefined);
  assert.equal(restored?.coverUrl, undefined);
  assert.deepEqual(await StorageService.getSettings(), { ...DEFAULT_SETTINGS, theme: 'dark' });
});

test('Library backup rejects malformed, oversized, over-count, orphaned and aborted imports before replacement', async () => {
  await StorageService.saveBook(book);
  await assert.rejects(
    StorageService.importLibraryBackup({ ...backup(), schemaVersion: 2 }, 'replace'),
  );
  await assert.rejects(
    StorageService.importLibraryBackup(' '.repeat(25 * 1024 * 1024 + 1), 'replace'),
  );
  const large = backup();
  large.books[0].description = '中'.repeat(9 * 1024 * 1024);
  await assert.rejects(StorageService.importLibraryBackup(large, 'replace'));
  const many = backup();
  many.highlights = Array.from({ length: 100_000 }, (_, index) => ({
    ...many.highlights[0],
    id: String(index),
  }));
  await assert.rejects(StorageService.importLibraryBackup(many, 'replace'));
  const orphan = backup();
  orphan.highlights[0].bookId = 'missing';
  await assert.rejects(StorageService.importLibraryBackup(orphan, 'replace'));
  await assert.rejects(
    StorageService.importLibraryBackup(backup(), 'replace', AbortSignal.abort()),
  );
  assert.equal((await StorageService.getBook(book.id))?.rawContent, book.rawContent);
  assert.equal((await StorageService.getAllBooks()).length, 1);
});

test('Library backup finishes legacy books migration before taking its snapshot', async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('lumiread_database', 1);
    request.onupgradeneeded = () => {
      const books = request.result.createObjectStore('books', { keyPath: 'id' });
      books.createIndex('by-lastRead', 'lastReadAt');
      books.put(book);
    };
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
  const result = await StorageService.exportLibraryBackup();
  assert.equal(result.books[0]?.id, book.id);
  assert.equal(result.books[0]?.sourceToken, undefined);
  assert.equal(result.books[0]?.coverUrl, undefined);
  assert.equal((await StorageService.getBookMeta(book.id))?.sourceToken, book.sourceToken);
});

test('a higher database raises a structured error and remains intact until a valid recovery backup is supplied', async () => {
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('lumiread_database', 4);
    request.onupgradeneeded = () => request.result.createObjectStore('newer-version');
    request.onsuccess = () => {
      request.result.close();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
  assert.equal(await probeLocalDbVersion(), 4);
  await assert.rejects(
    StorageService.exportLibraryBackup(),
    error =>
      error instanceof DatabaseVersionMismatchError &&
      error.supportedVersion === 3 &&
      error.diskVersion === 4,
  );
  await assert.rejects(restoreDowngradedDatabase('{}', () => {}));
  assert.equal(await probeLocalDbVersion(), 4);
  await restoreDowngradedDatabase(JSON.stringify(backup()), () =>
    assert.fail('Recovery database must not be blocked'),
  );
  assert.equal(getDatabaseVersionMismatch(), null);
  assert.equal(await probeLocalDbVersion(), 3);
  assert.equal((await StorageService.getAllBooks())[0].id, 'remote-book');
  assert.equal(await StorageService.getBook('remote-book'), undefined);
  assert.equal((await StorageService.getAllHighlights())[0].id, 'hl');
  assert.equal((await StorageService.getAllBookmarks())[0].id, 'bm');
  assert.equal((await StorageService.getSettings()).theme, 'dark');
});

test('Library backup replace rolls back every store when cancelled after issuing restore writes', async t => {
  await StorageService.saveBook(book);
  const { highlights, bookmarks } = backup();
  await StorageService.saveHighlight({ ...highlights[0], bookId: book.id, text: 'Local quote' });
  await StorageService.saveBookmark({ ...bookmarks[0], bookId: book.id, title: 'Local bookmark' });
  await StorageService.saveSettings({ ...DEFAULT_SETTINGS, theme: 'amber' });
  const controller = new AbortController();
  const put = IDBObjectStore.prototype.put;
  t.mock.method(
    IDBObjectStore.prototype,
    'put',
    function (this: IDBObjectStore, value: unknown, key?: IDBValidKey): IDBRequest<IDBValidKey> {
      const request = put.call(this, value, key);
      if (this.name === 'bookmarks') request.addEventListener('success', () => controller.abort());
      return request;
    },
  );
  t.after(async () => {
    await Promise.allSettled([libraryWriteQueue.flush(), settingsWriteQueue.flush()]);
  });
  await assert.rejects(StorageService.importLibraryBackup(backup(), 'replace', controller.signal), {
    name: 'AbortError',
  });
  assert.equal((await StorageService.getAllBooks())[0]?.id, book.id);
  assert.equal((await StorageService.getBook(book.id))?.rawContent, book.rawContent);
  assert.equal((await StorageService.getAllHighlights())[0]?.text, 'Local quote');
  assert.equal((await StorageService.getAllBookmarks())[0]?.title, 'Local bookmark');
  assert.equal((await StorageService.getSettings()).theme, 'amber');
});
