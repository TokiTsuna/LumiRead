import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { test } from 'node:test';
import {
  createUpdateFetch,
  isAllowedUpdateLink,
  parseVerifiedManifest,
  verifyUpdateSignature,
} from '../../electron/updatePolicy';

test('rejects private IP spellings, DNS answers, and unsafe redirect destinations', async () => {
  let calls = 0;
  const fetch = createUpdateFetch(
    async () => {
      calls++;
      return new Response();
    },
    async () => ['8.8.8.8', '192.168.0.1'],
  );
  for (const url of [
    'http://mirror.example',
    'https://name:password@mirror.example',
    'https://0x7f000001',
    'https://[::ffff:127.0.0.1]',
    'https://169.254.169.254',
    'https://[fe80::1]',
    'https://localhost.',
    'https://mirror.example',
  ]) {
    await assert.rejects(fetch(url), { code: 'invalid-url' });
  }
  assert.equal(calls, 0);
  const redirect = createUpdateFetch(
    async () => new Response(null, { status: 302, headers: { location: 'file:///private' } }),
  );
  await assert.rejects(redirect('https://github.com/'), { code: 'invalid-url' });
});

test('manual redirects strip Authorization on the first cross-origin hop and allow at most five hops', async () => {
  const seen: Array<[string, string | null]> = [];
  const fetch = createUpdateFetch(async (url, init) => {
    assert.equal(init?.redirect, 'manual');
    seen.push([url, new Headers(init?.headers).get('Authorization')]);
    const next = [
      '/next',
      'https://release-assets.githubusercontent.com/asset',
      'https://api.github.com/done',
    ][seen.length - 1];
    return next
      ? new Response(null, { status: 302, headers: { location: next } })
      : new Response('ok');
  });
  assert.equal(
    await (
      await fetch('https://api.github.com/start', { headers: { authorization: 'Bearer token' } })
    ).text(),
    'ok',
  );
  assert.deepEqual(
    seen.map(([, token]) => token),
    ['Bearer token', 'Bearer token', null, null],
  );
  const loop = createUpdateFetch(
    async () => new Response(null, { status: 301, headers: { location: '/again' } }),
  );
  await assert.rejects(loop('https://github.com/start'), { code: 'invalid-url' });
});

test('verifies exact metadata bytes, fails closed for mirrors and rejects cross-channel replay', () => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const sha = 'ab'.repeat(20);
  const repo = 'TokiTsuna/LumiRead';
  const date = '2026-12-02T00:00:00Z';
  const json = JSON.stringify({
    schemaVersion: 1,
    repo,
    branch: 'main',
    slug: 'main',
    tier: 'stable',
    commitSha: sha,
    shortSha: sha.slice(0, 8),
    appVersion: '1.0.0',
    codename: 'Saga',
    buildTime: date,
    dbSchemaVersion: 3,
    backupSchemaVersion: 1,
    assets: [
      {
        platform: 'win32',
        arch: 'x64',
        kind: 'nsis',
        relativePath: 'LumiRead.exe',
        sha512: 'a'.repeat(128),
        size: 1,
      },
    ],
    recentCommits: [
      {
        sha,
        shortSha: sha.slice(0, 8),
        author: 'Author',
        subject: 'Update',
        committedAt: date,
        url: `https://github.com/${repo}/commit/${sha}`,
      },
    ],
  });
  const signature = sign(null, Buffer.from(json), privateKey).toString('base64');
  assert.equal(verifyUpdateSignature(json, signature, 'direct', publicKey), true);
  assert.equal(verifyUpdateSignature(`${json} `, signature, 'direct', publicKey), false);
  assert.equal(verifyUpdateSignature(json, null, 'full-mirror', null), false);
  assert.equal(verifyUpdateSignature(json, null, 'hybrid-assets-only', null), false);
  assert.equal(verifyUpdateSignature(json, null, 'direct', null), true);
  assert.equal(parseVerifiedManifest(json, 'main', 'main').commitSha, sha);
  assert.throws(() => parseVerifiedManifest(json, 'dev', 'dev'), { code: 'invalid-metadata' });
  assert.throws(
    () =>
      parseVerifiedManifest(
        json.replace('"slug":"main"', '"slug":"main","channelId":"dev"'),
        'main',
        'main',
      ),
    { code: 'invalid-metadata' },
  );
  assert.throws(
    () => parseVerifiedManifest(json.replace('LumiRead.exe', '../LumiRead.exe'), 'main', 'main'),
    { code: 'invalid-metadata' },
  );
  assert.equal(isAllowedUpdateLink(`https://github.com/${repo}/compare/a...b`), true);
  assert.equal(isAllowedUpdateLink(`https://github.com/${repo}/../other`), false);
  assert.equal(isAllowedUpdateLink(`https://github.com.evil/${repo}/actions/runs/1`), false);
});
