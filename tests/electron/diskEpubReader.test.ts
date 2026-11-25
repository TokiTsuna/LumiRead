import assert from 'node:assert/strict';
import { mkdtemp, open, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import JSZip from 'jszip';
import { openDiskEpubReader } from '../../electron/diskEpubReader';

test('磁盘 EPUB 随机读取条目，重复读取只计一次累计预算', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lumi-epub-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'book.epub');
  const zip = new JSZip().file('first.xhtml', 'first').file('last.xhtml', 'last');
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' }));
  const handle = await open(file, 'r');
  const reader = await openDiskEpubReader(handle, (await handle.stat()).size, {
    maxTotalUncompressedBytes: 8,
  });
  try {
    for (let repeat = 0; repeat < 2; repeat++) {
      const stream = await reader.read('last.xhtml');
      assert.equal(await new Response(stream).text(), 'last');
    }
    await assert.rejects(new Response(await reader.read('first.xhtml')).text(), {
      name: 'EpubBudgetExceededError',
    });
    await assert.rejects(reader.read('last.xhtml'));
  } finally {
    await reader.close();
  }
  assert.equal(handle.fd, -1, '归档会话释放后文件描述符已关闭');
});

test('磁盘 EPUB 用实际解压字节中止伪造小尺寸条目', async t => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lumi-epub-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'book.epub');
  const zip = new JSZip().file('chapter.xhtml', 'a'.repeat(100_000));
  const data = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
  const directory = data.readUInt32LE(data.length - 6);
  data.writeUInt32LE(1, directory + 24);
  await writeFile(file, data);
  const reader = await openDiskEpubReader(await open(file, 'r'), data.length, {
    maxSingleEntryBytes: 4096,
  });
  try {
    await assert.rejects(new Response(await reader.read('chapter.xhtml')).text(), {
      name: 'EpubBudgetExceededError',
      trigger: 'actual-bytes',
    });
  } finally {
    await reader.close();
  }
});
