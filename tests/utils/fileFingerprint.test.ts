import test from 'node:test';
import assert from 'node:assert/strict';

test('69. 内容指纹稳定且不同内容不碰撞 (书架去重依据)', async () => {
  const { computeTextFingerprint, computeBufferFingerprint } =
    await import('../../src/utils/fileFingerprint.ts');

  const a1 = await computeTextFingerprint('同一份 Markdown 内容');
  const a2 = await computeTextFingerprint('同一份 Markdown 内容');
  const b = await computeTextFingerprint('不同内容');
  assert.equal(a1, a2, 'same text must produce same fingerprint');
  assert.notEqual(a1, b, 'different text must produce different fingerprint');

  const bytes = new TextEncoder().encode('epub-binary-content');
  const buf1 = await computeBufferFingerprint(bytes);
  const buf2 = await computeBufferFingerprint(bytes.slice());
  const buf3 = await computeBufferFingerprint(new TextEncoder().encode('other-epub'));
  assert.equal(buf1, buf2, 'same binary content must produce same fingerprint');
  assert.notEqual(buf1, buf3, 'different binary content must produce different fingerprint');
});

test('71. 空文本文件指纹按文件名+大小区分，非空仍按内容去重', async () => {
  const { computeTextFingerprintForFile } = await import('../../src/utils/fileFingerprint.ts');

  const emptyA = await computeTextFingerprintForFile('', 'a.md', 0);
  const emptyB = await computeTextFingerprintForFile('', 'b.md', 0);
  assert.notEqual(emptyA, emptyB, 'different empty files must not share a fingerprint');

  const nonEmptyA = await computeTextFingerprintForFile('hello', 'a.md', 5);
  const nonEmptyB = await computeTextFingerprintForFile('hello', 'b.md', 5);
  assert.equal(nonEmptyA, nonEmptyB, 'non-empty identical content should still dedup by content');
});
