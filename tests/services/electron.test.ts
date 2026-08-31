import test from 'node:test';
import assert from 'node:assert/strict';

test('38. [M9 & LOW 2 & L13] Electron 二进制 Payload 与 Preload 启动队列（真实 openFileDispatcher）', async () => {
  // Test ArrayBuffer data extraction and TypedArray creation
  const buffer = Buffer.from('PK\x03\x04test-epub-binary-data');
  const arrayBuffer = buffer.buffer.slice(buffer.byteOffset, buffer.byteOffset + buffer.byteLength);
  assert.equal(arrayBuffer.byteLength, buffer.length);

  const uint8 = new Uint8Array(arrayBuffer);
  assert.equal(uint8[0], 0x50); // 'P'
  assert.equal(uint8[1], 0x4b); // 'K'

  // Preload 启动队列行为改为直接驱动真实 openFileDispatcher 模块（不再手工复刻队列逻辑）
  const { createOpenFileDispatcher } = await import('../../electron/openFileDispatcher.ts');
  const dispatcher = createOpenFileDispatcher();

  // 无订阅者时事件积压不丢弃
  dispatcher.dispatch({ name: 'book1.epub', isBinary: true });
  dispatcher.dispatch({ name: 'book2.md', isBinary: false });

  const delivered: string[] = [];
  dispatcher.subscribe(payload => delivered.push(payload.name));

  assert.equal(delivered.length, 2);
  assert.equal(delivered[0], 'book1.epub');
  assert.equal(delivered[1], 'book2.md');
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

function readRepoFile(relativePath: string): string {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { readFileSync } = require('node:fs');
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { fileURLToPath } = require('node:url');
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf-8');
}

test('[L13] openFileDispatcher 多订阅者分发与退订后不再接收（真实模块）', async () => {
  const { createOpenFileDispatcher } = await import('../../electron/openFileDispatcher.ts');

  const dispatcher = createOpenFileDispatcher();
  const receivedA: string[] = [];
  const receivedB: string[] = [];
  const payload = { name: 'book1.epub', isBinary: true };

  const unsubscribeA = dispatcher.subscribe(p => receivedA.push(p.name));
  dispatcher.subscribe(p => receivedB.push(p.name));

  dispatcher.dispatch(payload);
  assert.deepEqual(receivedA, ['book1.epub'], '订阅者 A 必须收到分发事件');
  assert.deepEqual(receivedB, ['book1.epub'], '订阅者 B 必须收到分发事件');

  unsubscribeA();
  unsubscribeA(); // 幂等退订不报错
  dispatcher.dispatch({ name: 'book2.md', isBinary: false });
  assert.deepEqual(receivedA, ['book1.epub'], '退订后不得再收到事件');
  assert.deepEqual(receivedB, ['book1.epub', 'book2.md'], '仍在线的订阅者照常接收');
});

test('[L13] openFileDispatcher 挂载前积压事件在首个订阅时依序派发（FIFO 不丢不覆盖）', async () => {
  const { createOpenFileDispatcher } = await import('../../electron/openFileDispatcher.ts');

  const dispatcher = createOpenFileDispatcher();
  // 挂载前（无订阅者）事件必须积压而非丢弃
  dispatcher.dispatch({ name: 'first.md', isBinary: false });
  dispatcher.dispatch({ name: 'second.epub', isBinary: true });
  dispatcher.dispatch({ name: 'third.txt', isBinary: false });

  const received: string[] = [];
  dispatcher.subscribe(p => received.push(p.name));

  assert.deepEqual(
    received,
    ['first.md', 'second.epub', 'third.txt'],
    '首个订阅时积压事件必须按到达顺序完整派发',
  );

  // 积压已消费：后来的订阅者不得重复收到旧事件，新事件直接分发
  const lateReceived: string[] = [];
  dispatcher.subscribe(p => lateReceived.push(p.name));
  assert.deepEqual(lateReceived, [], '积压事件不得重复派发给后来的订阅者');

  dispatcher.dispatch({ name: 'fourth.md', isBinary: false });
  assert.deepEqual(received, ['first.md', 'second.epub', 'third.txt', 'fourth.md']);
  assert.deepEqual(lateReceived, ['fourth.md'], '有订阅者时新事件直接分发，不再入积压队列');
});

test('[L10] 主进程设置 fail-closed 权限请求处理器（权限请求默认拒绝）', () => {
  const mainSrc = readRepoFile('../../electron/main.ts');

  const handlerIdx = mainSrc.indexOf('setPermissionRequestHandler');
  assert.ok(handlerIdx > -1, 'main.ts 必须注册 session 权限请求处理器');

  const handlerSlice = mainSrc.slice(handlerIdx, handlerIdx + 200);
  assert.ok(
    handlerSlice.includes('callback(false)'),
    '权限请求处理器必须 fail-closed：一律 callback(false) 拒绝',
  );

  // 处理器必须在 app.whenReady() 之后注册（session 在 ready 前不可用）
  assert.ok(
    mainSrc.indexOf('app.whenReady') < handlerIdx,
    'setPermissionRequestHandler 应在 app.whenReady() 回调内注册',
  );
});

test('[M14] index.html CSP img-src 移除远程图片源（离线阅读器阻断远程回连）', () => {
  const html = readRepoFile('../../index.html');
  const cspMatch = html.match(/content="([^"]*default-src[^"]*)"/);
  assert.ok(cspMatch, 'index.html 必须声明 Content-Security-Policy meta');
  const csp = cspMatch[1];

  const imgSrcMatch = csp.match(/img-src\s+([^;]+);/);
  assert.ok(imgSrcMatch, 'CSP 必须包含 img-src 指令');
  assert.equal(
    imgSrcMatch[1].trim(),
    "'self' data: blob:",
    'img-src 只允许本地资源（self/data/blob，EPUB 资源走 blob:），不得放行远程图片',
  );

  // 其余 CSP 指令保持不动；connect-src 按第五轮审计 S-1 收紧为 'self'
  const expectedDirectives = [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    "connect-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ];
  for (const directive of expectedDirectives) {
    assert.ok(csp.includes(directive), `CSP 指令应保持不变: ${directive}`);
  }
  // 第五轮审计 S-1：离线阅读器的 connect-src 不得放行任意远程连接
  assert.ok(
    !/connect-src[^;]*\b(?:https?:|ws:)\b/i.test(csp),
    'connect-src 不得包含 ws:/http:/https: 等远程连接许可',
  );
});

test('[复审-4] openFileDispatcher 单个订阅者抛异常不丢事件、不拖垮其他订阅者', async () => {
  const { createOpenFileDispatcher } = await import('../../electron/openFileDispatcher.ts');

  // 1. 扇出隔离：中间订阅者抛异常，其后订阅者仍须收到事件，异常不外抛
  const fanOut = createOpenFileDispatcher();
  const receivedBefore: string[] = [];
  const receivedAfter: string[] = [];
  fanOut.subscribe(p => receivedBefore.push(p.name));
  fanOut.subscribe(() => {
    throw new Error('boom-subscriber');
  });
  fanOut.subscribe(p => receivedAfter.push(p.name));

  assert.doesNotThrow(
    () => fanOut.dispatch({ name: 'book.md', isBinary: false }),
    '订阅者抛异常不得穿透 dispatch',
  );
  assert.deepEqual(receivedBefore, ['book.md'], '异常前的订阅者正常接收');
  assert.deepEqual(receivedAfter, ['book.md'], '异常后的订阅者不得被拖垮');

  // 2. 积压排水隔离：订阅者对首个事件抛异常，后续积压事件仍须全部送达
  const drain = createOpenFileDispatcher();
  drain.dispatch({ name: 'a.md', isBinary: false });
  drain.dispatch({ name: 'b.epub', isBinary: true });
  drain.dispatch({ name: 'c.txt', isBinary: false });

  const drained: string[] = [];
  assert.doesNotThrow(() => {
    drain.subscribe(p => {
      drained.push(p.name);
      if (p.name === 'a.md') throw new Error('boom-drain');
    });
  }, '排水循环中 handler 抛异常不得穿透 subscribe');
  assert.deepEqual(
    drained,
    ['a.md', 'b.epub', 'c.txt'],
    '已出队的积压事件不得因 handler 异常而丢失',
  );
});
