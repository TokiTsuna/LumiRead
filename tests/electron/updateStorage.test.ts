import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import type { BuildInfo } from '../../shared/updateContract';
import { createUpdateStorage, type PendingUpdate } from '../../electron/updateStorage';

const keychain = {
  isEncryptionAvailable: () => true,
  getSelectedStorageBackend: () => 'kwallet6',
  encryptString: (value: string) => Buffer.from(value).reverse(),
  decryptString: (value: Buffer) => Buffer.from(value).reverse().toString(),
};

function build(fill: string): BuildInfo {
  return {
    appVersion: '1.0.0',
    codename: 'Saga',
    commitSha: fill.repeat(40),
    shortSha: fill.repeat(8),
    branch: 'main',
    buildTime: '2026-12-02T00:00:00Z',
    repo: 'TokiTsuna/LumiRead',
    electronVersion: '43',
    platform: 'win32',
    arch: 'x64',
    distributionKind: 'nsis',
    installMode: 'restart-now',
    canCheckAndDownload: true,
    dbSchemaVersion: 3,
    backupSchemaVersion: 1,
  };
}

test('atomically persists concurrent configuration patches and recovers from corrupt config', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lumiread-updates-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createUpdateStorage(root, keychain, 'win32');
  assert.equal((await store.getConfig()).autoCheckOnLaunch, false);
  await Promise.all([
    store.setConfig({ branch: 'dev' }),
    store.setConfig({ checkIntervalHours: 168 }),
  ]);
  assert.equal((await store.getConfig()).branch, 'dev');
  assert.equal((await store.getConfig()).checkIntervalHours, 168);
  const file = path.join(root, 'updater-config.json');
  assert.deepEqual(await readdir(root), ['updater-config.json']);
  if (process.platform !== 'win32') assert.equal((await stat(file)).mode & 0o777, 0o600);
  await writeFile(file, '{');
  assert.equal((await store.getConfig()).branch, null);
});

test('stores PAT ciphertext, rejects Linux basic_text and clears unreadable macOS ciphertext', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lumiread-auth-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'update-auth');
  const token = 'github_pat_example';
  const linux = createUpdateStorage(
    root,
    { ...keychain, getSelectedStorageBackend: () => 'basic_text' },
    'linux',
  );
  await assert.rejects(linux.setToken(token), { code: 'storage' });
  assert.equal(await linux.getToken(), null);
  const store = createUpdateStorage(root, keychain, 'darwin');
  assert.equal((await store.setToken(token)).hasGitHubToken, true);
  assert.equal(await store.getToken(), token);
  const data = await readFile(file, 'utf8');
  assert.ok(data.startsWith('LumiRead update-auth v1\n'));
  assert.ok(!data.includes(token));
  const invalid = createUpdateStorage(
    root,
    {
      ...keychain,
      decryptString() {
        throw new Error('signature changed');
      },
    },
    'darwin',
  );
  assert.equal((await invalid.getConfig()).hasGitHubToken, false);
  await assert.rejects(stat(file), { code: 'ENOENT' });
});

test('rotates backups and reads only the backup named by the pending update', async t => {
  const root = await mkdtemp(path.join(tmpdir(), 'lumiread-backups-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const store = createUpdateStorage(root, keychain, 'win32');
  for (const digit of 'abcdef') await store.saveBackup('main', digit.repeat(8), '{"test":1}');
  assert.equal((await readdir(store.backupDir)).length, 5);
  const previousBuild = build('e');
  const target = build('f');
  const pending: PendingUpdate = {
    fromBranch: 'main',
    fromShortSha: previousBuild.shortSha,
    previousBuild,
    toBranch: 'main',
    toShortSha: target.shortSha,
    toCommitSha: target.commitSha,
    backupPath: path.join(store.backupDir, 'main-ffffffff.json'),
    schemaDowngradePlanned: true,
    launchAttempts: 0,
    health: 'pending',
    noticeConsumed: false,
  };
  assert.equal(await store.readPendingBackup(), null);
  await store.writePending(pending);
  assert.equal(await store.readPendingBackup(), '{"test":1}');
  await store.saveBackup('main', target.shortSha, '{"test":2}', previousBuild);
  assert.equal(await store.readPendingBackup(), '{"test":2}');
  for (let i = 1; i <= 3; i++) assert.equal((await store.beginLaunch(target))?.launchAttempts, i);
  assert.equal((await store.beginLaunch(target))?.health, 'crash-loop-detected');
  assert.equal((await store.consumeNotice(target, false))?.status, 'crash-loop-detected');
  assert.equal(await store.consumeNotice(target, false), null);
  await store.writePending({ ...pending, health: 'rollback-requested' });
  assert.equal((await store.beginLaunch(previousBuild))?.health, 'rolled-back');
  assert.equal(
    (await store.consumeNotice(previousBuild, false))?.pendingBackup?.fileName,
    'main-ffffffff.json',
  );
  await store.writePending(pending);
  await store.beginLaunch(target);
  assert.equal((await store.markHealthy(target))?.health, 'succeeded');
  assert.equal((await store.beginLaunch(target))?.launchAttempts, 1);
  await mkdir(path.join(root, 'outside'));
  const outside = path.join(root, 'outside', 'main-ffffffff.json');
  await writeFile(outside, 'secret');
  await store.writePending({ ...pending, backupPath: outside });
  assert.equal(await store.readPendingBackup(), null);
});
