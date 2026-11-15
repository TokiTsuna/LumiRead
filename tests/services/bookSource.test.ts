import assert from 'node:assert/strict';
import test from 'node:test';
import {
  prepareBookForStorage,
  LOCAL_BOOK_CACHE_LIMIT_BYTES,
  readStoredBookSource,
} from '@/services/bookSource';
import { installDomGlobals } from '../helpers/jsdom';
import type { BookData } from '@/types/reader';

function book(overrides: Partial<BookData> = {}): BookData {
  return {
    id: 'source-book',
    title: '本地书',
    format: 'epub',
    fileSize: 20 * 1024 * 1024,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 25,
    sourcePath: 'C:\\Books\\book.epub',
    sourceToken: 'signed',
    ...overrides,
  };
}

test('可信本地大文件仅持久化路径和元数据，小文件与浏览器文件保留离线副本', () => {
  const data = book({ epubBlob: new Blob([new Uint8Array(LOCAL_BOOK_CACHE_LIMIT_BYTES + 1)]) });
  assert.equal(prepareBookForStorage(data).epubBlob, undefined);
  assert.equal(prepareBookForStorage(data).sourcePath, data.sourcePath);
  assert.equal(prepareBookForStorage(data).sourceToken, data.sourceToken);
  assert.equal(prepareBookForStorage({ ...data, sourceToken: undefined }).epubBlob, data.epubBlob);
  assert.equal(prepareBookForStorage({ ...data, sourcePath: undefined }).epubBlob, data.epubBlob);
  const small = book({ fileSize: 3, epubBlob: new Blob(['zip']) });
  assert.equal(prepareBookForStorage(small).epubBlob, small.epubBlob);
  assert.equal(
    prepareBookForStorage(
      book({ format: 'txt', rawContent: 'large', fileSize: LOCAL_BOOK_CACHE_LIMIT_BYTES + 1 }),
    ).rawContent,
    undefined,
  );
});

test('路径书籍按需重开，源文件丢失时保留书架并提示重新定位，小文件可降级缓存', async () => {
  const env = await installDomGlobals();
  try {
    const requests: unknown[][] = [];
    Object.defineProperty(env.window, 'electronAPI', {
      configurable: true,
      value: {
        readSourceFile: async (...args: unknown[]) => {
          requests.push(args);
          return {
            name: 'book.epub',
            path: 'C:\\Books\\book.epub',
            sourceToken: 'signed',
            isBinary: true,
            data: new Uint8Array([80, 75]).buffer,
          };
        },
      },
    });
    const source = await readStoredBookSource(book());
    assert.equal(source.kind, 'epub');
    assert.deepEqual(requests, [['C:\\Books\\book.epub', 'signed']]);
    await assert.rejects(
      readStoredBookSource(
        book({ contentFingerprint: 'old-content', epubBlob: new Blob(['cached']) }),
      ),
      /内容已变化/,
    );
    env.window.electronAPI!.readSourceFile = async () => null;
    await assert.rejects(readStoredBookSource(book()), /移动|删除|重新定位/);
    const cached = new Blob(['cached']);
    const fallback = await readStoredBookSource(book({ epubBlob: cached }));
    assert.equal(fallback.cachedFallback, true);
    assert.equal(fallback.kind === 'epub' ? fallback.data : null, cached);
  } finally {
    env.restore();
  }
});
