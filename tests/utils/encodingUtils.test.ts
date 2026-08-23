import test from 'node:test';
import assert from 'node:assert/strict';


test('61. Web 回退模式 GBK 与 BOM (UTF-8 / UTF-16) 编码精准探测与解码', async () => {
  const { decodeTextBuffer } = await import('../../src/utils/encodingUtils.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  // 1. GBK 编码测试（无 BOM，纯 GBK 字节）
  const sampleText = '你好，世界！这是一段中文 GBK 编码测试文本。';
  const gbkBuffer = iconv.encode(sampleText, 'gbk');
  const decodedGbk = decodeTextBuffer(gbkBuffer);
  assert.equal(decodedGbk.text, sampleText, 'GBK text must be decoded accurately');
  assert.equal(decodedGbk.isNonUtf8, true, 'GBK must be flagged as non-UTF8');

  // 2. UTF-8 带 BOM
  const utf8BomBuffer = new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from(sampleText, 'utf-8')]);
  const decodedUtf8Bom = decodeTextBuffer(utf8BomBuffer);
  assert.equal(decodedUtf8Bom.text, sampleText, 'UTF-8 BOM must be stripped and decoded');
  assert.equal(decodedUtf8Bom.hasBom, true);
  assert.equal(decodedUtf8Bom.encoding, 'utf-8');

  // 3. UTF-16LE 带 BOM
  const utf16LeBuffer = iconv.encode(sampleText, 'utf16le');
  const utf16LeWithBom = new Uint8Array([0xff, 0xfe, ...utf16LeBuffer]);
  const decodedUtf16Le = decodeTextBuffer(utf16LeWithBom);
  assert.equal(decodedUtf16Le.text, sampleText, 'UTF-16LE BOM must be decoded');
  assert.equal(decodedUtf16Le.encoding, 'utf-16le');

  // 4. 标准 UTF-8 无 BOM
  const utf8Buffer = Buffer.from(sampleText, 'utf-8');
  const decodedUtf8 = decodeTextBuffer(utf8Buffer);
  assert.equal(decodedUtf8.text, sampleText);
  assert.equal(decodedUtf8.isNonUtf8, false);
  assert.equal(decodedUtf8.hasBom, false);
});
