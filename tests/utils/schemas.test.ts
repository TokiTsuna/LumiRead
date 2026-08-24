import test from 'node:test';
import assert from 'node:assert/strict';

test('81. Zod 校验设置与持久化模型', async () => {
  const { parseSettings, parseBookMetadata, parseHighlight, parseBookmark } =
    await import('../../src/schemas/reader.ts');

  assert.deepEqual(parseSettings({ theme: 'dark' }), { theme: 'dark' });
  assert.deepEqual(parseSettings({ theme: 'neon' }), {});

  const validMeta = parseBookMetadata({
    id: 'b-1',
    title: 'Test',
    format: 'markdown',
    fileSize: 1,
    addedAt: 1,
    lastReadAt: 1,
    readingProgress: 0,
  });
  assert.equal(validMeta?.id, 'b-1');
  assert.equal(parseBookMetadata({ id: 'b-1' }), null);

  assert.equal(
    parseHighlight({ id: 'h-1', bookId: 'b-1', text: 'x', color: 'red', createdAt: 1 }),
    null,
  );
  assert.equal(
    parseBookmark({ id: 'bm-1', bookId: 'b-1', title: 't', location: '10', createdAt: 1 })
      ?.location,
    '10',
  );
});
