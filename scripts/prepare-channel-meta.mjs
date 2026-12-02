import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import {
  branchToChannelSlug,
  getUpdateBranchTier,
  isValidGitBranchName,
} from '../shared/channelSlug.ts';
import { BACKUP_SCHEMA_VERSION, DB_SCHEMA_VERSION } from '../shared/schemaVersions.ts';
import { UPDATE_REPOSITORY } from '../shared/updateContract.ts';
import { isValidCommitSha } from '../shared/updateValidators.ts';

const repoRoot = fileURLToPath(new URL('../', import.meta.url));

export function git(args) {
  return execFileSync('git', args, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trimEnd();
}

export function channelIdentity(branch) {
  return { branch, slug: branchToChannelSlug(branch), tier: getUpdateBranchTier(branch) };
}

function localGitValue(args) {
  try {
    return git(args);
  } catch {
    // A local Vite build can also use a source archive without Git metadata.
    return '';
  }
}

export function readBuildMetadata(env = process.env) {
  const commitSha = env.LUMIREAD_BUILD_SHA || localGitValue(['rev-parse', 'HEAD']);
  const ref = env.LUMIREAD_BUILD_BRANCH || localGitValue(['rev-parse', '--abbrev-ref', 'HEAD']);
  const branch = ref && ref !== 'HEAD' ? ref : 'unknown';
  const buildTime = env.LUMIREAD_BUILD_TIME ? new Date(env.LUMIREAD_BUILD_TIME) : new Date();
  const { version, codename } = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  return {
    repo: UPDATE_REPOSITORY,
    commitSha,
    branch,
    buildTime: buildTime.toISOString(),
    appVersion: version,
    codename,
    dbSchemaVersion: DB_SCHEMA_VERSION,
    backupSchemaVersion: BACKUP_SCHEMA_VERSION,
  };
}

export function prepareChannelMeta(env = process.env) {
  const meta = readBuildMetadata({
    LUMIREAD_BUILD_BRANCH: env.LUMIREAD_BUILD_BRANCH || env.GITHUB_REF_NAME,
    LUMIREAD_BUILD_SHA: env.LUMIREAD_BUILD_SHA || env.GITHUB_SHA,
    LUMIREAD_BUILD_TIME: env.LUMIREAD_BUILD_TIME,
  });
  if (!isValidCommitSha(meta.commitSha))
    throw new Error('Expected a full, lowercase build commit SHA');
  return { ...meta, ...channelIdentity(meta.branch), shortSha: meta.commitSha.slice(0, 8) };
}

function main() {
  const { values } = parseArgs({ options: { 'branch-only': { type: 'boolean' } } });
  if (values['branch-only'] && !isValidGitBranchName(process.env.LUMIREAD_BUILD_BRANCH)) {
    console.log('Deleted branch is outside the supported channel naming rules');
    return;
  }
  const meta = values['branch-only']
    ? channelIdentity(process.env.LUMIREAD_BUILD_BRANCH)
    : prepareChannelMeta();
  if (process.env.GITHUB_OUTPUT) {
    const outputs = { branch: meta.branch, slug: meta.slug, tier: meta.tier };
    if (!values['branch-only']) {
      Object.assign(outputs, {
        sha: meta.commitSha,
        short_sha: meta.shortSha,
        build_time: meta.buildTime,
      });
    }
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      Object.entries(outputs)
        .map(([key, value]) => `${key}=${value}\n`)
        .join(''),
    );
  }
  console.log(JSON.stringify(meta, null, 2));
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) main();
