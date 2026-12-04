import assert from 'node:assert/strict';
import test from 'node:test';
import { createPluginRegistry, type LumiPluginModule } from '@/plugins/registry';
import type { PluginPermissionManifest } from '../../shared/pluginManifest';
import type { PluginPolicySnapshot } from '../../shared/pluginPolicyContract';

const manifest: PluginPermissionManifest = {
  manifestVersion: 1,
  pluginId: 'fixture',
  displayName: 'Fixture',
  version: '1',
  status: 'available',
  networkScope: { tier: 'local-only' },
  dataEgress: [],
  credentialNamespace: null,
  maxResponseBytes: 0,
  requiredCapabilities: ['commands'],
  operations: [],
};

const offline: PluginPolicySnapshot = {
  revision: 0,
  networkEnabled: false,
  disclaimer: null,
  disclaimerCurrent: false,
  currentDisclaimerVersion: 1,
  currentDisclaimerHash: 'hash',
  plugins: {},
  storageIssue: false,
};
const enabled: PluginPolicySnapshot = {
  ...offline,
  revision: 1,
  plugins: {
    fixture: {
      enabled: true,
      config: {},
      approval: { manifestHash: 'test-hash', capabilities: ['commands'] },
    },
  },
};

test('Plugin registry loads zero modules on cold start and tears down slots, requests and disposers in order', async () => {
  const events: string[] = [];
  const module: LumiPluginModule = {
    manifest,
    activate(host) {
      host.register('commands', { id: 'open', label: 'Open', operationId: 'open' });
      host.signal.addEventListener('abort', () => {
        events.push('abort');
      });
      host.disposables.add(() => {
        events.push('first');
      });
      host.disposables.add(() => {
        events.push('second');
        throw new Error('disposal failed');
      });
    },
    deactivate() {
      events.push('deactivate');
    },
  };
  const registry = createPluginRegistry([
    {
      manifest,
      async load() {
        events.push('load');
        return module;
      },
    },
  ]);
  assert.deepEqual(registry.store.getState().slots.commands, []);
  await registry.sync(offline);
  assert.deepEqual(events, []);
  await Promise.all([registry.sync(enabled), registry.sync(enabled)]);
  assert.equal(registry.store.getState().slots.commands.length, 1);
  await registry.sync({ ...offline, revision: 2 });
  assert.deepEqual(registry.store.getState().slots.commands, []);
  assert.deepEqual(events, ['load', 'abort', 'deactivate', 'second', 'first']);
  await registry.sync(enabled);
  assert.deepEqual(registry.store.getState().slots.commands, []);
});

test('Plugin registry discards a late loader and never publishes a failed activation', async () => {
  let finish!: (value: LumiPluginModule) => void;
  const late = new Promise<LumiPluginModule>(resolve => {
    finish = resolve;
  });
  let activated = 0;
  let freed = 0;
  const registry = createPluginRegistry([{ manifest, load: () => late }]);
  const pending = registry.sync(enabled);
  await registry.sync({ ...offline, revision: 2 });
  finish({
    manifest,
    activate() {
      activated++;
    },
    deactivate() {},
  });
  await pending;
  assert.equal(activated, 0);
  const failed = createPluginRegistry([
    {
      manifest,
      async load() {
        return {
          manifest,
          activate(host) {
            host.register('commands', { id: 'open', label: 'Open', operationId: 'open' });
            host.disposables.add(() => {
              freed++;
            });
            throw new Error('activation failed');
          },
          deactivate() {
            freed++;
          },
        };
      },
    },
  ]);
  await failed.sync(enabled);
  assert.deepEqual(failed.store.getState().slots.commands, []);
  assert.equal(freed, 2);
  assert.equal(failed.store.getState().plugins[0]?.phase, 'failed');
});
