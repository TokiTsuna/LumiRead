import assert from 'node:assert/strict';
import test from 'node:test';
import { isAllowedDesktopRequest, isReadyPluginSender } from '../../electron/policy';

test('Desktop request policy blocks remote requests and only permits the exact Vite dev Origin', () => {
  for (const local of [
    'file:///book.md',
    'lumiread-asset://book/cover',
    'data:text/plain,ok',
    'blob:null/uuid',
  ]) {
    assert.equal(isAllowedDesktopRequest(local), true, local);
  }
  for (const remote of [
    'https://service.example',
    'wss://service.example',
    'file://share/book.md',
    'file:////share/book.md',
    'file:///%5cshare/book.md',
    'datax:text/plain,ok',
    'blob:https://service.example/uuid',
  ]) {
    assert.equal(isAllowedDesktopRequest(remote), false, remote);
  }
  const dev = 'http://127.0.0.1:5173';
  assert.equal(isAllowedDesktopRequest('ws://127.0.0.1:5173/', dev), true);
  assert.equal(isAllowedDesktopRequest('http://127.0.0.1:5173/app.js', dev), true);
  assert.equal(isAllowedDesktopRequest('http://127.0.0.1:5174/app.js', dev), false);
  assert.equal(isAllowedDesktopRequest('http://127.0.0.1:5173/app.js'), false);
});

test('Plugin IPC requires the live, previously readied main frame', () => {
  const mainFrame = {};
  const subFrame = {};
  const sender = { mainFrame, isDestroyed: () => false };
  const window = { webContents: sender, isDestroyed: () => false };
  assert.equal(isReadyPluginSender({ sender, senderFrame: mainFrame }, window, mainFrame), true);
  assert.equal(isReadyPluginSender({ sender, senderFrame: subFrame }, window, mainFrame), false);
  assert.equal(isReadyPluginSender({ sender, senderFrame: mainFrame }, window, null), false);
});
