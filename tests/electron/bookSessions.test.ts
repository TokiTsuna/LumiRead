import assert from 'node:assert/strict';
import { mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import JSZip from 'jszip';
import { createBookSessions } from '../../electron/bookSessions';
import { LOCAL_BOOK_CACHE_LIMIT_BYTES } from '../../shared/ipcContract';

test('Markdown 资产协议仅提供有效会话目录内的图片并隔离 SVG', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lumi-assets-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'book.md');
  await writeFile(file, '# Book');
  await writeFile(path.join(root, 'diagram.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  const sessions = createBookSessions();
  t.after(() => sessions.clear());
  const payload = await sessions.open(file);
  const base = `lumiread-asset://md/${payload.sessionId}/`;
  for (const suffix of [
    '../diagram.svg',
    '%2e%2e/diagram.svg',
    '%252e%252e/diagram.svg',
    '%2fdiagram.svg',
    'C:/diagram.svg',
    'book.md',
  ]) {
    assert.equal((await sessions.handleAsset(base + suffix)).status, 404, suffix);
  }
  const svg = await sessions.handleAsset(base + 'diagram.svg');
  assert.equal(svg.status, 200);
  assert.equal(svg.headers.get('Content-Type'), 'image/svg+xml');
  assert.equal(svg.headers.get('X-Content-Type-Options'), 'nosniff');
  assert.match(svg.headers.get('Content-Security-Policy') ?? '', /sandbox/);
  await svg.text();
  await sessions.release(payload.sessionId);
  assert.equal((await sessions.handleAsset(base + 'diagram.svg')).status, 404);
});

test('Markdown 资产与相对跳转拒绝越界目录符号链接', async t => {
  const parent = await mkdtemp(path.join(tmpdir(), 'lumi-boundary-'));
  const inside = await mkdtemp(path.join(parent, 'inside-'));
  const outside = await mkdtemp(path.join(parent, 'outside-'));
  t.after(() => rm(parent, { recursive: true, force: true }));
  const file = path.join(inside, 'book.md');
  await writeFile(file, '# Book');
  await writeFile(path.join(outside, 'private.jpg'), 'not authorized');
  await writeFile(path.join(outside, 'private.md'), 'not authorized');
  await symlink(outside, path.join(inside, 'escape'), 'junction');
  const sessions = createBookSessions();
  t.after(() => sessions.clear());
  const payload = await sessions.open(file);
  sessions.activate(payload.sessionId);
  assert.equal(
    (await sessions.handleAsset(`lumiread-asset://md/${payload.sessionId}/escape/private.jpg`))
      .status,
    404,
  );
  assert.equal(await sessions.openRelativeMarkdown(payload.sessionId, 'escape/private.md'), null);
  await writeFile(path.join(inside, 'next.md'), '# Next');
  const next = await sessions.openRelativeMarkdown(payload.sessionId, 'next.md');
  assert.ok(next && !next.isBinary);
  assert.equal(next.content, '# Next');
  sessions.activate(next.sessionId);
  assert.equal(await sessions.openRelativeMarkdown(payload.sessionId, 'next.md'), null);
});

test('本地 EPUB 从能力 URL 读取章节，大文件与书架重开只返回磁盘索引', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lumi-disk-source-'));
  const sessions = createBookSessions();
  t.after(async () => {
    await sessions.clear();
    await rm(root, { recursive: true, force: true });
  });
  const file = path.join(root, 'book.epub');
  const zip = new JSZip().file('OPS/chapter.xhtml', '<p>on disk</p>');
  const initialBytes = await zip.generateAsync({ type: 'nodebuffer' });
  await writeFile(file, initialBytes);
  const opened = await sessions.open(file, { cacheSmallEpub: true });
  assert.ok(opened.isBinary && opened.diskEpub);
  assert.ok(opened.offlineArchive);
  assert.deepEqual(Buffer.from(opened.offlineArchive), initialBytes);
  sessions.activate(opened.sessionId);
  const response = await sessions.handleAsset(
    `lumiread-asset://epub/${opened.sessionId}/OPS/chapter.xhtml`,
    'null',
  );
  assert.equal(await response.text(), '<p>on disk</p>');
  assert.equal(response.headers.get('Access-Control-Allow-Origin'), 'null');

  const reopened = await sessions.open(file);
  assert.ok(reopened.isBinary && reopened.diskEpub);
  assert.equal(reopened.contentFingerprint, opened.contentFingerprint);
  assert.equal(reopened.offlineArchive, undefined);
  assert.equal(reopened.data, undefined);
  sessions.activate(reopened.sessionId);
  assert.equal(
    (await sessions.handleAsset(`lumiread-asset://epub/${opened.sessionId}/OPS/chapter.xhtml`))
      .status,
    404,
  );
  await sessions.clear();

  zip.file('unused.bin', Buffer.alloc(LOCAL_BOOK_CACHE_LIMIT_BYTES + 1));
  await writeFile(file, await zip.generateAsync({ type: 'nodebuffer', compression: 'STORE' }));
  const large = await sessions.open(file, { cacheSmallEpub: true });
  assert.ok(large.isBinary && large.diskEpub);
  assert.equal(large.offlineArchive, undefined);
  assert.equal(large.data, undefined);
  assert.equal(large.diskEpub.entries.length, 2);
});

test('本地来源监听合并原子保存事件，并在切书时释放', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lumi-watch-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const first = path.join(root, 'book.md');
  const replacement = path.join(root, 'replacement');
  const second = path.join(root, 'other.txt');
  await writeFile(first, 'old');
  await writeFile(second, 'other');
  const changed: string[] = [];
  const sessions = createBookSessions({ onChanged: id => changed.push(id) });
  t.after(() => sessions.clear());
  const { sessionId } = await sessions.open(first);
  sessions.activate(sessionId);
  sessions.watch(sessionId);
  await writeFile(replacement, 'new');
  await rename(replacement, first);
  await writeFile(first, 'newer');
  await delay(100);
  assert.deepEqual(changed, []);
  for (let i = 0; i < 15 && changed.length === 0; i++) await delay(100);
  assert.deepEqual(changed, [sessionId]);
  await writeFile(first, 'saved again');
  for (let i = 0; i < 15 && changed.length === 1; i++) await delay(100);
  assert.deepEqual(changed, [sessionId, sessionId]);
  sessions.activate((await sessions.open(second)).sessionId);
  await writeFile(first, 'no longer watched');
  await delay(450);
  assert.deepEqual(changed, [sessionId, sessionId]);
});
