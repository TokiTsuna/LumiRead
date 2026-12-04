import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { SettingsExtensionsTab } from '@/components/settings/SettingsExtensionsTab';
import { createDomHarness } from '../helpers/jsdomHarness';
import type { PluginPolicySnapshot } from '../../shared/pluginPolicyContract';

test('Web extensions remain read-only and offer the local backup entry', async t => {
  const dom = await createDomHarness();
  t.after(() => dom.close());
  let opened = false;
  await dom.render(
    createElement(SettingsExtensionsTab, {
      onOpenBackup: () => {
        opened = true;
      },
    }),
  );
  assert.match(dom.container.textContent ?? '', /仅在 Electron 桌面端/);
  assert.equal(dom.container.querySelector('[role="switch"]'), null);
  const backup = dom.container.querySelector('button');
  assert.ok(backup);
  await dom.run(() => backup.click());
  assert.equal(opened, true);
});

test('Extension settings require an explicit disclaimer check and submit one composite IPC', async t => {
  const dom = await createDomHarness();
  t.after(() => dom.close());
  const state: PluginPolicySnapshot = {
    revision: 0,
    networkEnabled: false,
    disclaimer: null,
    disclaimerCurrent: false,
    currentDisclaimerVersion: 1,
    currentDisclaimerHash: 'hash',
    plugins: {},
    storageIssue: false,
  };
  const calls: unknown[] = [];
  const api = {
    getState: async () => ({ ok: true, value: state }),
    acceptDisclaimerAndEnable: async (value: unknown) => {
      calls.push(value);
      return {
        ok: true,
        value: { ...state, revision: 1, networkEnabled: true, disclaimerCurrent: true },
      };
    },
  };
  Object.defineProperty(dom.window, 'electronAPI', { value: { plugins: api }, configurable: true });
  await dom.render(createElement(SettingsExtensionsTab, { onOpenBackup: () => {} }));
  const toggle = dom.container.querySelector<HTMLButtonElement>('[role="switch"]');
  assert.ok(toggle);
  await dom.run(async () => {
    toggle.click();
    await import('@/components/settings/NetworkDisclaimerModal');
  });
  const dialog = dom.document.querySelector('[data-modal="network-disclaimer"]');
  assert.ok(dialog);
  const confirm = Array.from(dialog.querySelectorAll('button')).find(
    button => button.textContent === '同意并开启',
  );
  assert.ok(confirm?.disabled);
  assert.equal(toggle.getAttribute('aria-checked'), 'false');
  assert.deepEqual(calls, []);
  const checkbox = dialog.querySelector<HTMLInputElement>('input[type="checkbox"]');
  assert.ok(checkbox);
  await dom.run(() => checkbox.click());
  assert.equal(confirm.disabled, false);
  await dom.run(() => confirm.click());
  assert.deepEqual(calls, [{ revision: 0, version: 1, hash: 'hash' }]);
  assert.equal(toggle.getAttribute('aria-checked'), 'true');
});
