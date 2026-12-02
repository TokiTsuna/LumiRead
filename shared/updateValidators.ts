import { branchToChannelSlug, getUpdateBranchTier, isValidGitBranchName } from './channelSlug.ts';
import {
  UPDATE_DOCUMENT_VERSION,
  UPDATE_REPOSITORY,
  type ChannelManifest,
  type ChannelsIndex,
  type MirrorMode,
  type UpdateAssetInfo,
  type UpdateBranchSummary,
  type UpdateCiBuildInfo,
  type UpdateCommitEntry,
  type UpdaterConfig,
} from './updateContract.ts';

const githubRepoUrl = `https://github.com/${UPDATE_REPOSITORY}`;

export function isValidCommitSha(value: unknown): value is string {
  return typeof value === 'string' && value.length === 40 && !/[^0-9a-f]/.test(value);
}

export function isValidMirrorBaseUrl(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > 2048 || /[\s\p{Cc}\\?#]/u.test(value)) {
    return false;
  }
  if (!/^https:\/\/[^/@]+(?:\/|$)/i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isValidCheckIntervalHours(
  value: unknown,
): value is UpdaterConfig['checkIntervalHours'] {
  return value === 6 || value === 24 || value === 168;
}

export function isValidAssetRelativePath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 512 &&
    value
      .split('/')
      .every(
        segment =>
          /^[A-Za-z0-9]/.test(segment) &&
          !/[^A-Za-z0-9._+-]/.test(segment) &&
          !segment.endsWith('.') &&
          segment.length <= 255 &&
          !/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(segment),
      )
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) &&
    !Object.prototype.hasOwnProperty.call(value, '__proto__') &&
    !Object.prototype.hasOwnProperty.call(value, 'constructor') &&
    !Object.prototype.hasOwnProperty.call(value, 'prototype')
  );
}

function isArrayOf<T>(
  value: unknown,
  guard: (entry: unknown) => entry is T,
  max = Infinity,
): value is T[] {
  if (!Array.isArray(value) || value.length > max) return false;
  for (const entry of value) {
    if (!guard(entry)) return false;
  }
  return true;
}

function parseRecord(input: unknown): Record<string, unknown> | null {
  let value = input;
  if (typeof input === 'string') {
    try {
      value = JSON.parse(input);
    } catch {
      return null;
    }
  }
  return isRecord(value) ? value : null;
}

function isUtcTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,3})?Z$/.test(value)) {
    return false;
  }
  const parsed = new Date(value);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 19) === value.slice(0, 19) &&
    value.endsWith('Z')
  );
}

function isSha512(value: unknown): value is string {
  return typeof value === 'string' && value.length === 128 && !/[^a-f0-9]/.test(value);
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function isText(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max && !/\p{Cc}/u.test(value);
}

function hasDocumentHeader(value: Record<string, unknown>): boolean {
  return value.schemaVersion === UPDATE_DOCUMENT_VERSION && value.repo === UPDATE_REPOSITORY;
}

function hasChannelIdentity({ branch, slug, tier }: Record<string, unknown>): boolean {
  return (
    isValidGitBranchName(branch) &&
    slug === branchToChannelSlug(branch) &&
    tier === getUpdateBranchTier(branch)
  );
}

function isCiBuild(value: unknown): value is UpdateCiBuildInfo {
  if (!isRecord(value)) return false;
  const { status, headSha, shortHeadSha, runUrl, startedAt } = value;
  return (
    (status === 'building' || status === 'failed') &&
    isValidCommitSha(headSha) &&
    shortHeadSha === headSha.slice(0, 8) &&
    (startedAt === undefined || isUtcTimestamp(startedAt)) &&
    (runUrl === undefined ||
      (typeof runUrl === 'string' &&
        runUrl.startsWith(`${githubRepoUrl}/actions/runs/`) &&
        /^[0-9]+$/.test(runUrl.slice(`${githubRepoUrl}/actions/runs/`.length)) &&
        !/\s/.test(runUrl)))
  );
}

function isBranchSummary(value: unknown): value is UpdateBranchSummary {
  if (!isRecord(value) || !hasChannelIdentity(value)) return false;
  const { latestCommitSha, publishedAt, manifestSha512, ciBuild } = value;
  if (latestCommitSha === undefined && publishedAt === undefined && manifestSha512 === undefined) {
    return isCiBuild(ciBuild);
  }
  return (
    isValidCommitSha(latestCommitSha) &&
    isUtcTimestamp(publishedAt) &&
    isSha512(manifestSha512) &&
    (ciBuild === undefined || isCiBuild(ciBuild))
  );
}

export function parseChannelsIndex(input: unknown): ChannelsIndex | null {
  const value = parseRecord(input);
  if (!value || !hasDocumentHeader(value) || !isUtcTimestamp(value.generatedAt)) return null;
  const { branches } = value;
  if (
    !isArrayOf(branches, isBranchSummary) ||
    new Set(branches.map(entry => entry.slug)).size !== branches.length
  )
    return null;
  return {
    schemaVersion: UPDATE_DOCUMENT_VERSION,
    repo: UPDATE_REPOSITORY,
    generatedAt: value.generatedAt,
    branches,
  };
}

function isAsset(value: unknown): value is UpdateAssetInfo {
  if (!isRecord(value)) return false;
  const { relativePath, sha512, size, platform, arch, kind } = value;
  if (!isValidAssetRelativePath(relativePath) || !isSha512(sha512) || !isPositiveInteger(size))
    return false;
  if (platform === 'win32' && arch === 'x64' && (kind === 'nsis' || kind === 'portable')) {
    return relativePath.endsWith('.exe');
  }
  return (
    platform === 'darwin' &&
    (arch === 'arm64' || arch === 'x64') &&
    ((kind === 'mac-dmg' && relativePath.endsWith('.dmg')) ||
      (kind === 'mac-zip' && relativePath.endsWith('.zip')))
  );
}

function isCommit(value: unknown): value is UpdateCommitEntry {
  if (!isRecord(value)) return false;
  const { sha, shortSha, url, subject, author, committedAt } = value;
  return (
    isValidCommitSha(sha) &&
    shortSha === sha.slice(0, 8) &&
    url === `${githubRepoUrl}/commit/${sha}` &&
    isText(subject, 2048) &&
    isText(author, 512) &&
    isUtcTimestamp(committedAt)
  );
}

function isManifest(
  value: Record<string, unknown>,
): value is Record<string, unknown> & ChannelManifest {
  const {
    commitSha,
    shortSha,
    appVersion,
    codename,
    buildTime,
    dbSchemaVersion,
    backupSchemaVersion,
    assets,
    recentCommits,
  } = value;
  return (
    hasDocumentHeader(value) &&
    hasChannelIdentity(value) &&
    isValidCommitSha(commitSha) &&
    shortSha === commitSha.slice(0, 8) &&
    isText(appVersion, 128) &&
    appVersion.length > 0 &&
    isText(codename, 128) &&
    isUtcTimestamp(buildTime) &&
    isPositiveInteger(dbSchemaVersion) &&
    isPositiveInteger(backupSchemaVersion) &&
    isArrayOf(assets, isAsset, 6) &&
    assets.length > 0 &&
    new Set(assets.map(asset => `${asset.platform}/${asset.arch}/${asset.kind}`)).size ===
      assets.length &&
    new Set(assets.map(asset => asset.relativePath.toLowerCase())).size === assets.length &&
    isArrayOf(recentCommits, isCommit, 30) &&
    recentCommits[0]?.sha === commitSha &&
    new Set(recentCommits.map(commit => commit.sha)).size === recentCommits.length
  );
}

export function parseChannelManifest(input: unknown): ChannelManifest | null {
  const value = parseRecord(input);
  return value && isManifest(value) ? value : null;
}

function isMirrorMode(value: unknown): value is MirrorMode {
  return value === 'direct' || value === 'hybrid-assets-only' || value === 'full-mirror';
}

export function parseUpdaterConfig(input: unknown): UpdaterConfig | null {
  const value = parseRecord(input);
  if (!value) return null;
  const {
    branch,
    autoCheckOnLaunch,
    checkIntervalHours,
    mirrorBaseUrl,
    mirrorMode,
    skippedCommitSha,
    hasGitHubToken,
    lastCheckedAt,
  } = value;
  if (
    (branch !== null && !isValidGitBranchName(branch)) ||
    typeof autoCheckOnLaunch !== 'boolean' ||
    !isValidCheckIntervalHours(checkIntervalHours) ||
    (mirrorBaseUrl !== null && !isValidMirrorBaseUrl(mirrorBaseUrl)) ||
    !isMirrorMode(mirrorMode) ||
    (skippedCommitSha !== null && !isValidCommitSha(skippedCommitSha)) ||
    typeof hasGitHubToken !== 'boolean' ||
    (lastCheckedAt !== null && !isUtcTimestamp(lastCheckedAt))
  )
    return null;
  return {
    branch,
    autoCheckOnLaunch,
    checkIntervalHours,
    mirrorBaseUrl,
    mirrorMode,
    skippedCommitSha,
    hasGitHubToken,
    lastCheckedAt,
  };
}
