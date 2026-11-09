import test from 'node:test';
import assert from 'node:assert/strict';
import { buildBinaryPayload, createFilePayload } from '../../electron/filePayload.ts';

test('exclusive Buffer 零拷贝：直接返回 backing ArrayBuffer', () => {
  const exclusive = Buffer.alloc(8);
  exclusive.write('EPUBdata');
  assert.equal(exclusive.byteOffset, 0);
  assert.equal(exclusive.byteLength, exclusive.buffer.byteLength);

  const payload = buildBinaryPayload('/books/a.epub', exclusive);

  // Identity proves no copy happened: the payload hands off the same ArrayBuffer.
  assert.equal(payload.data, exclusive.buffer);
  assert.equal(payload.data.byteLength, 8);
  assert.equal(payload.name, 'a.epub');
  assert.equal(payload.path, '/books/a.epub');
  assert.equal(payload.isBinary, true);
  assert.deepEqual(new Uint8Array(payload.data), new Uint8Array(exclusive));
  assert.equal(Buffer.from(payload.data).toString('utf-8'), 'EPUBdata');
});

test('non-exclusive Buffer 只复制视图：不暴露共享 pool 且不受后续变更影响', () => {
  // Deterministic pooled layout: the subarray view shares its pool with other bytes.
  const pool = Buffer.alloc(2048);
  pool.fill(0x11);
  const view = pool.subarray(16, 48);
  assert.equal(view.byteOffset, 16);

  const payload = buildBinaryPayload('/books/b.epub', view);

  assert.notEqual(payload.data, pool.buffer, '非独占 Buffer 不得直接交出共享 pool 的 ArrayBuffer');
  assert.equal(payload.data.byteLength, 32);
  assert.deepEqual(new Uint8Array(payload.data), new Uint8Array(view));

  pool[16] = 0x99;
  assert.equal(new Uint8Array(payload.data)[0], 0x11, '复制之后 pool 的变更不得回写到 payload');
});

test('createFilePayload 回归：.epub 返回二进制 payload，.md 保持文本 payload', () => {
  const epubBuffer = Buffer.alloc(4);
  epubBuffer.write('PK!!');

  const binary = createFilePayload('/books/novel.epub', epubBuffer);
  assert.ok(binary.isBinary, '.epub 必须走二进制 payload 分支');
  assert.ok(binary.data instanceof ArrayBuffer);
  assert.equal(binary.data.byteLength, 4);
  assert.equal(Buffer.from(binary.data).toString('utf-8'), 'PK!!');

  const text = createFilePayload('/books/notes.md', '# hi');
  assert.ok(!text.isBinary, '.md 必须走文本 payload 分支');
  assert.equal(text.content, '# hi');
});
