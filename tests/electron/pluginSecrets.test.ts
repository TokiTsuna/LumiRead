import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createDesktopLogger } from '../../electron/logger';
import { createSecretStore } from '../../electron/network/secretStore';

const target = { pluginId: 'translation', origin: 'https://service.example', slot: 'key' };
const authorize = ({ origin }: typeof target) =>
  origin === target.origin ? 'translation' : undefined;

test('Plugin credentials reject cross-Origin access and stay in memory without verified encryption', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'lumiread-secrets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const store = createSecretStore(dir, authorize);
  const other = { ...target, origin: 'https://other.example' };
  await assert.rejects(store.set(other, 'key'));
  assert.equal(await store.read(other), undefined);
  assert.equal((await store.set(target, 'key')).status, 'session-only');
  assert.equal(await store.read(target), 'key');
  assert.deepEqual(await store.listMeta([target, other]), [{ ...target, status: 'session-only' }]);
  assert.deepEqual(readdirSync(dir), []);
  assert.equal(await createSecretStore(dir, authorize).read(target), undefined);
});

test('Portable credential recovery preserves old ciphertext until a replacement is saved', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'lumiread-portable-secrets-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'service-secrets.enc');
  const crypto = (key: string) => ({
    available: async () => true,
    encrypt: async (plain: string) => Buffer.from(key + plain.split('').reverse().join('')),
    decrypt: async (cipher: Buffer) => {
      const text = cipher.toString();
      return text.startsWith(key)
        ? { status: 'ok' as const, value: text.slice(key.length).split('').reverse().join('') }
        : { status: 'unreadable' as const };
    },
  });
  const first = createSecretStore(dir, authorize, crypto('first:'));
  assert.equal((await first.set(target, 'old-key')).status, 'stored');
  const original = readFileSync(file, 'utf8');
  assert.doesNotMatch(original, /old-key/);
  const migrated = createSecretStore(dir, authorize, crypto('second:'));
  assert.equal((await migrated.meta(target)).status, 'needs-reentry');
  assert.equal(readFileSync(file, 'utf8'), original);
  assert.equal((await migrated.set(target, 'new-key')).status, 'stored');
  assert.equal(await migrated.read(target), 'new-key');
  assert.ok(readFileSync(file, 'utf8').includes(JSON.parse(original).records[0].ciphertext));
  await migrated.clearPlugin(target.pluginId);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {
    version: 1,
    records: [],
    isolated: [],
  });
});

test('Desktop logger redacts nested, formatted and URL credentials before writing', t => {
  const dir = mkdtempSync(join(tmpdir(), 'lumiread-redaction-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = createDesktopLogger(dir);
  log('URL https://user:loginsecret@service.example/path?%61pi_key=querysecret&visible=yes#frag', {
    headers: new Headers({ aUtHoRiZaTiOn: 'Bearer headsecret', Cookie: 'sid=cookiesecret' }),
    nested: [{ apiKey: 'nestedsecret', visible: 'visible-detail' }],
    error: new Error('Authorization: Basic errorsecret'),
  });
  log('API response %j', { refreshToken: 'refreshsecret', count: 1 });
  const entry = readFileSync(join(dir, 'lumiread.log'), 'utf8');
  assert.doesNotMatch(
    entry,
    /loginsecret|querysecret|headsecret|cookiesecret|nestedsecret|errorsecret|refreshsecret|#frag/,
  );
  assert.match(entry, /visible-detail/);
  assert.match(entry, /count/);
});
