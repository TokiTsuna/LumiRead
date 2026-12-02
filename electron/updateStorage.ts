import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  type FileHandle,
} from 'node:fs/promises';
import path from 'node:path';
import { branchToChannelSlug, isValidGitBranchName } from '../shared/channelSlug';
import type {
  BuildInfo,
  PostUpdateNotice,
  UpdaterConfig,
  UpdaterConfigPatch,
} from '../shared/updateContract';
import { isValidCommitSha, parseUpdaterConfig } from '../shared/updateValidators';
import type { SourceKeyStorage } from './sourceFiles';
import { isAllowedMirrorBaseUrl, UpdateError } from './updatePolicy';

export const MAX_UPDATE_BACKUP_BYTES = 25 * 1024 * 1024;
export const MAX_CHANNEL_INDEX_BYTES = 2 * 1024 * 1024;
const AUTH_HEADER = Buffer.from('LumiRead update-auth v1\n');
const BACKUP_FILE = /^[a-z0-9][a-z0-9-]{0,47}-[a-f0-9]{8}\.json$/;
const DEFAULT_CONFIG: Required<UpdaterConfigPatch> = {
  branch: null,
  autoCheckOnLaunch: false,
  checkIntervalHours: 24,
  mirrorBaseUrl: null,
  mirrorMode: 'direct',
  skippedCommitSha: null,
};

interface UpdateKeychain extends SourceKeyStorage {
  getSelectedStorageBackend?(): string;
}

export interface CachedIndex {
  etag: string | null;
  json: string;
  signature: string | null;
}

interface UpdateCache {
  indexes: Record<string, CachedIndex>;
  lastCheckedAt: string | null;
  rateLimitResetAt: number;
}

export interface PendingUpdate {
  fromBranch: string;
  fromShortSha: string;
  previousBuild: BuildInfo;
  toBranch: string;
  toShortSha: string;
  toCommitSha: string;
  backupPath: string | null;
  schemaDowngradePlanned: boolean;
  launchAttempts: number;
  health: 'pending' | 'succeeded' | 'crash-loop-detected' | 'rollback-requested' | 'rolled-back';
  noticeConsumed: boolean;
  rollbackKind?: 'portable' | 'mac-zip';
}

export function isMissingFile(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export function isValidUpdateToken(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= 512 &&
    !/[^a-zA-Z0-9_]/.test(value)
  );
}

export async function writeUpdateFile(filePath: string, data: string | Buffer): Promise<void> {
  const temp = `${filePath}.${randomUUID()}.tmp`;
  const file = await open(temp, 'wx', 0o600);
  try {
    try {
      await file.writeFile(data);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, filePath);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function openUpdateFile(filePath: string, flags = 'r'): Promise<FileHandle> {
  const before = await lstat(filePath);
  if (!before.isFile() || before.nlink !== 1)
    throw new UpdateError('storage', 'Invalid update file');
  const file = await open(filePath, flags);
  try {
    const after = await file.stat();
    if (
      !after.isFile() ||
      after.nlink !== 1 ||
      before.ino !== after.ino ||
      before.dev !== after.dev
    ) {
      throw new UpdateError('storage', 'Update file changed while opening it');
    }
    return file;
  } catch (error) {
    await file.close();
    throw error;
  }
}

async function readBounded(filePath: string, limit: number): Promise<Buffer> {
  const file = await openUpdateFile(filePath);
  try {
    const { size } = await file.stat();
    if (size > limit) throw new UpdateError('storage', 'Update file exceeds its size limit');
    const buffer = Buffer.alloc(size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await file.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== size) throw new UpdateError('storage', 'Update file changed while reading it');
    return buffer.subarray(0, size);
  } finally {
    await file.close();
  }
}

export async function ensureUpdateDirectory(directory: string): Promise<void> {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  if (!(await lstat(directory)).isDirectory())
    throw new UpdateError('storage', 'Invalid update directory');
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

async function readJson(file: string, limit: number): Promise<unknown> {
  try {
    return JSON.parse((await readBounded(file, limit)).toString('utf8'));
  } catch {
    return null;
  }
}

function backupFilename(slug: string, shortSha: string): string {
  const name = `${slug}-${shortSha}.json`;
  if (!BACKUP_FILE.test(name) || shortSha.length !== 8)
    throw new UpdateError('storage', 'Invalid backup identifier');
  return name;
}

function isPendingUpdate(value: unknown): value is PendingUpdate {
  if (!record(value) || !record(value.previousBuild)) return false;
  const {
    previousBuild,
    toCommitSha,
    fromShortSha,
    fromBranch,
    toShortSha,
    toBranch,
    launchAttempts,
  } = value;
  return (
    isValidCommitSha(previousBuild.commitSha) &&
    previousBuild.commitSha.slice(0, 8) === fromShortSha &&
    previousBuild.shortSha === fromShortSha &&
    previousBuild.branch === fromBranch &&
    isValidGitBranchName(toBranch) &&
    isValidCommitSha(toCommitSha) &&
    toShortSha === toCommitSha.slice(0, 8) &&
    (value.backupPath === null || typeof value.backupPath === 'string') &&
    typeof value.schemaDowngradePlanned === 'boolean' &&
    typeof value.noticeConsumed === 'boolean' &&
    typeof launchAttempts === 'number' &&
    Number.isInteger(launchAttempts) &&
    launchAttempts >= 0 &&
    launchAttempts <= 3 &&
    ['pending', 'succeeded', 'crash-loop-detected', 'rollback-requested', 'rolled-back'].includes(
      String(value.health),
    ) &&
    (value.rollbackKind === undefined ||
      value.rollbackKind === 'portable' ||
      value.rollbackKind === 'mac-zip')
  );
}

export function createUpdateStorage(userData: string, keychain: UpdateKeychain, platform: string) {
  const configPath = path.join(userData, 'updater-config.json');
  const cachePath = path.join(userData, 'updater-cache.json');
  const authPath = path.join(userData, 'update-auth');
  const updatesDir = path.join(userData, 'updates');
  const pendingPath = path.join(updatesDir, 'pending-update.json');
  const backupDir = path.join(updatesDir, 'backups');
  const stagingDir = path.join(updatesDir, 'staging');
  let tail = Promise.resolve();

  function serialize<T>(task: () => Promise<T>): Promise<T> {
    const next = tail.then(task);
    tail = next.then(
      () => {},
      () => {},
    );
    return next;
  }

  async function readConfig(): Promise<Required<UpdaterConfigPatch>> {
    const raw = await readJson(configPath, 16_384);
    const config =
      record(raw) && parseUpdaterConfig({ ...raw, hasGitHubToken: false, lastCheckedAt: null });
    if (!config || (config.mirrorBaseUrl !== null && !isAllowedMirrorBaseUrl(config.mirrorBaseUrl)))
      return DEFAULT_CONFIG;
    const { hasGitHubToken: _hasToken, lastCheckedAt: _lastCheck, ...stored } = config;
    return stored;
  }

  async function readCache(): Promise<UpdateCache> {
    const raw = await readJson(cachePath, MAX_CHANNEL_INDEX_BYTES * 8);
    const indexes: Record<string, CachedIndex> = Object.create(null);
    if (record(raw) && record(raw.indexes)) {
      for (const [url, entry] of Object.entries(raw.indexes).slice(-4)) {
        if (
          url.startsWith('https://') &&
          record(entry) &&
          typeof entry.json === 'string' &&
          Buffer.byteLength(entry.json) <= MAX_CHANNEL_INDEX_BYTES &&
          (entry.etag === null ||
            (typeof entry.etag === 'string' && /^[\x20-\x7e]{1,512}$/.test(entry.etag))) &&
          (entry.signature === null ||
            (typeof entry.signature === 'string' && entry.signature.length <= 128))
        ) {
          indexes[url] = { json: entry.json, etag: entry.etag, signature: entry.signature };
        }
      }
    }
    return {
      indexes,
      lastCheckedAt:
        record(raw) &&
        typeof raw.lastCheckedAt === 'string' &&
        Number.isFinite(Date.parse(raw.lastCheckedAt))
          ? raw.lastCheckedAt
          : null,
      rateLimitResetAt:
        record(raw) &&
        typeof raw.rateLimitResetAt === 'number' &&
        Number.isFinite(raw.rateLimitResetAt)
          ? raw.rateLimitResetAt
          : 0,
    };
  }

  function changeCache(change: (cache: UpdateCache) => void): Promise<void> {
    return serialize(async () => {
      const cache = await readCache();
      change(cache);
      await ensureUpdateDirectory(userData);
      await writeUpdateFile(cachePath, JSON.stringify(cache));
    });
  }

  function canEncrypt(): boolean {
    return (
      keychain.isEncryptionAvailable() &&
      (platform !== 'linux' ||
        (typeof keychain.getSelectedStorageBackend === 'function' &&
          keychain.getSelectedStorageBackend() !== 'basic_text'))
    );
  }

  function getToken(): Promise<string | null> {
    return serialize(async () => {
      if (!canEncrypt()) return null;
      try {
        const data = await readBounded(authPath, 8_192);
        if (data.subarray(0, AUTH_HEADER.length).equals(AUTH_HEADER)) {
          const token = keychain.decryptString(data.subarray(AUTH_HEADER.length));
          if (isValidUpdateToken(token)) return token;
        }
      } catch (error) {
        if (isMissingFile(error)) return null;
      }
      await rm(authPath, { force: true }).catch(() => {});
      return null;
    });
  }

  async function getConfig(): Promise<UpdaterConfig> {
    const [config, cache, token] = await Promise.all([readConfig(), readCache(), getToken()]);
    return { ...config, hasGitHubToken: token !== null, lastCheckedAt: cache.lastCheckedAt };
  }

  async function readPending(): Promise<PendingUpdate | null> {
    const data = await readJson(pendingPath, 16_384);
    return isPendingUpdate(data) ? data : null;
  }

  async function persistPending(pending: PendingUpdate): Promise<void> {
    await ensureUpdateDirectory(updatesDir);
    await writeUpdateFile(pendingPath, JSON.stringify(pending));
  }

  function pendingBackupPath(pending: PendingUpdate): string | null {
    const name = backupFilename(branchToChannelSlug(pending.toBranch), pending.toShortSha);
    return pending.backupPath === path.join(backupDir, name) ? pending.backupPath : null;
  }

  async function resolveBackup(file: string): Promise<string> {
    if (!(await lstat(updatesDir)).isDirectory() || !(await lstat(backupDir)).isDirectory()) {
      throw new UpdateError('storage', 'Invalid update backup directory');
    }
    const base = await realpath(backupDir);
    const real = await realpath(file);
    if (path.relative(base, real) !== path.basename(file) || !(await lstat(file)).isFile()) {
      throw new UpdateError('storage', 'Update backup is outside its authorized directory');
    }
    return file;
  }

  const matchesTarget = (build: BuildInfo, pending: PendingUpdate) =>
    build.branch === pending.toBranch && build.commitSha === pending.toCommitSha;
  const matchesPrevious = (build: BuildInfo, pending: PendingUpdate) =>
    build.branch === pending.fromBranch && build.commitSha === pending.previousBuild.commitSha;

  return {
    updatesDir,
    backupDir,
    stagingDir,
    getConfig,
    async setConfig(patch: UpdaterConfigPatch): Promise<UpdaterConfig> {
      await serialize(async () => {
        const config = { ...(await readConfig()), ...patch };
        if (
          !parseUpdaterConfig({ ...config, hasGitHubToken: false, lastCheckedAt: null }) ||
          (config.mirrorBaseUrl !== null && !isAllowedMirrorBaseUrl(config.mirrorBaseUrl))
        ) {
          throw new UpdateError('invalid-url', 'Invalid updater configuration');
        }
        await ensureUpdateDirectory(userData);
        await writeUpdateFile(configPath, JSON.stringify(config));
      });
      return getConfig();
    },
    getToken,
    async setToken(token: string | null): Promise<UpdaterConfig> {
      await serialize(async () => {
        if (token === null) return rm(authPath, { force: true });
        if (!isValidUpdateToken(token) || !canEncrypt())
          throw new UpdateError('storage', 'Encrypted token storage is unavailable');
        await ensureUpdateDirectory(userData);
        await writeUpdateFile(
          authPath,
          Buffer.concat([AUTH_HEADER, keychain.encryptString(token)]),
        );
      });
      return getConfig();
    },
    readCache,
    changeCache,
    saveBackup(slug: string, shortSha: string, json: string, current?: BuildInfo): Promise<string> {
      return serialize(async () => {
        if (!json.length || Buffer.byteLength(json) > MAX_UPDATE_BACKUP_BYTES)
          throw new UpdateError('storage', 'Backup must be at most 25 MiB');
        const file = path.join(backupDir, backupFilename(slug, shortSha));
        await ensureUpdateDirectory(updatesDir);
        await ensureUpdateDirectory(backupDir);
        const pending = await readPending();
        const protectedBackup = pending && pendingBackupPath(pending);
        const retryingManualInstall =
          current &&
          pending?.health === 'pending' &&
          pending.launchAttempts === 0 &&
          !pending.rollbackKind &&
          matchesPrevious(current, pending);
        if (
          protectedBackup === file &&
          !retryingManualInstall &&
          pending?.health !== 'succeeded' &&
          pending?.health !== 'rolled-back'
        ) {
          throw new UpdateError('storage', 'An unfinished update already owns this backup');
        }
        await writeUpdateFile(file, json);
        const entries = (await readdir(backupDir, { withFileTypes: true })).filter(
          entry => entry.isFile() && BACKUP_FILE.test(entry.name),
        );
        const files = await Promise.all(
          entries.map(async ({ name }) => {
            const candidate = path.join(backupDir, name);
            return {
              file: candidate,
              modified: (await lstat(candidate)).mtimeMs,
              keep: candidate === file || candidate === protectedBackup,
            };
          }),
        );
        files.sort(
          (a, b) =>
            Number(b.keep) - Number(a.keep) ||
            b.modified - a.modified ||
            b.file.localeCompare(a.file),
        );
        await Promise.all(files.slice(5).map(entry => rm(entry.file, { force: true })));
        return file;
      });
    },
    readPending,
    writePending(pending: PendingUpdate): Promise<void> {
      return serialize(() => persistPending(pending));
    },
    clearPending(): Promise<void> {
      return serialize(() => rm(pendingPath, { force: true }));
    },
    async readPendingBackup(): Promise<string | null> {
      const pending = await readPending();
      const file = pending && pendingBackupPath(pending);
      if (!file) return null;
      try {
        return (await readBounded(await resolveBackup(file), MAX_UPDATE_BACKUP_BYTES)).toString(
          'utf8',
        );
      } catch {
        return null;
      }
    },
    beginLaunch(build: BuildInfo): Promise<PendingUpdate | null> {
      return serialize(async () => {
        const pending = await readPending();
        if (!pending) return null;
        if (pending.health === 'rollback-requested' && matchesPrevious(build, pending)) {
          pending.health = 'rolled-back';
          pending.noticeConsumed = false;
        } else if (!matchesTarget(build, pending)) return null;
        else if (pending.health === 'pending' && pending.launchAttempts < 3)
          pending.launchAttempts++;
        else if (pending.health === 'pending' || pending.health === 'rollback-requested')
          pending.health = 'crash-loop-detected';
        else return pending;
        await persistPending(pending);
        return pending;
      });
    },
    markHealthy(build: BuildInfo): Promise<PendingUpdate | null> {
      return serialize(async () => {
        const pending = await readPending();
        if (!pending || pending.health !== 'pending' || !matchesTarget(build, pending)) return null;
        pending.health = 'succeeded';
        await persistPending(pending);
        return pending;
      });
    },
    consumeNotice(build: BuildInfo, rollbackAvailable: boolean): Promise<PostUpdateNotice | null> {
      return serialize(async () => {
        const pending = await readPending();
        if (
          !pending ||
          pending.noticeConsumed ||
          pending.health === 'pending' ||
          pending.health === 'rollback-requested' ||
          !(pending.health === 'rolled-back'
            ? matchesPrevious(build, pending)
            : matchesTarget(build, pending))
        )
          return null;
        const file = pendingBackupPath(pending);
        const backup = file
          ? await resolveBackup(file)
              .then(lstat)
              .catch(() => null)
          : null;
        pending.noticeConsumed = true;
        await persistPending(pending);
        return {
          status: pending.health,
          previousBuild: pending.previousBuild,
          currentBuild: build,
          rollbackAvailable: pending.health === 'crash-loop-detected' && rollbackAvailable,
          pendingBackup:
            backup && file
              ? { fileName: path.basename(file), createdAt: backup.mtime.toISOString() }
              : null,
        };
      });
    },
  };
}

export type UpdateStorage = ReturnType<typeof createUpdateStorage>;
