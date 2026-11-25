import test from 'node:test';
import assert from 'node:assert/strict';

test('Web 解码只在 UTF-8 校验失败后加载字符集探测器，并保留中文', async () => {
  const { decodeTextBufferAsync } = await import('../../src/utils/textEncoding.ts');
  const text = '你好，世界！这是一段 GBK 编码的中文。';
  let loads = 0;
  const loadDetector = async () => {
    loads++;
    return (await import('jschardet')).default.detect;
  };

  const utf8 = await decodeTextBufferAsync(new TextEncoder().encode(text), loadDetector);
  assert.equal(utf8.text, text);
  assert.equal(loads, 0);

  const { default: iconv } = await import('iconv-lite');
  const gbk = iconv.encode(text, 'gbk');
  assert.equal((await decodeTextBufferAsync(gbk, loadDetector)).text, text);
  assert.equal(loads, 1);
  assert.equal((await decodeTextBufferAsync(gbk)).text, text);
});

test('61. Web 回退模式 GBK 与 BOM (UTF-8 / UTF-16) 编码精准探测与解码', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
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
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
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
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  // 200KB 的 GBK 文本（> 64KB 采样上限）：正确解码且不因全量探测而失控。
  const longText = '这是一段以GBK编码的简体中文测试文字，用于验证采样检测。'.repeat(2500);
  assert.ok(longText.length > 60000, 'fixture should exceed the 64KB sample size');
  const gbkBytes = iconv.encode(longText, 'gbk');

  const decoded = decodeTextBuffer(gbkBytes);
  assert.equal(decoded.text, longText, 'Large GBK text must decode correctly via sampling');
  assert.equal(decoded.isNonUtf8, true);
});

/** jschardet 的 CJS 导出对象（vite-node 下 default 即 module.exports）。 */
interface DetectOwner {
  detect: (input: string | Buffer) => unknown;
}

async function getJschardetDetectOwner(): Promise<DetectOwner> {
  const mod = (await import('jschardet')) as unknown as { default?: DetectOwner } & DetectOwner;
  return mod.default ?? mod;
}

function firstDetectArgument(spy: { mock: { calls: readonly unknown[] } }): unknown {
  const [call] = spy.mock.calls;
  if (Array.isArray(call)) return call[0];
  return (call as { arguments?: unknown[] }).arguments?.[0];
}

const FRENCH_SAMPLE = 'Voilà, une phrase en français avec des accents: été, où, ça.';
const GERMAN_SAMPLE = 'Größe und Übermäßigkeit: schöne Grüße aus München, Straße.';

for (const [label, detectImpl] of [
  ['低置信检测', () => ({ encoding: 'GB2312', confidence: 0.01 })],
  [
    '检测抛错',
    () => {
      throw new Error('jschardet detect failed');
    },
  ],
  ['检测返回空', () => null],
] as const) {
  test(`96. [B-51] ${label}时 GBK「hello 中文」仍解码为原文`, async t => {
    const { decodeLocalTextBuffer: decodeTextBuffer } =
      await import('../../electron/filePayload.ts');
    const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));
    const owner = await getJschardetDetectOwner();
    const spy = t.mock.method(owner, 'detect', detectImpl);

    try {
      for (const text of ['hello 中文', '中文']) {
        const decoded = decodeTextBuffer(iconv.encode(text, 'gbk'));
        assert.equal(decoded.text, text, `${label}: short GBK「${text}」must stay intact`);
        assert.equal(decoded.isNonUtf8, true);
        assert.equal(decoded.hasBom, false);
        assert.ok(
          decoded.encoding === 'gbk' || decoded.encoding === 'gb18030',
          `${label}: expected a GB-family encoding, got ${decoded.encoding}`,
        );
      }
      assert.ok(spy.mock.callCount() >= 2, 'jschardet.detect must be intercepted');
    } finally {
      t.mock.restoreAll();
    }
  });
}

test('99. [B-03] 两字 GBK 在真实检测（错误单字节）下解码为原文', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  const decoded = decodeTextBuffer(iconv.encode('中文', 'gbk'));
  assert.equal(decoded.text, '中文', 'two-character GBK must not be swallowed by big5/koi8-r');
  assert.equal(decoded.isNonUtf8, true);
  assert.ok(decoded.encoding === 'gbk' || decoded.encoding === 'gb18030');
});

test('107. [B-03] 短 GBK「hello 中文」在真实检测下仍解码为原文', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  const decoded = decodeTextBuffer(iconv.encode('hello 中文', 'gbk'));
  assert.equal(decoded.text, 'hello 中文');
  assert.equal(decoded.isNonUtf8, true);
});

test('100. [B-03] 57KB ASCII + 中文两字（GBK）解码为原文', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  const text = 'a'.repeat(57 * 1024) + '中文';
  const decoded = decodeTextBuffer(iconv.encode(text, 'gbk'));
  assert.equal(decoded.text, text, 'long ASCII prefix must not hide the GBK tail');
  assert.equal(decoded.isNonUtf8, true);
});

test('101. [B-03] 前 64KB 纯 ASCII + GBK 正文仍解码为原文', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  const text = 'a'.repeat(70 * 1024) + '这是GBK正文';
  const bytes = iconv.encode(text, 'gbk');
  assert.ok(bytes.length > 65536, 'fixture must exceed the 64KB detection sample');

  const decoded = decodeTextBuffer(bytes);
  assert.equal(decoded.text, text, 'GBK body after an ASCII-only 64KB sample must decode');
  assert.equal(decoded.isNonUtf8, true);
});

test('102. [B-03] 真实 windows-1252 法文不误判为中文编码', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  const decoded = decodeTextBuffer(iconv.encode(FRENCH_SAMPLE, 'windows-1252'));
  assert.equal(decoded.text, FRENCH_SAMPLE, 'French windows-1252 must not become CJK mojibake');
  assert.equal(decoded.isNonUtf8, true);
  assert.ok(
    !/(gb|big5|shift|euc)/i.test(decoded.encoding),
    `unexpected CJK encoding ${decoded.encoding}`,
  );
});

test('103. [B-03] 真实 windows-1252 德文不误判为中文编码', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  const decoded = decodeTextBuffer(iconv.encode(GERMAN_SAMPLE, 'windows-1252'));
  assert.equal(decoded.text, GERMAN_SAMPLE, 'German windows-1252 must not become CJK mojibake');
  assert.equal(decoded.isNonUtf8, true);
  assert.ok(
    !/(gb|big5|shift|euc)/i.test(decoded.encoding),
    `unexpected CJK encoding ${decoded.encoding}`,
  );
});

test('104. [B-51] jschardet detect 实参长度不超过 64KB（200KB 输入）', async t => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));
  const owner = await getJschardetDetectOwner();
  const spy = t.mock.method(owner, 'detect', () => ({ encoding: 'GB2312', confidence: 0.99 }));

  try {
    const longText = '这是一段以GBK编码的简体中文测试文字，用于验证采样检测。'.repeat(2500);
    const decoded = decodeTextBuffer(iconv.encode(longText, 'gbk'));
    assert.equal(decoded.text, longText);

    const argument = firstDetectArgument(spy);
    assert.equal(typeof argument, 'string', 'detect must receive the binary-string sample');
    const sampleLength = (argument as string).length;
    assert.ok(sampleLength > 0, 'detect must receive a non-empty sample');
    assert.ok(sampleLength <= 65536, `detect sample must stay within 64KB, got ${sampleLength}`);
  } finally {
    t.mock.restoreAll();
  }
});

test('105. [B-51] UTF-16BE BOM 解码并上报编码', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');
  const iconv = (await import('iconv-lite')).default || (await import('iconv-lite'));

  const text = 'UTF-16BE 编码的中文文本';
  const bytes = new Uint8Array([0xfe, 0xff, ...iconv.encode(text, 'utf16be')]);
  const decoded = decodeTextBuffer(bytes);

  assert.equal(decoded.text, text, 'UTF-16BE BOM must be stripped and decoded');
  assert.equal(decoded.encoding, 'utf-16be');
  assert.equal(decoded.hasBom, true);
  assert.equal(decoded.isNonUtf8, true);
});

test('106. [B-51] 非法二进制边界不抛错且返回完整结构', async () => {
  const { decodeLocalTextBuffer: decodeTextBuffer } = await import('../../electron/filePayload.ts');

  const bytes = Uint8Array.from({ length: 4096 }, (_, index) => (index * 131 + 17) % 256);
  const decoded = decodeTextBuffer(bytes);

  assert.equal(typeof decoded.text, 'string', 'decoded text must always be a string');
  assert.equal(typeof decoded.encoding, 'string');
  assert.ok(decoded.encoding.length > 0, 'encoding must be reported');
  assert.equal(typeof decoded.isNonUtf8, 'boolean');
  assert.equal(typeof decoded.hasBom, 'boolean');
  assert.equal(decoded.hasBom, false);
});
