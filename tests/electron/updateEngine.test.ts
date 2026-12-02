import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { branchToChannelSlug, getUpdateBranchTier } from '../../shared/channelSlug';
import {
  UPDATE_REPOSITORY,
  type BuildInfo,
  type ChannelManifest,
  type ChannelsIndex,
} from '../../shared/updateContract';
import { createUpdateEngine } from '../../electron/updateEngine';
import { createUpdateStorage } from '../../electron/updateStorage';

const date = '2026-12-02T00:00:00Z';
const current = 'a'.repeat(40);
const published = 'b'.repeat(40);
const head = 'c'.repeat(40);
const file = Buffer.from('LumiRead asset');
const sha512 = (bytes: string | Buffer) => createHash('sha512').update(bytes).digest('hex');
const web = `https://github.com/${UPDATE_REPOSITORY}`;
const local: BuildInfo = {
  appVersion: '1.0.0',
  codename: 'Saga',
  commitSha: current,
  shortSha: current.slice(0, 8),
  branch: 'main',
  buildTime: date,
  repo: UPDATE_REPOSITORY,
  electronVersion: '43',
  platform: 'win32',
  arch: 'x64',
  distributionKind: 'nsis',
  canCheckAndDownload: true,
  installMode: 'restart-now',
  dbSchemaVersion: 3,
  backupSchemaVersion: 1,
};

function fixture(branch = 'main', commitSha = published) {
  const slug = branchToChannelSlug(branch);
  const tier = getUpdateBranchTier(branch);
  const manifest: ChannelManifest = {
    schemaVersion: 1,
    repo: UPDATE_REPOSITORY,
    branch,
    slug,
    tier,
    commitSha,
    shortSha: commitSha.slice(0, 8),
    appVersion: '1.0.1',
    codename: 'Saga',
    buildTime: date,
    dbSchemaVersion: 2,
    backupSchemaVersion: 1,
    assets: [
      {
        platform: 'win32',
        arch: 'x64',
        kind: 'nsis',
        relativePath: 'asset.exe',
        size: file.length,
        sha512: sha512(file),
      },
    ],
    recentCommits: [...new Set([commitSha, current])].map(sha => ({
      sha,
      shortSha: sha.slice(0, 8),
      subject: 'reader',
      author: 'a',
      committedAt: date,
      url: `${web}/commit/${sha}`,
    })),
  };
  const body = JSON.stringify(manifest);
  const index: ChannelsIndex = {
    schemaVersion: 1,
    repo: UPDATE_REPOSITORY,
    generatedAt: date,
    branches: [
      {
        branch,
        slug,
        tier,
        latestCommitSha: commitSha,
        publishedAt: date,
        manifestSha512: sha512(body),
        ciBuild: {
          status: 'building',
          headSha: head,
          shortHeadSha: head.slice(0, 8),
          runUrl: `${web}/actions/runs/12`,
        },
      },
    ],
  };
  return { manifest, body, index };
}

type Options = Parameters<typeof createUpdateEngine>[0];
async function setup(t: TestContext, options: Partial<Options> = {}) {
  const tmp = await mkdtemp(path.join(tmpdir(), 'lumiread-engine-'));
  t.after(() => rm(tmp, { recursive: true, force: true }));
  const storage = createUpdateStorage(
    tmp,
    {
      isEncryptionAvailable: () => false,
      encryptString: Buffer.from,
      decryptString: b => b.toString(),
    },
    'win32',
  );
  const { body, index } = fixture();
  const engine = createUpdateEngine({
    storage,
    getBuildInfo: () => local,
    isOnline: () => true,
    publicKey: null,
    fetchImpl: async url =>
      url.endsWith('channels.json')
        ? Response.json(index)
        : url.endsWith('manifest.json')
          ? new Response(body)
          : new Response(file),
    ...options,
  });
  return { engine, storage };
}

test('returns an independent CI status and DB downgrade information with an available update', async t => {
  const { engine } = await setup(t);
  const result = await engine.checkForUpdates();
  assert.equal(result.status, 'update-available');
  assert.equal(result.ciBuild?.headSha, head);
  assert.equal(result.schemaDowngradeRequired, true);
  assert.equal(result.changelogSource, 'manifest-slice');
  assert.equal(result.changelog.length, 1);
});

test('supports zero-download branch switching and offers main for a deleted channel', async t => {
  const { body, index } = fixture('dev', current);
  const { engine } = await setup(t, {
    fetchImpl: async url =>
      url.endsWith('channels.json') ? Response.json(index) : new Response(body),
  });
  assert.deepEqual(await engine.checkForUpdates(), {
    status: 'channel-deleted',
    branch: 'main',
    fallbackBranch: 'main',
  });
  await engine.setConfig({ branch: 'dev' });
  const result = await engine.checkForUpdates();
  assert.equal(result.status, 'branch-switch');
  assert.equal(result.zeroDownload, true);
});

test('revalidates cached ETags and retries a bad signature once without HTTP cache', async t => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  const { index } = fixture();
  const body = JSON.stringify(index);
  const signature = sign(null, Buffer.from(body), privateKey).toString('base64');
  const waits: number[] = [];
  const choices: Array<[RequestCache | undefined, string | null]> = [];
  let sigAttempts = 0;
  const { engine } = await setup(t, {
    publicKey,
    delay: async ms => {
      waits.push(ms);
    },
    fetchImpl: async (url, init) => {
      if (url.endsWith('.sig')) return new Response(++sigAttempts === 1 ? 'bad' : signature);
      const tag = new Headers(init?.headers).get('If-None-Match');
      choices.push([init?.cache, tag]);
      return tag
        ? new Response(null, { status: 304 })
        : new Response(body, { headers: { ETag: '"phase2"' } });
    },
  });
  assert.equal((await engine.listBranches()).length, 1);
  assert.equal((await engine.listBranches()).length, 1);
  assert.deepEqual(waits, [1500]);
  assert.deepEqual(
    choices.map(entry => entry[1]),
    [null, null, '"phase2"'],
  );
  assert.equal(choices[1][0], 'no-store');
  assert.equal(sigAttempts, 2);
});

test('persists API rate-limit cooldown and leaves the static branch check usable', async t => {
  const source = fixture();
  let count = 0;
  const { engine, storage } = await setup(t, {
    now: () => Date.parse(date),
    fetchImpl: async url => {
      if (url.startsWith('https://api.github.com/')) {
        count++;
        return new Response(null, {
          status: 403,
          headers: { 'X-RateLimit-Remaining': '0', 'Retry-After': '60' },
        });
      }
      return url.endsWith('channels.json')
        ? Response.json(source.index)
        : new Response(source.body);
    },
  });
  assert.equal((await engine.checkForUpdates({ forceRefresh: true })).status, 'update-available');
  assert.equal((await storage.readCache()).rateLimitResetAt, Date.parse(date) + 60_000);
  assert.equal((await engine.checkForUpdates({ forceRefresh: true })).status, 'update-available');
  assert.equal(count, 1);
});

test('aborts an oversized body and removes a wrong SHA-512 partial', async t => {
  const source = fixture();
  let data = Buffer.alloc(file.length + 1, 2);
  const { engine, storage } = await setup(t, {
    fetchImpl: async url => {
      if (url.endsWith('channels.json')) return Response.json(source.index);
      if (url.endsWith('manifest.json')) return new Response(source.body);
      return new Response(data, { headers: { 'Content-Length': String(file.length) } });
    },
  });
  assert.equal((await engine.checkForUpdates()).status, 'update-available');
  assert.equal((await engine.downloadUpdate()).status, 'error');
  assert.deepEqual(await readdir(storage.stagingDir), []);
  data = Buffer.alloc(file.length, 3);
  const result = await engine.downloadUpdate();
  assert.equal(result.status, 'error');
  assert.equal(result.code, 'integrity');
  assert.deepEqual(await readdir(storage.stagingDir), []);
});

test('resumes a cancelled transfer at the bytes already written and verifies the resulting asset', async t => {
  const source = fixture();
  const ranges: Array<string | null> = [];
  const offset = 5;
  let tick = Date.parse(date);
  let cancel = () => {};
  const { engine, storage } = await setup(t, {
    now: () => (tick += 200),
    onProgress(progress) {
      if (ranges.length === 1 && progress.receivedBytes === offset) cancel();
    },
    fetchImpl: async (url, init) => {
      if (url.endsWith('channels.json')) return Response.json(source.index);
      if (url.endsWith('manifest.json')) return new Response(source.body);
      const range = new Headers(init?.headers).get('range');
      ranges.push(range);
      if (range)
        return new Response(file.subarray(offset), {
          status: 206,
          headers: { 'Content-Range': `bytes ${offset}-${file.length - 1}/${file.length}` },
        });
      return new Response(
        new ReadableStream({
          start(stream) {
            stream.enqueue(file.subarray(0, offset));
          },
        }),
      );
    },
  });
  cancel = engine.cancelDownload;
  await engine.checkForUpdates();
  const cancelled = await engine.downloadUpdate();
  assert.equal(cancelled.status, 'error');
  assert.equal(cancelled.code, 'cancelled');
  assert.match((await readdir(storage.stagingDir))[0], /\.part$/);
  assert.equal((await engine.downloadUpdate()).status, 'staged');
  assert.deepEqual(ranges, [null, `bytes=${offset}-`]);
  assert.match((await readdir(storage.stagingDir))[0], /\.exe$/);
});

test('force refresh verifies that the live HEAD is ahead and falls back to GitHub Compare outside the manifest window', async t => {
  const source = fixture();
  const live = 'd'.repeat(40);
  source.manifest.recentCommits.pop();
  const body = JSON.stringify(source.manifest);
  source.index.branches[0].manifestSha512 = sha512(body);
  const { engine } = await setup(t, {
    fetchImpl: async url => {
      if (url.endsWith('channels.json')) return Response.json(source.index);
      if (url.endsWith('manifest.json')) return new Response(body);
      if (url.endsWith('/branches/main')) return Response.json({ commit: { sha: live } });
      if (url.endsWith(`/compare/${published}...${live}?per_page=1`))
        return Response.json({ status: 'ahead' });
      assert.ok(url.endsWith(`/compare/${current}...${published}`));
      return Response.json({
        status: 'ahead',
        commits: [
          {
            sha: published,
            html_url: `${web}/commit/${published}`,
            commit: { author: { name: 'Author' }, committer: { date }, message: 'Update\n\nBody' },
          },
        ],
      });
    },
  });
  const result = await engine.checkForUpdates({ forceRefresh: true });
  assert.equal(result.status, 'update-available');
  assert.equal(result.ciBuild?.headSha, live);
  assert.equal(result.changelogSource, 'github-compare');
  assert.equal(result.changelog[0].subject, 'Update');
  assert.equal(result.compareUrl, `${web}/compare/${current}...${published}`);
});
