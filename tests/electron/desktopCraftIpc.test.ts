import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { createBookSessions } from '../../electron/bookSessions';
import { createIpcHandlers, isMainWindowSender, type IpcSenderEvent } from '../../electron/policy';
import { createSourceFileToken } from '../../electron/sourceFiles';

function setup(t: TestContext) {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'lumiread-desktop-')));
  const sessions = createBookSessions();
  t.after(async () => {
    await sessions.clear();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const key = Buffer.alloc(32, 0x31);
  const mainFrame = {};
  let alwaysOnTop = false;
  let destroyed = false;
  const window = {
    webContents: { mainFrame, isDestroyed: () => destroyed },
    isDestroyed: () => destroyed,
    minimize() {},
    maximize() {},
    unmaximize() {},
    close() {},
    isMaximized: () => false,
    isAlwaysOnTop: () => alwaysOnTop,
    setAlwaysOnTop(pinned: boolean) {
      alwaysOnTop = pinned;
    },
  };
  const main = { sender: window.webContents, senderFrame: mainFrame };
  const child = { sender: window.webContents, senderFrame: {} };
  const revealFile = t.mock.fn((_filePath: string) => {});
  const openInExternalEditor = t.mock.fn(async (_filePath: string) => '');
  const recordRecentDocument = t.mock.fn((_filePath: string) => {});
  const handlers = new Map<string, (event: IpcSenderEvent, ...args: unknown[]) => unknown>();
  createIpcHandlers({
    isTrustedSender: event => isMainWindowSender(event, window),
    getWindow: () => window,
    async readNativeFilePayload(filePath) {
      return { ...(await sessions.open(filePath)), persistence: 'session' };
    },
    readSourcePayload: async () => null,
    async readDroppedPayload(filePath) {
      return { ...(await sessions.open(filePath)), persistence: 'session' };
    },
    rendererReady() {},
    showErrorBox() {},
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    openExternal: async () => {},
    recordRecentDocument,
    localFiles: {
      getSourceFileKey: () => key,
      getSessionPath: id => sessions.getSessionPath(id),
      realpath: filePath => fs.promises.realpath(filePath),
      isRegularFile: async filePath => (await fs.promises.lstat(filePath)).isFile(),
      revealFile,
      openInExternalEditor,
    },
  }).register({ on() {}, handle: (channel, handler) => handlers.set(channel, handler) });
  return {
    dir,
    sessions,
    main,
    child,
    revealFile,
    openInExternalEditor,
    recordRecentDocument,
    destroyWindow: () => {
      destroyed = true;
    },
    source: (filePath: string) => ({
      kind: 'source',
      path: filePath,
      token: createSourceFileToken(filePath, key),
    }),
    async invoke(channel: string, event: IpcSenderEvent, ...args: unknown[]): Promise<unknown> {
      const handler = handlers.get(channel);
      assert.ok(handler, `Missing IPC channel ${channel}`);
      return handler(event, ...args);
    },
  };
}

test('本地文件操作仅接受主帧、路径凭证和存在的普通文件，编辑仅限文本', async t => {
  const desktop = setup(t);
  const textPath = path.join(desktop.dir, 'notes.MARKDOWN');
  const epubPath = path.join(desktop.dir, 'book.epub');
  const directoryPath = path.join(desktop.dir, 'folder.md');
  fs.writeFileSync(textPath, '# Notes');
  fs.writeFileSync(epubPath, 'EPUB');
  fs.mkdirSync(directoryPath);
  const source = desktop.source(textPath);
  const reveal = (target: unknown, event = desktop.main) =>
    desktop.invoke('shell:revealFile', event, target);
  const edit = (target: unknown) =>
    desktop.invoke('shell:openInExternalEditor', desktop.main, target);

  assert.equal(await reveal(source, desktop.child), false);
  assert.equal(await reveal(textPath), false);
  assert.equal(await reveal({ ...source, path: epubPath }), false);
  assert.equal(await reveal(desktop.source(directoryPath)), false);
  assert.equal(await reveal(source), true);
  assert.equal(await reveal(desktop.source(epubPath)), true);
  assert.equal(await edit(source), true);
  assert.equal(await edit(desktop.source(epubPath)), false);
  fs.unlinkSync(textPath);
  assert.equal(await edit(source), false);
  assert.deepEqual(
    desktop.revealFile.mock.calls.map(call => call.arguments),
    [[textPath], [epubPath]],
  );
  assert.deepEqual(
    desktop.openInExternalEditor.mock.calls.map(call => call.arguments),
    [[textPath]],
  );
});

test('会话文件操作只接受当前会话，最近文件只记录成功打开的本地书', async t => {
  const desktop = setup(t);
  const filePath = path.join(desktop.dir, 'notes.txt');
  fs.writeFileSync(filePath, 'Notes');
  const payload = await desktop.sessions.open(filePath);
  const target = { kind: 'session', sessionId: payload.sessionId };
  const edit = () => desktop.invoke('shell:openInExternalEditor', desktop.main, target);
  assert.equal(await edit(), false);
  desktop.sessions.activate(payload.sessionId);
  assert.equal(await edit(), true);
  await desktop.sessions.release(payload.sessionId);
  assert.equal(await edit(), false);

  assert.equal(await desktop.invoke('file:openDropped', desktop.child, filePath), null);
  assert.equal(
    await desktop.invoke('file:openDropped', desktop.main, path.join(desktop.dir, 'missing.txt')),
    null,
  );
  assert.ok(await desktop.invoke('file:openDropped', desktop.main, filePath));
  assert.deepEqual(
    desktop.recordRecentDocument.mock.calls.map(call => call.arguments),
    [[filePath]],
  );
});

test('置顶 IPC 仅允许存活窗口的主帧设置布尔值，并返回实际窗口状态', async t => {
  const desktop = setup(t);
  const read = (event = desktop.main) => desktop.invoke('window:isAlwaysOnTop', event);
  const set = (value: unknown, event = desktop.main) =>
    desktop.invoke('window:setAlwaysOnTop', event, value);
  assert.equal(await read(), false);
  assert.equal(await set(true, desktop.child), false);
  assert.equal(await set('true'), false);
  assert.equal(await read(), false);
  assert.equal(await set(true), true);
  assert.equal(await read(), true);
  assert.equal(await read(desktop.child), false);
  assert.equal(await set(false), false);
  assert.equal(await read(), false);
  desktop.destroyWindow();
  assert.equal(await set(true), false);
});
