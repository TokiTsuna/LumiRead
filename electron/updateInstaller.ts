import { execFile, spawn } from 'node:child_process';
import {
  lstat,
  mkdtemp,
  readFile,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
} from 'node:fs/promises';
import path from 'node:path';
import type { BuildInfo } from '../shared/updateContract';
import { getMacAppBundle } from './buildInfo';
import { isStrictlyInside } from './scopedPaths';
import { verifyUpdateAsset } from './updateDownload';
import type { ChangeResult, UpdateInstallerActions } from './updateEngine';
import { UpdateError } from './updatePolicy';
import {
  ensureUpdateDirectory,
  isMissingFile,
  openUpdateFile,
  writeUpdateFile,
  type PendingUpdate,
  type UpdateStorage,
} from './updateStorage';

const MAC_REPLACE_SCRIPT = `set -eu
trap 'printf "failed\\n" > "$5.error"' EXIT
exec >>"$5" 2>&1
while kill -0 "$4" 2>/dev/null; do sleep 1; done
test ! -e "$3" && test ! -L "$3"
/bin/mv "$1" "$3"
if ! /bin/mv "$2" "$1"; then /bin/mv "$3" "$1"; exit 1; fi
if ! /usr/bin/open -n "$1" --args --updated; then
  /bin/mv "$1" "$2"
  /bin/mv "$3" "$1"
  exit 1
fi
trap - EXIT
`;

interface InstallerOptions {
  storage: UpdateStorage;
  getBuildInfo(): BuildInfo;
  app: { once(event: 'quit', handler: () => void): unknown; quit(): void };
  shell: { showItemInFolder(entry: string): void; openPath(entry: string): Promise<string> };
  executablePath: string;
  portableLauncher: string | null;
  portableScriptPath: string;
  logsDir: string;
  onError(message: string, error: unknown): void;
  onCrashLoop?(rollbackAvailable: boolean): void;
}

type Action = () => void | Promise<void>;

function installerError(message: string): UpdateError {
  return new UpdateError('install', message);
}

function portableReplacement(launcher: string, shortSha: string): string {
  return path.join(path.dirname(launcher), `.lumiread-update-${shortSha}.new.exe`);
}

function macReplacement(bundle: string): string {
  return path.join(path.dirname(bundle), '.LumiRead.app.new');
}

async function assertAbsent(target: string): Promise<void> {
  try {
    await lstat(target);
  } catch (error) {
    if (isMissingFile(error)) return;
    throw error;
  }
  throw installerError('An existing update replacement must be recovered first');
}

function run(command: string, args: string[], signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      command,
      args,
      { encoding: 'utf8', maxBuffer: 64 * 1024, timeout: 120_000, signal },
      (error, output) => {
        if (signal?.aborted && child.exitCode === null && child.signalCode === null) {
          child.once('close', () => reject(signal.reason));
        } else if (error) reject(error);
        else resolve(output.trim());
      },
    );
  });
}

async function assertSafeBundle(
  root: string,
  signal?: AbortSignal,
  directory = root,
): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    signal?.throwIfAborted();
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) {
      const target = await readlink(file);
      if (
        path.isAbsolute(target) ||
        !isStrictlyInside(root, path.resolve(directory, target)) ||
        !isStrictlyInside(root, await realpath(file))
      )
        throw installerError('Extracted application has an out-of-scope symbolic link');
    } else if (entry.isDirectory()) {
      await assertSafeBundle(root, signal, file);
    } else if (!entry.isFile() || (await lstat(file)).nlink !== 1) {
      throw installerError('Extracted application contains an unsupported file');
    }
  }
}

async function verifyMacBundle(bundle: string, signal?: AbortSignal): Promise<void> {
  if (!(await lstat(bundle)).isDirectory())
    throw installerError('Expected a macOS application bundle');
  await assertSafeBundle(await realpath(bundle), signal);
  const contents = path.join(bundle, 'Contents');
  const info = path.join(contents, 'Info.plist');
  await (await openUpdateFile(info)).close();
  await (await openUpdateFile(path.join(contents, 'Resources', 'app.asar'))).close();
  const id = await run(
    '/usr/bin/plutil',
    ['-extract', 'CFBundleIdentifier', 'raw', '-o', '-', info],
    signal,
  );
  if (id !== 'com.lumiread.app')
    throw installerError('The update bundle identifier does not match LumiRead');
}

export function createUpdateInstaller(options: InstallerOptions) {
  const { storage, app, shell, getBuildInfo, portableLauncher, executablePath, logsDir, onError } =
    options;
  const macBundle = getMacAppBundle(executablePath);
  const swapLog = path.join(logsDir, 'updater-swap.log');
  const swapError = `${swapLog}.error`;
  let startup: Promise<PendingUpdate | null> | undefined;
  let healthTimer: ReturnType<typeof setTimeout> | undefined;
  let readyGeneration = 0;

  function spawnAfterQuit(command: string, args: string[]): Action {
    return () => {
      app.once('quit', () => {
        try {
          const process = spawn(command, args, {
            detached: true,
            windowsHide: true,
            stdio: 'ignore',
          });
          process.once('error', error => onError('Could not launch update installer', error));
          process.unref();
        } catch (error) {
          onError('Could not launch update installer', error);
        }
      });
      app.quit();
    };
  }

  async function openPath(file: string, quit = false): Promise<void> {
    if (await shell.openPath(file)) throw installerError('Could not open the update installer');
    if (quit) app.quit();
  }

  async function portableSwap(
    targetExe: string,
    replacementExe: string,
    backupExe: string,
  ): Promise<Action> {
    await assertAbsent(backupExe);
    await ensureUpdateDirectory(logsDir);
    await rm(swapError, { force: true });
    const jobDir = await mkdtemp(path.join(storage.updatesDir, 'portable-'));
    const script = path.join(jobDir, 'apply-portable.ps1');
    const job = path.join(jobDir, 'swap-job.json');
    await writeUpdateFile(script, await readFile(options.portableScriptPath));
    await writeUpdateFile(
      job,
      JSON.stringify({
        targetExe,
        replacementExe,
        backupExe,
        innerPid: process.pid,
        outerPid: process.ppid,
        logPath: swapLog,
      }),
    );
    const powershell = path.win32.join(
      process.env.SystemRoot || 'C:\\Windows',
      'System32',
      'WindowsPowerShell',
      'v1.0',
      'powershell.exe',
    );
    return spawnAfterQuit(powershell, [
      '-NoProfile',
      '-NonInteractive',
      '-WindowStyle',
      'Hidden',
      '-ExecutionPolicy',
      'Bypass',
      '-File',
      script,
      '-JobPath',
      job,
    ]);
  }

  async function macSwap(target: string, replacement: string, backup: string): Promise<Action> {
    await assertAbsent(backup);
    await ensureUpdateDirectory(logsDir);
    await rm(swapError, { force: true });
    return spawnAfterQuit('/bin/sh', [
      '-c',
      MAC_REPLACE_SCRIPT,
      'lumiread-updater',
      target,
      replacement,
      backup,
      String(process.pid),
      swapLog,
    ]);
  }

  function previousFile(kind: PendingUpdate['rollbackKind']): string | undefined {
    if (kind === 'portable' && portableLauncher)
      return path.join(path.dirname(portableLauncher), 'LumiRead.prev.exe');
    if (kind === 'mac-zip' && macBundle) return `${macBundle}.bak`;
  }

  async function canRollback(pending: PendingUpdate): Promise<boolean> {
    const current = getBuildInfo();
    if (
      pending.health !== 'crash-loop-detected' ||
      pending.toCommitSha !== current.commitSha ||
      pending.toBranch !== current.branch
    )
      return false;
    const file = previousFile(pending.rollbackKind);
    if (!file) return false;
    const result = await lstat(file).catch(() => null);
    return pending.rollbackKind === 'mac-zip'
      ? !!result?.isDirectory()
      : !!result?.isFile() && result.nlink === 1;
  }

  async function prepareInstallation(
    source: string,
    candidate: ChangeResult,
    current: BuildInfo,
    signal?: AbortSignal,
  ): Promise<{ apply: Action; rollbackKind?: PendingUpdate['rollbackKind']; discard?: Action }> {
    const { asset, shortSha } = candidate.target;
    if (current.installMode === 'manual-reveal') {
      await verifyUpdateAsset(source, asset);
      return { apply: () => shell.showItemInFolder(source) };
    }
    if (asset.kind === 'portable' && portableLauncher && current.installMode === 'restart-now') {
      const replacement = portableReplacement(portableLauncher, shortSha);
      const discard = () => rm(replacement, { force: true });
      await (await openUpdateFile(portableLauncher)).close();
      await verifyUpdateAsset(source, asset, replacement);
      try {
        const backup = previousFile('portable')!;
        return {
          apply: await portableSwap(portableLauncher, replacement, backup),
          rollbackKind: 'portable',
          discard,
        };
      } catch (error) {
        await discard();
        throw error;
      }
    }
    const dir = await mkdtemp(path.join(storage.updatesDir, 'verified-'));
    const snapshot = path.join(dir, path.basename(asset.relativePath));
    const discard = () => rm(dir, { recursive: true, force: true });
    try {
      await verifyUpdateAsset(source, asset, snapshot, signal);
      if (asset.kind === 'nsis') {
        const apply =
          current.installMode === 'restart-now'
            ? spawnAfterQuit(snapshot, ['/S', '--updated', '--force-run'])
            : () => openPath(snapshot, true);
        return { apply, discard };
      }
      if (asset.kind === 'mac-dmg') return { apply: () => openPath(snapshot), discard };
      if (asset.kind === 'mac-zip' && macBundle) {
        const placement = macReplacement(macBundle);
        const backup = previousFile('mac-zip')!;
        await assertAbsent(placement);
        const apply = await macSwap(macBundle, placement, backup);
        const extractDir = await mkdtemp(path.join(path.dirname(macBundle), '.lumiread-extract-'));
        try {
          await run('/usr/bin/ditto', ['-x', '-k', snapshot, extractDir], signal);
          await assertSafeBundle(await realpath(extractDir), signal);
          const bundle = path.join(extractDir, 'LumiRead.app');
          await verifyMacBundle(bundle, signal);
          signal?.throwIfAborted();
          await rename(bundle, placement);
        } finally {
          await rm(extractDir, { recursive: true, force: true });
        }
        await discard();
        return {
          apply,
          rollbackKind: 'mac-zip',
          discard: () => rm(placement, { recursive: true, force: true }),
        };
      }
      throw installerError('Update package does not match the installation mode');
    } catch (error) {
      await discard();
      throw error;
    }
  }

  const actions: UpdateInstallerActions = {
    async install(file, candidate, backupPath, skipBackup, applying, signal) {
      const previous = await storage.readPending();
      if (
        previous &&
        (previous.health === 'crash-loop-detected' ||
          previous.health === 'rollback-requested' ||
          (previous.health === 'pending' && (previous.launchAttempts > 0 || previous.rollbackKind)))
      ) {
        throw installerError('An earlier update still needs recovery');
      }
      const requireBackup = candidate.schemaDowngradeRequired && !skipBackup;
      if (requireBackup && !backupPath)
        throw installerError('Save a library backup before installing an older database schema');
      await ensureUpdateDirectory(storage.updatesDir);
      const current = getBuildInfo();
      const { target } = candidate;
      const { apply, rollbackKind, discard } = await prepareInstallation(
        file,
        candidate,
        current,
        signal,
      );
      const pending: PendingUpdate = {
        previousBuild: current,
        fromBranch: current.branch,
        fromShortSha: current.shortSha,
        toBranch: target.branch,
        toShortSha: target.shortSha,
        toCommitSha: target.commitSha,
        backupPath,
        schemaDowngradePlanned: candidate.schemaDowngradeRequired,
        launchAttempts: 0,
        health: 'pending',
        noticeConsumed: false,
        rollbackKind,
      };
      let recorded = false;
      try {
        signal?.throwIfAborted();
        await storage.writePending(pending);
        recorded = true;
        if (requireBackup && !(await storage.readPendingBackup()))
          throw installerError('The required library backup is unavailable');
        signal?.throwIfAborted();
        applying();
        await apply();
      } catch (error) {
        if (recorded) await (previous ? storage.writePending(previous) : storage.clearPending());
        await discard?.();
        throw error;
      }
    },
    async rollback() {
      const pending = await storage.readPending();
      if (!pending || !(await canRollback(pending))) return false;
      const backup = previousFile(pending.rollbackKind)!;
      const target = pending.rollbackKind === 'portable' ? portableLauncher! : macBundle!;
      const failed = `${target}.failed-${pending.toShortSha}`;
      if (pending.rollbackKind === 'mac-zip') await verifyMacBundle(backup);
      const apply =
        pending.rollbackKind === 'portable'
          ? await portableSwap(target, backup, failed)
          : await macSwap(target, backup, failed);
      await storage.writePending({
        ...pending,
        health: 'rollback-requested',
        noticeConsumed: false,
      });
      await apply();
      return true;
    },
    canRollback,
    reveal: file => shell.showItemInFolder(file),
  };

  async function retirePrevious(pending: PendingUpdate): Promise<void> {
    const file = previousFile(pending.rollbackKind);
    if (!file) return;
    const metadata = await lstat(file).catch(error => {
      if (!isMissingFile(error)) throw error;
    });
    if (!metadata) return;
    if (pending.rollbackKind === 'portable' ? !metadata.isFile() : !metadata.isDirectory())
      throw installerError('Previous version is not at its expected path');
    await rm(file, { recursive: metadata.isDirectory(), force: true });
  }

  async function clearFailedInstallation(): Promise<void> {
    if (!(await lstat(swapError).catch(() => null))?.isFile()) return;
    const pending = await storage.readPending();
    const current = getBuildInfo();
    if (
      !pending?.rollbackKind ||
      pending.health !== 'pending' ||
      pending.launchAttempts ||
      pending.fromBranch !== current.branch ||
      pending.previousBuild.commitSha !== current.commitSha
    )
      return;
    const replacement =
      pending.rollbackKind === 'portable' && portableLauncher
        ? portableReplacement(portableLauncher, pending.toShortSha)
        : pending.rollbackKind === 'mac-zip' && macBundle
          ? macReplacement(macBundle)
          : undefined;
    if (!replacement) return;
    const expected = await lstat(replacement).catch(() => null);
    if (
      expected &&
      (pending.rollbackKind === 'portable' ? expected.isFile() : expected.isDirectory())
    ) {
      await rm(replacement, { recursive: expected.isDirectory(), force: true });
    }
    await storage.clearPending();
    await rm(swapError, { force: true });
    onError('更新安装失败，已保留原版本', new Error('See updater-swap.log'));
  }

  function start(): Promise<PendingUpdate | null> {
    startup ??= clearFailedInstallation()
      .then(() => storage.beginLaunch(getBuildInfo()))
      .then(async pending => {
        if (pending?.health === 'succeeded') await retirePrevious(pending);
        if (pending?.health === 'crash-loop-detected')
          options.onCrashLoop?.(await canRollback(pending));
        return pending;
      })
      .catch(error => {
        onError('Could not initialize update health monitoring', error);
        return null;
      });
    return startup;
  }

  function rendererGone(): void {
    readyGeneration++;
    clearTimeout(healthTimer);
  }

  return {
    ...actions,
    start,
    rendererGone,
    rendererReady(isHealthy: () => boolean): void {
      rendererGone();
      const generation = readyGeneration;
      void start().then(pending => {
        if (pending?.health !== 'pending' || generation !== readyGeneration) return;
        healthTimer = setTimeout(() => {
          if (generation !== readyGeneration || !isHealthy()) return;
          void storage
            .markHealthy(getBuildInfo())
            .then(healthy => healthy && retirePrevious(healthy))
            .catch(error => onError('Could not latch a healthy update launch', error));
        }, 15_000);
      });
    },
  };
}
