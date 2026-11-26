import { flushAsyncWork } from '../helpers/async.ts';
import 'fake-indexeddb/auto';
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeBookWriteTimeoutMs,
  DEFAULT_SETTINGS,
  OPEN_DB_TIMEOUT_MS,
  STORAGE_WRITE_TIMEOUT_MS,
  StorageService,
  StorageUnavailableError,
  WriteAbortedError,
} from '../../src/services/storage';
// 静态 import：vite-node 直跑时「测试回调内首次 await import(src 模块)」会永久挂起，
// 因此队列单例必须在文件顶部静态载入。
import {
  SerializedWriteQueue,
  serializedWriteQueue,
  WriteTimeoutError,
} from '../../src/utils/writeQueue';
import { BookData, Highlight, Bookmark } from '../../src/types/reader';
import { installDomGlobals } from '../helpers/jsdom.ts';
import { LOCAL_BOOK_CACHE_LIMIT_BYTES } from '@/services/bookSource';
import { accumulateBookReadingTime } from '@/services/readingStats';
import { isEqualSettings, settingsSchema } from '@/schemas/reader';

test('阅读时长与首次读完时间在现有 bookMeta 进度事务内一并写入', async () => {
  const env = await installDomGlobals();
  const book: BookData = {
    id: 'reading-time-storage',
    title: 'Reading time',
    format: 'markdown',
    fileSize: 0,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  try {
    await StorageService.saveBook(book);
    accumulateBookReadingTime(book.id, 0, 42.5);
    const transact = mock.method(IDBDatabase.prototype, 'transaction');
    try {
      await StorageService.updateProgress(book.id, 100, '100', 0, { updatedAt: 1000 });
      assert.equal(transact.mock.callCount(), 1);
      assert.deepEqual(transact.mock.calls[0]?.arguments.slice(0, 2), [['bookMeta'], 'readwrite']);
    } finally {
      transact.mock.restore();
    }
    const complete = await StorageService.getBookMeta(book.id);
    assert.equal(complete?.totalReadingSeconds, 42.5);
    assert.equal(complete?.finishedAt, 1000);

    await StorageService.updateProgress(book.id, 25, '25', 0, { updatedAt: 2000 });
    await StorageService.saveBookMeta(book);
    const reread = await StorageService.getBookMeta(book.id);
    assert.equal(reread?.totalReadingSeconds, 42.5);
    assert.equal(reread?.finishedAt, 1000);
  } finally {
    await StorageService.deleteBook(book.id);
    env.restore();
  }
});

test('v3 books 保存可信本地大文件引用，浏览器副本和书架进度保持兼容', async () => {
  const blob = new Blob([new Uint8Array(LOCAL_BOOK_CACHE_LIMIT_BYTES + 1)]);
  const book: BookData = {
    id: 'local-source-storage',
    title: 'Source',
    format: 'epub',
    fileSize: blob.size,
    sourcePath: 'C:\\Books\\source.epub',
    sourceToken: 'credential',
    contentFingerprint: 'fingerprint',
    epubBlob: blob,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 37,
  };
  await StorageService.saveBook(book);
  const stored = await StorageService.getBook(book.id);
  assert.ok(stored);
  assert.equal(stored.epubBlob, undefined);
  assert.equal(stored.sourcePath, book.sourcePath);
  assert.equal(stored.sourceToken, book.sourceToken);
  assert.equal(
    (await StorageService.getBookMetaByPath(book.sourcePath!))?.contentFingerprint,
    'fingerprint',
  );
  await StorageService.updateProgress(book.id, 51, '25', 2);
  assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 51);
  await StorageService.saveBook({
    ...book,
    id: 'browser-source-storage',
    sourcePath: undefined,
    sourceToken: undefined,
  });
  assert.equal((await StorageService.getBook('browser-source-storage'))?.epubBlob?.size, blob.size);
  const version = await new Promise<number>((resolve, reject) => {
    const request = indexedDB.open('lumiread_database');
    request.onsuccess = () => {
      const db = request.result;
      resolve(db.version);
      db.close();
    };
    request.onerror = () => reject(request.error);
  });
  assert.equal(version, 3);
});

test('ReaderSettings 同步暂存经过字段校验，旧写入确认不得清理较新的快照', async () => {
  const env = await installDomGlobals();
  const warnings = mock.method(console, 'warn', () => {});
  try {
    StorageService.stagePendingSettings({ ...DEFAULT_SETTINGS, fontSize: 21 });
    assert.equal(StorageService.getPendingSettings()?.fontSize, 21);
    const newer = { ...DEFAULT_SETTINGS, fontSize: 28 };
    StorageService.stagePendingSettings(newer);
    StorageService.clearPendingSettings({ ...DEFAULT_SETTINGS, fontSize: 21 });
    assert.equal(StorageService.getPendingSettings()?.fontSize, 28);
    StorageService.clearPendingSettings(newer);
    assert.equal(StorageService.getPendingSettings(), null);

    env.window.localStorage.setItem(
      'lumiread:pending-settings',
      JSON.stringify({ fontSize: 999, theme: 'dark', unknown: true }),
    );
    assert.deepEqual(StorageService.getPendingSettings(), { theme: 'dark' });
    env.window.localStorage.setItem('lumiread:pending-settings', '{broken json');
    assert.equal(StorageService.getPendingSettings(), null, '损坏暂存不能中断设置加载');
    assert.ok(warnings.mock.callCount() >= 2, '非法字段与损坏 JSON 必须告警');
  } finally {
    warnings.mock.restore();
    env.restore();
  }
});

test('ReaderSettings localStorage 不可用时暂存、读取和清理均降级且告警', async () => {
  const env = await installDomGlobals();
  const descriptor = Object.getOwnPropertyDescriptor(env.window, 'localStorage')!;
  const warnings = mock.method(console, 'warn', () => {});
  Object.defineProperty(env.window, 'localStorage', {
    configurable: true,
    get() {
      throw new Error('storage access denied');
    },
  });
  try {
    assert.doesNotThrow(() => StorageService.stagePendingSettings(DEFAULT_SETTINGS));
    assert.equal(StorageService.getPendingSettings(), null);
    assert.doesNotThrow(() => StorageService.clearPendingSettings(DEFAULT_SETTINGS));
    assert.equal(warnings.mock.callCount(), 3);
  } finally {
    Object.defineProperty(env.window, 'localStorage', descriptor);
    warnings.mock.restore();
    env.restore();
  }
});

async function resetDatabase(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('database delete blocked'));
  });
}

test('暂存的 BookMetadata 进度不能回滚较新的 IndexedDB 进度，旧确认也不能删除新暂存', async () => {
  await resetDatabase();
  const env = await installDomGlobals();
  const book: BookData = {
    id: 'pending-progress-ack',
    title: 'Test',
    format: 'txt',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 20,
    readingProgress: 20,
  };
  try {
    await StorageService.saveBook(book);
    const older = { bookId: book.id, progress: 10, updatedAt: 10 };
    const newer = { bookId: book.id, progress: 35, currentLocation: '35', updatedAt: 30 };
    StorageService.stagePendingProgress(older);
    StorageService.stagePendingProgress(newer);
    await StorageService.consumePendingProgress(older);
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 20);
    const [retained] = StorageService.getPendingProgress(book.id);
    assert.equal(retained?.progress, 35);
    await StorageService.consumePendingProgress(retained);
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, 35);
    assert.equal((await StorageService.getBookMeta(book.id))?.currentLocation, '35');
    assert.deepEqual(StorageService.getPendingProgress(book.id), []);
  } finally {
    env.restore();
  }
});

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
  // M1：进度节流写只更新轻量 bookMeta；books 内的进度字段延迟到整书保存时同步。
  const updatedMeta = await StorageService.getBookMeta(book.id);
  assert.equal(updatedMeta?.readingProgress, 42.4);
  assert.equal(updatedMeta?.currentLocation, '10.5');
  assert.equal(updatedMeta?.currentChapterIndex, 1);
  const staleBook = await StorageService.getBook(book.id);
  assert.equal(staleBook?.readingProgress, 0, 'books 进度字段应保持旧值，等待整书保存同步');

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

test('saveHighlight 合并 Highlight 时原子保存和删除，其他书籍的条目保持独立', async () => {
  await resetDatabase();
  const book: BookData = {
    id: 'merge-book',
    title: 'Merge',
    format: 'markdown',
    fileSize: 10,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  await StorageService.saveBook(book);
  await StorageService.saveBook({ ...book, id: 'other-book' });
  const old: Highlight = {
    id: 'old',
    bookId: book.id,
    text: 'Hello',
    color: 'yellow',
    createdAt: 1,
  };
  const other: Highlight = { ...old, id: 'other', bookId: 'other-book' };
  await StorageService.saveHighlight(old);
  await StorageService.saveHighlight(other);
  const merged: Highlight = { ...old, id: 'merged', text: 'Hello World', color: 'blue' };
  assert.equal(await StorageService.saveHighlight(merged, ['old', 'other', 'merged']), true);
  assert.deepEqual(await StorageService.getHighlights(book.id), [merged]);
  assert.deepEqual(await StorageService.getHighlights('other-book'), [other]);

  // Abort the actual IndexedDB transaction after put and delete have been
  // requested: neither the replacement nor covered-entry deletion may commit.
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('lumiread_database');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const storePrototype = Object.getPrototypeOf(
    db.transaction('highlights').objectStore('highlights'),
  );
  const originalDelete = storePrototype.delete;
  const abortDelete = mock.method(
    storePrototype,
    'delete',
    function (this: IDBObjectStore, key: IDBValidKey) {
      const request = originalDelete.call(this, key) as IDBRequest<undefined>;
      this.transaction.abort();
      return request;
    },
  );
  try {
    await assert.rejects(StorageService.saveHighlight({ ...merged, id: 'failed' }, ['merged']));
  } finally {
    abortDelete.mock.restore();
    db.close();
  }
  assert.deepEqual(
    await StorageService.getHighlights(book.id),
    [merged],
    '事务失败后完整保留原 Highlight',
  );
});

test('saveHighlight 拒绝写入 bookMeta 不存在的孤儿高亮', async () => {
  // 场景：删书级联事务已提交，之后才姗姗来迟的高亮写入。
  // bookId 由内容指纹决定，孤儿高亮会在重开同一文件时“复活”。
  const orphanHighlight: Highlight = {
    id: 'hl-orphan-defense-1',
    bookId: 'book-orphan-defense',
    text: 'orphan',
    color: 'yellow',
    createdAt: 1000,
  };

  await StorageService.saveHighlight(orphanHighlight);

  assert.equal(
    (await StorageService.getHighlights('book-orphan-defense')).length,
    0,
    'saveHighlight must not persist a highlight whose bookId has no bookMeta record',
  );
});

test('saveBookmark 拒绝写入 bookMeta 不存在的孤儿书签', async () => {
  const orphanBookmark: Bookmark = {
    id: 'bm-orphan-defense-1',
    bookId: 'book-orphan-defense',
    title: 'orphan',
    location: '10',
    createdAt: 1000,
  };

  await StorageService.saveBookmark(orphanBookmark);

  assert.equal(
    (await StorageService.getBookmarks('book-orphan-defense')).length,
    0,
    'saveBookmark must not persist a bookmark whose bookId has no bookMeta record',
  );
});

test('100. [第五轮] by-sourcePath 索引：v2 旧库升级补建索引并支持按键直查', async () => {
  await resetDatabase();

  // 1. 手工构造 v2 旧库（无 by-sourcePath 索引），写入一条含 sourcePath 的 meta
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.open('lumiread_database', 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      const books = db.createObjectStore('books', { keyPath: 'id' });
      books.createIndex('by-lastRead', 'lastReadAt');
      const metas = db.createObjectStore('bookMeta', { keyPath: 'id' });
      metas.createIndex('by-lastRead', 'lastReadAt');
      const hl = db.createObjectStore('highlights', { keyPath: 'id' });
      hl.createIndex('by-bookId', 'bookId');
      const bm = db.createObjectStore('bookmarks', { keyPath: 'id' });
      bm.createIndex('by-bookId', 'bookId');
      db.createObjectStore('settings');
    };
    req.onsuccess = () => {
      const db = req.result;
      const tx = db.transaction('bookMeta', 'readwrite');
      tx.objectStore('bookMeta').put({
        id: 'book-legacy-path',
        title: 'Legacy Path Book',
        format: 'markdown',
        fileSize: 10,
        addedAt: 1,
        lastReadAt: 1,
        readingProgress: 0,
        sourcePath: 'C:\\books\\legacy.md',
      });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });

  // 2. StorageService 以 v3 打开触发 upgrade，补建索引
  const byPath = await StorageService.getBookMetaByPath('C:\\books\\legacy.md');
  assert.equal(byPath?.id, 'book-legacy-path', 'v2→v3 upgrade must build by-sourcePath index');

  // 3. 新写入的记录同样可按路径直查；无 sourcePath 的记录不影响索引
  await StorageService.saveBook({
    id: 'book-new-path',
    title: 'New Path Book',
    format: 'epub',
    fileSize: 20,
    addedAt: 2,
    lastReadAt: 2,
    readingProgress: 0,
    sourcePath: 'C:\\books\\new.epub',
  } as BookData);
  const newPathHit = await StorageService.getBookMetaByPath('C:\\books\\new.epub');
  assert.equal(newPathHit?.id, 'book-new-path');
  assert.equal(await StorageService.getBookMetaByPath('C:\\books\\missing.md'), undefined);
});

test('updateProgress 连续节流写只更新 bookMeta，不重写含大内容的 books 记录', async () => {
  const book: BookData = {
    id: 'book-progress-light',
    title: 'Progress Light Book',
    format: 'markdown',
    fileSize: 9999,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Progress\n\n' + 'heavy content. '.repeat(200),
  };
  await StorageService.saveBook(book);

  // 模拟 ReaderContext.persistProgress 在滚动期间多次节流触发
  for (const progress of [10, 20, 30]) {
    await StorageService.updateProgress(book.id, progress, String(progress), 0);
  }

  const meta = await StorageService.getBookMeta(book.id);
  assert.equal(meta?.readingProgress, 30, 'bookMeta 必须始终持有最新进度');
  assert.equal(meta?.currentLocation, '30');
  assert.ok((meta?.lastReadAt ?? 0) > book.lastReadAt, '进度写入必须刷新 bookMeta.lastReadAt');

  const storedBook = await StorageService.getBook(book.id);
  assert.equal(
    storedBook?.readingProgress,
    0,
    'books 大记录的进度字段应保持旧值，避免每次滚动节流全量重写 50MB 内容',
  );
  assert.equal(
    storedBook?.lastReadAt,
    book.lastReadAt,
    'books 大记录在进度节流写期间应完全不被触碰',
  );
});

test('updateProgress 保留两位小数并限制 BookMetadata 进度在有效百分比范围', async () => {
  const book: BookData = {
    id: 'book-progress-precision',
    title: 'Progress Precision Book',
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  await StorageService.saveBook(book);

  for (const [progress, expected] of [
    [12.344, 12.34],
    [12.346, 12.35],
    [99.999, 100],
    [-1, 0],
    [101, 100],
    [NaN, 0],
    [Infinity, 0],
    [-Infinity, 0],
  ]) {
    await StorageService.updateProgress(book.id, progress);
    assert.equal((await StorageService.getBookMeta(book.id))?.readingProgress, expected);
  }
});

test('整书保存（saveBook）后 books 与 bookMeta 的进度重新同步', async () => {
  const book: BookData = {
    id: 'book-progress-resync',
    title: 'Progress Resync Book',
    format: 'markdown',
    fileSize: 100,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Resync',
  };
  await StorageService.saveBook(book);
  await StorageService.updateProgress(book.id, 55, '55', 2);

  // 模拟 handleSelectBook：以 bookMeta 的最新进度为准构建副本后整书保存
  const meta = await StorageService.getBookMeta(book.id);
  const synced: BookData = {
    ...(await StorageService.getBook(book.id))!,
    readingProgress: meta!.readingProgress,
    currentLocation: meta!.currentLocation,
    currentChapterIndex: meta!.currentChapterIndex,
    lastReadAt: Date.now(),
  };
  await StorageService.saveBook(synced);

  const storedBook = await StorageService.getBook(book.id);
  assert.equal(storedBook?.readingProgress, 55, '整书保存后 books 进度字段被同步');
  const storedMeta = await StorageService.getBookMeta(book.id);
  assert.equal(storedMeta?.readingProgress, 55);
});

test('高亮写入与删书级联共用 serializedWriteQueue 时按序执行且无孤儿残留', async () => {
  const book: BookData = {
    id: 'book-queue-cascade',
    title: 'Queue Cascade Book',
    format: 'markdown',
    fileSize: 45,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Queue',
  };
  await StorageService.saveBook(book);

  const highlight: Highlight = {
    id: 'hl-queue-cascade-1',
    bookId: book.id,
    text: 'Queue',
    color: 'green',
    createdAt: 2000,
  };

  // 模拟真实交互：添加高亮后立即删书，两个写任务都进入同一串行队列，
  // “先写后删”时删除级联必然能看到并清除该写入。
  await Promise.all([
    serializedWriteQueue.run(() => StorageService.saveHighlight(highlight)),
    serializedWriteQueue.run(() => StorageService.deleteBook(book.id)),
  ]);

  assert.equal(
    await StorageService.getBook(book.id),
    undefined,
    'deleteBook enqueued after the highlight write must win the ordering',
  );
  assert.equal(
    (await StorageService.getHighlights(book.id)).length,
    0,
    'the highlight written before the cascade delete must not survive as an orphan',
  );
  assert.equal((await StorageService.getBookmarks(book.id)).length, 0);
});

test('数据库被外部连接删除时自动关闭连接并在下次调用重连', async () => {
  // 1. 建立 StorageService 连接并写入一本书
  const book: BookData = {
    id: 'book-reconnect',
    title: 'Reconnect Book',
    format: 'markdown',
    fileSize: 20,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Reconnect',
  };
  await StorageService.saveBook(book);
  assert.equal((await StorageService.getBook(book.id))?.id, book.id);

  // 2. 模拟外部连接（如另一窗口/标签页）删除数据库：
  //    若 StorageService 未监听 versionchange 并主动 close，删除会被阻塞。
  await new Promise<void>((resolve, reject) => {
    const req = indexedDB.deleteDatabase('lumiread_database');
    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('deleteDatabase was blocked by an unclosed connection'));
  });

  // 3. 下一次 StorageService 调用必须重连（而不是报 InvalidStateError）
  assert.equal(await StorageService.getBook(book.id), undefined, '重连后的空库中旧记录不可见');
  // 重连后写入可用
  await StorageService.saveBook(book);
  assert.equal((await StorageService.getBook(book.id))?.title, 'Reconnect Book');
});

/** 用原生 IndexedDB 事务直接操作任意 store（模拟旧版迁移中途崩溃等脏状态）。 */
function mutateRawStore(storeName: string, fn: (store: IDBObjectStore) => void): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    // 指定当前版本（3）：若库已被删除，裸开库会建出不含 store 的空库导致后续操作挂死。
    const openReq = indexedDB.open('lumiread_database', 3);
    openReq.onupgradeneeded = () => {
      // 库被删除后重开时补齐与 StorageService 一致的 schema。
      const db = openReq.result;
      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'id' }).createIndex('by-lastRead', 'lastReadAt');
      }
      if (!db.objectStoreNames.contains('bookMeta')) {
        db.createObjectStore('bookMeta', { keyPath: 'id' }).createIndex(
          'by-lastRead',
          'lastReadAt',
        );
      }
      if (!db.objectStoreNames.contains('highlights')) {
        db.createObjectStore('highlights', { keyPath: 'id' }).createIndex('by-bookId', 'bookId');
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        db.createObjectStore('bookmarks', { keyPath: 'id' }).createIndex('by-bookId', 'bookId');
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings');
      }
    };
    openReq.onsuccess = () => {
      const db = openReq.result;
      try {
        const tx = db.transaction(storeName, 'readwrite');
        fn(tx.objectStore(storeName));
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('transaction aborted'));
        };
      } catch (err) {
        db.close();
        reject(err);
      }
    };
    openReq.onerror = () => reject(openReq.error);
  });
}

function mutateBookMetaStore(fn: (store: IDBObjectStore) => void): Promise<void> {
  return mutateRawStore('bookMeta', fn);
}

/**
 * 观察 books store 的“值”读取（热路径性能断言的探针）：
 * - 按键单条值读取（IDBObjectStore.get）
 * - store 全量值读取（IDBObjectStore.getAll，即 db.getAll('books') 的底层）
 * - 索引全量值读取（IDBIndex.getAll，即 getAllFromIndex 的底层）
 * - 索引按键值读取（IDBIndex.get，即 getFromIndex 的底层）
 * 只记录 books store；getAllKeys/getAllKeysFromIndex 等纯键操作只出键，不计入值读取。
 *
 * 四条“值读取”入口必须全部覆盖：若只插桩其中两个，懒迁移改成 db.getAll('books')
 * 或 getFromIndex 时计数仍为 0，热路径性能断言会被「换 API」绕过。
 *
 * 依赖说明：这些插桩之所以能观测到真实读取，是因为 idb（锁定 ^8.0.2）在
 * node_modules/idb/build/index.js 的 getMethod（:226-241）里直接调用
 * target[targetFuncName](...args)，再用 wrap/promisifyRequest（:140-157）包装
 * IDBRequest。升级 idb 时必须复核这两处直通语义，确认探针仍然可见。
 */
function observeBooksValueReads(): {
  stop: () => {
    indexGetAllOnBooks: number;
    indexGetKeysOnBooks: string[];
    storeGetAllOnBooks: number;
    storeGetKeysOnBooks: string[];
  };
} {
  const indexGetKeysOnBooks: string[] = [];
  const storeGetKeysOnBooks: string[] = [];
  let indexGetAllOnBooks = 0;
  let storeGetAllOnBooks = 0;

  const origStoreGet = IDBObjectStore.prototype.get;
  const origStoreGetAll = IDBObjectStore.prototype.getAll;
  const origIndexGet = IDBIndex.prototype.get;
  const origIndexGetAll = IDBIndex.prototype.getAll;

  (IDBObjectStore.prototype as { get: unknown }).get = function (
    this: IDBObjectStore,
    key: IDBValidKey | IDBKeyRange,
  ) {
    if (this.name === 'books') storeGetKeysOnBooks.push(String(key));
    return origStoreGet.call(this, key);
  };
  (IDBObjectStore.prototype as { getAll: unknown }).getAll = function (
    this: IDBObjectStore,
    query?: IDBValidKey | IDBKeyRange | null,
    count?: number,
  ) {
    if (this.name === 'books') storeGetAllOnBooks += 1;
    return origStoreGetAll.call(this, query, count);
  };
  (IDBIndex.prototype as { get: unknown }).get = function (
    this: IDBIndex,
    key: IDBValidKey | IDBKeyRange,
  ) {
    if (this.objectStore.name === 'books') indexGetKeysOnBooks.push(String(key));
    return origIndexGet.call(this, key);
  };
  (IDBIndex.prototype as { getAll: unknown }).getAll = function (
    this: IDBIndex,
    query?: IDBValidKey | IDBKeyRange | null,
    count?: number,
  ) {
    if (this.objectStore.name === 'books') indexGetAllOnBooks += 1;
    return origIndexGetAll.call(this, query, count);
  };

  return {
    stop: () => {
      // 在 finally 中无条件恢复全部四个原型方法，避免用例间残留全局补丁。
      (IDBObjectStore.prototype as { get: unknown }).get = origStoreGet;
      (IDBObjectStore.prototype as { getAll: unknown }).getAll = origStoreGetAll;
      (IDBIndex.prototype as { get: unknown }).get = origIndexGet;
      (IDBIndex.prototype as { getAll: unknown }).getAll = origIndexGetAll;
      return {
        indexGetAllOnBooks,
        indexGetKeysOnBooks,
        storeGetAllOnBooks,
        storeGetKeysOnBooks,
      };
    },
  };
}

test('getAllBooks 按 books 与 bookMeta 差集补齐懒迁移（部分迁移中断后可恢复）', async () => {
  const bookA: BookData = {
    id: 'book-migration-a',
    title: 'Migration A',
    format: 'markdown',
    fileSize: 10,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# A',
  };
  const bookB: BookData = {
    id: 'book-migration-b',
    title: 'Migration B',
    format: 'markdown',
    fileSize: 20,
    addedAt: 2000,
    lastReadAt: 2000,
    readingProgress: 0,
    rawContent: '# B',
  };
  await StorageService.saveBook(bookA);
  await StorageService.saveBook(bookB);

  // 模拟旧版懒迁移中途崩溃：bookB 的 bookMeta 记录丢失（bookA 已迁移成功）。
  await mutateBookMetaStore(store => {
    store.delete('book-migration-b');
  });

  const all = await StorageService.getAllBooks();

  assert.ok(
    all.some(b => b.id === 'book-migration-a'),
    '已迁移的 bookMeta 记录保留',
  );
  assert.ok(
    all.some(b => b.id === 'book-migration-b' && b.title === 'Migration B'),
    '缺失的 bookMeta 必须从 books 记录按差集补齐',
  );
  assert.equal(
    (await StorageService.getBookMeta('book-migration-b'))?.id,
    'book-migration-b',
    '补齐后 bookMeta 中应存在该记录（下次读取直接命中）',
  );
});

test('getAllBooks 过滤无效 bookMeta 记录并输出含 id 的告警', async () => {
  // 直接向 bookMeta 写入一条 schema 校验不通过的脏记录（readingProgress 超界）
  await mutateBookMetaStore(store => {
    store.put({
      id: 'book-invalid-meta',
      title: 'Invalid',
      format: 'markdown',
      fileSize: 1,
      addedAt: 1,
      lastReadAt: 1,
      readingProgress: 999,
    });
  });

  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.join(' '));
  };
  let all: Awaited<ReturnType<typeof StorageService.getAllBooks>>;
  try {
    all = await StorageService.getAllBooks();
  } finally {
    console.warn = originalWarn;
  }

  assert.ok(!all.some(b => b.id === 'book-invalid-meta'), '无效记录必须被过滤，不得出现在书架');
  assert.ok(
    warnings.some(w => w.includes('book-invalid-meta')),
    'console.warn 必须包含被丢弃记录的 id，便于排查数据损坏',
  );
});

test(
  'getAllBooks 已迁移热路径完全不读取 books 值记录（键扫描代替全量反序列化）',
  { timeout: 5000 },
  async () => {
    await resetDatabase();
    const book: BookData = {
      id: 'book-hot-path',
      title: 'Hot Path Book',
      format: 'markdown',
      fileSize: 10,
      addedAt: 1000,
      lastReadAt: 1000,
      readingProgress: 0,
      rawContent: '# Hot path ' + 'x'.repeat(500),
    };
    await StorageService.saveBook(book);

    const probe = observeBooksValueReads();
    let all: Awaited<ReturnType<typeof StorageService.getAllBooks>>;
    try {
      all = await StorageService.getAllBooks();
    } finally {
      const reads = probe.stop();
      assert.equal(
        reads.indexGetAllOnBooks,
        0,
        '已迁移时不得通过索引全量读取 books 值（可达 50MB 的记录不得反序列化）',
      );
      assert.equal(
        reads.storeGetAllOnBooks,
        0,
        "已迁移时不得通过 db.getAll('books') 全量读取 books 值记录",
      );
      assert.deepEqual(reads.storeGetKeysOnBooks, [], '已迁移时不得按键读取任何 books 值记录');
      assert.deepEqual(reads.indexGetKeysOnBooks, [], '已迁移时不得通过索引按键读取 books 值记录');
    }
    assert.ok(
      all.some(b => b.id === 'book-hot-path'),
      'bookMeta 为准返回书架元数据',
    );
  },
);

test(
  'getAllBooks 部分迁移只读取未迁移记录的值并补齐，结果按 lastReadAt 降序',
  { timeout: 5000 },
  async () => {
    await resetDatabase();
    const bookA: BookData = {
      id: 'book-partial-a',
      title: 'Partial A',
      format: 'markdown',
      fileSize: 1,
      addedAt: 1000,
      lastReadAt: 1000,
      readingProgress: 0,
      rawContent: '# A',
    };
    const bookB: BookData = {
      id: 'book-partial-b',
      title: 'Partial B',
      format: 'markdown',
      fileSize: 2,
      addedAt: 2000,
      lastReadAt: 2000,
      readingProgress: 0,
      rawContent: '# B',
    };
    const bookC: BookData = {
      id: 'book-partial-c',
      title: 'Partial C',
      format: 'markdown',
      fileSize: 3,
      addedAt: 3000,
      lastReadAt: 3000,
      readingProgress: 0,
      rawContent: '# C',
    };
    await StorageService.saveBook(bookA);
    await StorageService.saveBook(bookB);
    await StorageService.saveBook(bookC);

    // 模拟部分迁移中断：B、C 的 bookMeta 丢失，A 已迁移。
    await mutateBookMetaStore(store => {
      store.delete('book-partial-b');
      store.delete('book-partial-c');
    });

    const probe = observeBooksValueReads();
    let all: Awaited<ReturnType<typeof StorageService.getAllBooks>>;
    try {
      all = await StorageService.getAllBooks();
    } finally {
      const reads = probe.stop();
      assert.equal(reads.indexGetAllOnBooks, 0, '迁移路径也不得通过索引全量读取 books 值');
      assert.equal(
        reads.storeGetAllOnBooks,
        0,
        "迁移路径也不得通过 db.getAll('books') 全量读取 books 值",
      );
      assert.deepEqual(
        [...reads.storeGetKeysOnBooks].sort(),
        ['book-partial-b', 'book-partial-c'],
        '只允许按键读取未迁移的那些 books 记录',
      );
      assert.deepEqual(
        reads.indexGetKeysOnBooks,
        [],
        '迁移路径不得通过索引按键读取 books 值（只允许 store.get 读取未迁移记录）',
      );
    }

    assert.deepEqual(
      all.map(b => b.id),
      ['book-partial-c', 'book-partial-b', 'book-partial-a'],
      '迁移补齐后的新 meta 必须并入结果并保持 by-lastRead 降序',
    );
    assert.equal(
      (await StorageService.getBookMeta('book-partial-c'))?.title,
      'Partial C',
      '补齐写入 bookMeta，下次读取直接命中',
    );
  },
);

test(
  'getAllBooks 懒迁移与删书级联竞态：迁移事务内书籍已被删除则不复活幽灵 meta',
  { timeout: 5000 },
  async () => {
    await resetDatabase();
    const book: BookData = {
      id: 'book-migration-race',
      title: 'Migration Race',
      format: 'markdown',
      fileSize: 10,
      addedAt: 1000,
      lastReadAt: 1000,
      readingProgress: 0,
      rawContent: '# Race',
    };
    await StorageService.saveBook(book);
    // 未迁移状态：books 有记录、bookMeta 缺失。
    await mutateBookMetaStore(store => {
      store.delete('book-migration-race');
    });

    // 门控 books 键扫描的“结果交付”（请求立即执行、事务保持有效，仅延迟 resolve）：
    // 让 deleteBook 的级联事务在“键扫描拿到旧键 → 迁移事务开启”的窗口内插队执行，
    // 还原真实竞态（删书先落库，迁移后执行）。
    //
    // 该补丁依赖 idb 内部语义（idb 锁定 ^8.0.2，升级前必须复核）：
    // - getAllKeys 返回 Promise 后，idb 的 getMethod 会把返回值原样交给 Promise.all
    //   （node_modules/idb/build/index.js:226-241）；wrap/promisifyRequest（:140-157）
    //   只包装 IDBRequest，非 request 返回值直接透传，因此 Promise 被 await；
    // - 原生请求在补丁内立即发出，事务是否完成不依赖该 Promise 的命运
    //   （读方法不 await tx.done，done 缓存见 :50-74），所以延迟交付结果不会
    //   让键扫描事务提前失效；
    // - 若升级后的 idb 改为强制 `request instanceof IDBRequest`、或对返回值再包一层
    //   IDBRequest，本门控会失效，需要同步改写本补丁与信号逻辑。
    const origGetAllKeys = IDBIndex.prototype.getAllKeys;
    // 信号 Promise：补丁内同步 resolve，表示键扫描请求已发出、其只读事务已开启；
    // 用它替代 setTimeout(20) 墙钟，让测试精确落在竞态窗口内。
    let signalKeyScanStarted: () => void = () => {};
    const keyScanStarted = new Promise<void>(resolve => {
      signalKeyScanStarted = resolve;
    });
    let releaseKeyScan: () => void = () => {};
    const keyScanGate = new Promise<void>(resolve => {
      releaseKeyScan = resolve;
    });
    (IDBIndex.prototype as { getAllKeys: unknown }).getAllKeys = function (
      this: IDBIndex,
      query?: IDBValidKey | IDBKeyRange | null,
      count?: number,
    ) {
      const req = origGetAllKeys.call(this, query, count);
      if (this.objectStore.name !== 'books') return req;
      // 请求立即发出（事务已开启），仅延迟 result 交付；通知测试可以发起删书。
      signalKeyScanStarted();
      return new Promise((resolve, reject) => {
        req.onsuccess = () => {
          const result = req.result;
          void keyScanGate.then(() => resolve(result));
        };
        req.onerror = () => reject(req.error);
      });
    };

    let all: Awaited<ReturnType<typeof StorageService.getAllBooks>> = [];
    try {
      const allPromise = StorageService.getAllBooks();
      // 不依赖墙钟：补丁被触发即键扫描已进入，此时再发起删书级联，
      // 其事务在键扫描之后创建并排队，稳定复现“删书先落库、迁移后执行”。
      await keyScanStarted;
      const deletePromise = StorageService.deleteBook(book.id);
      releaseKeyScan();
      [all] = await Promise.all([allPromise, deletePromise]);
    } finally {
      (IDBIndex.prototype as { getAllKeys: unknown }).getAllKeys = origGetAllKeys;
    }

    assert.ok(!all.some(b => b.id === book.id), '已删书不得出现在书架结果');
    assert.equal(
      await StorageService.getBookMeta(book.id),
      undefined,
      '迁移事务内必须重新验证书籍存在，禁止复活幽灵 bookMeta',
    );
    assert.equal(await StorageService.getBook(book.id), undefined);
  },
);

test('getAllBooks 每个事务最多迁移 5 条 BookMetadata，完成后不再扫描 books', async t => {
  await resetDatabase();
  await StorageService.getBookMeta('__init__');
  await mutateRawStore('books', store => {
    for (let i = 0; i < 12; i++) {
      store.put({
        id: `legacy-batch-${i}`,
        title: 'Legacy',
        format: 'markdown',
        fileSize: 1,
        addedAt: 1,
        lastReadAt: i + 1,
        readingProgress: 0,
        rawContent: '# Legacy',
      });
    }
  });
  const batchSizes = new Map<IDBTransaction, number>();
  let keyScans = 0;
  const put = IDBObjectStore.prototype.put;
  const getAllKeys = IDBIndex.prototype.getAllKeys;
  t.mock.method(
    IDBObjectStore.prototype,
    'put',
    function (this: IDBObjectStore, ...args: Parameters<typeof put>) {
      if (this.name === 'bookMeta') {
        const tx = this.transaction;
        batchSizes.set(tx, (batchSizes.get(tx) ?? 0) + 1);
      }
      return put.apply(this, args);
    },
  );
  t.mock.method(
    IDBIndex.prototype,
    'getAllKeys',
    function (this: IDBIndex, ...args: Parameters<typeof getAllKeys>) {
      if (this.objectStore.name === 'books') keyScans++;
      return getAllKeys.apply(this, args);
    },
  );

  const [books, concurrent] = await Promise.all([
    StorageService.getAllBooks(),
    StorageService.getAllBooks(),
  ]);
  assert.equal(books.length, 12);
  assert.deepEqual(concurrent, books);
  assert.deepEqual([...batchSizes.values()], [5, 5, 2]);
  assert.deepEqual(await StorageService.getAllBooks(), books);
  assert.equal(keyScans, 1);
});

test('getAllBooks 懒迁移拒绝写入无效旧 books 记录：不落 bookMeta 且告警含 id', async () => {
  await resetDatabase();
  // 重置后先用 StorageService 重建 v2 库，再直接往 books store 塞一条 schema 校验
  // 不通过的旧记录（readingProgress 超界），且无对应 bookMeta（典型待迁移脏数据）。
  await StorageService.getBookMeta('__init__');
  await mutateRawStore('books', store => {
    store.put({
      id: 'book-invalid-record',
      title: 'Invalid Record',
      format: 'markdown',
      fileSize: 1,
      addedAt: 1,
      lastReadAt: 1,
      readingProgress: 999,
      rawContent: '# invalid',
    });
  });

  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.join(' '));
  };
  let all: Awaited<ReturnType<typeof StorageService.getAllBooks>>;
  try {
    all = await StorageService.getAllBooks();
  } finally {
    console.warn = originalWarn;
  }

  assert.ok(!all.some(b => b.id === 'book-invalid-record'), '无效记录不得出现在书架');
  assert.equal(
    await StorageService.getBookMeta('book-invalid-record'),
    undefined,
    '迁移写入前必须校验，无效记录禁止持久化到 bookMeta',
  );
  assert.ok(
    warnings.some(w => w.includes('book-invalid-record')),
    '跳过无效记录必须输出含 id 的告警',
  );
});

test('updateProgress 缺失 bookMeta 时输出告警而非静默丢弃进度', async () => {
  await resetDatabase();
  const warnings: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args: unknown[]) => {
    warnings.push(args.join(' '));
  };
  try {
    await StorageService.updateProgress('book-progress-orphan', 50, '50', 0);
  } finally {
    console.warn = originalWarn;
  }
  assert.ok(
    warnings.some(w => w.includes('updateProgress skipped') && w.includes('book-progress-orphan')),
    '与 saveHighlight/saveBookmark 孤儿告警同构：必须含方法名与 bookId',
  );
});

test('saveHighlight/saveBookmark 跳过孤儿写入时返回 false，正常写入返回 true', async () => {
  await resetDatabase();
  const orphanHighlight: Highlight = {
    id: 'hl-return-contract-1',
    bookId: 'book-return-contract-missing',
    text: 'orphan',
    color: 'yellow',
    createdAt: 1000,
  };
  const orphanBookmark: Bookmark = {
    id: 'bm-return-contract-1',
    bookId: 'book-return-contract-missing',
    title: 'orphan',
    location: '10',
    createdAt: 1000,
  };
  assert.equal(
    await StorageService.saveHighlight(orphanHighlight),
    false,
    '书籍不存在时 saveHighlight 必须返回可辨识的未保存结果',
  );
  assert.equal(
    await StorageService.saveBookmark(orphanBookmark),
    false,
    '书籍不存在时 saveBookmark 必须返回可辨识的未保存结果',
  );

  const book: BookData = {
    id: 'book-return-contract',
    title: 'Return Contract',
    format: 'markdown',
    fileSize: 5,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    rawContent: '# Contract',
  };
  await StorageService.saveBook(book);
  assert.equal(
    await StorageService.saveHighlight({ ...orphanHighlight, bookId: book.id }),
    true,
    '正常写入必须返回 true',
  );
  assert.equal(
    await StorageService.saveBookmark({ ...orphanBookmark, bookId: book.id }),
    true,
    '正常写入必须返回 true',
  );
});

test('StorageService 全部写事务在请求被锁阻塞时超时中止，且不会迟到提交', async t => {
  const book: BookData = {
    id: 'book-write-timeout',
    title: 'Write Timeout Book',
    format: 'markdown',
    fileSize: 0,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  const highlight: Highlight = {
    id: 'highlight-write-timeout',
    bookId: book.id,
    text: 'text',
    color: 'yellow',
    createdAt: 1,
  };
  const bookmark: Bookmark = {
    id: 'bookmark-write-timeout',
    bookId: book.id,
    title: 'Bookmark',
    location: '0',
    createdAt: 1,
  };
  const operations = [
    { name: 'saveBook', run: () => StorageService.saveBook({ ...book, title: 'changed' }) },
    { name: 'saveBookMeta', run: () => StorageService.saveBookMeta({ ...book, title: 'changed' }) },
    { name: 'deleteBook', run: () => StorageService.deleteBook(book.id) },
    { name: 'updateProgress', run: () => StorageService.updateProgress(book.id, 42.38) },
    {
      name: 'saveHighlight',
      run: () => StorageService.saveHighlight({ ...highlight, text: 'changed' }),
    },
    { name: 'deleteHighlight', run: () => StorageService.deleteHighlight(highlight.id) },
    {
      name: 'saveBookmark',
      run: () => StorageService.saveBookmark({ ...bookmark, title: 'changed' }),
    },
    { name: 'deleteBookmark', run: () => StorageService.deleteBookmark(bookmark.id) },
    {
      name: 'saveSettings',
      run: () => StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontSize: 22 }),
    },
    {
      name: 'getAllBooks 懒迁移',
      prepare: () => mutateBookMetaStore(store => store.delete(book.id)),
      run: () => StorageService.getAllBooks(),
    },
  ];
  const readState = () =>
    Promise.all([
      StorageService.getBook(book.id),
      StorageService.getBookMeta(book.id),
      StorageService.getHighlights(book.id),
      StorageService.getBookmarks(book.id),
      StorageService.getSettings(),
    ]);

  for (const operation of operations) {
    await t.test(operation.name, { timeout: 5000 }, async context => {
      await resetDatabase();
      await StorageService.saveBook(book);
      await StorageService.saveHighlight(highlight);
      await StorageService.saveBookmark(bookmark);
      await StorageService.saveSettings(DEFAULT_SETTINGS);
      await operation.prepare?.();
      const before = await readState();
      const originalTransaction = IDBDatabase.prototype.transaction;
      const originalAbort = IDBTransaction.prototype.abort;
      let blocker: IDBTransaction | undefined;
      let target: IDBTransaction | undefined;
      let abortCalls = 0;
      let holding = true;
      let signalBlocked: () => void = () => {};
      const blocked = new Promise<void>(resolve => {
        signalBlocked = resolve;
      });
      // 在服务创建写事务前插入真实 IDB 锁。循环读请求保持锁有效，
      // 迁移的前置只读扫描仍可完成，所有写方法都稳定阻塞在事务内。
      const transactionMock = context.mock.method(
        IDBDatabase.prototype,
        'transaction',
        function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
          if (args[1] === 'readwrite' && !blocker) {
            const lock = originalTransaction.call(this, args[0], 'readwrite');
            blocker = lock;
            const keepAlive = () => {
              if (!holding) return;
              const request = lock.objectStore(lock.objectStoreNames[0]).get('__timeout_probe__');
              request.onsuccess = () => {
                signalBlocked();
                keepAlive();
              };
              request.onerror = event => event.preventDefault();
            };
            keepAlive();
            target = originalTransaction.apply(this, args);
            return target;
          }
          return originalTransaction.apply(this, args);
        },
      );
      const abortMock = context.mock.method(
        IDBTransaction.prototype,
        'abort',
        function (this: IDBTransaction) {
          if (this === target) abortCalls++;
          return originalAbort.call(this);
        },
      );
      context.mock.timers.enable({ apis: ['setTimeout'] });
      const pending = operation.run().then(
        () => ({ error: undefined }),
        (error: unknown) => ({ error }),
      );
      try {
        await blocked;
        context.mock.timers.tick(STORAGE_WRITE_TIMEOUT_MS);
        await new Promise(resolve => setImmediate(resolve));
        const outcome = await Promise.race([pending, Promise.resolve(null)]);
        assert.ok(outcome, '写入必须在基础超时内结束，不能继续 pending');
        assert.ok(outcome.error instanceof WriteAbortedError);
        assert.equal(outcome.error.timeoutMs, STORAGE_WRITE_TIMEOUT_MS);
        assert.equal(abortCalls, 1, '必须主动 abort 被阻塞的写事务以释放后续队列');
      } finally {
        context.mock.timers.reset();
        holding = false;
        // 红灯阶段无守卫的写事务也必须取消，避免污染后续测试。
        for (const tx of [target, blocker]) {
          try {
            tx?.abort();
          } catch {
            // 超时守卫已经取消的事务无需再次 abort。
          }
        }
        await pending;
        transactionMock.mock.restore();
        abortMock.mock.restore();
      }
      assert.deepEqual(await readState(), before, '超时后不得留下部分写入或迟到提交');
      await StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontSize: 24 });
      assert.equal((await StorageService.getSettings()).fontSize, 24, '取消后下一笔写入必须可完成');
    });
  }
});

test(
  'saveSettings 请求成功但 tx.done 挂起时仍超时取消且回滚设置',
  { timeout: 5000 },
  async context => {
    await resetDatabase();
    await StorageService.saveSettings(DEFAULT_SETTINGS);
    const originalTransaction = IDBDatabase.prototype.transaction;
    const originalPut = IDBObjectStore.prototype.put;
    let target: IDBTransaction | undefined;
    let holding = true;
    let signalWritten: () => void = () => {};
    const written = new Promise<void>(resolve => {
      signalWritten = resolve;
    });
    const transactionMock = context.mock.method(
      IDBDatabase.prototype,
      'transaction',
      function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
        const tx = originalTransaction.apply(this, args);
        if (args[1] === 'readwrite') {
          target = tx;
          // 设置 put 正常成功，但保持事务活跃，不让 complete 事件发生。
          const keepAlive = () => {
            if (!holding) return;
            const request = tx.objectStore('settings').get('__timeout_probe__');
            request.onsuccess = keepAlive;
            request.onerror = event => event.preventDefault();
          };
          keepAlive();
        }
        return tx;
      },
    );
    const putMock = context.mock.method(
      IDBObjectStore.prototype,
      'put',
      function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore['put']>) {
        const request = originalPut.apply(this, args);
        if (this.transaction === target) request.addEventListener('success', signalWritten);
        return request;
      },
    );
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontSize: 22 }).then(
      () => ({ error: undefined }),
      (error: unknown) => ({ error }),
    );
    try {
      await written;
      assert.equal(
        await Promise.race([pending, Promise.resolve(null)]),
        null,
        '请求成功不等于事务提交',
      );
      context.mock.timers.tick(STORAGE_WRITE_TIMEOUT_MS);
      assert.ok((await pending).error instanceof WriteAbortedError);
    } finally {
      context.mock.timers.reset();
      holding = false;
      try {
        target?.abort();
      } catch {
        // 超时守卫已取消事务。
      }
      await pending;
      transactionMock.mock.restore();
      putMock.mock.restore();
    }
    assert.deepEqual(
      await StorageService.getSettings(),
      DEFAULT_SETTINGS,
      '已成功的 put 也必须回滚',
    );
  },
);

test('[B-23] saveBookMeta 只写 bookMeta，不改写含大内容的 books 记录', async () => {
  await resetDatabase();
  const book: BookData = {
    id: 'book-meta-only',
    title: 'Meta Only Book',
    format: 'markdown',
    fileSize: 2048,
    addedAt: 1000,
    lastReadAt: 1000,
    readingProgress: 0,
    currentLocation: '0',
    currentChapterIndex: 0,
    rawContent: '# Meta only\n\n' + 'heavy content. '.repeat(120),
  };
  await StorageService.saveBook(book);
  const storedBefore = await StorageService.getBook(book.id);
  assert.ok(storedBefore, '前置条件：books 记录已存在');

  // 模拟 handleSelectBook：只刷新 lastReadAt 并合并最新进度，不整书重写
  await StorageService.saveBookMeta({
    ...book,
    readingProgress: 55,
    currentLocation: '55',
    currentChapterIndex: 2,
    lastReadAt: 9999,
  });

  const storedAfter = await StorageService.getBook(book.id);
  assert.deepEqual(storedAfter, storedBefore, 'books 记录（含 rawContent）必须原样保留');
  assert.equal(storedAfter?.lastReadAt, 1000, 'books.lastReadAt 保持旧值，由 bookMeta 承担最新值');
  assert.equal(storedAfter?.readingProgress, 0, 'books 进度字段保持滞后');

  const meta = await StorageService.getBookMeta(book.id);
  assert.equal(meta?.readingProgress, 55, 'bookMeta 必须写入合并后的最新进度');
  assert.equal(meta?.currentLocation, '55');
  assert.equal(meta?.currentChapterIndex, 2);
  assert.equal(meta?.lastReadAt, 9999, 'bookMeta.lastReadAt 必须被刷新');
  assert.equal(
    (meta as BookData | undefined)?.rawContent,
    undefined,
    '保存的是轻量字段（saveBookMeta 剔除大字段）',
  );
});

test(
  'AbortSignal 预取消不开启写事务；队列超时中止信号会立即 abort 被阻塞的 IDB 写事务并回滚',
  { timeout: 5000 },
  async context => {
    await resetDatabase();
    await StorageService.saveSettings(DEFAULT_SETTINGS);

    // 1. 预取消的 AbortSignal：在打开任何 readwrite 事务之前直接拒绝。
    const originalTransaction = IDBDatabase.prototype.transaction;
    let preAbortedReadwriteTxCount = 0;
    const preAbortMock = context.mock.method(
      IDBDatabase.prototype,
      'transaction',
      function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
        if (args[1] === 'readwrite') preAbortedReadwriteTxCount++;
        return originalTransaction.apply(this, args);
      },
    );
    const preAborted = new AbortController();
    preAborted.abort(new Error('pre-aborted'));
    try {
      await assert.rejects(
        StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontSize: 30 }, preAborted.signal),
        /pre-aborted/,
      );
      assert.equal(preAbortedReadwriteTxCount, 0, '已取消的 signal 不得创建 readwrite 事务');
    } finally {
      preAbortMock.mock.restore();
    }
    assert.deepEqual(await StorageService.getSettings(), DEFAULT_SETTINGS);

    // 2. 写事务被锁阻塞时，SerializedWriteQueue 先到期并中止 signal -> 立即调用 tx.abort()。
    const originalAbort = IDBTransaction.prototype.abort;
    let blocker: IDBTransaction | undefined;
    let target: IDBTransaction | undefined;
    let abortCalls = 0;
    let holding = true;
    let signalBlocked: () => void = () => {};
    const blocked = new Promise<void>(resolve => {
      signalBlocked = resolve;
    });

    const transactionMock = context.mock.method(
      IDBDatabase.prototype,
      'transaction',
      function (this: IDBDatabase, ...args: Parameters<IDBDatabase['transaction']>) {
        if (args[1] === 'readwrite' && !blocker) {
          const lock = originalTransaction.call(this, args[0], 'readwrite');
          blocker = lock;
          const keepAlive = () => {
            if (!holding) return;
            const request = lock.objectStore(lock.objectStoreNames[0]).get('__signal_probe__');
            request.onsuccess = () => {
              signalBlocked();
              keepAlive();
            };
            request.onerror = event => event.preventDefault();
          };
          keepAlive();
          target = originalTransaction.apply(this, args);
          return target;
        }
        return originalTransaction.apply(this, args);
      },
    );
    const abortMock = context.mock.method(
      IDBTransaction.prototype,
      'abort',
      function (this: IDBTransaction) {
        if (this === target) abortCalls++;
        return originalAbort.call(this);
      },
    );

    const queue = new SerializedWriteQueue({ taskTimeoutMs: 50 });
    context.mock.timers.enable({ apis: ['setTimeout'] });
    const pending = queue
      .run(signal => StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontSize: 29 }, signal))
      .then(
        () => ({ error: undefined }),
        (error: unknown) => ({ error }),
      );
    try {
      await blocked;
      // 推进到队列超时（50ms << STORAGE_WRITE_TIMEOUT_MS=25000ms），验证由 AbortSignal 驱动中止。
      context.mock.timers.tick(50);
      await new Promise(resolve => setImmediate(resolve));
      const outcome = await Promise.race([pending, Promise.resolve(null)]);
      assert.ok(outcome, '队列超时后任务必须结束');
      assert.ok(outcome.error instanceof WriteTimeoutError);
      assert.equal(outcome.error.timeoutMs, 50);
      assert.equal(abortCalls, 1, '队列超时派发的 AbortSignal 必须触发底层 IDBTransaction.abort()');
    } finally {
      context.mock.timers.reset();
      holding = false;
      for (const tx of [target, blocker]) {
        try {
          tx?.abort();
        } catch {
          // 已被信号中止的事务无需再次 abort。
        }
      }
      await pending;
      transactionMock.mock.restore();
      abortMock.mock.restore();
    }
    assert.deepEqual(
      await StorageService.getSettings(),
      DEFAULT_SETTINGS,
      '信号中止后的写事务不得迟到提交',
    );
    await StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontSize: 26 });
    assert.equal((await StorageService.getSettings()).fontSize, 26);
  },
);

test('getAllBooks 部分批次迁移失败时不标记 migrationComplete，重试可补齐且重置库后重新迁移', async t => {
  await resetDatabase();
  await StorageService.getBookMeta('__init__');
  const ids = Array.from({ length: 12 }, (_, i) => `legacy-retry-${i}`);
  await mutateRawStore('books', store => {
    ids.forEach((id, i) => {
      store.put({
        id,
        title: `Legacy ${i}`,
        format: 'markdown',
        fileSize: 1,
        addedAt: 1,
        lastReadAt: i + 1,
        readingProgress: 0,
        rawContent: '# Legacy',
      });
    });
  });

  const originalPut = IDBObjectStore.prototype.put;
  let bookMetaPuts = 0;
  let injectedFailure = false;
  const putMock = t.mock.method(
    IDBObjectStore.prototype,
    'put',
    function (this: IDBObjectStore, ...args: Parameters<typeof originalPut>) {
      if (this.name === 'bookMeta') {
        bookMetaPuts++;
        // 第 1 批（5 条）成功后，在第 2 批首条注入失败。
        if (bookMetaPuts === 6 && !injectedFailure) {
          injectedFailure = true;
          throw new Error('simulated batch-2 put failure');
        }
      }
      return originalPut.apply(this, args);
    },
  );

  await assert.rejects(StorageService.getAllBooks(), /simulated batch-2 put failure/);
  putMock.mock.restore();

  const migratedAfterFailure = (
    await Promise.all(ids.map(id => StorageService.getBookMeta(id)))
  ).filter(Boolean);
  assert.equal(migratedAfterFailure.length, 5, '仅第 1 批已提交，第 2 批及后续尚未写入');

  const originalGetAllKeys = IDBIndex.prototype.getAllKeys;
  let keyScans = 0;
  t.mock.method(
    IDBIndex.prototype,
    'getAllKeys',
    function (this: IDBIndex, ...args: Parameters<typeof originalGetAllKeys>) {
      if (this.objectStore.name === 'books') keyScans++;
      return originalGetAllKeys.apply(this, args);
    },
  );

  // 未标记 migrationComplete：再次调用会重新扫描并补齐剩余 7 条。
  const recovered = await StorageService.getAllBooks();
  assert.equal(recovered.length, 12);
  assert.equal(keyScans, 1);

  // 全部迁移完成后才标记 migrationComplete：后续热路径不再扫描 books。
  const cached = await StorageService.getAllBooks();
  assert.equal(cached.length, 12);
  assert.equal(keyScans, 1);

  // 重置数据库获得新连接：WeakSet 标记随之失效，新库的旧记录仍会被迁移。
  await resetDatabase();
  await StorageService.getBookMeta('__init__');
  await mutateRawStore('books', store => {
    store.put({
      id: 'legacy-after-reset',
      title: 'After Reset',
      format: 'markdown',
      fileSize: 1,
      addedAt: 1,
      lastReadAt: 10,
      readingProgress: 0,
      rawContent: '# Reset',
    });
  });
  const afterReset = await StorageService.getAllBooks();
  assert.deepEqual(
    afterReset.map(book => book.id),
    ['legacy-after-reset'],
  );
  assert.equal(keyScans, 2);
});

test('pendingProgress 暂存/读取/清理覆盖脏数据、配额与权限异常及多书恢复', async () => {
  await resetDatabase();
  const env = await installDomGlobals();
  const warnings = mock.method(console, 'warn', () => {});
  try {
    // 1. 损坏 JSON、越界进度与 bookId 不匹配条目：读取跳过且 clearPendingProgress 可清掉坏数据。
    env.window.localStorage.setItem('lumiread:pending-progress:book-corrupt', '{corrupt json');
    env.window.localStorage.setItem(
      'lumiread:pending-progress:book-over',
      JSON.stringify({ bookId: 'book-over', progress: 101, updatedAt: 10 }),
    );
    env.window.localStorage.setItem(
      'lumiread:pending-progress:book-under',
      JSON.stringify({ bookId: 'book-under', progress: -1, updatedAt: 10 }),
    );
    env.window.localStorage.setItem(
      'lumiread:pending-progress:book-mismatch',
      JSON.stringify({ bookId: 'other-book', progress: 50, updatedAt: 10 }),
    );
    env.window.localStorage.setItem(
      'lumiread:pending-progress:book-valid',
      JSON.stringify({
        bookId: 'book-valid',
        progress: 42,
        currentLocation: '42',
        chapterIndex: 2,
        updatedAt: 100,
      }),
    );

    const parsed = StorageService.getPendingProgress();
    assert.deepEqual(parsed, [
      {
        bookId: 'book-valid',
        progress: 42,
        currentLocation: '42',
        chapterIndex: 2,
        updatedAt: 100,
      },
    ]);
    assert.ok(warnings.mock.callCount() >= 1, '损坏 JSON 必须输出告警');

    StorageService.clearPendingProgress('book-corrupt', {
      bookId: 'book-corrupt',
      progress: 1,
      updatedAt: 1,
    });
    StorageService.clearPendingProgress('book-over', {
      bookId: 'book-over',
      progress: 1,
      updatedAt: 1,
    });
    StorageService.clearPendingProgress('book-under', {
      bookId: 'book-under',
      progress: 1,
      updatedAt: 1,
    });
    StorageService.clearPendingProgress('book-mismatch', {
      bookId: 'book-mismatch',
      progress: 1,
      updatedAt: 1,
    });
    assert.equal(env.window.localStorage.getItem('lumiread:pending-progress:book-corrupt'), null);
    assert.equal(env.window.localStorage.getItem('lumiread:pending-progress:book-over'), null);
    assert.equal(env.window.localStorage.getItem('lumiread:pending-progress:book-under'), null);
    assert.equal(env.window.localStorage.getItem('lumiread:pending-progress:book-mismatch'), null);

    // 覆盖已有损坏暂存时也应告警并写入新快照。
    env.window.localStorage.setItem('lumiread:pending-progress:book-replace', '{broken');
    StorageService.stagePendingProgress({ bookId: 'book-replace', progress: 25, updatedAt: 50 });
    assert.equal(StorageService.getPendingProgress('book-replace')[0]?.progress, 25);
    StorageService.clearPendingProgress('book-replace');
    StorageService.clearPendingProgress('book-valid');

    // 2. 多书同时暂存与恢复：逐本确认互不干扰。
    const book1: BookData = {
      id: 'multi-book-1',
      title: 'Book 1',
      format: 'markdown',
      fileSize: 10,
      addedAt: 1,
      lastReadAt: 10,
      readingProgress: 0,
    };
    const book2: BookData = {
      id: 'multi-book-2',
      title: 'Book 2',
      format: 'epub',
      fileSize: 20,
      addedAt: 1,
      lastReadAt: 10,
      readingProgress: 0,
    };
    await StorageService.saveBook(book1);
    await StorageService.saveBook(book2);
    const snap1 = { bookId: book1.id, progress: 33, currentLocation: '33', updatedAt: 100 };
    const snap2 = {
      bookId: book2.id,
      progress: 77,
      currentLocation: '77',
      chapterIndex: 3,
      updatedAt: 200,
    };
    StorageService.stagePendingProgress(snap1);
    StorageService.stagePendingProgress(snap2);
    const stagedAll = StorageService.getPendingProgress().sort((a, b) =>
      a.bookId.localeCompare(b.bookId),
    );
    assert.deepEqual(stagedAll, [{ ...snap1, chapterIndex: undefined }, snap2]);

    await StorageService.consumePendingProgress(snap1);
    assert.equal((await StorageService.getBookMeta(book1.id))?.readingProgress, 33);
    assert.deepEqual(StorageService.getPendingProgress(book1.id), []);
    assert.deepEqual(StorageService.getPendingProgress(book2.id), [snap2]);

    await StorageService.consumePendingProgress(snap2);
    assert.equal((await StorageService.getBookMeta(book2.id))?.readingProgress, 77);
    assert.equal((await StorageService.getBookMeta(book2.id))?.currentChapterIndex, 3);
    assert.deepEqual(StorageService.getPendingProgress(), []);

    // 3. QuotaExceededError / SecurityError 降级且不抛出。
    const descriptor = Object.getOwnPropertyDescriptor(env.window, 'localStorage')!;
    const quotaError = new DOMException('Quota exceeded', 'QuotaExceededError');
    const securityError = new DOMException('Access denied', 'SecurityError');
    try {
      Object.defineProperty(env.window, 'localStorage', {
        configurable: true,
        value: {
          length: 0,
          key: () => null,
          getItem: () => null,
          setItem: () => {
            throw quotaError;
          },
          removeItem: () => {
            throw quotaError;
          },
        },
      });
      const warnBeforeQuota = warnings.mock.callCount();
      assert.doesNotThrow(() =>
        StorageService.stagePendingProgress({ bookId: 'quota-book', progress: 10, updatedAt: 1 }),
      );
      assert.doesNotThrow(() => StorageService.clearPendingProgress('quota-book'));
      assert.equal(warnings.mock.callCount(), warnBeforeQuota + 2);

      Object.defineProperty(env.window, 'localStorage', {
        configurable: true,
        get() {
          throw securityError;
        },
      });
      const warnBeforeSecurity = warnings.mock.callCount();
      assert.doesNotThrow(() =>
        StorageService.stagePendingProgress({ bookId: 'sec-book', progress: 10, updatedAt: 1 }),
      );
      assert.deepEqual(StorageService.getPendingProgress(), []);
      assert.doesNotThrow(() => StorageService.clearPendingProgress('sec-book'));
      assert.equal(warnings.mock.callCount(), warnBeforeSecurity + 3);
    } finally {
      Object.defineProperty(env.window, 'localStorage', descriptor);
    }
  } finally {
    warnings.mock.restore();
    env.restore();
  }
});

test('consumePendingProgress 早于 getAllBooks 运行时先迁移旧版 books 记录再恢复进度', async () => {
  await resetDatabase();
  const env = await installDomGlobals();
  try {
    await StorageService.getBookMeta('__init__');
    await mutateRawStore('books', store => {
      store.put({
        id: 'legacy-v2-pending',
        title: 'Legacy V2 Book',
        format: 'markdown',
        fileSize: 16,
        addedAt: 50,
        lastReadAt: 100,
        readingProgress: 10,
        rawContent: '# Legacy V2',
      });
    });
    assert.equal(await StorageService.getBookMeta('legacy-v2-pending'), undefined);

    const staged = {
      bookId: 'legacy-v2-pending',
      progress: 68.5,
      currentLocation: '68.5',
      chapterIndex: 4,
      updatedAt: 500,
    };
    StorageService.stagePendingProgress(staged);
    await StorageService.consumePendingProgress(staged);

    const meta = await StorageService.getBookMeta('legacy-v2-pending');
    assert.ok(meta, '旧版书籍必须先迁移生成 bookMeta，不能把暂存进度误判为孤儿并丢弃');
    assert.equal(meta.readingProgress, 68.5);
    assert.equal(meta.currentLocation, '68.5');
    assert.equal(meta.currentChapterIndex, 4);
    assert.equal(meta.lastReadAt, 500);
    assert.deepEqual(StorageService.getPendingProgress('legacy-v2-pending'), []);
  } finally {
    env.restore();
  }
});

test('computeBookWriteTimeoutMs 体积分档与 hasBook 仅查键不读取 books 值', async t => {
  const MiB = 1024 * 1024;
  const baseBook: BookData = {
    id: 'timeout-sizing',
    title: 'Sizing',
    format: 'markdown',
    fileSize: 0,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  };
  const sizedBlob = (size: number) => ({ size }) as Blob;

  assert.equal(computeBookWriteTimeoutMs(baseBook), STORAGE_WRITE_TIMEOUT_MS);
  assert.equal(
    computeBookWriteTimeoutMs({ ...baseBook, epubBlob: new Blob([new Uint8Array(1)]) }),
    30_000,
  );
  assert.equal(computeBookWriteTimeoutMs({ ...baseBook, epubBlob: sizedBlob(10 * MiB) }), 30_000);
  assert.equal(
    computeBookWriteTimeoutMs({ ...baseBook, epubBlob: sizedBlob(10 * MiB + 1) }),
    35_000,
  );
  assert.equal(computeBookWriteTimeoutMs({ ...baseBook, epubBlob: sizedBlob(20 * MiB) }), 35_000);
  assert.equal(computeBookWriteTimeoutMs({ ...baseBook, epubBlob: sizedBlob(180 * MiB) }), 115_000);
  assert.equal(computeBookWriteTimeoutMs({ ...baseBook, epubBlob: sizedBlob(190 * MiB) }), 120_000);
  assert.equal(computeBookWriteTimeoutMs({ ...baseBook, epubBlob: sizedBlob(500 * MiB) }), 120_000);
  // rawContent 按 UTF-16（length * 2）计费，与 epubBlob 体积累加。
  assert.equal(computeBookWriteTimeoutMs({ ...baseBook, rawContent: 'a' }), 30_000);
  assert.equal(computeBookWriteTimeoutMs({ ...baseBook, rawContent: 'a'.repeat(5 * MiB) }), 30_000);
  assert.equal(
    computeBookWriteTimeoutMs({ ...baseBook, rawContent: 'a'.repeat(5 * MiB + 1) }),
    35_000,
  );
  assert.equal(
    computeBookWriteTimeoutMs({
      ...baseBook,
      rawContent: 'a'.repeat(5 * MiB),
      epubBlob: new Blob([new Uint8Array(1)]),
    }),
    35_000,
  );

  await resetDatabase();
  await StorageService.saveBook({
    ...baseBook,
    id: 'has-book-key-only',
    rawContent: '# Heavy body '.repeat(200),
  });

  const originalGet = IDBObjectStore.prototype.get;
  const originalGetKey = IDBObjectStore.prototype.getKey;
  let booksGetCalls = 0;
  let booksGetKeyCalls = 0;
  t.mock.method(
    IDBObjectStore.prototype,
    'get',
    function (this: IDBObjectStore, ...args: Parameters<typeof originalGet>) {
      if (this.name === 'books') booksGetCalls++;
      return originalGet.apply(this, args);
    },
  );
  t.mock.method(
    IDBObjectStore.prototype,
    'getKey',
    function (this: IDBObjectStore, ...args: Parameters<typeof originalGetKey>) {
      if (this.name === 'books') booksGetKeyCalls++;
      return originalGetKey.apply(this, args);
    },
  );

  assert.equal(await StorageService.hasBook('missing-book-id'), false);
  assert.equal(await StorageService.hasBook('has-book-key-only'), true);
  assert.equal(booksGetKeyCalls, 2, 'hasBook 必须通过 getKey 检查存在性');
  assert.equal(booksGetCalls, 0, 'hasBook 不得调用 get 反序列化 books 大记录');
});

// ============================================================================
// B-09：设置读取显式失败语义 + 一次性开库超时
// ============================================================================

test('[B-09] getSettingsResult 区分 empty/ok，不把默认值伪装成已读取', async () => {
  await resetDatabase();

  const empty = await StorageService.getSettingsResult();
  assert.equal(empty.status, 'empty', '从没存过设置时必须返回 empty 而不是 ok');
  assert.deepEqual(empty.settings, DEFAULT_SETTINGS);
  assert.equal(empty.error, undefined);

  const custom = { ...DEFAULT_SETTINGS, theme: 'dark' as const, fontSize: 22 };
  await StorageService.saveSettings(custom);
  const ok = await StorageService.getSettingsResult();
  assert.equal(ok.status, 'ok', '读到持久化记录时必须返回 ok');
  assert.equal(ok.settings.theme, 'dark');
  assert.equal(ok.settings.fontSize, 22);
  assert.equal(ok.error, undefined);

  // 兼容包装保留旧返回形状
  const compat = await StorageService.getSettings();
  assert.equal(compat.theme, 'dark');
  assert.equal(compat.fontSize, 22);
});

test('IndexedDB v3 专注设置读取旧记录的缺省值并保留显式边界值', async () => {
  await resetDatabase();
  const {
    focusRulerEnabled: _ruler,
    focusRulerHeight: _height,
    focusRulerDimOpacity: _dim,
    bionicEmphasisEnabled: _bionic,
    ambientSoundType: _sound,
    ambientSoundVolume: _volume,
    ...legacy
  } = DEFAULT_SETTINGS;
  await StorageService.saveSettings({ ...legacy, theme: 'sepia' });
  const compatible = await StorageService.getSettings();
  assert.deepEqual(compatible, { ...DEFAULT_SETTINGS, theme: 'sepia' });
  assert.ok(isEqualSettings(compatible, { ...legacy, theme: 'sepia' }));

  const custom = {
    ...compatible,
    ...settingsSchema.parse({
      focusRulerEnabled: true,
      focusRulerHeight: 160,
      focusRulerDimOpacity: 0,
      bionicEmphasisEnabled: true,
      ambientSoundType: 'rain',
      ambientSoundVolume: 0,
    }),
  };
  assert.equal(isEqualSettings(compatible, custom), false);
  await StorageService.saveSettings(custom);
  assert.deepEqual(await StorageService.getSettings(), custom);
  for (const value of [
    { focusRulerHeight: 23 },
    { focusRulerHeight: 161 },
    { focusRulerDimOpacity: -0.01 },
    { focusRulerDimOpacity: 0.86 },
    { ambientSoundType: 'stream' },
    { ambientSoundVolume: -0.01 },
    { ambientSoundVolume: 1.01 },
    { focusRulerEnabled: 1 },
    { bionicEmphasisEnabled: 'yes' },
  ])
    assert.equal(settingsSchema.safeParse(value).success, false);
});

test('[B-09] db.get 抛错时 getSettingsResult 返回 status==="error"、告警且不把默认值当已读取', async () => {
  await resetDatabase();
  // 先建立连接与库（避免把 openDB 的告警一起捕获）
  await StorageService.getSettingsResult();

  const originalGet = IDBObjectStore.prototype.get;
  const originalWarn = console.warn;
  const warnings: string[] = [];
  let result: Awaited<ReturnType<typeof StorageService.getSettingsResult>>;
  try {
    (IDBObjectStore.prototype as { get: unknown }).get = function (
      this: IDBObjectStore,
      key: IDBValidKey | IDBKeyRange,
    ) {
      if (this.name === 'settings') {
        throw new Error('simulated settings read failure');
      }
      return originalGet.call(this, key);
    };
    console.warn = (...args: unknown[]) => {
      warnings.push(args.join(' '));
    };

    result = await StorageService.getSettingsResult();
  } finally {
    console.warn = originalWarn;
    (IDBObjectStore.prototype as { get: unknown }).get = originalGet;
  }

  assert.equal(result.status, 'error', '读取失败必须返回 error，而不是冒充 empty/ok');
  assert.ok(result.error instanceof Error, 'error 字段必须携带原始错误');
  assert.deepEqual(result.settings, DEFAULT_SETTINGS, '兜底值只是默认值，不能被当作已读取');
  assert.ok(
    warnings.some(warning => warning.includes('failed to read settings')),
    '失败分支必须 console.warn 便于排查',
  );
  // 兼容包装在失败时仍回退默认值（旧调用方语义不变）
  assert.deepEqual(await StorageService.getSettings(), DEFAULT_SETTINGS);
});

/** 打开一个 v2 旧连接并忽略 versionchange：让 StorageService 的 v3 开库被 blocked 挂起。 */
function openLegacyV2ConnectionForBlocking(): Promise<IDBDatabase> {
  return new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open('lumiread_database', 2);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('books')) {
        db.createObjectStore('books', { keyPath: 'id' }).createIndex('by-lastRead', 'lastReadAt');
      }
      if (!db.objectStoreNames.contains('bookMeta')) {
        const metas = db.createObjectStore('bookMeta', { keyPath: 'id' });
        metas.createIndex('by-lastRead', 'lastReadAt');
      }
      if (!db.objectStoreNames.contains('highlights')) {
        db.createObjectStore('highlights', { keyPath: 'id' }).createIndex('by-bookId', 'bookId');
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        db.createObjectStore('bookmarks', { keyPath: 'id' }).createIndex('by-bookId', 'bookId');
      }
      if (!db.objectStoreNames.contains('settings')) {
        db.createObjectStore('settings');
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      // 不响应 versionchange 也不关闭：下一个更高版本 open 会被 blocked。
      db.onversionchange = () => undefined;
      resolve(db);
    };
    req.onerror = () => reject(req.error);
  });
}

test(
  '[B-09] openDB 10s 超时 reject StorageUnavailableError（一次性开库超时）',
  { timeout: 5000 },
  async () => {
    await resetDatabase();
    const legacyDb = await openLegacyV2ConnectionForBlocking();
    mock.timers.enable({ apis: ['setTimeout'] });
    try {
      // 触发 getDB()：v3 open 被 v2 连接 blocked，openDB 永远 pending。
      const pendingRead = StorageService.getBookMeta('book-open-timeout');
      // 让 fake-indexeddb 异步派发 blocked 事件（不依赖墙钟）
      await new Promise(resolve => setImmediate(resolve));
      await new Promise(resolve => setImmediate(resolve));

      mock.timers.tick(OPEN_DB_TIMEOUT_MS);

      const openError = await pendingRead.then(
        () => null,
        (err: unknown) => err,
      );
      assert.ok(
        openError instanceof StorageUnavailableError,
        `expected StorageUnavailableError, got ${String(openError)}`,
      );
      assert.equal((openError as StorageUnavailableError).timeoutMs, OPEN_DB_TIMEOUT_MS);
      assert.match((openError as StorageUnavailableError).message, /timed out after 10000ms/);
    } finally {
      mock.timers.reset();
      legacyDb.close();
      // 被超时放弃的 v3 open 在解除阻塞后会完成并自行关闭连接；等它收尾后再清库。
      await flushAsyncWork();
      try {
        await resetDatabase();
      } catch {
        // 最后一次用例，清库失败不影响其它用例；连接已在 finally 中关闭。
      }
    }
  },
);
