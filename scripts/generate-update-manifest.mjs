#!/usr/bin/env node
import { createHash, createPrivateKey, sign } from 'node:crypto';
import {
  createReadStream,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { UPDATE_DOCUMENT_VERSION, UPDATE_REPOSITORY } from '../shared/updateContract.ts';
import { parseChannelManifest, parseChannelsIndex } from '../shared/updateValidators.ts';
import { git, prepareChannelMeta } from './prepare-channel-meta.mjs';

export function updateSigningKey({ required = false } = {}) {
  const value = process.env.LUMIREAD_UPDATE_SIGNING_KEY?.trim();
  if (!value) {
    if (required)
      throw new Error('LUMIREAD_UPDATE_SIGNING_KEY is required to publish update metadata');
    return null;
  }
  const decoded = Buffer.from(value, 'base64');
  const key = value.startsWith('-----BEGIN ')
    ? createPrivateKey(value.replaceAll('\\n', '\n'))
    : decoded.toString('ascii', 0, 11) === '-----BEGIN '
      ? createPrivateKey(decoded)
      : createPrivateKey({ key: decoded, format: 'der', type: 'pkcs8' });
  if (key.asymmetricKeyType !== 'ed25519')
    throw new Error('Expected an Ed25519 update signing key');
  return key;
}

function writeSignedJson(outputDir, name, document, key) {
  mkdirSync(outputDir, { recursive: true });
  const json = Buffer.from(`${JSON.stringify(document, null, 2)}\n`);
  const signature = path.join(outputDir, `${name}.sig`);
  writeFileSync(path.join(outputDir, name), json);
  if (key) writeFileSync(signature, `${sign(null, json, key).toString('base64')}\n`);
  else rmSync(signature, { force: true });
}

function recentCommits(head) {
  const fields = git(['log', '-z', '-30', '--format=%H%x00%s%x00%an%x00%cI', head, '--']).split(
    '\0',
  );
  if (fields.at(-1) === '') fields.pop();
  if (fields.length % 4 !== 0) throw new Error('Git returned an invalid commit snapshot');
  const clean = (text, limit) => text.replace(/\p{Cc}/gu, ' ').slice(0, limit);
  const commits = [];
  for (let i = 0; i < fields.length; i += 4) {
    const [sha, subject, author, date] = fields.slice(i, i + 4);
    commits.push({
      sha,
      shortSha: sha.slice(0, 8),
      subject: clean(subject, 2048),
      author: clean(author, 512),
      committedAt: new Date(date).toISOString(),
      url: `https://github.com/${UPDATE_REPOSITORY}/commit/${sha}`,
    });
  }
  return commits;
}

function assetTarget(name, { slug, shortSha }) {
  const ext = path.extname(name);
  const stem = name.slice(0, name.length - ext.length);
  const suffix = `-${slug}-${shortSha}`;
  if (!stem.endsWith(suffix)) return null;
  const prefix = stem.slice(0, -suffix.length);
  if (ext === '.exe') {
    if (prefix.startsWith('LumiRead-Setup-'))
      return { platform: 'win32', arch: 'x64', kind: 'nsis' };
    if (prefix.startsWith('LumiRead-Portable-'))
      return { platform: 'win32', arch: 'x64', kind: 'portable' };
  }
  const arch = /^LumiRead-.+-(arm64|x64)$/.exec(prefix)?.[1];
  if (arch && (ext === '.dmg' || ext === '.zip')) {
    return { platform: 'darwin', arch, kind: ext === '.dmg' ? 'mac-dmg' : 'mac-zip' };
  }
  return null;
}

export async function hashFile(file, algorithm) {
  const hash = createHash(algorithm);
  for await (const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

async function collectAssets(assetDir, meta) {
  const assets = [];
  for (const entry of readdirSync(assetDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const target = assetTarget(entry.name, meta);
    if (!target || !entry.isFile()) continue;
    const file = path.join(assetDir, entry.name);
    assets.push({
      ...target,
      relativePath: entry.name,
      size: statSync(file).size,
      sha512: await hashFile(file, 'sha512'),
    });
  }
  return assets;
}

async function generateManifest(assetDir, outputDir, key, requireComplete) {
  const meta = prepareChannelMeta();
  if (git(['rev-parse', 'HEAD']) !== meta.commitSha)
    throw new Error('Build SHA differs from the source checkout');
  const assets = await collectAssets(assetDir, meta);
  if (requireComplete && assets.length !== 6)
    throw new Error('Expected both Windows assets and both macOS assets for each architecture');
  const manifest = {
    schemaVersion: UPDATE_DOCUMENT_VERSION,
    ...meta,
    assets,
    recentCommits: recentCommits(meta.commitSha),
  };
  if (!parseChannelManifest(manifest))
    throw new Error('Generated channel manifest failed validation');
  writeSignedJson(outputDir, 'manifest.json', manifest, key);
  writeFileSync(
    path.join(outputDir, 'SHA512SUMS.txt'),
    assets.map(asset => `${asset.sha512}  ${asset.relativePath}\n`).join(''),
  );
}

export function generateChannelsIndex(branches, outputDir, key) {
  const index = {
    schemaVersion: UPDATE_DOCUMENT_VERSION,
    repo: UPDATE_REPOSITORY,
    generatedAt: new Date().toISOString(),
    branches: [...branches].sort((a, b) => a.slug.localeCompare(b.slug)),
  };
  if (!parseChannelsIndex(index)) throw new Error('Generated channel index failed validation');
  writeSignedJson(outputDir, 'channels.json', index, key);
}

async function main() {
  const { values } = parseArgs({
    options: {
      mode: { type: 'string', default: 'manifest' },
      'asset-dir': { type: 'string', default: 'release' },
      'output-dir': { type: 'string', default: 'release' },
      input: { type: 'string' },
      'require-complete': { type: 'boolean' },
      'require-signature': { type: 'boolean' },
    },
  });
  const key = updateSigningKey({ required: values['require-signature'] });
  if (values.mode === 'manifest') {
    await generateManifest(
      values['asset-dir'],
      values['output-dir'],
      key,
      values['require-complete'],
    );
  } else if (values.mode === 'index' && values.input) {
    generateChannelsIndex(
      JSON.parse(readFileSync(values.input, 'utf8')),
      values['output-dir'],
      key,
    );
  } else {
    throw new Error('Expected --mode manifest or --mode index --input <branch-summaries.json>');
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) await main();
