#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import { parseArgs } from 'node:util';
import { isValidGitBranchName } from '../shared/channelSlug.ts';
import { UPDATE_REPOSITORY } from '../shared/updateContract.ts';
import { parseChannelManifest } from '../shared/updateValidators.ts';
import { generateChannelsIndex, hashFile, updateSigningKey } from './generate-update-manifest.mjs';
import { channelIdentity } from './prepare-channel-meta.mjs';

const repoApi = `repos/${UPDATE_REPOSITORY}`;
const manifestFiles = ['SHA512SUMS.txt', 'manifest.json.sig', 'manifest.json'];
const indexFiles = ['channels.json.sig', 'channels.json'];

function gh(args) {
  return execFileSync('gh', args, {
    encoding: 'buffer',
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, GH_REPO: UPDATE_REPOSITORY },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function api(args, { allowMissing = false } = {}) {
  try {
    return gh(['api', ...args]);
  } catch (error) {
    if (allowMissing && /\(HTTP 404\)/.test(error.stderr?.toString())) return null;
    throw error;
  }
}

function pages(endpoint) {
  return JSON.parse(api(['--paginate', '--slurp', `${repoApi}/${endpoint}`]));
}

function listReleases() {
  return pages('releases?per_page=100').flat();
}

function listAssets(release) {
  return pages(`releases/${release.id}/assets?per_page=100`).flat();
}

function readAsset(asset, options) {
  return api(
    [`${repoApi}/releases/assets/${asset.id}`, '-H', 'Accept: application/octet-stream'],
    options,
  );
}

function deleteAsset(asset) {
  api(['--method', 'DELETE', `${repoApi}/releases/assets/${asset.id}`], { allowMissing: true });
}

function branchTip(branch) {
  const data = api([`${repoApi}/git/ref/heads/${branch}`], { allowMissing: true });
  return data ? JSON.parse(data).object.sha : null;
}

function isAncestor(base, head) {
  if (!base || !head || base === head) return false;
  const data = api([`${repoApi}/compare/${base}...${head}`]);
  return JSON.parse(data).status === 'ahead';
}

function canPublishCommit(branch, commitSha) {
  const head = branchTip(branch);
  return head === commitSha || (branch === 'main' && isAncestor(commitSha, head));
}

function releaseTitle(branch) {
  return `LumiRead channel ${branch}`;
}

async function getDraftOrRelease(tag, title, target) {
  const release = listReleases().find(entry => entry.tag_name === tag);
  if (release) {
    if (release.name !== title || release.immutable || !release.prerelease) {
      throw new Error(`Release ${tag} cannot be updated as ${title}`);
    }
    return release;
  }
  gh([
    'release',
    'create',
    tag,
    '--title',
    title,
    '--target',
    target,
    '--draft',
    '--prerelease',
    '--latest=false',
  ]);
  // GitHub may acknowledge creation before it returns the draft in the release list.
  for (const delay of [0, 300, 800, 1600, 3200]) {
    if (delay) await wait(delay);
    const draft = listReleases().find(entry => entry.tag_name === tag && entry.draft);
    if (draft) return draft;
  }
  throw new Error(`Draft release ${tag} is missing`);
}

function publishDraft(release) {
  if (release.draft)
    gh(['release', 'edit', release.tag_name, '--draft=false', '--prerelease', '--latest=false']);
}

function getTagSha(tag) {
  const data = api([`${repoApi}/git/ref/tags/${tag}`], { allowMissing: true });
  return data ? JSON.parse(data).object.sha : null;
}

function moveTag(tag, sha, previousSha) {
  if (previousSha === sha) return;
  if (previousSha) {
    api([
      '--method',
      'PATCH',
      `${repoApi}/git/refs/tags/${tag}`,
      '-f',
      `sha=${sha}`,
      '-F',
      'force=true',
    ]);
  } else {
    api([
      '--method',
      'POST',
      `${repoApi}/git/refs`,
      '-f',
      `ref=refs/tags/${tag}`,
      '-f',
      `sha=${sha}`,
    ]);
  }
}

function parseSignedManifest(bytes, signature, publicKey) {
  if (
    !bytes ||
    !signature ||
    !verify(null, bytes, publicKey, Buffer.from(signature.toString('utf8').trim(), 'base64'))
  )
    return null;
  return parseChannelManifest(bytes.toString('utf8'));
}

function readSignedManifest(assets, publicKey) {
  const manifestAsset = assets.find(
    asset => asset.name === 'manifest.json' && asset.state === 'uploaded',
  );
  const signatureAsset = assets.find(
    asset => asset.name === 'manifest.json.sig' && asset.state === 'uploaded',
  );
  if (
    !manifestAsset ||
    !signatureAsset ||
    manifestAsset.size > 256 * 1024 ||
    signatureAsset.size > 128
  )
    return null;
  const bytes = readAsset(manifestAsset, { allowMissing: true });
  const signature = readAsset(signatureAsset, { allowMissing: true });
  const manifest = parseSignedManifest(bytes, signature, publicKey);
  if (
    !manifest ||
    !manifest.assets.every(({ relativePath, size }) =>
      assets.some(
        asset => asset.name === relativePath && asset.state === 'uploaded' && asset.size === size,
      ),
    )
  )
    return null;
  return { manifest, bytes, publishedAt: manifestAsset.created_at };
}

async function verifyUploaded(assets, files) {
  for (const file of files) {
    const name = path.basename(file);
    const asset = assets.find(entry => entry.name === name);
    if (
      asset?.state !== 'uploaded' ||
      asset.size !== statSync(file).size ||
      (asset.digest && asset.digest !== `sha256:${await hashFile(file, 'sha256')}`)
    ) {
      throw new Error(`Uploaded release asset failed verification: ${name}`);
    }
  }
}

function upload(release, file, clobber = false) {
  gh(['release', 'upload', release.tag_name, file, ...(clobber ? ['--clobber'] : [])]);
}

async function replaceMetadata(release, files) {
  const previous = listAssets(release).filter(asset => asset.state === 'uploaded');
  const backup = new Map();
  for (const file of files) {
    const asset = previous.find(entry => entry.name === path.basename(file));
    if (asset) backup.set(asset.name, readAsset(asset));
  }

  const touched = [];
  try {
    // The JSON document is the last upload. Its detached signature covers the exact bytes.
    for (const file of files) {
      touched.push(path.basename(file));
      upload(release, file, true);
    }
    await verifyUploaded(listAssets(release), files);
  } catch (error) {
    const temp = mkdtempSync(path.join(tmpdir(), 'lumiread-release-'));
    try {
      for (const name of touched) {
        if (backup.has(name)) {
          const file = path.join(temp, name);
          writeFileSync(file, backup.get(name));
          upload(release, file, true);
        } else {
          const asset = listAssets(release).find(entry => entry.name === name);
          if (asset) deleteAsset(asset);
        }
      }
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Release metadata upload and rollback failed',
        { cause: rollbackError },
      );
    } finally {
      rmSync(temp, { recursive: true, force: true });
    }
    throw error;
  }
}

function pruneInstallers(release, manifest, previousSha) {
  const keep = new Set(manifest.assets.map(asset => asset.relativePath));
  const previousShort = previousSha?.slice(0, 8);
  const suffix = new RegExp(`-${manifest.slug}-([0-9a-f]{8})\\.(?:exe|dmg|zip)$`);
  for (const asset of listAssets(release)) {
    const short = asset.name.startsWith('LumiRead-') && suffix.exec(asset.name)?.[1];
    if (short && !keep.has(asset.name) && short !== previousShort) deleteAsset(asset);
  }
}

async function publishChannel(assetDir, outputDir, key) {
  const publicKey = createPublicKey(key);
  const manifest = parseSignedManifest(
    readFileSync(path.join(outputDir, 'manifest.json')),
    readFileSync(path.join(outputDir, 'manifest.json.sig')),
    publicKey,
  );
  if (!manifest || manifest.assets.length !== 6)
    throw new Error('Expected a complete, signed channel manifest');
  const { branch, slug, commitSha } = manifest;
  if (!canPublishCommit(branch, commitSha)) {
    console.log('Branch was deleted or superseded before publishing');
    return;
  }
  const tag = `channel-${slug}`;
  const release = await getDraftOrRelease(tag, releaseTitle(branch), commitSha);
  const assets = listAssets(release);
  const previous = readSignedManifest(assets, publicKey)?.manifest;
  const previousTagSha = getTagSha(tag);
  if (previous?.commitSha === commitSha) {
    moveTag(tag, commitSha, previousTagSha);
    publishDraft(release);
    if (previousTagSha && previousTagSha !== commitSha)
      pruneInstallers(release, previous, previousTagSha);
    return;
  }
  // Main can finish a queued commit, but a rerun must never replace a newer release.
  if (branch === 'main' && isAncestor(commitSha, previous?.commitSha ?? previousTagSha)) {
    console.log('Main already has a newer published commit');
    return;
  }
  const files = manifest.assets.map(asset => {
    if (path.basename(asset.relativePath) !== asset.relativePath)
      throw new Error('Expected flat release assets');
    return path.join(assetDir, asset.relativePath);
  });
  for (const file of files) {
    const existing = assets.find(asset => asset.name === path.basename(file));
    if (existing?.state === 'uploaded') continue;
    if (existing) deleteAsset(existing);
    upload(release, file);
  }
  await verifyUploaded(listAssets(release), files);
  if (!canPublishCommit(branch, commitSha)) return;
  await replaceMetadata(
    release,
    manifestFiles.map(name => path.join(outputDir, name)),
  );
  moveTag(tag, commitSha, previousTagSha);
  publishDraft(release);
  pruneInstallers(release, manifest, previous?.commitSha ?? previousTagSha);
}

function collectBranchSummaries(key) {
  const heads = new Map(
    pages('branches?per_page=100')
      .flat()
      .map(({ name, commit }) => [name, commit.sha]),
  );
  const summaries = new Map();
  const publicKey = createPublicKey(key);
  for (const release of listReleases()) {
    if (release.draft || !release.prerelease || !release.tag_name.startsWith('channel-')) continue;
    const known = readSignedManifest(listAssets(release), publicKey);
    if (!known) continue;
    const { branch, slug, tier, commitSha } = known.manifest;
    if (release.tag_name !== `channel-${slug}` || !heads.has(branch)) continue;
    summaries.set(branch, {
      branch,
      slug,
      tier,
      latestCommitSha: commitSha,
      publishedAt: known.publishedAt,
      manifestSha512: createHash('sha512').update(known.bytes).digest('hex'),
    });
  }
  const runs = pages('actions/workflows/channel-sync.yml/runs?per_page=100').flatMap(
    page => page.workflow_runs,
  );
  const seen = new Set();
  for (const run of runs.sort((a, b) => b.id - a.id)) {
    const branch = run.head_branch;
    if (
      run.head_repository?.full_name !== UPDATE_REPOSITORY ||
      !isValidGitBranchName(branch) ||
      heads.get(branch) !== run.head_sha ||
      seen.has(branch)
    )
      continue;
    seen.add(branch);
    const summary = summaries.get(branch) ?? channelIdentity(branch);
    if (summary.latestCommitSha === run.head_sha) continue;
    const active = run.status !== 'completed';
    if (
      !active &&
      !['failure', 'cancelled', 'timed_out', 'startup_failure'].includes(run.conclusion)
    )
      continue;
    summaries.set(branch, {
      ...summary,
      ciBuild: {
        status: active ? 'building' : 'failed',
        headSha: run.head_sha,
        shortHeadSha: run.head_sha.slice(0, 8),
        runUrl: `https://github.com/${UPDATE_REPOSITORY}/actions/runs/${run.id}`,
        ...(run.run_started_at && { startedAt: run.run_started_at }),
      },
    });
  }
  return [...summaries.values()];
}

async function publishIndex(outputDir, key) {
  generateChannelsIndex(collectBranchSummaries(key), outputDir, key);
  const release = await getDraftOrRelease(
    'channels-index',
    'LumiRead update channels',
    process.env.GITHUB_SHA,
  );
  await replaceMetadata(
    release,
    indexFiles.map(name => path.join(outputDir, name)),
  );
  publishDraft(release);
}

function cleanupChannel(branch) {
  const { slug, tier } = channelIdentity(branch);
  if (tier !== 'other' || branchTip(branch)) return;
  const tag = `channel-${slug}`;
  const release = listReleases().find(entry => entry.tag_name === tag);
  if (release && release.name !== releaseTitle(branch))
    throw new Error(`Release ${tag} belongs to another channel`);
  if (release)
    api(['--method', 'DELETE', `${repoApi}/releases/${release.id}`], { allowMissing: true });
  if (getTagSha(tag))
    api(['--method', 'DELETE', `${repoApi}/git/refs/tags/${tag}`], { allowMissing: true });
}

const { values } = parseArgs({
  options: {
    mode: { type: 'string' },
    'asset-dir': { type: 'string', default: 'channel-assets' },
    'output-dir': { type: 'string', default: 'channel-metadata' },
  },
});
if (values.mode === 'cleanup') cleanupChannel(process.env.LUMIREAD_BUILD_BRANCH);
else if (values.mode === 'publish')
  await publishChannel(
    values['asset-dir'],
    values['output-dir'],
    updateSigningKey({ required: true }),
  );
else if (values.mode === 'index')
  await publishIndex(values['output-dir'], updateSigningKey({ required: true }));
else throw new Error('Expected --mode publish, --mode index or --mode cleanup');
