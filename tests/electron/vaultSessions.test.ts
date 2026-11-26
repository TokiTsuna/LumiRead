import assert from 'node:assert/strict';
import { watch } from 'node:fs';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createBookSessions } from '../../electron/bookSessions';
import {
  createSourceFileToken,
  createVaultToken,
  verifySourceFileToken,
  verifyVaultToken,
} from '../../electron/sourceFiles';
import { createVaultSessions } from '../../electron/vaultSessions';

test('Vault 目录凭证和单文件来源凭证域隔离', () => {
  const key = Buffer.alloc(32, 42);
  const root = path.resolve('vault');
  const token = createVaultToken(root, key);
  assert.equal(verifyVaultToken(root, token, key), true);
  assert.equal(verifyVaultToken(path.dirname(root), token, key), false);
  assert.equal(verifySourceFileToken(root, token, key), false);
  assert.equal(verifyVaultToken(root, createSourceFileToken(root, key), key), false);
});

test('Vault 树忽略隐藏目录和符号链接，文件会话绑定根目录并在关闭时撤销', async t => {
  const parent = await mkdtemp(path.join(tmpdir(), 'lumi-vault-'));
  const books = createBookSessions();
  const vaults = createVaultSessions({ books });
  t.after(async () => {
    vaults.clear();
    await books.clear();
    await rm(parent, { recursive: true, force: true });
  });
  const root = path.join(parent, 'vault');
  for (const subdir of ['notes', 'attachments', '.obsidian', 'node_modules']) {
    await mkdir(path.join(root, subdir), { recursive: true });
    await writeFile(path.join(root, subdir, 'Note.md'), '# Note');
  }
  await writeFile(path.join(parent, 'Outside.md'), '# Outside');
  await symlink(parent, path.join(root, 'escape'), 'junction');
  await writeFile(path.join(root, 'attachments', 'pic.png'), 'image');
  const vault = await vaults.open(root);
  assert.deepEqual(
    (await vaults.listTree(vault.id, []))?.entries.map(item => item.path),
    ['attachments', 'attachments/Note.md', 'notes', 'notes/Note.md'],
  );
  assert.equal(await vaults.openFile(vault.id, 'escape/Outside.md'), null);
  assert.equal(await vaults.openFile(vault.id, '../Outside.md'), null);
  const book = await vaults.openFile(vault.id, 'notes/Note.md');
  assert.ok(book?.sessionId);
  assert.equal(book.vaultRelativePath, 'notes/Note.md');
  books.activate(book.sessionId);
  const url = `lumiread-asset://md/${book.sessionId}/attachments/pic.png`;
  assert.equal(await (await books.handleAsset(url)).text(), 'image');
  const next = await books.openRelativeMarkdown(book.sessionId, 'attachments/Note.md');
  assert.equal(next?.vaultRelativePath, 'attachments/Note.md');
  vaults.close(vault.id);
  assert.equal((await books.handleAsset(url)).status, 404);
  assert.equal(await vaults.listTree(vault.id, []), null);
});

test('ENOSPC 时 Vault 只监听展开的目录，仍可刷新全部文件并释放 watcher', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lumi-vault-watch-'));
  await mkdir(path.join(root, 'Closed'));
  await mkdir(path.join(root, 'Expanded'));
  const watched = new Set<string>();
  const books = createBookSessions();
  const vaults = createVaultSessions({
    books,
    watch(directory, onRename) {
      const name = path.basename(directory);
      if (name === 'Closed')
        throw Object.assign(new Error('Watcher limit reached'), { code: 'ENOSPC' });
      const watcher = watch(directory, { persistent: false }, event => {
        if (event === 'rename') onRename();
      });
      watched.add(name);
      const close = watcher.close.bind(watcher);
      watcher.close = () => {
        watched.delete(name);
        close();
      };
      return watcher;
    },
  });
  t.after(async () => {
    vaults.clear();
    await rm(root, { recursive: true, force: true });
  });
  const vault = await vaults.open(root);
  assert.equal((await vaults.listTree(vault.id, ['Expanded']))?.expandedWatchOnly, true);
  assert.deepEqual(watched, new Set([path.basename(root), 'Expanded']));
  await writeFile(path.join(root, 'Closed', 'Added.md'), '# Added');
  const refreshed = await vaults.listTree(vault.id, []);
  assert.equal(
    refreshed?.entries.some(entry => entry.path === 'Closed/Added.md'),
    true,
  );
  assert.deepEqual(watched, new Set([path.basename(root)]));
  vaults.clear();
  assert.equal(watched.size, 0);
});
