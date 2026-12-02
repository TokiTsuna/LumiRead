import { createHash, type KeyObject } from 'node:crypto';
import path from 'node:path';
import { branchToChannelSlug, isValidGitBranchName } from '../shared/channelSlug';
import type {
  BuildInfo,
  ChannelManifest,
  ChannelsIndex,
  PostUpdateNotice,
  PreUpdateBackupResult,
  UpdateBranchSummary,
  UpdateCheckOptions,
  UpdateCheckResult,
  UpdateCiBuildInfo,
  UpdateCommitEntry,
  UpdateDownloadProgress,
  UpdateErrorCode,
  UpdateInstallOptions,
  UpdateStateSnapshot,
  UpdaterConfig,
  UpdaterConfigPatch,
} from '../shared/updateContract';
import { isValidCommitSha, parseChannelsIndex } from '../shared/updateValidators';
import { downloadUpdateAsset } from './updateDownload';
import {
  abortable,
  createUpdateFetch,
  GITHUB_API,
  GITHUB_WEB,
  isAllowedUpdateLink,
  parseVerifiedManifest,
  UpdateError,
  type UpdateRequestInit,
  verifyUpdateSignature,
} from './updatePolicy';
import {
  ensureUpdateDirectory,
  MAX_CHANNEL_INDEX_BYTES,
  openUpdateFile,
  type CachedIndex,
  type PendingUpdate,
  type UpdateStorage,
} from './updateStorage';

export interface UpdateInstallerActions {
  install(
    file: string,
    candidate: ChangeResult,
    backupPath: string | null,
    skipBackup: boolean,
    applying: () => void,
    signal?: AbortSignal,
  ): Promise<void>;
  rollback(): Promise<boolean>;
  canRollback(pending: PendingUpdate): Promise<boolean>;
  reveal(path: string): void;
}

interface EngineOptions {
  storage: UpdateStorage;
  getBuildInfo(): BuildInfo;
  fetchImpl: Parameters<typeof createUpdateFetch>[0];
  resolveHost?: Parameters<typeof createUpdateFetch>[1];
  isOnline(): boolean;
  publicKey: KeyObject | string | null;
  now?: () => number;
  delay?: (milliseconds: number) => Promise<void>;
  onState?(state: UpdateStateSnapshot): void;
  onProgress?(progress: UpdateDownloadProgress): void;
  installer?: UpdateInstallerActions;
}

export type ChangeResult = Extract<
  UpdateCheckResult,
  { status: 'update-available' | 'branch-switch' }
>;
type Failure = Extract<UpdateCheckResult, { status: 'error' }>;

interface Candidate {
  result: ChangeResult;
  assetUrl: string;
}

const INDEX_URL = `${GITHUB_WEB}/releases/download/channels-index/channels.json`;
const DIRECT_API_REPO = `${GITHUB_API}/repos/${new URL(GITHUB_WEB).pathname.slice(1)}`;

function releaseUrl(direct: string, config: UpdaterConfig, asset = false): string {
  if (config.mirrorMode === 'direct' || (config.mirrorMode === 'hybrid-assets-only' && !asset))
    return direct;
  if (!config.mirrorBaseUrl)
    throw new UpdateError(
      'invalid-url',
      'The configured mirror mode needs an HTTPS mirror address',
    );
  return `${config.mirrorBaseUrl.replace(/\/+$/, '')}${new URL(direct).pathname}`;
}

function failure(error: unknown, fallback: UpdateErrorCode = 'storage'): Failure {
  const code = error instanceof UpdateError ? error.code : fallback;
  return {
    status: 'error',
    code,
    message:
      error instanceof UpdateError ? error.message : 'Could not complete the update operation',
    retryable:
      code === 'network' ||
      code === 'signature-invalid' ||
      code === 'integrity' ||
      code === 'cancelled',
  };
}

async function readText(response: Response, bytes: number, signal: AbortSignal): Promise<string> {
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => {});
    throw new UpdateError('network', `Update metadata request failed (${response.status})`);
  }
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  const reader = response.body.getReader();
  let size = 0;
  let text = '';
  let complete = false;
  try {
    while (true) {
      const { value, done } = await abortable(reader.read(), signal);
      if (done) break;
      size += value.length;
      if (size > bytes)
        throw new UpdateError('invalid-metadata', 'Update metadata exceeds its size limit');
      text += decoder.decode(value, { stream: true });
    }
    complete = true;
    return text + decoder.decode();
  } finally {
    if (!complete) void reader.cancel().catch(() => {});
  }
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function compareCommit(value: unknown): UpdateCommitEntry | null {
  const entry = asRecord(value);
  const commit = asRecord(entry?.commit);
  const sha = entry?.sha;
  const url = entry?.html_url;
  const date = asRecord(commit?.committer)?.date;
  const author = asRecord(commit?.author)?.name;
  if (
    !isValidCommitSha(sha) ||
    !isAllowedUpdateLink(url) ||
    url !== `${GITHUB_WEB}/commit/${sha}` ||
    typeof date !== 'string' ||
    !Number.isFinite(Date.parse(date)) ||
    typeof commit?.message !== 'string'
  )
    return null;
  const clean = (text: string, limit: number) => text.replace(/\p{Cc}/gu, ' ').slice(0, limit);
  return {
    sha,
    shortSha: sha.slice(0, 8),
    url,
    committedAt: new Date(date).toISOString(),
    subject: clean(commit.message.split(/\r?\n/, 1)[0], 2048),
    author: typeof author === 'string' ? clean(author, 512) : '',
  };
}

function cooldown(response: Response, time: number): number | undefined {
  const remaining = response.headers.get('X-RateLimit-Remaining');
  if (
    response.status !== 403 &&
    response.status !== 429 &&
    (remaining === null || Number(remaining) > 5)
  )
    return;
  const reset = Number(response.headers.get('X-RateLimit-Reset')) * 1000;
  const retry = response.headers.get('Retry-After');
  const retryAt =
    retry && /^\d+$/.test(retry) ? time + Number(retry) * 1000 : Date.parse(retry ?? '');
  const valid = [reset, retryAt].filter(delay => Number.isFinite(delay) && delay > time);
  return Math.min(time + 86_400_000, valid.length ? Math.max(...valid) : time + 60_000);
}

export function createUpdateEngine({
  storage,
  getBuildInfo,
  fetchImpl,
  resolveHost,
  isOnline,
  publicKey,
  installer,
  onState,
  onProgress,
  now = Date.now,
  delay = ms => new Promise(resolve => setTimeout(resolve, ms)),
}: EngineOptions) {
  const fetch = createUpdateFetch(fetchImpl, resolveHost);
  let state: UpdateStateSnapshot = { status: 'idle' };
  let candidate: Candidate | undefined;
  let staged: string | undefined;
  let backupPath: string | null = null;
  let generation = 0;
  let checking: Promise<UpdateCheckResult> | undefined;
  let downloading: Promise<UpdateStateSnapshot> | undefined;
  let controller: AbortController | undefined;
  let installing = false;
  let configWrites = 0;

  function publish(next: UpdateStateSnapshot): UpdateStateSnapshot {
    state = next;
    onState?.(next);
    return state;
  }

  async function request(url: string, init: UpdateRequestInit): Promise<Response> {
    try {
      return await fetch(url, init);
    } catch (error) {
      if (error instanceof UpdateError) throw error;
      throw new UpdateError('network', 'Could not reach the update source');
    }
  }

  async function getSignature(url: string, fresh = false): Promise<string | null> {
    if (!publicKey) return null;
    try {
      const signal = AbortSignal.timeout(8_000);
      return await readText(
        await request(`${url}.sig`, { signal, cache: fresh ? 'no-store' : 'no-cache' }),
        128,
        signal,
      );
    } catch {
      return null;
    }
  }

  async function loadIndex(config: UpdaterConfig, fresh: boolean): Promise<ChannelsIndex> {
    const url = releaseUrl(INDEX_URL, config);
    const cached = (await storage.readCache()).indexes[url];
    const headers = new Headers();
    if (!fresh && cached?.etag) headers.set('If-None-Match', cached.etag);
    const signal = AbortSignal.timeout(8_000);
    const response = await request(url, {
      headers,
      signal,
      cache: fresh ? 'no-store' : 'no-cache',
    });
    const hit = response.status === 304 && cached;
    const entry: CachedIndex = hit || {
      etag: response.headers.get('etag'),
      json: await readText(response, MAX_CHANNEL_INDEX_BYTES, signal),
      signature: await getSignature(url, fresh),
    };
    if (!verifyUpdateSignature(entry.json, entry.signature, config.mirrorMode, publicKey)) {
      throw new UpdateError(
        'signature-invalid',
        'The update channel index signature could not be verified',
      );
    }
    const index = parseChannelsIndex(entry.json);
    if (!index) throw new UpdateError('invalid-metadata', 'Invalid update channel index');
    if (!hit)
      await storage.changeCache(cache => {
        delete cache.indexes[url];
        cache.indexes[url] = entry;
      });
    return index;
  }

  async function getIndex(config: UpdaterConfig, fresh = false): Promise<ChannelsIndex> {
    if (!publicKey && config.mirrorMode !== 'direct') {
      throw new UpdateError(
        'signature-invalid',
        'An Ed25519 verification key is required for the configured mirror mode',
      );
    }
    try {
      return await loadIndex(config, fresh);
    } catch (error) {
      if (!(error instanceof UpdateError) || error.code !== 'signature-invalid') throw error;
      await delay(1_500);
      return loadIndex(config, true);
    }
  }

  async function getManifest(
    config: UpdaterConfig,
    summary: UpdateBranchSummary,
    direct: string,
    fresh: boolean,
  ): Promise<ChannelManifest> {
    const url = releaseUrl(direct, config);
    const signal = AbortSignal.timeout(8_000);
    const json = await readText(
      await request(url, { signal, cache: fresh ? 'no-store' : 'no-cache' }),
      256 * 1024,
      signal,
    );
    const signature = await getSignature(url, fresh);
    if (!verifyUpdateSignature(json, signature, config.mirrorMode, publicKey))
      throw new UpdateError(
        'signature-invalid',
        'The update manifest signature could not be verified',
      );
    const manifest = parseVerifiedManifest(json, summary.branch, summary.slug);
    if (
      manifest.commitSha !== summary.latestCommitSha ||
      createHash('sha512').update(json).digest('hex') !== summary.manifestSha512
    ) {
      throw new UpdateError(
        'invalid-metadata',
        'The update manifest does not match the channel index',
      );
    }
    return manifest;
  }

  async function github(
    config: UpdaterConfig,
    route: string,
  ): Promise<Record<string, unknown> | undefined> {
    if (config.mirrorMode === 'full-mirror' || (await storage.readCache()).rateLimitResetAt > now())
      return;
    const signal = AbortSignal.timeout(8_000);
    const token = config.hasGitHubToken ? await storage.getToken() : null;
    try {
      const response = await request(`${DIRECT_API_REPO}/${route}`, {
        signal,
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          ...(token && { Authorization: `Bearer ${token}` }),
        },
      });
      const reset = cooldown(response, now());
      if (reset)
        await storage.changeCache(cache => {
          cache.rateLimitResetAt = Math.max(reset, cache.rateLimitResetAt);
        });
      return asRecord(JSON.parse(await readText(response, 8 * 1024 * 1024, signal)));
    } catch {
      return undefined;
    }
  }

  async function getCiBuild(
    config: UpdaterConfig,
    summary: UpdateBranchSummary,
    fresh: boolean,
  ): Promise<UpdateCiBuildInfo | undefined> {
    const { ciBuild, latestCommitSha } = summary;
    if (!fresh || !latestCommitSha) return ciBuild;
    const branch = await github(config, `branches/${encodeURIComponent(summary.branch)}`);
    const live = asRecord(branch?.commit)?.sha;
    if (!isValidCommitSha(live) || live === latestCommitSha || live === ciBuild?.headSha)
      return ciBuild;
    const ancestry = await github(config, `compare/${latestCommitSha}...${live}?per_page=1`);
    return ancestry?.status === 'ahead'
      ? { status: 'building', headSha: live, shortHeadSha: live.slice(0, 8) }
      : ciBuild;
  }

  async function getChangelog(
    config: UpdaterConfig,
    local: BuildInfo,
    manifest: ChannelManifest,
  ): Promise<Pick<ChangeResult, 'changelog' | 'changelogSource' | 'compareUrl'>> {
    const base = local.commitSha;
    const compare = `${base}...${manifest.commitSha}`;
    const compareUrl = `${GITHUB_WEB}/compare/${compare}`;
    if (base === manifest.commitSha) return { changelog: [], changelogSource: 'manifest-slice' };
    if (local.branch === manifest.branch) {
      const stop = manifest.recentCommits.findIndex(entry => entry.sha === base);
      if (stop >= 0)
        return {
          changelog: manifest.recentCommits.slice(0, stop),
          changelogSource: 'manifest-slice',
          compareUrl,
        };
      const remote = await github(config, `compare/${compare}`);
      if (remote?.status === 'ahead' && Array.isArray(remote.commits)) {
        const commits = remote.commits.slice(-100).reverse().map(compareCommit);
        if (commits.length && commits.every(entry => entry !== null))
          return { changelog: commits, changelogSource: 'github-compare', compareUrl };
      }
    }
    return { changelog: manifest.recentCommits, changelogSource: 'manifest-recent', compareUrl };
  }

  async function checkCore(
    config: UpdaterConfig,
    local: BuildInfo,
    fresh: boolean,
    automatic: boolean,
  ): Promise<UpdateCheckResult | Candidate> {
    const branch = config.branch ?? (isValidGitBranchName(local.branch) ? local.branch : 'main');
    const index = await getIndex(config, fresh);
    const summary = index.branches.find(entry => entry.branch === branch);
    if (!summary) return { status: 'channel-deleted', branch, fallbackBranch: 'main' };
    const ciBuild = await getCiBuild(config, summary, fresh);
    if (!summary.latestCommitSha) return { status: 'up-to-date', ciBuild };
    const direct = `${GITHUB_WEB}/releases/download/channel-${branchToChannelSlug(branch)}`;
    const manifest = await getManifest(config, summary, `${direct}/manifest.json`, fresh);
    const sameSha = manifest.commitSha === local.commitSha;
    const switchBranch = branch !== local.branch;
    if ((!switchBranch && sameSha) || (automatic && manifest.commitSha === config.skippedCommitSha))
      return { status: 'up-to-date', ciBuild };
    const kind =
      local.platform === 'darwin'
        ? local.installMode === 'restart-now'
          ? 'mac-zip'
          : 'mac-dmg'
        : local.distributionKind;
    const asset = manifest.assets.find(
      asset =>
        asset.platform === local.platform && asset.arch === local.arch && asset.kind === kind,
    );
    if (!asset)
      return {
        status: 'unsupported',
        reason: 'No asset matches this platform and installation mode',
      };
    const {
      branch: targetBranch,
      slug,
      tier,
      commitSha,
      shortSha,
      appVersion,
      codename,
      buildTime,
      dbSchemaVersion,
      backupSchemaVersion,
    } = manifest;
    const target = {
      branch: targetBranch,
      slug,
      tier,
      commitSha,
      shortSha,
      appVersion,
      codename,
      buildTime,
      dbSchemaVersion,
      backupSchemaVersion,
      asset,
    };
    const result: ChangeResult = {
      ...(switchBranch
        ? { status: 'branch-switch', zeroDownload: sameSha }
        : { status: 'update-available' }),
      target,
      ciBuild,
      ...(await getChangelog(config, local, manifest)),
      schemaDowngradeRequired: local.dbSchemaVersion > dbSchemaVersion,
    };
    return { result, assetUrl: releaseUrl(`${direct}/${asset.relativePath}`, config, true) };
  }

  function resetSelection(): void {
    candidate = undefined;
    staged = undefined;
    backupPath = null;
  }

  function checkForUpdates(options?: UpdateCheckOptions): Promise<UpdateCheckResult> {
    if (checking) return checking;
    if (downloading || installing)
      return Promise.resolve(
        candidate?.result ??
          failure(new UpdateError('cancelled', 'Another update operation is in progress')),
      );
    const id = generation;
    resetSelection();
    publish({ status: 'checking' });
    checking = (async () => {
      const local = getBuildInfo();
      let result: UpdateCheckResult;
      try {
        if (!local.canCheckAndDownload || !isValidCommitSha(local.commitSha))
          result = {
            status: 'unsupported',
            reason: local.selfUpdateDisabledReason ?? 'Update is unavailable for this build',
          };
        else {
          if (!isOnline()) throw new UpdateError('network', 'The application is offline');
          const config = await storage.getConfig();
          const checked = await checkCore(
            options?.branch ? { ...config, branch: options.branch } : config,
            {
              ...local,
              dbSchemaVersion: Math.max(local.dbSchemaVersion, options?.localDbVersion ?? 0),
            },
            options?.forceRefresh === true,
            options?.background === true,
          );
          if (id !== generation) throw new UpdateError('cancelled', 'Update configuration changed');
          await storage.changeCache(cache => {
            cache.lastCheckedAt = new Date(now()).toISOString();
          });
          if (id !== generation) throw new UpdateError('cancelled', 'Update configuration changed');
          if ('result' in checked) {
            candidate = checked;
            result = checked.result;
          } else result = checked;
        }
      } catch (error) {
        result = failure(error);
      }
      if (id === generation) publish({ status: 'checked', result });
      return result;
    })().finally(() => {
      checking = undefined;
    });
    return checking;
  }

  function downloadUpdate(): Promise<UpdateStateSnapshot> {
    if (downloading) return downloading;
    const selected = candidate;
    if (
      installing ||
      configWrites > 0 ||
      !selected ||
      (selected.result.status === 'branch-switch' && selected.result.zeroDownload)
    )
      return Promise.resolve(state);
    if (staged) return Promise.resolve(state);
    const id = generation;
    const cancel = new AbortController();
    controller = cancel;
    const { target } = selected.result;
    const { asset } = target;
    const destination = path.join(
      storage.stagingDir,
      `${target.commitSha}-${asset.sha512}${path.extname(asset.relativePath)}`,
    );
    const started = now();
    let lastPush = -Infinity;
    let initial = 0;
    function progress(receivedBytes: number): void {
      const time = now();
      if (lastPush === -Infinity) initial = receivedBytes;
      if (id !== generation || (time - lastPush < 100 && receivedBytes !== asset.size)) return;
      lastPush = time;
      const value = {
        receivedBytes,
        totalBytes: asset.size,
        bytesPerSecond: Math.round(
          ((receivedBytes - initial) * 1000) / Math.max(1, time - started),
        ),
      };
      publish({ status: 'downloading', target, progress: value });
      onProgress?.(value);
    }
    downloading = (async () => {
      try {
        await ensureUpdateDirectory(storage.updatesDir);
        await ensureUpdateDirectory(storage.stagingDir);
        await downloadUpdateAsset({
          asset,
          destination,
          directory: storage.stagingDir,
          controller: cancel,
          progress,
          verifying: () => {
            if (id === generation) publish({ status: 'verifying', target });
          },
          request: (headers, signal) =>
            request(selected.assetUrl, { signal, headers, cache: 'no-store' }),
        });
        if (id !== generation) return state;
        staged = destination;
        return publish({ status: 'staged', target });
      } catch (error) {
        return id === generation ? publish(failure(error)) : state;
      }
    })().finally(() => {
      controller = undefined;
      downloading = undefined;
    });
    return downloading;
  }

  return {
    getBuildInfo,
    getConfig: storage.getConfig,
    async setConfig(patch: UpdaterConfigPatch): Promise<UpdaterConfig> {
      if (installing) throw new UpdateError('install', 'An installation is in progress');
      configWrites++;
      try {
        const config = await storage.setConfig(patch);
        if (
          ('branch' in patch &&
            (checking || (candidate && candidate.result.target.branch !== config.branch))) ||
          'mirrorBaseUrl' in patch ||
          'mirrorMode' in patch
        ) {
          generation++;
          controller?.abort(new UpdateError('cancelled', 'Update configuration changed'));
          resetSelection();
          publish({ status: 'idle' });
        }
        return config;
      } finally {
        configWrites--;
      }
    },
    setAuthToken: storage.setToken,
    async listBranches(): Promise<UpdateBranchSummary[]> {
      if (!isOnline()) throw new UpdateError('network', 'The application is offline');
      return (await getIndex(await storage.getConfig())).branches;
    },
    checkForUpdates,
    downloadUpdate,
    cancelDownload(): void {
      controller?.abort(new UpdateError('cancelled', 'Update download was cancelled'));
    },
    async savePreUpdateBackup(json: string): Promise<PreUpdateBackupResult> {
      const selection = candidate;
      if (!selection || installing)
        return { ok: false, code: 'write-failed', message: 'No update backup is currently needed' };
      try {
        const { target } = selection.result;
        const filePath = await storage.saveBackup(
          target.slug,
          target.shortSha,
          json,
          getBuildInfo(),
        );
        if (selection === candidate) backupPath = filePath;
        return { ok: true, fileName: path.basename(filePath) };
      } catch (error) {
        return { ok: false, code: 'write-failed', message: failure(error).message };
      }
    },
    async installAndRestart(options?: UpdateInstallOptions): Promise<boolean> {
      if (installing || configWrites > 0 || !installer) return false;
      if (!options?.rollback && (!candidate || !staged)) return false;
      installing = true;
      let quitting = false;
      let cancel: AbortController | undefined;
      try {
        if (options?.rollback) {
          quitting = await installer.rollback();
          return quitting;
        }
        if (!candidate || !staged) return false;
        const { result } = candidate;
        const { target } = result;
        const change = {
          ...result,
          schemaDowngradeRequired:
            result.schemaDowngradeRequired ||
            (options?.localDbVersion ?? 0) > target.dbSchemaVersion,
        };
        if (target.asset.kind === 'mac-zip') controller = cancel = new AbortController();
        publish({ status: cancel ? 'extracting' : 'installing', target });
        await installer.install(
          staged,
          change,
          backupPath,
          options?.skipBackup === true,
          () => {
            controller = undefined;
            publish({ status: 'installing', target });
          },
          cancel?.signal,
        );
        const mode = getBuildInfo().installMode;
        quitting = mode === 'restart-now' || mode === 'open-installer';
        if (!quitting) publish({ status: 'staged', target });
        return true;
      } catch (error) {
        publish(failure(cancel?.signal.aborted ? cancel.signal.reason : error, 'install'));
        return false;
      } finally {
        if (cancel) controller = undefined;
        installing = quitting;
      }
    },
    async revealStagedAsset(): Promise<boolean> {
      if (!staged || !installer) return false;
      const target = staged;
      try {
        await (await openUpdateFile(target)).close();
      } catch {
        return false;
      }
      installer.reveal(target);
      return true;
    },
    async revealBackupFolder(): Promise<boolean> {
      if (!installer) return false;
      await ensureUpdateDirectory(storage.updatesDir);
      await ensureUpdateDirectory(storage.backupDir);
      installer.reveal(storage.backupDir);
      return true;
    },
    async consumePostUpdateNotice(): Promise<PostUpdateNotice | null> {
      const pending = await storage.readPending();
      return storage.consumeNotice(
        getBuildInfo(),
        !!pending && !!installer && (await installer.canRollback(pending)),
      );
    },
    readPendingBackup: storage.readPendingBackup,
  };
}
