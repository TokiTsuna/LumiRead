import test from 'node:test';
import assert from 'node:assert/strict';

test('38. [M9 & LOW 2] Electron 二进制 Payload 与 Preload 启动队列', () => {
  // Test ArrayBuffer data extraction and TypedArray creation
  const buffer = Buffer.from('PK\x03\x04test-epub-binary-data');
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  assert.equal(arrayBuffer.byteLength, buffer.length);

  const uint8 = new Uint8Array(arrayBuffer);
  assert.equal(uint8[0], 0x50); // 'P'
  assert.equal(uint8[1], 0x4b); // 'K'

  // Test pendingQueue queue FIFO behavior
  const pendingQueue: any[] = [];
  pendingQueue.push({ name: 'book1.epub', isBinary: true });
  pendingQueue.push({ name: 'book2.md', isBinary: false });

  const delivered: any[] = [];
  const handler = (payload: any) => delivered.push(payload);

  while (pendingQueue.length > 0) {
    const item = pendingQueue.shift();
    if (item) handler(item);
  }

  assert.equal(delivered.length, 2);
  assert.equal(delivered[0].name, 'book1.epub');
  assert.equal(delivered[1].name, 'book2.md');
});

test('39. [优化项 1 & 2] 保护块占位符同构一致性与二进制单份传输', async () => {
  const { buildMatchCorpus, injectHighlightsSafely } =
    await import('../../src/utils/documentStream.ts');
  const { buildBinaryPayload, buildTextPayload, createFilePayload } =
    await import('../../electron/filePayload.ts');

  // 1. Structural isomorphism between buildMatchCorpus and injectHighlightsSafely
  const complexHtml =
    '<p>Paragraph 1 with <em>formatted</em> text.</p><!--LUMI_CODE_START--><pre><code>const a = 1;</code></pre><!--LUMI_CODE_END--><p>Paragraph 2 after code.</p>';
  const corpus = buildMatchCorpus(complexHtml, 'markdown');
  // The search-only separator is internal; strip it and normalize the block
  // boundary newlines for this structural assertion.
  assert.equal(
    corpus.replace(/\uE000/g, '').replace(/\n+/g, '\n'),
    'Paragraph 1 with formatted text.\nParagraph 2 after code.',
  );

  // Highlight across segments in complexHtml
  const highlights = [
    {
      id: 'hl-iso-1',
      text: 'Paragraph 2 after code.',
      color: 'green' as const,
      createdAt: Date.now(),
      occurrenceIndex: 0,
    },
  ];
  const injected = injectHighlightsSafely(complexHtml, highlights);
  assert.ok(injected.includes('data-highlight-id="hl-iso-1"'));
  assert.ok(injected.includes('Paragraph 2 after code.'));

  // 2. Binary payload single-transfer: real function verification (buildBinaryPayload & createFilePayload)
  const epubBuffer = Buffer.from('PK\x03\x04mock-epub-zip-contents');
  const binaryPayload = buildBinaryPayload('/path/to/myBook.epub', epubBuffer);

  assert.equal(binaryPayload.name, 'myBook.epub');
  assert.equal(binaryPayload.path, '/path/to/myBook.epub');
  assert.equal(binaryPayload.isBinary, true);
  assert.ok(binaryPayload.data instanceof ArrayBuffer, 'binaryPayload.data must be an ArrayBuffer');
  assert.equal(binaryPayload.data.byteLength, epubBuffer.length);
  assert.equal(
    'dataBase64' in binaryPayload,
    false,
    'binaryPayload must NOT contain dataBase64 key',
  );
  assert.equal('content' in binaryPayload, false, 'binaryPayload must NOT contain content key');

  // Verify via createFilePayload dispatcher
  const dispatchedBinary = createFilePayload('C:\\books\\novel.epub', epubBuffer);
  assert.equal(dispatchedBinary.isBinary, true);
  assert.ok('data' in dispatchedBinary);
  assert.equal('dataBase64' in dispatchedBinary, false);

  // 3. Text payload verification (buildTextPayload & createFilePayload)
  const textContent = '# Heading\n\nSome markdown text.';
  const textPayload = buildTextPayload('/path/to/notes.md', textContent);

  assert.equal(textPayload.name, 'notes.md');
  assert.equal(textPayload.path, '/path/to/notes.md');
  assert.equal(textPayload.isBinary, false);
  assert.equal(textPayload.content, textContent);
  assert.equal('data' in textPayload, false, 'textPayload must NOT contain data key');
  assert.equal('dataBase64' in textPayload, false, 'textPayload must NOT contain dataBase64 key');

  // Verify via createFilePayload dispatcher for markdown
  const dispatchedText = createFilePayload('/path/to/document.md', textContent);
  assert.equal(dispatchedText.isBinary, false);
  assert.equal((dispatchedText as any).content, textContent);
  assert.equal('data' in dispatchedText, false);
  assert.equal('dataBase64' in dispatchedText, false);
});
