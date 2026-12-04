import assert from 'node:assert/strict';
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createPluginPolicyStore } from '../../electron/network/policyStore';

test('Plugin policy commits consent and global enable atomically in the selected userData directory', async t => {
  const userData = mkdtempSync(join(tmpdir(), 'lumiread-policy-'));
  t.after(() => rmSync(userData, { recursive: true, force: true }));
  const store = await createPluginPolicyStore(userData);
  const initial = store.getState();
  assert.equal(initial.networkEnabled, false);
  assert.deepEqual(readdirSync(userData), []);
  const file = join(userData, 'plugins-policy.json');
  assert.throws(() => store.accept(0, initial.currentDisclaimerVersion, 'wrong-hash'));
  mkdirSync(file);
  assert.throws(() =>
    store.accept(0, initial.currentDisclaimerVersion, initial.currentDisclaimerHash),
  );
  assert.equal(store.getState().networkEnabled, false);
  assert.deepEqual(readdirSync(userData), ['plugins-policy.json']);
  rmSync(file, { recursive: true });
  store.accept(0, initial.currentDisclaimerVersion, initial.currentDisclaimerHash);
  const persisted = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(persisted.networkEnabled, true);
  assert.equal(persisted.disclaimer.hash, initial.currentDisclaimerHash);
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.throws(() => store.setNetworkEnabled(0, false));
  assert.equal((await createPluginPolicyStore(userData)).getState().networkEnabled, true);
  writeFileSync(
    file,
    JSON.stringify({ ...persisted, disclaimer: { ...persisted.disclaimer, version: 0 } }),
  );
  const obsolete = await createPluginPolicyStore(userData);
  assert.equal(obsolete.getState().networkEnabled, false);
  assert.throws(() => obsolete.setNetworkEnabled(1, true));
});
