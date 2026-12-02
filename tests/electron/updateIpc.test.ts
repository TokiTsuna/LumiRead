import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createIpcHandlers, type IpcSenderEvent, type UpdaterAdapter } from '../../electron/policy';
import type { UpdaterConfig } from '../../shared/updateContract';

function ipcFixture() {
  const trusted = { sender: {}, senderFrame: {} };
  const untrusted = { ...trusted, senderFrame: {} };
  const handlers = new Map<string, (event: IpcSenderEvent, ...args: unknown[]) => unknown>();
  const calls: string[] = [];
  const config: UpdaterConfig = {
    branch: null,
    autoCheckOnLaunch: false,
    checkIntervalHours: 24,
    mirrorBaseUrl: null,
    mirrorMode: 'direct',
    skippedCommitSha: null,
    hasGitHubToken: false,
    lastCheckedAt: null,
  };
  const updater: UpdaterAdapter = {
    getBuildInfo() {
      throw new Error('unexpected build info request');
    },
    async getConfig() {
      return config;
    },
    async setConfig(patch) {
      return { ...config, ...patch };
    },
    async setAuthToken() {
      calls.push('setAuthToken');
      return config;
    },
    async listBranches() {
      return [];
    },
    async checkForUpdates(options) {
      calls.push(`check:${options?.forceRefresh}`);
      return { status: 'up-to-date' };
    },
    async downloadUpdate() {
      return { status: 'idle' };
    },
    cancelDownload() {
      calls.push('cancelDownload');
    },
    async savePreUpdateBackup() {
      calls.push('savePreUpdateBackup');
      return { ok: true, fileName: 'main-12345678.json' };
    },
    async installAndRestart(options) {
      calls.push(`install:${options?.rollback}`);
      return true;
    },
    async revealStagedAsset() {
      return true;
    },
    async revealBackupFolder() {
      return true;
    },
    async consumePostUpdateNotice() {
      return null;
    },
    async readPendingBackup() {
      calls.push('readPendingBackup');
      return '{"books":[]}';
    },
  };
  const unused = () => {
    throw new Error('unused IPC dependency');
  };
  createIpcHandlers({
    isTrustedSender: event =>
      event.sender === trusted.sender && event.senderFrame === trusted.senderFrame,
    getWindow: () => null,
    readNativeFilePayload: unused,
    readSourcePayload: unused,
    readDroppedPayload: unused,
    rendererReady: unused,
    showErrorBox: unused,
    showOpenDialog: unused,
    openExternal: unused,
    updater,
  }).register({
    on() {},
    handle(channel, callback) {
      handlers.set(channel, callback);
    },
  });
  const run = (channel: string, ...args: unknown[]) => handlers.get(channel)!(trusted, ...args);
  return { run, handlers, untrusted, calls };
}

test('rejects every updater channel from a non-trusted frame', () => {
  const { handlers, untrusted, calls } = ipcFixture();
  const updateHandlers = [...handlers].filter(
    ([name]) => name === 'app:getBuildInfo' || name.startsWith('update:'),
  );
  assert.equal(updateHandlers.length, 14);
  for (const [, handler] of updateHandlers) assert.throws(() => handler(untrusted), /Untrusted/);
  assert.deepEqual(calls, []);
});

test('validates updater argument fields and only reads the recorded pending backup', async () => {
  const { run, calls } = ipcFixture();
  const invalidCalls: Array<[string, unknown]> = [
    ['update:setConfig', { branch: '../outside' }],
    ['update:setConfig', { hasGitHubToken: true }],
    ['update:setConfig', { mirrorBaseUrl: 'https://127.0.0.1/' }],
    ['update:setAuthToken', 'token\r\ninvalid'],
    ['update:check', { forceRefresh: 'true' }],
    ['update:installAndRestart', { path: 'other.exe' }],
    ['update:savePreUpdateBackup', { json: '{}' }],
    ['update:readPendingBackup', '../elsewhere.json'],
  ];
  for (const [channel, value] of invalidCalls) assert.throws(() => run(channel, value), /Invalid/);
  assert.equal(await run('update:readPendingBackup'), '{"books":[]}');
  await run('update:check', { forceRefresh: true });
  await run('update:installAndRestart', { rollback: true });
  assert.deepEqual(calls, ['readPendingBackup', 'check:true', 'install:true']);
});
