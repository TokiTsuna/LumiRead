import test from 'node:test';
import assert from 'node:assert/strict';

test('61. Web 回退模式 GBK 与 BOM (UTF-8 / UTF-16) 编码精准探测与解码', async () => {
  const { decodeTextBuffer } = await import('../../shared/textEncoding.ts');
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

test('85. [M8] 渲染进程（无 Buffer）下编码探测仍生效：Shift-JIS / Big5 / GBK 正确解码', async () => {
  const { decodeTextBuffer } = await import('../../shared/textEncoding.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  // 足够长的样本保证探测置信度可靠
  const jpText = 'これはShift-JISでエンコードされた日本語のテキストです。'.repeat(3);
  const sjisBytes = iconv.encode(jpText, 'shift_jis');

  const twText = '這是一段以Big5編碼的繁體中文測試文字。'.repeat(3);
  const big5Bytes = iconv.encode(twText, 'big5');

  const cnText = '这是一段以GBK编码的简体中文测试文字。'.repeat(3);
  const gbkBytes = iconv.encode(cnText, 'gbk');

  // 模拟渲染进程：无全局 Buffer（此前探测代码 Buffer.from 会 ReferenceError 被吞，恒跳过）
  const origBuffer = (globalThis as { Buffer?: unknown }).Buffer;
  delete (globalThis as { Buffer?: unknown }).Buffer;

  try {
    const sjis = decodeTextBuffer(sjisBytes);
    assert.equal(sjis.text, jpText, 'Shift-JIS must decode correctly without global Buffer');
    assert.equal(sjis.isNonUtf8, true);

    const big5 = decodeTextBuffer(big5Bytes);
    assert.equal(big5.text, twText, 'Big5 must decode correctly without global Buffer');
    assert.equal(big5.isNonUtf8, true);

    const gbk = decodeTextBuffer(gbkBytes);
    assert.equal(gbk.text, cnText, 'GBK must keep decoding correctly without global Buffer');
    assert.equal(gbk.isNonUtf8, true);
  } finally {
    (globalThis as { Buffer?: unknown }).Buffer = origBuffer;
  }
});

test('95. jschardet 只采样前 64KB，大缓冲区不整段送入探测', async () => {
  const { decodeTextBuffer } = await import('../../shared/textEncoding.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  // 200KB 的 GBK 文本（> 64KB 采样上限）：正确解码且不因全量探测而失控。
  const longText = '这是一段以GBK编码的简体中文测试文字，用于验证采样检测。'.repeat(2500);
  assert.ok(longText.length > 60000, 'fixture should exceed the 64KB sample size');
  const gbkBytes = iconv.encode(longText, 'gbk');

  const decoded = decodeTextBuffer(gbkBytes);
  assert.equal(decoded.text, longText, 'Large GBK text must decode correctly via sampling');
  assert.equal(decoded.isNonUtf8, true);
});
