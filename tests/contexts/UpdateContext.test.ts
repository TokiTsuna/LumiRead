import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { UpdateProvider } from '@/contexts/UpdateContext';
import { useUpdateSelector, useOptionalUpdateActions } from '@/hooks/useUpdate';
import type { UpdateStateSnapshot } from '../../shared/updateContract';
import { createDomHarness } from '../helpers/jsdomHarness';
import { buildInfo, updaterConfig } from '../helpers/updateFixtures';

function View() {
  const status = useUpdateSelector(value => value.status);
  const notice = useUpdateSelector(value => value.postUpdateNotice?.status);
  const available = useOptionalUpdateActions();
  return React.createElement('span', null, `${status}/${notice ?? '-'}/${Boolean(available)}`);
}

test('Web providers expose unsupported without making updater IPC calls', async () => {
  const dom = await createDomHarness();
  await dom.render(React.createElement(UpdateProvider, null, React.createElement(View)));
  assert.equal(dom.container.textContent, 'unsupported/-/true');
  await dom.close();
});

test('Electron reuses startup notice consumption across StrictMode and receives update pushes', async () => {
  const dom = await createDomHarness();
  let receive: (value: UpdateStateSnapshot) => void = () => {};
  let notices = 0;
  let subscriptions = 0;
  let disposals = 0;
  const api = {
    checkForUpdates: async () => ({ status: 'up-to-date' as const }),
    getUpdaterConfig: async () => updaterConfig,
    getBuildInfo: async () => buildInfo,
    async consumePostUpdateNotice() {
      notices++;
      return {
        status: 'succeeded' as const,
        previousBuild: buildInfo,
        currentBuild: buildInfo,
        pendingBackup: null,
      };
    },
    onUpdateStateChange(listener: (value: UpdateStateSnapshot) => void) {
      subscriptions++;
      receive = listener;
      return () => {
        disposals++;
      };
    },
  };
  await dom.render(
    React.createElement(
      React.StrictMode,
      null,
      React.createElement(UpdateProvider, { api }, React.createElement(View)),
    ),
  );
  assert.equal(notices, 1);
  assert.equal(dom.container.textContent, 'idle/succeeded/true');
  await dom.run(() => receive({ status: 'checked', result: { status: 'up-to-date' } }));
  assert.equal(dom.container.textContent, 'up-to-date/succeeded/true');
  await dom.close();
  assert.equal(disposals, subscriptions);
});
