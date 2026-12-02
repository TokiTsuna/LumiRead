import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUpdateController } from '@/controllers/updateController';
import type { UpdaterConfig, UpdateCheckResult } from '../../shared/updateContract';
import { buildInfo, makeCandidate, updaterConfig } from '../helpers/updateFixtures';

function setup(
  useApi: NonNullable<Parameters<typeof createUpdateController>[0]['api']> = {},
  config: UpdaterConfig = updaterConfig,
) {
  const pending = new Map<number, () => void>();
  const patches: Array<Partial<UpdaterConfig>> = [];
  const controller = createUpdateController({
    api: {
      getBuildInfo: async () => buildInfo,
      getUpdaterConfig: async () => config,
      setUpdaterConfig: async patch => {
        patches.push(patch);
        return { ...config, ...patch };
      },
      checkForUpdates: async () => makeCandidate(),
      ...useApi,
    },
    now: () => 100_000_000,
    schedule: (fn, ms) => {
      pending.set(ms, fn);
      return () => {
        pending.delete(ms);
      };
    },
    probeDbVersion: async () => 3,
    exportBackup: async () => ({ json: '{}', fileName: 'library.json' }),
  });
  return { ...controller, patches, pending };
}

const drain = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

test('keeps only the latest debounced branch preview and applies a zero-download branch immediately', async () => {
  let settle: (value: UpdateCheckResult) => void = () => {};
  const seen: Array<string | undefined> = [];
  const model = setup({
    checkForUpdates: options => {
      seen.push(options?.branch);
      return options?.branch
        ? Promise.resolve({
            ...makeCandidate(options.branch),
            status: 'branch-switch',
            zeroDownload: true,
          })
        : new Promise(resolve => {
            settle = resolve;
          });
    },
  });
  const stop = model.start();
  await drain();
  const first = model.actions.check();
  await drain();
  model.actions.switchBranch('dev');
  model.actions.switchBranch('EXP');
  model.pending.get(220)?.();
  settle(makeCandidate());
  await first;
  await drain();
  assert.deepEqual(seen, [undefined, 'EXP']);
  assert.deepEqual(model.patches, [{ branch: 'EXP' }]);
  assert.equal(model.store.getState().status, 'up-to-date');
  assert.equal(model.store.getState().confirmation, undefined);
  stop();
});

test('runs startup checking after 8 seconds only when due and suppresses the skipped target', async () => {
  let calls = 0;
  const skipped = makeCandidate().target.commitSha;
  const { start, store, pending } = setup(
    {
      checkForUpdates: async options => {
        assert.equal(options?.background, true);
        calls++;
        return makeCandidate();
      },
    },
    { ...updaterConfig, autoCheckOnLaunch: true, checkIntervalHours: 6, skippedCommitSha: skipped },
  );
  const stop = start();
  await drain();
  assert.equal(calls, 0);
  pending.get(8000)?.();
  await drain();
  assert.equal(calls, 1);
  assert.equal(store.getState().status, 'up-to-date');
  stop();
  const fresh = setup(
    {},
    {
      ...updaterConfig,
      autoCheckOnLaunch: true,
      lastCheckedAt: new Date(99_999_999).toISOString(),
    },
  );
  const stopFresh = fresh.start();
  await drain();
  assert.equal(fresh.pending.has(8000), false);
  stopFresh();
});

test('retains preview for confirmation, blocks installation on backup failure, and permits explicit override', async () => {
  const target = makeCandidate('dev', true).target;
  let installs = 0;
  const model = setup({
    checkForUpdates: async () => makeCandidate('dev', true),
    downloadUpdate: async () => ({ status: 'staged', target }),
    savePreUpdateBackup: async () => ({ ok: false, code: 'write-failed', message: 'write failed' }),
    installUpdateAndRestart: async options => {
      assert.equal(options?.skipBackup, true);
      installs++;
      return true;
    },
  });
  const stop = model.start();
  await drain();
  model.actions.switchBranch('dev');
  model.pending.get(220)?.();
  await drain();
  assert.equal(model.store.getState().confirmation, 'download');
  assert.deepEqual(model.patches, []);
  await model.actions.download();
  assert.equal(model.store.getState().status, 'ready');
  model.actions.requestInstall();
  await model.actions.installWithBackup();
  assert.equal(installs, 0);
  assert.equal(model.store.getState().backup.status, 'error');
  await model.actions.installWithBackup(true);
  assert.equal(installs, 1);
  assert.equal(model.store.getState().status, 'installing');
  stop();
});
