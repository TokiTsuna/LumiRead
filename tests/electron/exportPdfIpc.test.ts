import assert from 'node:assert/strict';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import {
  createIpcHandlers,
  type IpcHandlerDependencies,
  type IpcSenderEvent,
} from '../../electron/policy';

function setup(t: TestContext) {
  const window = {
    minimize() {},
    maximize() {},
    unmaximize() {},
    close() {},
    setAlwaysOnTop() {},
    isMaximized: () => false,
    isAlwaysOnTop: () => false,
    isDestroyed: () => false,
  };
  const event = { sender: {}, senderFrame: {} };
  const selectedPath = path.resolve('chosen-folder', 'chosen.pdf');
  const bytes = Buffer.from('%PDF-example');
  let trusted = true;
  const showSaveDialog = t.mock.fn<
    NonNullable<IpcHandlerDependencies['pdfExport']>['showSaveDialog']
  >(async () => ({ canceled: false, filePath: selectedPath }));
  const printToPDF = t.mock.fn(async () => bytes);
  const writeAtomically = t.mock.fn(async (_filePath: string, _data: Buffer) => {});
  let handler: ((event: IpcSenderEvent, ...args: unknown[]) => unknown) | undefined;
  createIpcHandlers({
    isTrustedSender: candidate => trusted && candidate === event,
    getWindow: () => window,
    async readNativeFilePayload() {
      throw new Error('unexpected read');
    },
    async readDroppedPayload() {
      throw new Error('unexpected read');
    },
    readSourcePayload: async () => null,
    rendererReady() {},
    showErrorBox() {},
    showOpenDialog: async () => ({ canceled: true, filePaths: [] }),
    openExternal: async () => {},
    pdfExport: { showSaveDialog, printToPDF, writeAtomically },
  }).register({
    on() {},
    handle(channel, listener) {
      if (channel === 'document:exportPdf') handler = listener;
    },
  });
  assert.ok(handler);
  const exportPdf = handler;
  return {
    run: async (...args: unknown[]) => exportPdf(event, ...args),
    runUntrusted: async () => exportPdf({ sender: event.sender, senderFrame: {} }, 'book'),
    revokeTrust: () => {
      trusted = false;
    },
    showSaveDialog,
    printToPDF,
    writeAtomically,
    selectedPath,
    bytes,
  };
}

test('PDF 导出只采用保存对话框路径，返回文件名并清洗建议文件名', async t => {
  const pdf = setup(t);
  assert.equal(await pdf.runUntrusted(), null);
  assert.equal(await pdf.run({ path: 'unsafe.pdf' }), null);
  assert.equal(pdf.showSaveDialog.mock.callCount(), 0);
  assert.equal(await pdf.run('C:\\fake\\..\\CON.txt', 'outside.pdf'), 'chosen.pdf');
  assert.equal(pdf.showSaveDialog.mock.calls[0].arguments[1].defaultPath, 'LumiRead.pdf');
  assert.deepEqual(pdf.writeAtomically.mock.calls[0].arguments, [pdf.selectedPath, pdf.bytes]);
  await pdf.run('../../手册..节.PDF');
  assert.equal(pdf.showSaveDialog.mock.calls[1].arguments[1].defaultPath, '手册-节.pdf');
});

test('PDF 导出在对话框期间单飞，且保存前重新校验主帧', async t => {
  const pdf = setup(t);
  const save = Promise.withResolvers<{ canceled: boolean; filePath: string }>();
  pdf.showSaveDialog.mock.mockImplementationOnce(() => save.promise);
  const pending = pdf.run('first');
  assert.equal(await pdf.run('second'), null);
  assert.equal(pdf.showSaveDialog.mock.callCount(), 1);
  pdf.revokeTrust();
  save.resolve({ canceled: false, filePath: pdf.selectedPath });
  assert.equal(await pending, null);
  assert.equal(pdf.printToPDF.mock.callCount(), 0);
  assert.equal(pdf.writeAtomically.mock.callCount(), 0);
});

test('PDF 导出取消和失败均释放单飞锁，且错误不会泄露保存路径', async t => {
  const pdf = setup(t);
  pdf.showSaveDialog.mock.mockImplementationOnce(async () => ({
    canceled: true,
    filePath: pdf.selectedPath,
  }));
  assert.equal(await pdf.run('book'), null);
  assert.equal(pdf.printToPDF.mock.callCount(), 0);
  pdf.writeAtomically.mock.mockImplementationOnce(async () => {
    throw new Error(pdf.selectedPath);
  });
  await assert.rejects(pdf.run('book'), { message: 'PDF 导出失败' });
  assert.equal(await pdf.run('book'), 'chosen.pdf');
});
