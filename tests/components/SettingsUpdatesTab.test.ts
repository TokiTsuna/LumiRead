import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { SettingsUpdatesTab } from '@/components/settings/SettingsUpdatesTab';
import { searchSettings } from '@/components/settings/settingsCatalog';
import { UpdateProvider } from '@/contexts/UpdateContext';
import type { UpdateStateSnapshot } from '../../shared/updateContract';
import { createDomHarness } from '../helpers/jsdomHarness';
import { buildInfo, makeCandidate, updaterConfig } from '../helpers/updateFixtures';

test('Web mode hides the update panel and filters update search entries', async t => {
  const dom = await createDomHarness();
  t.after(() => dom.close());
  await dom.render(React.createElement(SettingsUpdatesTab));
  assert.equal(dom.container.textContent, '');
  assert.equal(searchSettings('软件更新').length, 0);
  await dom.close();
});

test('version, build status, and download stages expose accessible update controls', async t => {
  const dom = await createDomHarness();
  t.after(() => dom.close());
  let push: (snapshot: UpdateStateSnapshot) => void = () => {};
  const api = {
    checkForUpdates: async () => makeCandidate(),
    getBuildInfo: async () => buildInfo,
    getUpdaterConfig: async () => updaterConfig,
    onUpdateStateChange(listener: typeof push) {
      push = listener;
      return () => {};
    },
  };
  Object.defineProperty(dom.window, 'electronAPI', { value: api, configurable: true });
  await dom.render(
    React.createElement(UpdateProvider, { api }, React.createElement(SettingsUpdatesTab)),
  );
  assert.equal(searchSettings('软件更新').length, 6);
  assert.ok(
    dom.container
      .querySelector('[data-setting-key="updateStatus"]')
      ?.textContent?.includes('aaaaaaa'),
  );
  const candidate = {
    ...makeCandidate(),
    ciBuild: {
      status: 'building' as const,
      headSha: 'c'.repeat(40),
      shortHeadSha: 'cccccccc',
      runUrl: 'https://github.com/TokiTsuna/LumiRead/actions/runs/12',
    },
  };
  await dom.run(() => push({ status: 'checked', result: candidate }));
  assert.match(dom.container.textContent ?? '', /查看构建进度/);
  await dom.run(() =>
    push({
      status: 'downloading',
      target: candidate.target,
      progress: { receivedBytes: 50, totalBytes: 100, bytesPerSecond: 15 },
    }),
  );
  assert.equal(dom.container.querySelector('progress[aria-label]')?.getAttribute('value'), '50');
  assert.match(dom.container.textContent ?? '', /取消下载/);
  await dom.run(() => push({ status: 'verifying', target: candidate.target }));
  assert.match(dom.container.textContent ?? '', /校验/);
  await dom.run(() => push({ status: 'extracting', target: candidate.target }));
  assert.match(dom.container.textContent ?? '', /解压/);
  await dom.run(() => push({ status: 'staged', target: candidate.target }));
  assert.match(dom.container.textContent ?? '', /立即重启安装/);
  await dom.close();
});

test('a preview branch opens the labelled safety dialog before it changes tracking or downloads', async t => {
  const dom = await createDomHarness();
  t.after(() => dom.close());
  await import('@/components/UpdateBranchSafetyModal');
  let writes = 0;
  const api = {
    checkForUpdates: async () => makeCandidate('EXP', true),
    getBuildInfo: async () => buildInfo,
    getUpdaterConfig: async () => updaterConfig,
    listUpdateBranches: async () => [
      {
        branch: 'EXP',
        slug: 'exp',
        tier: 'experimental' as const,
        latestCommitSha: 'b'.repeat(40),
        publishedAt: '2026-12-02T00:00:00Z',
        manifestSha512: 'c'.repeat(128),
      },
    ],
    setUpdaterConfig: async () => {
      writes++;
      return updaterConfig;
    },
  };
  Object.defineProperty(dom.window, 'electronAPI', { value: api, configurable: true });
  await dom.render(
    React.createElement(UpdateProvider, { api }, React.createElement(SettingsUpdatesTab)),
  );
  const branch = [...dom.container.querySelectorAll('button')].find(item =>
    item.textContent?.includes('EXP'),
  );
  assert.ok(branch);
  await dom.run(async () => {
    branch.click();
    await new Promise(resolve => setTimeout(resolve, 250));
  });
  const dialog = dom.document.querySelector('[role="dialog"][aria-modal="true"]');
  assert.ok(dialog && dialog.getAttribute('aria-labelledby'));
  assert.match(dialog.textContent ?? '', /数据库版本更低/);
  assert.equal(writes, 0);
  await dom.close();
});
