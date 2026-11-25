import assert from 'node:assert/strict';
import test from 'node:test';
import {
  prepareBookForStorage,
  LOCAL_BOOK_CACHE_LIMIT_BYTES,
  readStoredBookSource,
  shouldCacheBookContent,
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
            persistence: 'source',
            fileSize: 2,
            contentFingerprint: 'raw-epub-digest',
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

test('本地文本按主进程字节指纹重开，兼容旧解码指纹并拒绝变化的内容', async () => {
  const env = await installDomGlobals();
  try {
    const sourcePath = 'C:\\Books\\text.md';
    Object.defineProperty(env.window, 'electronAPI', {
      configurable: true,
      value: {
        readSourceFile: async () => ({
          name: 'text.md',
          path: sourcePath,
          isBinary: false,
          content: '中文\n',
          persistence: 'source',
          sourceToken: 'signed',
          fileSize: 10,
          contentFingerprint: '815d3b82aededdad8cffe2086e38ef387f35dc1aa64f3cdfc76a6a005fcd0034',
          legacyTextFingerprint: 'a20758305f24aa08fdd593d564de930e95c652027327bd291c5559db3d03f76c',
        }),
      },
    });
    for (const contentFingerprint of [
      '815d3b82aededdad8cffe2086e38ef387f35dc1aa64f3cdfc76a6a005fcd0034',
      'a20758305f24aa08fdd593d564de930e95c652027327bd291c5559db3d03f76c',
    ]) {
      assert.deepEqual(
        await readStoredBookSource(book({ format: 'markdown', sourcePath, contentFingerprint })),
        {
          kind: 'text',
          text: '中文\n',
        },
      );
    }
    await assert.rejects(
      readStoredBookSource(
        book({ format: 'markdown', sourcePath, contentFingerprint: 'different' }),
      ),
      /内容已变化/,
    );
  } finally {
    env.restore();
  }
});

test('拖拽的大文件只保留重定位元数据，历史无凭证来源仍保留离线副本', async () => {
  const dropped = book({ sourceToken: undefined });
  assert.equal(shouldCacheBookContent(dropped, 'session'), false);
  assert.equal(shouldCacheBookContent(dropped), true);
  assert.equal(
    shouldCacheBookContent({ ...dropped, fileSize: LOCAL_BOOK_CACHE_LIMIT_BYTES }, 'session'),
    true,
  );
  await assert.rejects(readStoredBookSource(dropped), /打开文件.*重新定位/);
});
