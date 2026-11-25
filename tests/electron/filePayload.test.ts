import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs, { mkdirSync, mkdtempSync, rmSync, truncateSync, writeFileSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import {
  buildBinaryPayload,
  createFilePayload,
  readFilePayload,
} from '../../electron/filePayload.ts';
import { MAX_TEXT_SIZE_BYTES } from '../../electron/policy.ts';

function createFileFixture(t: TestContext): string {
  const folder = mkdtempSync(path.join(tmpdir(), 'lumiread-payload-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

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
  assert.equal(
    text.contentFingerprint,
    '8a5d8b28d66ae90b5876fe0337b963d9f66ab1047f8c866ff4646b73a8a3aa41',
  );
});

test('单 FD 读取文本生成原始字节 SHA-256，并保留旧书架文本身份', async t => {
  const filePath = path.join(createFileFixture(t), '中文.md');
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('中文\n')]);
  writeFileSync(filePath, bytes);

  const payload = await readFilePayload(filePath);
  assert.ok(!payload.isBinary);
  assert.equal(payload.content, '中文\n');
  assert.equal(payload.fileSize, bytes.length);
  assert.equal(
    payload.contentFingerprint,
    '815d3b82aededdad8cffe2086e38ef387f35dc1aa64f3cdfc76a6a005fcd0034',
  );
  assert.equal(
    payload.legacyTextFingerprint,
    'a20758305f24aa08fdd593d564de930e95c652027327bd291c5559db3d03f76c',
  );
});

test('单 FD 读取拒绝带书籍扩展名的目录与超限文本', async t => {
  const folder = createFileFixture(t);
  const directory = path.join(folder, 'directory.md');
  mkdirSync(directory);
  await assert.rejects(readFilePayload(directory), /普通文件/);

  const oversized = path.join(folder, 'oversized.txt');
  writeFileSync(oversized, '');
  truncateSync(oversized, MAX_TEXT_SIZE_BYTES + 1);
  await assert.rejects(readFilePayload(oversized), /50MB/);
});

test('单 FD 发现打开对象与规范化路径不一致时拒绝读取并关闭句柄', async t => {
  const folder = createFileFixture(t);
  const selected = path.join(folder, 'selected.md');
  const other = path.join(folder, 'other.md');
  writeFileSync(selected, '# Selected');
  writeFileSync(other, '# Other');
  const realOpen = fs.promises.open;
  let opened: FileHandle | undefined;
  t.mock.method(fs.promises, 'open', async (_filePath: string, flags: number) => {
    opened = await realOpen(other, flags);
    return opened;
  });

  await assert.rejects(readFilePayload(selected), /文件路径在打开时已变化/);
  assert.ok(opened);
  await assert.rejects(opened.stat(), { code: 'EBADF' });
});

test('单 FD 支持 Win32 扩展路径和 POSIX 含冒号的本地文件', async t => {
  const folder = createFileFixture(t);
  const windows = process.platform === 'win32';
  const filePath = windows
    ? path.toNamespacedPath(path.join(folder, 'a'.repeat(180), 'b'.repeat(100), '长路径.md'))
    : path.join(folder, '2026:11.md');
  mkdirSync(path.dirname(filePath), { recursive: true });
  writeFileSync(filePath, '# 本地路径');
  const payload = await readFilePayload(filePath);
  assert.ok(!payload.isBinary);
  assert.equal(payload.content, '# 本地路径');
});

test('单 FD 支持二进制 EPUB 与 0 字节空文本，并强制校验 minimumSize 与 authorizePath', async t => {
  const folder = createFileFixture(t);

  // 1. 二进制 EPUB 单 FD 读取与原始字节 SHA-256
  const epubPath = path.join(folder, 'sample.epub');
  const epubBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00]);
  writeFileSync(epubPath, epubBytes);
  const epubPayload = await readFilePayload(epubPath);
  assert.equal(epubPayload.isBinary, true);
  assert.equal(epubPayload.fileSize, epubBytes.length);
  assert.deepEqual(new Uint8Array(epubPayload.data), new Uint8Array(epubBytes));
  assert.equal(
    epubPayload.contentFingerprint,
    createHash('sha256').update(epubBytes).digest('hex'),
  );

  // 2. 0 字节空文本文件
  const emptyPath = path.join(folder, 'empty.md');
  writeFileSync(emptyPath, '');
  const emptyPayload = await readFilePayload(emptyPath);
  assert.equal(emptyPayload.isBinary, false);
  assert.equal(emptyPayload.content, '');
  assert.equal(emptyPayload.fileSize, 0);
  assert.equal(emptyPayload.contentFingerprint, createHash('sha256').update('').digest('hex'));
  assert.equal(
    emptyPayload.legacyTextFingerprint,
    createHash('sha256').update('empty.md:0').digest('hex'),
  );

  // 3. minimumSize 边界（小于阈值拒绝，等于阈值放行）
  await assert.rejects(
    readFilePayload(epubPath, { minimumSize: epubBytes.length + 1 }),
    /低于主进程读取阈值/,
  );
  const exactSizePayload = await readFilePayload(epubPath, { minimumSize: epubBytes.length });
  assert.equal(exactSizePayload.fileSize, epubBytes.length);

  // 4. authorizePath 拒绝未授权的规范化路径
  await assert.rejects(readFilePayload(epubPath, { authorizePath: () => false }), /凭证不匹配/);
});
