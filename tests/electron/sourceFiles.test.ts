import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import {
  createSourceFileToken,
  verifySourceFileToken,
  loadSourceFileKey,
} from '../../electron/sourceFiles';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { tmpdir } from 'node:os';
import { isAllowedSourcePath } from '../../electron/policy';

test('本地文件凭证绑定绝对路径，伪造凭证和路径穿越无法重新读取文件', () => {
  const key = Buffer.alloc(32, 9);
  const filePath = 'C:\\Books\\中文.epub';
  const token = createSourceFileToken(filePath, key);
  assert.equal(verifySourceFileToken(filePath, token, key), true);
  assert.equal(verifySourceFileToken('C:\\Books\\other.epub', token, key), false);
  assert.equal(verifySourceFileToken(filePath, token, Buffer.alloc(32, 1)), false);
  assert.equal(verifySourceFileToken(filePath, 'forged', key), false);
  for (const invalid of [
    'file:///C:/secret.txt',
    '../secret.txt',
    'C:\\Books\\..\\secret.txt',
    'C:/Books/%2e%2e/secret.md',
    'C:/Books/secret.exe',
    '\\\\server\\book.epub',
  ]) {
    assert.equal(isAllowedSourcePath(invalid, 'win32'), false, invalid);
  }
  assert.equal(isAllowedSourcePath(filePath, 'win32'), true);
});

test('本地来源路径按目标平台校验盘符、长路径、网络共享和冒号', () => {
  const cases: [NodeJS.Platform, string, boolean][] = [
    ['win32', 'C:\\Books\\中文.epub', true],
    ['win32', 'C:/Books/read.md', true],
    ['win32', '\\\\?\\C:\\Books\\长路径.md', true],
    ['win32', '\\relative.md', false],
    ['win32', 'C:relative.md', false],
    ['win32', '\\\\unc\\share\\read.md', false],
    ['win32', '\\\\?\\UNC\\share\\read.md', false],
    ['win32', '\\\\.\\C:\\Books\\read.md', false],
    ['win32', 'C:/Books/read.md:stream.txt', false],
    ['win32', 'C:/Books/.. /read.md', false],
    ['win32', 'C:/Books/NUL.md', false],
    ['win32', 'C:\\Books\\.md', false],
    ['win32', '/tmp/2026:11.md', false],
    ['linux', '/tmp/2026:11.md', true],
    ['darwin', '/tmp/2026:11.md', true],
    ['linux', '/a:b.md', true],
    ['linux', '/tmp/a\\.md', true],
    ['linux', '/tmp/../book.md', false],
    ['linux', '/tmp/%252e%252e/book.md', false],
    ['linux', '//unc/share/read.md', false],
    ['linux', 'C:/Books/read.md', false],
    ['linux', 'file:///tmp/read.md', false],
  ];
  for (const [platform, filePath, allowed] of cases) {
    assert.equal(isAllowedSourcePath(filePath, platform), allowed, `${platform}: ${filePath}`);
  }
});

function keyFixture(t: TestContext): { folder: string; keyPath: string } {
  const folder = mkdtempSync(path.join(tmpdir(), 'lumiread-source-key-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return { folder, keyPath: path.join(folder, 'source-file-key') };
}

const encryptedStorage = {
  isEncryptionAvailable: () => true,
  encryptString: (value: string) => Buffer.from(`encrypted:${[...value].reverse().join('')}`),
  decryptString(data: Buffer) {
    const value = data.toString();
    if (!value.startsWith('encrypted:')) throw new Error('无效密文');
    return [...value.slice('encrypted:'.length)].reverse().join('');
  },
};
const unencryptedStorage = { ...encryptedStorage, isEncryptionAvailable: () => false };

test('本地文件凭证密钥在应用重启后复用，旧书架凭证仍可验证', t => {
  const { folder } = keyFixture(t);
  const { key: first } = loadSourceFileKey(folder, unencryptedStorage);
  const token = createSourceFileToken('C:/Books/novel.epub', first);
  const { key: reopened, wasReset } = loadSourceFileKey(folder, unencryptedStorage);
  assert.deepEqual(reopened, first);
  assert.equal(wasReset, false);
  assert.equal(verifySourceFileToken('C:/Books/novel.epub', token, reopened), true);
});

test('safeStorage 原子迁移明文密钥并保留已有本地来源凭证', t => {
  const { folder, keyPath } = keyFixture(t);
  const legacyKey = Buffer.from(
    '3ba4bbadec9a0ffada510c13bd9fbad35ba5abd393a480e749adcaba1fd5c861',
    'hex',
  );
  writeFileSync(keyPath, legacyKey);
  const first = loadSourceFileKey(folder, encryptedStorage);
  assert.deepEqual(first, { key: legacyKey, wasReset: false });
  const encryptedAtRest = readFileSync(keyPath);
  assert.equal(encryptedAtRest.includes(legacyKey), false);
  assert.equal(encryptedAtRest.includes(legacyKey.toString('hex')), false);
  assert.deepEqual(readdirSync(folder), ['source-file-key']);
  assert.throws(() => loadSourceFileKey(folder, unencryptedStorage), /加密/);
  assert.deepEqual(readFileSync(keyPath), encryptedAtRest, '密钥环不可用时不得覆盖密文');
  assert.deepEqual(loadSourceFileKey(folder, encryptedStorage), first);
});

test('空、截断和损坏的 source-file-key 自动备份并轮转，不阻断打开', t => {
  for (const kind of ['empty', 'truncated', 'invalid-ciphertext']) {
    const { folder, keyPath } = keyFixture(t);
    const { key: oldKey } = loadSourceFileKey(folder, encryptedStorage);
    const filePath = 'C:/Books/novel.epub';
    const token = createSourceFileToken(filePath, oldKey);
    const cipher = readFileSync(keyPath);
    const broken =
      kind === 'empty'
        ? Buffer.alloc(0)
        : kind === 'truncated'
          ? cipher.subarray(0, 32)
          : Buffer.concat([cipher.subarray(0, -1), Buffer.from('z')]);
    writeFileSync(keyPath, broken);
    const recovered = loadSourceFileKey(folder, encryptedStorage);
    assert.equal(recovered.wasReset, true, kind);
    assert.equal(verifySourceFileToken(filePath, token, recovered.key), false);
    const backup = readdirSync(folder).find(name => name.startsWith('source-file-key.corrupt-'));
    assert.ok(backup);
    assert.deepEqual(readFileSync(path.join(folder, backup)), broken);
    assert.deepEqual(loadSourceFileKey(folder, encryptedStorage), {
      key: recovered.key,
      wasReset: false,
    });
  }
});
