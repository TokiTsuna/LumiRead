import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { UpdateSnackbar } from '@/components/UpdateSnackbar';
import { UpdateProvider } from '@/contexts/UpdateContext';
import { UIProvider } from '@/contexts/UIContext';
import { useUIActions } from '@/hooks/useUI';
import type { UpdateStateSnapshot } from '../../shared/updateContract';
import { createDomHarness } from '../helpers/jsdomHarness';
import { buildInfo, makeCandidate, updaterConfig } from '../helpers/updateFixtures';

test('suppresses reading notices in zen mode, the boss veil, a modal and RSVP, then persists a skipped commit', async t => {
  const dom = await createDomHarness();
  t.after(() => dom.close());
  let push: (snapshot: UpdateStateSnapshot) => void = () => {};
  const skipped: string[] = [];
  const api = {
    getBuildInfo: async () => buildInfo,
    getUpdaterConfig: async () => updaterConfig,
    checkForUpdates: async () => makeCandidate(),
    onUpdateStateChange(listener: typeof push) {
      push = listener;
      return () => {};
    },
    setUpdaterConfig: async (patch: { skippedCommitSha?: string | null }) => {
      if (patch.skippedCommitSha) skipped.push(patch.skippedCommitSha);
      return { ...updaterConfig, ...patch };
    },
  };
  let ui: ReturnType<typeof useUIActions>;
  function Probe() {
    ui = useUIActions();
    return null;
  }
  const render = (rsvpActive = false) =>
    dom.render(
      React.createElement(
        UIProvider,
        null,
        React.createElement(
          UpdateProvider,
          { api },
          React.createElement(Probe),
          React.createElement(UpdateSnackbar, { rsvpActive }),
        ),
      ),
    );
  const visible = () => dom.container.textContent?.includes('新版本可用');
  await render();
  await dom.run(() => push({ status: 'checked', result: makeCandidate() }));
  assert.ok(visible());
  await dom.run(() => ui.setIsZenMode(true));
  assert.equal(visible(), false);
  await dom.run(() => {
    ui.setIsZenMode(false);
    ui.setIsBossVeilOpen(true);
  });
  assert.equal(visible(), false);
  const unregister = await dom.run(() => {
    ui.setIsBossVeilOpen(false);
    return ui.registerModal('test-modal');
  });
  assert.equal(visible(), false);
  await dom.run(unregister);
  await render(true);
  assert.equal(visible(), false);
  await render();
  assert.ok(visible());
  const skip = [...dom.container.querySelectorAll('button')].find(
    item => item.textContent === '跳过此提交',
  );
  assert.ok(skip);
  await dom.run(() => skip.click());
  assert.deepEqual(skipped, [makeCandidate().target.commitSha]);
  assert.equal(visible(), false);
});

test('renders a rollback alert with a working backup directory action', async t => {
  const dom = await createDomHarness();
  t.after(() => dom.close());
  let opened = 0;
  const api = {
    getBuildInfo: async () => buildInfo,
    getUpdaterConfig: async () => updaterConfig,
    checkForUpdates: async () => makeCandidate(),
    consumePostUpdateNotice: async () => ({
      status: 'rolled-back' as const,
      previousBuild: buildInfo,
      currentBuild: buildInfo,
      pendingBackup: null,
    }),
    revealUpdateBackupFolder: async () => {
      opened++;
      return true;
    },
  };
  await dom.render(
    React.createElement(UpdateProvider, { api }, React.createElement(UpdateSnackbar)),
  );
  const alert = dom.container.querySelector('[role="alert"]');
  assert.match(alert?.textContent ?? '', /已回滚/);
  const button = [...alert!.querySelectorAll('button')].find(
    item => item.textContent === '打开备份目录',
  );
  assert.ok(button);
  await dom.run(() => button.click());
  assert.equal(opened, 1);
});
