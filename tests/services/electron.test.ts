import { installDomGlobals } from '../helpers/jsdom.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import appHtml from '../../index.html?raw';
import {
  applySessionSecurityPolicy,
  checkFileSizeLimit,
  createIpcHandlers,
  handlePermissionRequest,
  isAllowedExtension,
  isAllowedExternalUrl,
  isAllowedNavigationUrl,
  isAllowedPermission,
  isAllowedSourcePath,
  isMainWindowSender,
} from '../../electron/policy.ts';
import type {
  IpcHandlerDependencies,
  IpcRegistrar,
  IpcSenderEvent,
  IpcWindow,
  OpenDialogOptionsLike,
  OpenDialogResultLike,
  SessionSecurityPolicyTarget,
} from '../../electron/policy.ts';
import {
  buildBinaryPayload,
  buildTextPayload,
  createFilePayload,
} from '../../electron/filePayload.ts';
import {
  createOpenFileDispatcher,
  createPendingOpenFileQueue,
  createTrustedDropGuard,
} from '../../electron/openFileDispatcher.ts';
import {
  LOCAL_BOOK_CACHE_LIMIT_BYTES,
  type ElectronFilePayload,
  type SessionFilePayload,
} from '../../shared/ipcContract.ts';
import { extractFilePathFromArgv } from '../../electron/fileArguments.ts';
import { buildMatchCorpus, injectHighlightsSafely } from '../../src/utils/documentStream.ts';

function payloadFor(filePath: string): SessionFilePayload {
  return { ...createFilePayload(filePath, Buffer.from('book')), persistence: 'session' };
}

const localTextPath = path.resolve('books', 'read.md');

test('extractFilePathFromArgv 按 second-instance workingDirectory 解析相对 Markdown/EPUB 路径并忽略目录', () => {
  const workingDirectory = mkdtempSync(path.join(tmpdir(), 'lumiread-argv-'));
  try {
    mkdirSync(path.join(workingDirectory, 'folder.md'));
    writeFileSync(path.join(workingDirectory, 'notes.md'), '# notes');
    writeFileSync(path.join(workingDirectory, 'novel.epub'), 'epub');
    assert.equal(
      extractFilePathFromArgv(['electron', '.', 'folder.md'], workingDirectory),
      null,
      '即使目录名带受支持扩展名也不得当成书籍',
    );
    for (const fileName of ['notes.md', 'novel.epub']) {
      assert.equal(
        extractFilePathFromArgv(
          ['electron', '.', '--inspect', '-v', 'missing.md', 'folder.md', `./${fileName}`],
          workingDirectory,
        ),
        path.join(workingDirectory, fileName),
        '相对路径必须基于第二实例的目录解析，返回稳定的绝对路径',
      );
    }
    const absolutePath = path.join(workingDirectory, 'notes.md');
    assert.equal(extractFilePathFromArgv(['electron', absolutePath]), absolutePath);
    assert.equal(extractFilePathFromArgv(['electron', absolutePath], tmpdir()), absolutePath);
  } finally {
    assert.equal(path.dirname(workingDirectory), path.resolve(tmpdir()));
    assert.ok(path.basename(workingDirectory).startsWith('lumiread-argv-'));
    rmSync(workingDirectory, { recursive: true, force: true });
  }
});

test('Electron 二进制 Payload 只传输共享内存池中的文件切片且隔离后续写入', () => {
  // Dirty bytes before and after the view make an incorrect offset or length observable.
  const pool = Buffer.alloc(128, 0xa5);
  const fileBytes = [0x50, 0x4b, 0x03, 0x04, 0x00, 0xff];
  const view = pool.subarray(23, 29);
  view.set(fileBytes);
  assert.equal(view.byteOffset, 23, '夹具必须具有非零 byteOffset');

  const payload = buildBinaryPayload('/books/pooled.epub', view);
  assert.equal(payload.name, 'pooled.epub');
  assert.equal(payload.isBinary, true);
  assert.equal(payload.data.byteLength, 6, '不得传输文件视图之外的内存池内容');
  assert.deepEqual(Array.from(new Uint8Array(payload.data)), fileBytes, '不得泄露切片前后的脏字节');
  assert.notEqual(payload.data, pool.buffer, '共享内存池必须复制文件切片');
  pool.fill(0xee);
  assert.deepEqual(
    Array.from(new Uint8Array(payload.data)),
    fileBytes,
    '后续内存池写入不得污染 payload',
  );
});

test('Preload 启动队列在首次订阅时按顺序派发积压的打开文件事件', () => {
  const dispatcher = createOpenFileDispatcher();

  // 无订阅者时事件积压不丢弃
  dispatcher.dispatch(payloadFor('/books/book1.epub'));
  dispatcher.dispatch(payloadFor('/books/book2.md'));

  const delivered: string[] = [];
  dispatcher.subscribe(payload => delivered.push(payload.name));

  assert.equal(delivered.length, 2);
  assert.equal(delivered[0], 'book1.epub');
  assert.equal(delivered[1], 'book2.md');
});

test('39. [优化项 1 & 2] 保护块占位符同构一致性与二进制单份传输', () => {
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
      bookId: 'book-iso',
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

test('[L13] openFileDispatcher 多订阅者分发与退订后不再接收（真实模块）', () => {
  const dispatcher = createOpenFileDispatcher();
  const receivedA: string[] = [];
  const receivedB: string[] = [];
  const payload = payloadFor('/books/book1.epub');

  const unsubscribeA = dispatcher.subscribe(p => receivedA.push(p.name));
  dispatcher.subscribe(p => receivedB.push(p.name));

  dispatcher.dispatch(payload);
  assert.deepEqual(receivedA, ['book1.epub'], '订阅者 A 必须收到分发事件');
  assert.deepEqual(receivedB, ['book1.epub'], '订阅者 B 必须收到分发事件');

  unsubscribeA();
  unsubscribeA(); // 幂等退订不报错
  dispatcher.dispatch(payloadFor('/books/book2.md'));
  assert.deepEqual(receivedA, ['book1.epub'], '退订后不得再收到事件');
  assert.deepEqual(receivedB, ['book1.epub', 'book2.md'], '仍在线的订阅者照常接收');
});

test('[L13] openFileDispatcher 挂载前积压事件在首个订阅时依序派发（FIFO 不丢不覆盖）', () => {
  const dispatcher = createOpenFileDispatcher();
  // 挂载前（无订阅者）事件必须积压而非丢弃
  dispatcher.dispatch(payloadFor('/books/first.md'));
  dispatcher.dispatch(payloadFor('/books/second.epub'));
  dispatcher.dispatch(payloadFor('/books/third.txt'));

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

  dispatcher.dispatch(payloadFor('/books/fourth.md'));
  assert.deepEqual(received, ['first.md', 'second.epub', 'third.txt', 'fourth.md']);
  assert.deepEqual(lateReceived, ['fourth.md'], '有订阅者时新事件直接分发，不再入积压队列');
});

test('[L10] isAllowedPermission：最小权限白名单仅对主窗口放行 clipboard-sanitized-write，其余全部 fail-closed', () => {
  assert.equal(
    isAllowedPermission('clipboard-sanitized-write', true),
    true,
    '受信任主窗口请求 clipboard-sanitized-write 必须放行',
  );

  for (const deniedPermission of [
    'clipboard-read',
    'geolocation',
    'notifications',
    'media',
    'fullscreen',
    'display-capture',
    'openExternal',
    '',
    'unknown',
  ]) {
    assert.equal(
      isAllowedPermission(deniedPermission, true),
      false,
      `受信任主窗口也不得获得 ${deniedPermission || '(空权限)'} 权限`,
    );
  }

  for (const permission of [
    'clipboard-sanitized-write',
    'clipboard-read',
    'geolocation',
    'notifications',
    'media',
  ]) {
    assert.equal(
      isAllowedPermission(permission, false),
      false,
      `非受信任来源请求 ${permission} 必须 fail-closed 拒绝`,
    );
  }
});

test('handlePermissionRequest 拒绝所有权限请求并且仅回调一次', () => {
  for (const permission of [
    'geolocation',
    'media',
    'notifications',
    'clipboard-read',
    'clipboard-sanitized-write',
    'fullscreen',
    'unknown',
    '',
  ]) {
    for (const webContents of [{ id: 'main-window' }, { id: 'other-window' }, null]) {
      const decisions: boolean[] = [];
      handlePermissionRequest(webContents, permission, granted => decisions.push(granted));
      assert.deepEqual(decisions, [false], `${permission} 必须拒绝且不能遗漏或重复回调`);
    }
  }
});

test('applySessionSecurityPolicy 注册真实请求与检查处理器，并按来源限制剪贴板写入', () => {
  type RequestHandler = Parameters<SessionSecurityPolicyTarget['setPermissionRequestHandler']>[0];
  type CheckHandler = Parameters<SessionSecurityPolicyTarget['setPermissionCheckHandler']>[0];
  const requestHandlers: RequestHandler[] = [];
  const checkHandlers: CheckHandler[] = [];
  const targetSession: SessionSecurityPolicyTarget = {
    setPermissionRequestHandler: handler => requestHandlers.push(handler),
    setPermissionCheckHandler: handler => checkHandlers.push(handler),
  };
  const trusted = { id: 'main-window' };
  const untrusted = { id: 'other-window' };
  applySessionSecurityPolicy(targetSession, webContents => webContents === trusted);
  assert.equal(requestHandlers.length, 1, '必须安装权限请求处理器');
  assert.equal(checkHandlers.length, 1, '必须安装权限检查处理器');
  for (const permission of ['geolocation', 'media', 'notifications', 'clipboard-read', 'unknown']) {
    for (const webContents of [trusted, untrusted, null]) {
      const decisions: boolean[] = [];
      requestHandlers[0](webContents, permission, granted => decisions.push(granted));
      assert.deepEqual(decisions, [false], `${permission} 请求必须被注册的处理器拒绝`);
      assert.equal(checkHandlers[0](webContents, permission), false, `${permission} 检查必须拒绝`);
    }
  }
  const clipboardDecisions: boolean[] = [];
  requestHandlers[0](trusted, 'clipboard-sanitized-write', granted =>
    clipboardDecisions.push(granted),
  );
  assert.deepEqual(clipboardDecisions, [false], '权限弹窗请求不得扩大已有剪贴板检查能力');
  assert.equal(checkHandlers[0](trusted, 'clipboard-sanitized-write'), true);
  assert.equal(checkHandlers[0](untrusted, 'clipboard-sanitized-write'), false);
  assert.equal(checkHandlers[0](null, 'clipboard-sanitized-write'), false);

  applySessionSecurityPolicy(targetSession);
  assert.equal(checkHandlers.length, 2);
  assert.equal(
    checkHandlers[1](trusted, 'clipboard-sanitized-write'),
    false,
    '没有可信来源时默认拒绝',
  );
});

// ---------------------------------------------------------------------------
// [B-41] Electron 安全策略行为测试
//
// 之前这几条策略（sender 守卫、体积上限、扩展名/导航白名单）只能靠读
// electron/main.ts 源码字符串守护，删掉守卫或放开上限测试不会红。现在策略
// 抽到 electron/policy.ts（不 import electron、无顶层副作用），下面用假 event
// 直接驱动真实的 createIpcHandlers 与纯策略函数。
// ---------------------------------------------------------------------------

interface FakeWindowState {
  minimized: number;
  maximized: number;
  unmaximized: number;
  closed: number;
  isMaximized: boolean;
  destroyed: boolean;
}

interface FakeWindow extends IpcWindow {
  state: FakeWindowState;
}

function createFakeWindow(): FakeWindow {
  const state: FakeWindowState = {
    minimized: 0,
    maximized: 0,
    unmaximized: 0,
    closed: 0,
    isMaximized: false,
    destroyed: false,
  };
  return {
    state,
    minimize() {
      state.minimized += 1;
    },
    maximize() {
      state.maximized += 1;
      state.isMaximized = true;
    },
    unmaximize() {
      state.unmaximized += 1;
      state.isMaximized = false;
    },
    close() {
      state.closed += 1;
    },
    isMaximized() {
      return state.isMaximized;
    },
    isAlwaysOnTop: () => false,
    setAlwaysOnTop() {},
    isDestroyed() {
      return state.destroyed;
    },
  };
}

class FakeIpcRegistrar implements IpcRegistrar {
  readonly onHandlers = new Map<string, (event: IpcSenderEvent) => void>();

  readonly handleHandlers = new Map<
    string,
    (event: IpcSenderEvent, ...args: unknown[]) => unknown
  >();

  on(channel: string, listener: (event: IpcSenderEvent) => void): void {
    this.onHandlers.set(channel, listener);
  }

  handle(channel: string, listener: (event: IpcSenderEvent, ...args: unknown[]) => unknown): void {
    this.handleHandlers.set(channel, listener);
  }
}

interface HandlerHarness {
  ipc: FakeIpcRegistrar;
  window: FakeWindow;
  readonly trustedEvent: IpcSenderEvent;
  readonly untrustedEvent: IpcSenderEvent;
  readonly childFrameEvent: IpcSenderEvent;
  readonly senderWindow: FakeWindow & {
    webContents: { isDestroyed(): boolean; mainFrame: object };
  };
  calls: {
    errorBoxes: { title: string; content: string }[];
    openDialogs: OpenDialogOptionsLike[];
    openExternal: string[];
    readPaths: string[];
    ready: number;
  };
  setDialogResult(result: OpenDialogResultLike): void;
  setReadPayload(payload: ElectronFilePayload): void;
  setReadPayloadError(err: unknown): void;
  sendOn(channel: string, event: IpcSenderEvent): void;
  invoke(channel: string, event: IpcSenderEvent, ...args: unknown[]): Promise<unknown>;
}

function createHandlerHarness(
  writeClipboardPng?: IpcHandlerDependencies['writeClipboardPng'],
): HandlerHarness {
  const window = createFakeWindow();
  const mainFrame = { role: 'main-frame' };
  const senderWindow = { ...window, webContents: { isDestroyed: () => false, mainFrame } };
  const trustedSender = senderWindow.webContents;
  const otherWindow = { role: 'other-window' };
  const childFrame = { role: 'child-frame' };
  const calls: HandlerHarness['calls'] = {
    errorBoxes: [],
    openDialogs: [],
    openExternal: [],
    readPaths: [],
    ready: 0,
  };

  let dialogResult: OpenDialogResultLike = { canceled: false, filePaths: ['/books/novel.md'] };
  let readPayload: ElectronFilePayload = {
    ...buildTextPayload(localTextPath, '# title'),
    persistence: 'source',
    sourceToken: 'signed',
  };
  let readPayloadError: { error: unknown } | null = null;

  const dependencies: IpcHandlerDependencies = {
    isTrustedSender: event => isMainWindowSender(event, senderWindow),
    getWindow: () => window,
    readNativeFilePayload: async filePath => {
      calls.readPaths.push(filePath);
      if (readPayloadError !== null) throw readPayloadError.error;
      return readPayload;
    },
    readSourcePayload: async (filePath, token) => {
      if (token !== 'signed' || readPayload.persistence !== 'source') return null;
      calls.readPaths.push(filePath);
      return readPayload;
    },
    readDroppedPayload: async filePath => {
      calls.readPaths.push(filePath);
      return { ...payloadFor(filePath), fileSize: LOCAL_BOOK_CACHE_LIMIT_BYTES + 1 };
    },
    rendererReady: () => {
      calls.ready += 1;
    },
    showErrorBox: (title, content) => {
      calls.errorBoxes.push({ title, content });
    },
    showOpenDialog: async (_window, options) => {
      calls.openDialogs.push(options);
      return dialogResult;
    },
    openExternal: async url => {
      calls.openExternal.push(url);
    },
    logError: () => {},
    writeClipboardPng,
  };

  const ipc = new FakeIpcRegistrar();
  createIpcHandlers(dependencies).register(ipc);

  const trustedEvent: IpcSenderEvent = { sender: trustedSender, senderFrame: mainFrame };
  const untrustedEvent: IpcSenderEvent = { sender: otherWindow, senderFrame: childFrame };
  const childFrameEvent: IpcSenderEvent = { sender: trustedSender, senderFrame: childFrame };

  return {
    ipc,
    window,
    senderWindow,
    trustedEvent,
    untrustedEvent,
    childFrameEvent,
    calls,
    setDialogResult(result) {
      dialogResult = result;
    },
    setReadPayload(payload) {
      readPayload = payload;
    },
    setReadPayloadError(err) {
      readPayloadError = { error: err };
    },
    sendOn(channel, event) {
      const handler = ipc.onHandlers.get(channel);
      assert.ok(handler, `${channel} 必须注册 on 处理器`);
      handler(event);
    },
    async invoke(channel, event, ...args) {
      const handler = ipc.handleHandlers.get(channel);
      assert.ok(handler, `${channel} 必须注册 handle 处理器`);
      return await handler(event, ...args);
    },
  };
}

test('图片剪贴板只转交受信主帧提交且尺寸有界的 PNG', async t => {
  const writePng = t.mock.fn(() => true);
  const harness = createHandlerHarness(writePng);
  const png = Uint8Array.from(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRkQAAAAASUVORK5CYII=',
      'base64',
    ),
  ).buffer;
  const invoke = (event: IpcSenderEvent, payload: unknown) =>
    harness.invoke('clipboard:writePng', event, payload);
  assert.equal(await invoke(harness.untrustedEvent, png), false);
  assert.equal(await invoke(harness.childFrameEvent, png), false);
  assert.equal(await invoke(harness.trustedEvent, new ArrayBuffer(33)), false);
  const oversized = png.slice(0);
  new DataView(oversized).setUint32(16, 0xffffffff);
  new DataView(oversized).setUint32(20, 0xffffffff);
  assert.equal(await invoke(harness.trustedEvent, oversized), false);
  assert.equal(await invoke(harness.trustedEvent, png), true);
  assert.equal(writePng.mock.callCount(), 1);
});

test('createIpcHandlers 注册窗口、对话框和受控本地源读取通道', () => {
  const harness = createHandlerHarness();

  for (const channel of [
    'window:minimize',
    'window:maximize',
    'window:close',
    'app:rendererReady',
  ]) {
    assert.ok(harness.ipc.onHandlers.has(channel), `必须注册 on 通道 ${channel}`);
  }
  for (const channel of [
    'window:isMaximized',
    'shell:openExternal',
    'dialog:openFile',
    'file:readSource',
    'file:openDropped',
  ]) {
    assert.ok(harness.ipc.handleHandlers.has(channel), `必须注册 handle 通道 ${channel}`);
  }
});

test('本地源读取 IPC 拒绝其他窗口、路径穿越和无效参数，可信凭证才可重开', async () => {
  const harness = createHandlerHarness();
  for (const channel of ['file:readSource', 'file:openDropped']) {
    assert.equal(
      await harness.invoke(channel, harness.untrustedEvent, localTextPath, 'signed'),
      null,
    );
    for (const filePath of [
      'file:///tmp/private.txt',
      `${path.dirname(localTextPath)}/../private.txt`,
      '../private.txt',
      path.resolve('private.exe'),
      123,
    ]) {
      assert.equal(await harness.invoke(channel, harness.trustedEvent, filePath, 'signed'), null);
    }
  }
  assert.equal(
    await harness.invoke('file:readSource', harness.trustedEvent, localTextPath, 'forged'),
    null,
  );
  assert.deepEqual(harness.calls.readPaths, []);
  assert.ok(await harness.invoke('file:readSource', harness.trustedEvent, localTextPath, 'signed'));
});

test('file:openDropped 只返回会话载荷，不为拖拽文件签发 sourceToken', async () => {
  const harness = createHandlerHarness();
  for (const event of [harness.untrustedEvent, harness.childFrameEvent]) {
    assert.equal(await harness.invoke('file:openDropped', event, localTextPath), null);
  }
  assert.deepEqual(harness.calls.readPaths, []);
  const payload = await harness.invoke('file:openDropped', harness.trustedEvent, localTextPath);
  assert.deepEqual(payload, {
    ...payloadFor(localTextPath),
    fileSize: LOCAL_BOOK_CACHE_LIMIT_BYTES + 1,
  });
  assert.deepEqual(harness.calls.readPaths, [localTextPath]);
});

test('app:rendererReady 只接受存活主窗口的主帧', () => {
  const harness = createHandlerHarness();
  const { trustedEvent, childFrameEvent, untrustedEvent, senderWindow } = harness;
  for (const event of [childFrameEvent, untrustedEvent, { ...trustedEvent, senderFrame: null }]) {
    assert.equal(isMainWindowSender(event, senderWindow), false);
    harness.sendOn('app:rendererReady', event);
  }
  assert.equal(harness.calls.ready, 0);
  assert.equal(isMainWindowSender(trustedEvent, senderWindow), true);
  harness.sendOn('app:rendererReady', trustedEvent);
  assert.equal(harness.calls.ready, 1);
  harness.window.state.destroyed = true;
  assert.equal(isMainWindowSender(trustedEvent, senderWindow), false);
  harness.sendOn('app:rendererReady', trustedEvent);
  assert.equal(harness.calls.ready, 1);
});

test('preload 拖拽守卫跨 contextBridge 单次授权本地书，并拒绝合成、非 File 与过期路径', () => {
  const largeBytes = new ArrayBuffer(LOCAL_BOOK_CACHE_LIMIT_BYTES + 1);
  const isolatedLarge = new File([largeBytes], 'book.md');
  const clonedLarge = new File([largeBytes], 'book.md');
  const synthetic = new File([largeBytes], 'book.md');
  const small = new File([isolatedLarge.slice(0, LOCAL_BOOK_CACHE_LIMIT_BYTES)], 'small.md');
  const secondLarge = new File([largeBytes], 'second.md');
  const thirdLarge = new File([largeBytes], 'third.md');
  const secondPath = path.resolve('books', 'second.md');
  const thirdPath = path.resolve('books', 'third.md');

  const backingPaths = new Map<File, string>([
    [isolatedLarge, localTextPath],
    [clonedLarge, localTextPath],
    [small, path.resolve('books', 'small.md')],
    [secondLarge, secondPath],
    [thirdLarge, thirdPath],
  ]);
  let currentTime = 1_000;
  const guard = createTrustedDropGuard(
    file => {
      if (!(file instanceof File)) throw new TypeError('not a File');
      return backingPaths.get(file) ?? '';
    },
    { ttlMs: 5_000, maxEntries: 2, now: () => currentTime },
  );

  // 非可信 drop、合成 File 与非 File 入参均不得授权或抛异常
  guard.capture({ isTrusted: false, dataTransfer: { files: [isolatedLarge] } });
  assert.equal(guard.takePath(clonedLarge), null);
  assert.equal(guard.takePath(synthetic), null);
  assert.equal(guard.takePath(null as unknown as File), null);
  assert.equal(guard.takePath({} as unknown as File), null);

  // 可信 drop 捕获隔离世界 File，contextBridge 克隆后的不同 File 包装仍可单次消费
  guard.capture({ isTrusted: true, dataTransfer: { files: [isolatedLarge, small, synthetic] } });
  assert.equal(guard.takePath(small), path.resolve('books', 'small.md'));
  assert.equal(guard.takePath(synthetic), null, '无磁盘路径的合成 File 必须被拒绝');
  assert.notEqual(clonedLarge, isolatedLarge);
  assert.equal(guard.takePath(clonedLarge), localTextPath);
  assert.equal(guard.takePath(clonedLarge), null, '同一路径不得重复消费');

  // 容量上限驱逐最旧路径，TTL 过期自动失效
  guard.capture({
    isTrusted: true,
    dataTransfer: { files: [isolatedLarge, secondLarge, thirdLarge] },
  });
  assert.equal(guard.takePath(clonedLarge), null, '超出 maxEntries 时应驱逐最旧条目');
  assert.equal(guard.takePath(secondLarge), secondPath);
  currentTime += 5_000;
  assert.equal(guard.takePath(thirdLarge), null, '超过 TTL 的拖拽授权必须失效');
});

test('isAllowedSourcePath 拒绝第 4 次解码后才出现的路径穿越段', () => {
  assert.equal(isAllowedSourcePath('/tmp/%2525252e%2525252e/book.md', 'linux'), false);
  assert.equal(isAllowedSourcePath('C:/Books/%2525252e%2525252e/book.md', 'win32'), false);
});

test('冷启动 argv、second-instance 和 macOS open-file 等待存活 renderer 的握手并按序派发', async () => {
  const reads: string[] = [];
  const received: string[] = [];
  const rendererErrors: unknown[] = [];
  const firstPath = path.resolve('cold-start.md');
  const secondPath = path.resolve('second-instance.epub');
  const thirdPath = path.resolve('mac-open-file.txt');
  let startRead!: () => void;
  const readStarted = new Promise<void>(resolve => {
    startRead = resolve;
  });
  let finishRead!: (value: ElectronFilePayload) => void;
  const blockedRead = new Promise<ElectronFilePayload>(resolve => {
    finishRead = resolve;
  });
  const queue = createPendingOpenFileQueue({
    readFilePayload: async filePath => {
      reads.push(filePath);
      if (reads.length === 1) {
        startRead();
        return blockedRead;
      }
      return payloadFor(filePath);
    },
    onError: error => rendererErrors.push(error),
  });

  await queue.enqueueOrDispatchOpenFile(firstPath);
  await queue.enqueueOrDispatchOpenFile(secondPath);
  assert.deepEqual(reads, [], '主帧握手前不读取文件');
  let alive = true;
  const firstDrain = queue.setRendererReady({
    isAvailable: () => alive,
    send: () => {
      throw new Error('不得发送到已销毁的窗口');
    },
  });
  await readStarted;
  alive = false;
  const thirdQueued = queue.enqueueOrDispatchOpenFile(thirdPath);
  finishRead(payloadFor(firstPath));
  await Promise.all([firstDrain, thirdQueued]);
  assert.deepEqual(reads, [firstPath], '窗口销毁时暂停排水并保留在途路径');
  assert.deepEqual(rendererErrors, []);

  const replacement = {
    isAvailable: () => true,
    send: (payload: ElectronFilePayload) => received.push(payload.path),
  };
  await Promise.all([queue.setRendererReady(replacement), queue.setRendererReady(replacement)]);
  assert.deepEqual(received, [firstPath, secondPath, thirdPath]);
});

test('[B-41] createIpcHandlers：非主窗口 sender 的窗口控制、链接和对话框均被拒绝', async () => {
  const harness = createHandlerHarness();
  harness.window.state.isMaximized = true;

  harness.sendOn('window:minimize', harness.untrustedEvent);
  harness.sendOn('window:maximize', harness.untrustedEvent);
  harness.sendOn('window:close', harness.untrustedEvent);

  assert.equal(harness.window.state.minimized, 0, '非主窗口不得最小化窗口');
  assert.equal(harness.window.state.maximized, 0, '非主窗口不得最大化窗口');
  assert.equal(harness.window.state.unmaximized, 0, '非主窗口不得还原窗口');
  assert.equal(harness.window.state.closed, 0, '非主窗口不得关闭窗口');

  assert.equal(
    await harness.invoke('window:isMaximized', harness.untrustedEvent),
    false,
    '非主窗口不得读到窗口状态',
  );

  await harness.invoke('shell:openExternal', harness.untrustedEvent, 'https://example.com');
  assert.deepEqual(harness.calls.openExternal, [], '非主窗口不得触发 shell.openExternal');

  assert.equal(await harness.invoke('dialog:openFile', harness.untrustedEvent), null);
  assert.deepEqual(harness.calls.openDialogs, [], '非主窗口不得拉起文件对话框');
  assert.deepEqual(harness.calls.readPaths, [], '非主窗口不得读取本地文件');
});

test('[B-41] createIpcHandlers：主窗口 sender 放行窗口控制、外部链接与窗口状态', async () => {
  const harness = createHandlerHarness();

  harness.sendOn('window:minimize', harness.trustedEvent);
  assert.equal(harness.window.state.minimized, 1, '主窗口应能最小化');

  harness.sendOn('window:maximize', harness.trustedEvent);
  assert.equal(harness.window.state.maximized, 1, '未最大化时 maximize 应最大化');
  assert.equal(await harness.invoke('window:isMaximized', harness.trustedEvent), true);

  harness.sendOn('window:maximize', harness.trustedEvent);
  assert.equal(harness.window.state.unmaximized, 1, '已最大化时 maximize 应还原');

  harness.sendOn('window:close', harness.trustedEvent);
  assert.equal(harness.window.state.closed, 1, '主窗口应能关闭');

  await harness.invoke('shell:openExternal', harness.trustedEvent, 'https://example.com/article');
  assert.deepEqual(harness.calls.openExternal, ['https://example.com/article']);
});

test('[B-41] createIpcHandlers：主窗口已销毁时窗口控制被跳过', () => {
  const harness = createHandlerHarness();
  harness.window.state.destroyed = true;

  harness.sendOn('window:minimize', harness.trustedEvent);
  harness.sendOn('window:maximize', harness.trustedEvent);
  harness.sendOn('window:close', harness.trustedEvent);

  assert.equal(harness.window.state.minimized, 0);
  assert.equal(harness.window.state.maximized, 0);
  assert.equal(harness.window.state.closed, 0);
});

test('[B-41] shell:openExternal：仅放行 http/https/mailto/tel，其余协议与畸形 URL 被拒绝', async () => {
  const harness = createHandlerHarness();

  for (const url of [
    'https://example.com/a?b=1',
    'http://example.com',
    'mailto:reader@example.com',
    'tel:+8613800138000',
  ]) {
    await harness.invoke('shell:openExternal', harness.trustedEvent, url);
  }

  for (const url of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,<script>alert(1)</script>',
    'ftp://example.com/file',
    'not a url',
    '',
  ]) {
    await harness.invoke('shell:openExternal', harness.trustedEvent, url);
  }
  // 非字符串参数同样不得触发 shell.openExternal
  await harness.invoke('shell:openExternal', harness.trustedEvent, 42);

  assert.deepEqual(harness.calls.openExternal, [
    'https://example.com/a?b=1',
    'http://example.com/',
    'mailto:reader@example.com',
    'tel:+8613800138000',
  ]);
});

test('[B-41] dialog:openFile：扩展名白名单放行 / 拒绝并给出用户可见错误', async () => {
  const harness = createHandlerHarness();

  // 白名单外扩展名：不读取文件、弹「不支持的文件格式」
  harness.setDialogResult({ canceled: false, filePaths: ['C:\\books\\malware.exe'] });
  assert.equal(await harness.invoke('dialog:openFile', harness.trustedEvent), null);
  assert.deepEqual(harness.calls.readPaths, [], '白名单外扩展名不得读取文件');
  assert.equal(harness.calls.errorBoxes[0]?.title, '不支持的文件格式');
  assert.match(harness.calls.errorBoxes[0]?.content ?? '', /\.exe/);

  // 白名单内（大小写不敏感）：读取并返回 payload
  const payload: ElectronFilePayload = {
    ...payloadFor('C:\\books\\Novel.EPUB'),
    name: 'Novel.EPUB',
  };
  harness.setDialogResult({ canceled: false, filePaths: ['C:\\books\\Novel.EPUB'] });
  harness.setReadPayload(payload);
  assert.deepEqual(await harness.invoke('dialog:openFile', harness.trustedEvent), payload);
  assert.deepEqual(harness.calls.readPaths, ['C:\\books\\Novel.EPUB']);

  // 读取失败：弹「打开文件失败」并返回 null
  harness.setReadPayloadError(new Error('boom-read'));
  assert.equal(await harness.invoke('dialog:openFile', harness.trustedEvent), null);
  assert.equal(harness.calls.errorBoxes[1]?.title, '打开文件失败');
  assert.match(harness.calls.errorBoxes[1]?.content ?? '', /boom-read/);

  // 取消对话框：返回 null 且不再读取
  harness.setDialogResult({ canceled: true, filePaths: [] });
  assert.equal(await harness.invoke('dialog:openFile', harness.trustedEvent), null);
  assert.equal(harness.calls.readPaths.length, 2);
});

test('[B-41] isAllowedExtension：只放行 .md/.markdown/.epub/.txt（大小写与全路径）', () => {
  for (const platform of ['win32', 'linux'] as const) {
    for (const allowed of ['.md', '.markdown', '.epub', '.txt', '.MD', 'Novel.EPUB']) {
      assert.equal(isAllowedExtension(allowed, platform), true, `${platform}: ${allowed} 应放行`);
    }
    for (const blocked of ['.pdf', '.exe', '.docx', '.epubx', '.md.exe', 'README', '']) {
      assert.equal(isAllowedExtension(blocked, platform), false, `${platform}: ${blocked} 应拒绝`);
    }
  }
  assert.equal(isAllowedExtension('C:\\books\\Novel.EPUB', 'win32'), true);
  assert.equal(isAllowedExtension('/home/reader/notes.Markdown', 'linux'), true);
});

test('[B-41] checkFileSizeLimit：恰好等于上限放行、+1 字节拒绝（EPUB 500MB / 文本 50MB）', () => {
  const epubLimit = 500 * 1024 * 1024;
  const textLimit = 50 * 1024 * 1024;

  assert.doesNotThrow(() => checkFileSizeLimit(epubLimit, true), 'EPUB 恰好 500MB 应放行');
  assert.throws(() => checkFileSizeLimit(epubLimit + 1, true), /500MB/, 'EPUB 超过 500MB 必须拒绝');
  assert.doesNotThrow(() => checkFileSizeLimit(textLimit, false), '文本恰好 50MB 应放行');
  assert.throws(() => checkFileSizeLimit(textLimit + 1, false), /50MB/, '文本超过 50MB 必须拒绝');

  // 两条上限相互独立：二进制文件不套用 50MB 文本上限，文本文件也不套用 500MB
  assert.doesNotThrow(() => checkFileSizeLimit(textLimit + 1, true));
  assert.throws(() => checkFileSizeLimit(epubLimit + 1, false), /50MB/);
});

test('[B-41] isAllowedExternalUrl：只放行 http/https/mailto/tel', () => {
  for (const allowed of [
    'https://example.com/a',
    'http://example.com',
    'mailto:reader@example.com',
    'MAILTO:Reader@Example.com',
    'tel:+8613800138000',
  ]) {
    assert.equal(isAllowedExternalUrl(allowed), true, `${allowed} 应被外部链接白名单放行`);
  }

  for (const blocked of [
    'javascript:alert(1)',
    'file:///etc/passwd',
    'data:text/html,hello',
    'ftp://example.com/file',
    'vbscript:msgbox(1)',
    'not a url',
    '',
  ]) {
    assert.equal(isAllowedExternalUrl(blocked), false, `${blocked} 必须被外部链接白名单拒绝`);
  }
});

test('[B-41] isAllowedNavigationUrl：生产只允许 dist/index.html，dev 只允许 dev server origin', () => {
  const appIndexPath = path.resolve('C:/lumiread/dist/index.html');
  const allowedUrl = pathToFileURL(appIndexPath).href;
  const production = { devServerUrl: undefined, appIndexPath };

  assert.equal(isAllowedNavigationUrl(allowedUrl, production), true, '生产应允许 dist/index.html');
  assert.equal(
    isAllowedNavigationUrl(pathToFileURL(path.resolve('C:/lumiread/other.html')).href, production),
    false,
    '生产不得允许同目录其他 html',
  );
  assert.equal(
    isAllowedNavigationUrl('file:///C:/Windows/System32/calc.exe', production),
    false,
    '生产不得允许任意本地文件',
  );
  assert.equal(isAllowedNavigationUrl('https://example.com', production), false);
  assert.equal(isAllowedNavigationUrl('javascript:alert(1)', production), false);
  assert.equal(isAllowedNavigationUrl('not a url', production), false);

  const devServerUrl = 'http://localhost:5173/';
  const development = { devServerUrl, appIndexPath };
  assert.equal(isAllowedNavigationUrl('http://localhost:5173/', development), true);
  assert.equal(isAllowedNavigationUrl('http://localhost:5173/#/reader', development), true);
  assert.equal(isAllowedNavigationUrl('http://localhost:5174/', development), false);
  assert.equal(isAllowedNavigationUrl('https://localhost:5173/', development), false);
  assert.equal(isAllowedNavigationUrl('https://example.com', development), false);
  assert.equal(isAllowedNavigationUrl(allowedUrl, development), false);
  assert.equal(isAllowedNavigationUrl('not a url', development), false);
});

// ---------------------------------------------------------------------------
// [C-49] CSP 守护：解析成 directive → token 映射后做性质断言
// 旧用例锁死了当前指令清单（把「缺 frame-src/frame-ancestors」认证为预期），
// 既无法区分放宽与收紧，也会阻止新增指令。这里改为断言安全性质。
// ---------------------------------------------------------------------------

function parseCspDirectiveMap(csp: string): Map<string, string[]> {
  const directives = new Map<string, string[]>();
  for (const part of csp.split(';')) {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    const [name, ...values] = tokens;
    if (name === undefined) continue;
    directives.set(name.toLowerCase(), values);
  }
  return directives;
}

test('index.html CSP 性质断言：object-src/img-src/connect-src/script-src/frame-src', async () => {
  const domEnvironment = await installDomGlobals({ globals: false, html: appHtml });
  const dom = domEnvironment.dom;
  try {
    const csp = dom.window.document.querySelector<HTMLMetaElement>(
      'meta[http-equiv="Content-Security-Policy"]',
    )?.content;
    dom.window.close();
    assert.ok(csp, 'index.html 必须声明 Content-Security-Policy meta');
    const directives = parseCspDirectiveMap(csp);
    const tokens = (name: string): string[] => directives.get(name) ?? [];

    // default-src 必须是本地源兜底
    assert.deepEqual(tokens('default-src'), ["'self'"]);

    // object-src 必须完全禁止插件
    assert.deepEqual(tokens('object-src'), ["'none'"], 'object-src 必须为 none');

    // script-src 不得出现内联/eval 许可（只允许 'self'）
    const scriptSrc = tokens('script-src');
    assert.ok(scriptSrc.includes("'self'"), "script-src 必须包含 'self'");
    assert.equal(
      scriptSrc.some(token => token === "'unsafe-inline'" || token === "'unsafe-eval'"),
      false,
      "script-src 不得包含 'unsafe-inline' / 'unsafe-eval'",
    );

    // img-src 只允许本地资源（EPUB 资源走 blob:），不得放行任何远程源
    assert.deepEqual(tokens('img-src'), ["'self'", 'data:', 'blob:', 'lumiread-asset:']);

    // font-src 不得放行远程源
    assert.ok(tokens('font-src').includes("'self'"));
    assert.equal(
      tokens('font-src').some(token => /^(?:https?|wss?):$/.test(token)),
      false,
      'font-src 不得放行远程字体源',
    );

    assert.deepEqual(tokens('connect-src'), ["'self'", 'lumiread-asset:']);
    assert.equal(
      tokens('connect-src').some(token => /^(?:https?|wss?):$/i.test(token)),
      false,
      'connect-src 不得包含 ws:/http:/https: 等远程连接许可',
    );

    // 其他固化边界
    assert.deepEqual(tokens('base-uri'), ["'self'"]);
    assert.deepEqual(tokens('form-action'), ["'none'"]);

    // [C-01] 显式禁止嵌入 iframe/frame（不能依赖 default-src 隐式兜底）
    assert.deepEqual(tokens('frame-src'), ["'none'"], "CSP 必须显式声明 frame-src 'none'");

    // frame-ancestors 写进 <meta> 会被浏览器忽略（C-01），因此不应出现在 meta CSP 里；
    // 如需防嵌套必须经响应头注入，避免把无效指令当成防护。
    assert.equal(
      directives.has('frame-ancestors'),
      false,
      'frame-ancestors 不得写入 meta（浏览器忽略），必须经响应头注入',
    );
  } finally {
    domEnvironment.restore();
  }
});

test('[复审-4] openFileDispatcher 单个订阅者抛异常不丢事件、不拖垮其他订阅者', () => {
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
    () => fanOut.dispatch(payloadFor('/books/book.md')),
    '订阅者抛异常不得穿透 dispatch',
  );
  assert.deepEqual(receivedBefore, ['book.md'], '异常前的订阅者正常接收');
  assert.deepEqual(receivedAfter, ['book.md'], '异常后的订阅者不得被拖垮');

  // 2. 积压排水隔离：订阅者对首个事件抛异常，后续积压事件仍须全部送达
  const drain = createOpenFileDispatcher();
  drain.dispatch(payloadFor('/books/a.md'));
  drain.dispatch(payloadFor('/books/b.epub'));
  drain.dispatch(payloadFor('/books/c.txt'));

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
