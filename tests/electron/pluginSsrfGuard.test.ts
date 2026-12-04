import assert from 'node:assert/strict';
import test from 'node:test';
import { followPluginRedirects, resolvePluginDestination } from '../../electron/network/ssrfGuard';

const publicDns = async () => ['8.8.8.8', '2606:4700::1111'];
const approve = () => true;

test('Plugin destinations reject nonpublic IPv4, IPv6, mapped addresses and mixed DNS results', async () => {
  for (const address of [
    '127.1.2.3',
    '10.0.0.1',
    '172.16.0.1',
    '192.168.1.20',
    '169.254.169.254',
    '100.64.0.1',
    '192.0.2.9',
    '198.18.0.1',
    '240.1.2.3',
    '::1',
    '::',
    'fc00::1',
    'fe80::1',
    '2001:db8::1',
    '::ffff:127.0.0.1',
    '::ffff:a9fe:a9fe',
    '64:ff9b::7f00:1',
  ]) {
    await assert.rejects(
      resolvePluginDestination(new URL('https://service.example'), async () => [
        '8.8.8.8',
        address,
      ]),
      { code: 'blocked-destination' },
    );
  }
  const target = await resolvePluginDestination(new URL('https://service.example'), publicDns);
  assert.deepEqual(target.addresses, ['8.8.8.8', '2606:4700::1111']);
  const local = new URL('http://127.0.0.1:8090/');
  await assert.rejects(resolvePluginDestination(local, publicDns));
  assert.deepEqual((await resolvePluginDestination(local, publicDns, local.origin)).addresses, [
    '127.0.0.1',
  ]);
  await assert.rejects(
    resolvePluginDestination(
      new URL('http://169.254.169.254'),
      publicDns,
      'http://169.254.169.254',
    ),
  );
});

test('Plugin redirects are rechecked, strip credentials across Origins and stop after five jumps', async () => {
  const url = new URL('https://service.example/start');
  const headers = new Headers({
    Authorization: 'Bearer key',
    Cookie: 'test=key',
    'x-api-key': 'key',
    Accept: '*/*',
  });
  const calls: string[] = [];
  const response = await followPluginRedirects(
    url,
    { headers },
    {
      resolve: publicDns,
      approve,
      async fetch(target, init) {
        calls.push(target.url.origin);
        assert.equal(init.credentials, 'omit');
        assert.equal(init.redirect, 'manual');
        if (calls.length === 1)
          return new Response(null, {
            status: 302,
            headers: { location: 'https://other.example/path?token=value' },
          });
        assert.equal(new Headers(init.headers).get('authorization'), null);
        assert.equal(new Headers(init.headers).get('cookie'), null);
        assert.equal(new Headers(init.headers).get('x-api-key'), null);
        assert.equal(new Headers(init.headers).get('accept'), '*/*');
        assert.equal(target.url.search, '');
        return new Response('done');
      },
    },
  );
  assert.equal(await response.text(), 'done');
  let attempts = 0;
  for (const internal of ['https://169.254.169.254/', 'https://[::ffff:7f00:1]/']) {
    await assert.rejects(
      followPluginRedirects(
        url,
        {},
        {
          resolve: publicDns,
          approve,
          async fetch() {
            attempts++;
            return new Response(null, { status: 302, headers: { location: internal } });
          },
        },
      ),
      { code: 'blocked-destination' },
    );
  }
  assert.equal(attempts, 2);
  attempts = 0;
  await assert.rejects(
    followPluginRedirects(
      url,
      {},
      {
        resolve: publicDns,
        approve,
        async fetch() {
          return new Response(null, { status: 302, headers: { location: '/hop-' + ++attempts } });
        },
      },
    ),
    { code: 'blocked-destination' },
  );
  assert.equal(attempts, 6);
});
