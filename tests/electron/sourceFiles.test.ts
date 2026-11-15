import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createSourceFileToken,
  verifySourceFileToken,
  loadSourceFileKey,
} from '../../electron/sourceFiles';
import { mkdtempSync, rmSync } from 'node:fs';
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
    assert.equal(isAllowedSourcePath(invalid), false, invalid);
  }
  assert.equal(isAllowedSourcePath(filePath), true);
});

test('本地文件凭证密钥在应用重启后复用，旧书架凭证仍可验证', () => {
  const folder = mkdtempSync(path.join(tmpdir(), 'lumiread-source-key-'));
  try {
    const first = loadSourceFileKey(folder);
    const token = createSourceFileToken('C:/Books/novel.epub', first);
    const reopened = loadSourceFileKey(folder);
    assert.deepEqual(reopened, first);
    assert.equal(verifySourceFileToken('C:/Books/novel.epub', token, reopened), true);
  } finally {
    assert.equal(path.dirname(folder), path.resolve(tmpdir()));
    assert.ok(path.basename(folder).startsWith('lumiread-source-key-'));
    rmSync(folder, { recursive: true, force: true });
  }
});
