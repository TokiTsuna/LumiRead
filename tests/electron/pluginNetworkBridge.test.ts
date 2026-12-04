import assert from 'node:assert/strict';
import test from 'node:test';
import { createNetworkBridge, type PluginNetworkAdapter } from '../../electron/network/bridge';
import type { PluginPermissionManifest } from '../../shared/pluginManifest';
import type { PluginPolicySnapshot } from '../../shared/pluginPolicyContract';

const origin = 'https://service.example';
const manifest: PluginPermissionManifest = {
  manifestVersion: 1,
  pluginId: 'fixture',
  displayName: 'Fixture',
  version: '1',
  status: 'available',
  networkScope: { tier: 'fixed-remote', origins: [origin] },
  dataEgress: ['selectionText'],
  credentialNamespace: null,
  maxResponseBytes: 8,
  requiredCapabilities: ['selectionActions'],
  operations: [
    {
      id: 'evaluate',
      capability: 'selectionActions',
      dataEgress: ['selectionText'],
      maxRequestBytes: 64,
      maxResponseBytes: 8,
    },
  ],
};
const consent = { version: 1, hash: 'hash', acceptedAt: '2026-01-01T00:00:00.000Z' };
const approved: PluginPolicySnapshot = {
  revision: 1,
  networkEnabled: true,
  disclaimerCurrent: true,
  disclaimer: consent,
  currentDisclaimerVersion: 1,
  currentDisclaimerHash: 'hash',
  storageIssue: false,
  plugins: {
    fixture: {
      enabled: true,
      config: { origin },
      approval: { manifestHash: 'fixture-hash', capabilities: ['selectionActions'] },
    },
  },
};

const intent = () => ({ pluginId: 'fixture', revision: 1, isCurrent: () => true });
const request = { operationId: 'evaluate', input: { selectionText: 'hello' } };

function harness(send: () => Promise<Response>) {
  let state = approved;
  let url = new URL(origin);
  let resolves = 0;
  const adapter: PluginNetworkAdapter = {
    prepare: () => ({ url }),
    allowsUrl: candidate => candidate.pathname === '/',
    decode: bytes => ({ kind: 'text', text: new TextDecoder().decode(bytes) }),
  };
  const bridge = createNetworkBridge({
    policy: {
      getState: () => state,
      findManifest: () => manifest,
      manifestHash: () => 'fixture-hash',
    },
    getAdapter: () => adapter,
    readCredential: async () => undefined,
    resolve: async () => {
      resolves++;
      return ['8.8.8.8'];
    },
    makeTransport: () => ({ fetch: send, close: async () => {} }),
  });
  return {
    bridge,
    setState: (next: PluginPolicySnapshot) => {
      state = next;
    },
    setUrl: (next: string) => {
      url = new URL(next);
    },
    resolutions: () => resolves,
  };
}

test('Plugin bridge hard-denies missing intent, off switch, missing or expired consent, disabled plugin and unauthorized Origin', async () => {
  let sent = 0;
  const h = harness(async () => {
    sent++;
    return new Response('ok');
  });
  assert.deepEqual(await h.bridge.request({ ...intent(), isCurrent: () => false }, request), {
    ok: false,
    code: 'denied',
  });
  for (const state of [
    { ...approved, networkEnabled: false },
    { ...approved, disclaimer: null },
    { ...approved, disclaimer: { ...consent, version: 0 } },
    { ...approved, plugins: { fixture: { ...approved.plugins.fixture!, enabled: false } } },
    { ...approved, plugins: { fixture: { ...approved.plugins.fixture!, approval: undefined } } },
  ]) {
    h.setState(state);
    assert.equal((await h.bridge.request(intent(), request)).ok, false);
  }
  h.setState(approved);
  h.setUrl('https://wrong.example/');
  assert.deepEqual(await h.bridge.request(intent(), request), {
    ok: false,
    code: 'blocked-destination',
  });
  assert.equal(h.resolutions(), 0);
  assert.equal(sent, 0);
  const reused = intent();
  h.setUrl(origin);
  assert.deepEqual(await h.bridge.request(reused, request), {
    ok: true,
    value: { kind: 'text', text: 'ok' },
  });
  assert.equal((await h.bridge.request(reused, request)).ok, false);
  assert.equal(sent, 1);
});

test('Plugin bridge aborts on real streamed byte limits and renderer teardown', async () => {
  const over = harness(async () => new Response('123456789'));
  assert.deepEqual(await over.bridge.request(intent(), request), {
    ok: false,
    code: 'budget-exceeded',
  });
  let started!: () => void;
  const waiting = new Promise<void>(resolve => {
    started = resolve;
  });
  const slow = harness(
    async () =>
      new Response(
        new ReadableStream({
          start() {
            started();
          },
        }),
      ),
  );
  const pending = slow.bridge.request(intent(), request);
  await waiting;
  slow.bridge.abortAll();
  assert.deepEqual(await pending, { ok: false, code: 'aborted' });
});
