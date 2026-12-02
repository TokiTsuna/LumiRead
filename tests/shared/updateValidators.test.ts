import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ChannelManifest, ChannelsIndex, UpdaterConfig } from '../../shared/updateContract';
import {
  isValidAssetRelativePath,
  isValidCheckIntervalHours,
  isValidCommitSha,
  isValidMirrorBaseUrl,
  parseChannelManifest,
  parseChannelsIndex,
  parseUpdaterConfig,
} from '../../shared/updateValidators';

const sha = '0123456789abcdef'.repeat(2) + '01234567';
const shortSha = sha.slice(0, 8);
const digest = 'e'.repeat(128);
const date = '2026-12-02T10:20:30.000Z';
const repo = 'TokiTsuna/LumiRead';
const channel = { branch: 'main', slug: 'main', tier: 'stable' } as const;
const ciBuild = { status: 'building', headSha: sha, shortHeadSha: shortSha } as const;

const index: ChannelsIndex = {
  schemaVersion: 1,
  repo,
  generatedAt: date,
  branches: [
    { ...channel, manifestSha512: digest, latestCommitSha: sha, publishedAt: date },
    { branch: 'dev', slug: 'dev', tier: 'dev', ciBuild },
  ],
};

const asset = {
  kind: 'nsis',
  platform: 'win32',
  arch: 'x64',
  relativePath: 'LumiRead-Setup-main-01234567.exe',
  sha512: digest,
  size: 12345,
} as const;
const commit = {
  sha,
  shortSha,
  subject: '更新',
  author: 'Author',
  committedAt: date,
  url: `https://github.com/${repo}/commit/${sha}`,
};
const manifest: ChannelManifest = {
  ...channel,
  schemaVersion: 1,
  repo,
  commitSha: sha,
  shortSha,
  appVersion: '1.4.0-beta.3',
  codename: 'Saga',
  buildTime: date,
  dbSchemaVersion: 3,
  backupSchemaVersion: 1,
  assets: [asset],
  recentCommits: [commit],
};

test('parses published and building channels and rejects malformed or conflicting entries', () => {
  assert.deepEqual(parseChannelsIndex(JSON.stringify(index)), index);
  assert.equal(parseChannelsIndex('{'), null);
  assert.equal(parseChannelsIndex({ ...index, schemaVersion: 2 }), null);
  assert.equal(parseChannelsIndex({ ...index, branches: Array(1) }), null);
  const polluted = JSON.stringify(index).replace(
    '"manifestSha512"',
    '"__proto__":{},"manifestSha512"',
  );
  assert.equal(parseChannelsIndex(polluted), null);
  for (const branch of [
    { ...index.branches[0], manifestSha512: 'not-a-digest' },
    { ...index.branches[0], slug: 'dev' },
    { ...channel, latestCommitSha: sha },
    { ...channel, ciBuild: { ...ciBuild, runUrl: 'https://evil.example/actions/runs/1' } },
    { ...channel, ciBuild: { ...ciBuild, shortHeadSha: '11111111' } },
  ]) {
    assert.equal(parseChannelsIndex({ ...index, branches: [branch] }), null);
  }
  assert.equal(
    parseChannelsIndex({ ...index, branches: [index.branches[0], index.branches[0]] }),
    null,
  );
});

test('parses a channel manifest and rejects untrusted asset paths and invalid metadata', () => {
  assert.deepEqual(parseChannelManifest(manifest), manifest);
  for (const value of [
    { ...manifest, repo: 'other/LumiRead' },
    { ...manifest, shortSha: 'ffffffff' },
    { ...manifest, buildTime: '2026-02-31T00:00:00Z' },
    { ...manifest, backupSchemaVersion: 0 },
    { ...manifest, assets: [{ ...asset, size: -1 }] },
    { ...manifest, assets: Array(1) },
    { ...manifest, assets: [{ ...asset, kind: 'mac-zip' }] },
    { ...manifest, assets: [{ ...asset, relativePath: '../outside.exe' }] },
    { ...manifest, assets: [{ ...asset, sha512: digest.toUpperCase() }] },
    { ...manifest, assets: [asset, asset] },
    { ...manifest, recentCommits: [{ ...commit, url: `https://evil.example/commit/${sha}` }] },
  ]) {
    assert.equal(parseChannelManifest(value), null);
  }
});

test('validates HTTPS mirrors and round-trips updater settings without exposing a token', () => {
  const config: UpdaterConfig = {
    branch: 'feature/reader',
    autoCheckOnLaunch: true,
    checkIntervalHours: 24,
    mirrorBaseUrl: 'https://mirror.example/updates',
    mirrorMode: 'full-mirror',
    skippedCommitSha: sha,
    hasGitHubToken: true,
    lastCheckedAt: date,
  };
  assert.deepEqual(
    parseUpdaterConfig(JSON.stringify({ ...config, githubToken: 'secret' })),
    config,
  );
  assert.deepEqual(
    parseUpdaterConfig({
      ...config,
      branch: null,
      mirrorBaseUrl: null,
      mirrorMode: 'direct',
      skippedCommitSha: null,
      lastCheckedAt: null,
    }),
    {
      ...config,
      branch: null,
      mirrorBaseUrl: null,
      mirrorMode: 'direct',
      skippedCommitSha: null,
      lastCheckedAt: null,
    },
  );
  for (const value of [
    'http://mirror.example',
    'https://u:p@mirror.example',
    'https://mirror.example/?token=1',
    'https://mirror.example/#x',
    'https://mirror.example\\other',
    'https:///mirror.example',
    ' https://mirror.example',
  ]) {
    assert.equal(isValidMirrorBaseUrl(value), false, value);
    assert.equal(parseUpdaterConfig({ ...config, mirrorBaseUrl: value }), null);
  }
  assert.equal(isValidMirrorBaseUrl(config.mirrorBaseUrl), true);
  assert.equal(parseUpdaterConfig({ ...config, branch: '-option' }), null);
  assert.equal(parseUpdaterConfig({ ...config, checkIntervalHours: 12 }), null);
  assert.equal(parseUpdaterConfig({ ...config, skippedCommitSha: 'bad' }), null);
  assert.deepEqual([6, 24, 168, '24', 12].map(isValidCheckIntervalHours), [
    true,
    true,
    true,
    false,
    false,
  ]);
  assert.equal(isValidCommitSha(sha), true);
  assert.equal(isValidCommitSha(`${sha}\n`), false);
  assert.equal(isValidCommitSha(shortSha), false);
});

test('accepts safe relative asset paths across platforms', () => {
  for (const value of ['LumiRead.exe', 'assets/x64/LumiRead-1.2.3.exe']) {
    assert.equal(isValidAssetRelativePath(value), true, value);
  }
  for (const value of [
    '',
    '/abs',
    '//server/share',
    'C:/file.exe',
    'dir\\file.exe',
    '../a',
    'a/./b',
    'a//b',
    'a/../b',
    '%2e%2e/file.exe',
    'a?x',
    'a#x',
    'nul.exe',
    'dir./file.exe',
    'file.exe\n',
  ]) {
    assert.equal(isValidAssetRelativePath(value), false, value);
  }
});
