import { createStore } from '@/state/createStore';
import type { LibraryBackupExport } from '@/hooks/useLibraryBackupExport';
import type { UpdateCandidate, UpdateMachineState } from '@/types/updater';
import type { IElectronAPI } from '@/types/electron';
import type {
  UpdateCheckResult,
  UpdateStateSnapshot,
  UpdaterConfigPatch,
} from '../../shared/updateContract';

interface ControllerOptions {
  api?: Partial<IElectronAPI>;
  exportBackup(portable?: boolean): Promise<LibraryBackupExport>;
  savePortable?(backup: LibraryBackupExport): void;
  probeDbVersion(): Promise<number>;
  notify?(text: string): void;
  now?: () => number;
  schedule?: (run: () => void, ms: number) => () => void;
}

export const UNSUPPORTED_UPDATE_STATE: UpdateMachineState = {
  status: 'unsupported',
  branches: [],
  branchesLoading: false,
  backup: { status: 'idle' },
};

function scheduleTimeout(run: () => void, ms: number): () => void {
  const timer = setTimeout(run, ms);
  return () => clearTimeout(timer);
}

function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function needsDownloadConfirmation(candidate: UpdateCandidate): boolean {
  return (
    candidate.status === 'branch-switch' ||
    candidate.schemaDowngradeRequired ||
    candidate.target.tier === 'experimental'
  );
}

export function createUpdateController({
  api,
  exportBackup,
  savePortable,
  probeDbVersion,
  notify,
  now = Date.now,
  schedule = scheduleTimeout,
}: ControllerOptions) {
  const supported = Boolean(api?.checkForUpdates);
  const store = createStore<UpdateMachineState>(
    supported ? { ...UNSUPPORTED_UPDATE_STATE, status: 'idle' } : UNSUPPORTED_UPDATE_STATE,
  );
  const set = (patch: Partial<UpdateMachineState>) =>
    store.setState(state => ({ ...state, ...patch }));
  const clearCheck = {
    candidate: undefined,
    result: undefined,
    ciBuild: undefined,
    previewBranch: undefined,
    progress: undefined,
    confirmation: undefined,
    error: undefined,
  };
  let checkRevision = 0;
  let checkQueue = Promise.resolve();
  let queuedChecks = 0;
  let configQueue = Promise.resolve();
  let activeOperation: 'download' | 'install' | 'export' | 'rollback' | undefined;
  let activeConnection = 0;
  let cancelBranchTimer: (() => void) | undefined;
  let cancelReminder: (() => void) | undefined;
  let refreshingBranches: Promise<void> | undefined;

  const bootstrap = () =>
    Promise.allSettled([
      api?.getBuildInfo?.(),
      api?.getUpdaterConfig?.(),
      api?.consumePostUpdateNotice?.(),
    ] as const);
  let started: ReturnType<typeof bootstrap> | undefined;

  function writeConfig(patch: UpdaterConfigPatch): Promise<boolean> {
    const run = configQueue.then(async () => {
      try {
        const config = await api?.setUpdaterConfig?.(patch);
        if (!config) throw new Error('当前版本无法保存更新设置');
        set({ config, configError: undefined });
        return true;
      } catch (error) {
        set({ configError: errorText(error, '无法保存更新设置') });
        return false;
      }
    });
    configQueue = run.then(() => {});
    return run;
  }

  function applyCheck(result: UpdateCheckResult, branch?: string): void {
    if (result.status === 'branch-switch' && result.zeroDownload) {
      result = { status: 'up-to-date', ciBuild: result.ciBuild };
    }
    const candidate =
      result.status === 'update-available' || result.status === 'branch-switch'
        ? result
        : undefined;
    set({
      ...clearCheck,
      result,
      candidate,
      status: result.status === 'update-available' ? 'available' : result.status,
      ciBuild: 'ciBuild' in result ? result.ciBuild : undefined,
      confirmation: branch && candidate ? 'download' : undefined,
      previewBranch: branch && candidate ? branch : undefined,
      backup: { status: 'idle' },
      error: result.status === 'error' ? result.message : undefined,
    });
  }

  function queueCheck(
    revision: number,
    options: { branch?: string; background?: boolean; forceRefresh?: boolean },
  ): Promise<void> {
    queuedChecks++;
    const run = checkQueue
      .then(async () => {
        if (revision !== checkRevision) return;
        try {
          await configQueue;
          const localDbVersion = await probeDbVersion();
          if (revision !== checkRevision || !api?.checkForUpdates) return;
          let result = await api.checkForUpdates({ ...options, localDbVersion });
          if (revision !== checkRevision) return;
          const config = store.getState().config;
          if (config && result.status !== 'error' && result.status !== 'unsupported')
            set({ config: { ...config, lastCheckedAt: new Date(now()).toISOString() } });
          if (
            options.background &&
            (result.status === 'update-available' || result.status === 'branch-switch') &&
            result.target.commitSha === config?.skippedCommitSha
          ) {
            result = { status: 'up-to-date', ciBuild: result.ciBuild };
          }
          if (
            options.branch &&
            (result.status === 'up-to-date' ||
              (result.status === 'branch-switch' && result.zeroDownload))
          ) {
            const ciBuild = result.ciBuild;
            if (!(await writeConfig({ branch: options.branch })))
              throw new Error('无法切换更新通道');
            if (revision !== checkRevision) return;
            notify?.(`已切换追踪分支至 ${options.branch}`);
            result = { status: 'up-to-date', ciBuild };
          }
          applyCheck(result, options.branch);
        } catch (error) {
          if (revision === checkRevision)
            applyCheck({ status: 'error', message: errorText(error, '检查更新失败') });
        }
      })
      .finally(() => {
        queuedChecks--;
      });
    checkQueue = run;
    return run;
  }

  function check(forceRefresh = true, background = false): Promise<void> {
    if (
      !supported ||
      activeOperation ||
      store.getState().status === 'installing' ||
      (background && (queuedChecks || cancelBranchTimer))
    )
      return Promise.resolve();
    cancelBranchTimer?.();
    cancelBranchTimer = undefined;
    const revision = ++checkRevision;
    set({ ...clearCheck, status: 'checking' });
    return queueCheck(revision, { forceRefresh, background });
  }

  function switchBranch(branch: string): void {
    if (!supported || activeOperation || store.getState().status === 'installing') return;
    cancelBranchTimer?.();
    const revision = ++checkRevision;
    set({ ...clearCheck, previewBranch: branch, status: 'checking' });
    cancelBranchTimer = schedule(() => {
      cancelBranchTimer = undefined;
      void queueCheck(revision, { branch, forceRefresh: false });
    }, 220);
  }

  function receive(snapshot: UpdateStateSnapshot): void {
    if (snapshot.status === 'checking' || snapshot.status === 'checked') {
      if (queuedChecks || cancelBranchTimer || activeOperation) return;
      if (snapshot.status === 'checked') applyCheck(snapshot.result);
      else set({ ...clearCheck, status: 'checking' });
      return;
    }
    if (snapshot.status === 'idle' || queuedChecks || cancelBranchTimer) return;
    if (
      'target' in snapshot &&
      store.getState().candidate?.target.commitSha !== snapshot.target.commitSha &&
      !activeOperation
    )
      return;
    if (snapshot.status === 'error') {
      set({ status: 'error', error: snapshot.message });
    } else {
      set({
        status: snapshot.status === 'staged' ? 'ready' : snapshot.status,
        ...('progress' in snapshot && { progress: snapshot.progress }),
      });
    }
  }

  function start(): () => void {
    if (!supported) return () => {};
    const connection = ++activeConnection;
    const mountedAt = now();
    const unsubscribeState = api?.onUpdateStateChange?.(receive);
    const unsubscribeProgress = api?.onUpdateDownloadProgress?.(progress => {
      if (store.getState().status === 'downloading') set({ progress });
    });
    let cancelStartup: (() => void) | undefined;
    started ??= bootstrap();
    void started.then(([build, config, notice]) => {
      if (connection !== activeConnection) return;
      const info = build.status === 'fulfilled' ? build.value : undefined;
      const loaded = config.status === 'fulfilled' ? config.value : undefined;
      set({
        buildInfo: info,
        config: loaded,
        postUpdateNotice: notice.status === 'fulfilled' ? (notice.value ?? undefined) : undefined,
        ...(info?.canCheckAndDownload === false && { status: 'unsupported' }),
        ...(config.status === 'rejected' && { configError: '无法读取更新设置' }),
      });
      const due = () => {
        const config = store.getState().config;
        return (
          info?.canCheckAndDownload !== false &&
          config?.autoCheckOnLaunch &&
          !(now() - Date.parse(config.lastCheckedAt ?? '') < config.checkIntervalHours * 3_600_000)
        );
      };
      if (due())
        cancelStartup = schedule(
          () => {
            if (due()) void check(false, true);
          },
          Math.max(0, 8000 - (now() - mountedAt)),
        );
    });
    return () => {
      if (connection !== activeConnection) return;
      activeConnection++;
      checkRevision++;
      unsubscribeState?.();
      unsubscribeProgress?.();
      cancelStartup?.();
      cancelBranchTimer?.();
      cancelBranchTimer = undefined;
      cancelReminder?.();
    };
  }

  const actions = {
    check,
    switchBranch,
    refreshBranches(): Promise<void> {
      if (!api?.listUpdateBranches) return Promise.resolve();
      if (refreshingBranches) return refreshingBranches;
      set({ branchesLoading: true, branchesError: undefined });
      refreshingBranches = api
        .listUpdateBranches()
        .then(branches => set({ branches }))
        .catch(error => {
          set({ branchesError: errorText(error, '无法获取发布分支') });
        })
        .finally(() => {
          refreshingBranches = undefined;
          set({ branchesLoading: false });
        });
      return refreshingBranches;
    },
    async setConfig(patch: UpdaterConfigPatch): Promise<void> {
      if (activeOperation || store.getState().status === 'installing') return;
      if ('mirrorBaseUrl' in patch || 'mirrorMode' in patch) {
        checkRevision++;
        cancelBranchTimer?.();
        cancelBranchTimer = undefined;
        set({ ...clearCheck, status: 'idle', branches: [] });
      }
      await writeConfig(patch);
    },
    setToken(token: string | null): Promise<boolean> {
      const run = configQueue.then(async () => {
        try {
          const config = await api?.setUpdaterAuthToken?.(token);
          if (!config) throw new Error('Unavailable');
          set({ config, configError: undefined });
          return true;
        } catch {
          set({ configError: token ? '无法安全保存访问令牌' : '无法清除访问令牌' });
          return false;
        }
      });
      configQueue = run.then(() => {});
      return run;
    },
    requestDownload(): void {
      const { candidate } = store.getState();
      if (!candidate || activeOperation) return;
      if (needsDownloadConfirmation(candidate)) set({ confirmation: 'download' });
      else void actions.download();
    },
    async download(): Promise<void> {
      const { candidate, previewBranch } = store.getState();
      if (!candidate || activeOperation || !api?.downloadUpdate) return;
      activeOperation = 'download';
      try {
        if (previewBranch && !(await writeConfig({ branch: previewBranch }))) return;
        set({
          status: 'downloading',
          confirmation: undefined,
          previewBranch: undefined,
          error: undefined,
          progress: {
            receivedBytes: 0,
            totalBytes: candidate.target.asset.size,
            bytesPerSecond: 0,
          },
        });
        const snapshot = await api.downloadUpdate();
        receive(snapshot);
        if (snapshot.status === 'idle' || snapshot.status === 'checked')
          set({ status: 'error', error: '下载目标已失效，请重新检查更新' });
      } catch (error) {
        set({ status: 'error', error: errorText(error, '下载失败') });
      } finally {
        activeOperation = undefined;
      }
    },
    async cancelDownload(): Promise<void> {
      try {
        await api?.cancelUpdateDownload?.();
      } catch {
        set({ error: '无法取消下载' });
      }
    },
    requestInstall(): void {
      if (store.getState().status === 'ready')
        set({ confirmation: 'install', backup: { status: 'idle' }, error: undefined });
    },
    closeConfirmation(): void {
      if (activeOperation) return;
      if (store.getState().previewBranch) set({ ...clearCheck, status: 'idle' });
      else set({ confirmation: undefined });
    },
    async installWithBackup(skipBackup = false): Promise<void> {
      const { status, backup, buildInfo } = store.getState();
      if (
        status !== 'ready' ||
        activeOperation ||
        !api?.installUpdateAndRestart ||
        (skipBackup && backup.status !== 'error')
      )
        return;
      activeOperation = 'install';
      try {
        if (!skipBackup && backup.status !== 'saved') {
          set({ backup: { status: 'saving' }, error: undefined });
          try {
            const backup = await exportBackup();
            const saved = await api.savePreUpdateBackup?.(backup.json);
            if (!saved?.ok) {
              set({
                backup: {
                  status: 'error',
                  code: saved?.code ?? 'write-failed',
                  message: saved?.message ?? '无法保存更新前备份',
                },
              });
              return;
            }
            set({ backup: { status: 'saved' } });
          } catch (error) {
            const message = errorText(error, '无法保存更新前备份');
            set({
              backup: {
                status: 'error',
                code: message.includes('25 MiB') ? 'too-large' : 'write-failed',
                message,
              },
            });
            return;
          }
        }
        const localDbVersion = await probeDbVersion();
        set({
          status:
            store.getState().candidate?.target.asset.kind === 'mac-zip'
              ? 'extracting'
              : 'installing',
          error: undefined,
        });
        if (!(await api.installUpdateAndRestart({ skipBackup, localDbVersion })))
          throw new Error(store.getState().error ?? '无法执行更新安装');
        const manual =
          buildInfo?.installMode === 'manual-dmg' || buildInfo?.installMode === 'manual-reveal';
        set({ confirmation: undefined, status: manual ? 'ready' : 'installing' });
      } catch (error) {
        set({ status: 'ready', error: errorText(error, '更新安装失败') });
      } finally {
        activeOperation = undefined;
      }
    },
    async exportPortableBackup(): Promise<void> {
      if (activeOperation || !savePortable) return;
      activeOperation = 'export';
      try {
        savePortable(await exportBackup(true));
        notify?.('已另存便携备份');
      } catch (error) {
        set({ error: errorText(error, '无法另存便携备份') });
      } finally {
        activeOperation = undefined;
      }
    },
    async revealBackupFolder(): Promise<void> {
      try {
        if (await api?.revealUpdateBackupFolder?.()) return;
      } catch {
        /* shared fallback */
      }
      notify?.('无法打开备份目录');
    },
    async rollback(): Promise<void> {
      if (activeOperation || !api?.installUpdateAndRestart) return;
      activeOperation = 'rollback';
      try {
        if (await api.installUpdateAndRestart({ rollback: true })) {
          set({ status: 'installing', postUpdateNotice: undefined });
          return;
        }
        notify?.('无法恢复上一版本，请打开备份目录');
      } catch {
        notify?.('无法恢复上一版本，请打开备份目录');
      } finally {
        activeOperation = undefined;
      }
    },
    async skipCommit(): Promise<void> {
      const { candidate } = store.getState();
      if (candidate && !(await writeConfig({ skippedCommitSha: candidate.target.commitSha })))
        notify?.('无法保存跳过的提交');
    },
    snooze(): void {
      const sha = store.getState().candidate?.target.commitSha;
      if (!sha) return;
      cancelReminder?.();
      set({ snoozedCommitSha: sha });
      cancelReminder = schedule(() => set({ snoozedCommitSha: undefined }), 3_600_000);
    },
    clearNotice(): void {
      set({ postUpdateNotice: undefined });
    },
  };
  return { store, actions, start };
}

export type UpdateController = ReturnType<typeof createUpdateController>;
