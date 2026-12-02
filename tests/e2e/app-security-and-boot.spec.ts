import { expect, test } from '@playwright/test';
import { launchLumiRead } from './helpers/electronApp';
import { buildInfo, makeCandidate, updaterConfig } from '../helpers/updateFixtures';

test.describe('Electron boot & security contract', () => {
  test('launches built production bundle with sandbox, contextIsolation, minimal preload bridge, and strict CSP', async () => {
    const handle = await launchLumiRead();
    try {
      const { app, page } = handle;

      // Wait for primary shell and DropZone to finish booting.
      await expect(page.getByRole('heading', { name: 'LUMI READ', exact: true })).toBeVisible();
      await expect(page.getByRole('button', { name: '选取本地文件', exact: true })).toBeVisible();

      // Verify main process loaded dist/index.html with hardened webPreferences.
      const mainSecurity = await app.evaluate(({ BrowserWindow }) => {
        const win = BrowserWindow.getAllWindows()[0];
        if (!win) {
          throw new Error('Expected main BrowserWindow to exist');
        }
        const webContents = win.webContents as Electron.WebContents & {
          getLastWebPreferences?: () => {
            sandbox?: boolean;
            contextIsolation?: boolean;
            nodeIntegration?: boolean;
          };
        };
        const prefs = webContents.getLastWebPreferences?.() ?? {};
        return {
          url: webContents.getURL(),
          sandbox: prefs.sandbox,
          contextIsolation: prefs.contextIsolation,
          nodeIntegration: prefs.nodeIntegration,
        };
      });

      expect(mainSecurity.url).toMatch(/^file:\/.*\/dist\/index\.html$/i);
      expect(mainSecurity.sandbox).toBe(true);
      expect(mainSecurity.contextIsolation).toBe(true);
      expect(mainSecurity.nodeIntegration).toBe(false);

      // Verify renderer global surface: no Node/Electron internals, only window.electronAPI bridge.
      const rendererGlobals = await page.evaluate(() => {
        const w = window as unknown as Record<string, unknown>;
        const proc = w.process as { versions?: { node?: string } } | undefined;
        const api = w.electronAPI as Record<string, unknown> | undefined;
        return {
          hasRequire: typeof w.require !== 'undefined',
          hasProcess: typeof w.process !== 'undefined',
          hasNodeVersion: typeof proc?.versions?.node !== 'undefined',
          hasModule: typeof w.module !== 'undefined',
          hasExports: typeof w.exports !== 'undefined',
          hasBuffer: typeof w.Buffer !== 'undefined',
          hasIpcRenderer: typeof w.ipcRenderer !== 'undefined',
          hasElectronGlobal: typeof w.electron !== 'undefined',
          hasElectronAPI: Boolean(api && api.isElectron === true),
          apiKeys: api ? Object.keys(api).sort() : [],
        };
      });

      expect(rendererGlobals.hasRequire).toBe(false);
      expect(rendererGlobals.hasProcess).toBe(false);
      expect(rendererGlobals.hasNodeVersion).toBe(false);
      expect(rendererGlobals.hasModule).toBe(false);
      expect(rendererGlobals.hasExports).toBe(false);
      expect(rendererGlobals.hasBuffer).toBe(false);
      expect(rendererGlobals.hasIpcRenderer).toBe(false);
      expect(rendererGlobals.hasElectronGlobal).toBe(false);
      expect(rendererGlobals.hasElectronAPI).toBe(true);
      expect(rendererGlobals.apiKeys).toContain('openNativeFileDialog');
      expect(rendererGlobals.apiKeys).toContain('rendererReady');

      // The build info handler and lazy updater must both resolve through the built preload bridge.
      const updateInfo = await page.evaluate(async () => ({
        build: await window.electronAPI?.getBuildInfo?.(),
        config: await window.electronAPI?.getUpdaterConfig?.(),
      }));
      expect(updateInfo.build?.repo).toBe('TokiTsuna/LumiRead');
      expect(updateInfo.config?.autoCheckOnLaunch).toBe(false);
      expect(updateInfo.config?.hasGitHubToken).toBe(false);

      // Zero uncaught errors, zero console errors, zero CSP violations on clean boot.
      await handle.assertNoRuntimeErrors();

      // Actively verify that CSP blocks inline script injection in the real Chromium renderer.
      const inlineScriptBlocked = await page.evaluate(async () => {
        const probeResult = await new Promise<{ executed: boolean; directive: string | null }>(
          resolve => {
            let directive: string | null = null;
            const onViolation = (event: SecurityPolicyViolationEvent) => {
              directive = event.effectiveDirective || event.violatedDirective;
            };
            document.addEventListener('securitypolicyviolation', onViolation, { once: true });
            const script = document.createElement('script');
            script.textContent = 'window.__lumireadCspProbeExecuted = true;';
            document.head.appendChild(script);
            script.remove();
            setTimeout(() => {
              document.removeEventListener('securitypolicyviolation', onViolation);
              const w = window as unknown as { __lumireadCspProbeExecuted?: boolean };
              resolve({ executed: Boolean(w.__lumireadCspProbeExecuted), directive });
            }, 100);
          },
        );
        return probeResult;
      });

      expect(inlineScriptBlocked.executed).toBe(false);
      expect(inlineScriptBlocked.directive).toMatch(/script-src/);
    } finally {
      await handle.close();
    }
  });
});

test('opens the update workbench from the command palette and confirms an experimental branch without changing tracking', async () => {
  const handle = await launchLumiRead();
  const { app, page } = handle;
  try {
    await app.evaluate(
      ({ ipcMain }, { build, config, candidate }) => {
        ipcMain.removeHandler('app:getBuildInfo');
        ipcMain.handle('app:getBuildInfo', () => build);
        ipcMain.removeHandler('update:getConfig');
        ipcMain.handle('update:getConfig', () => config);
        ipcMain.removeHandler('update:listBranches');
        ipcMain.handle('update:listBranches', () => [
          {
            branch: 'EXP',
            slug: 'exp',
            tier: 'experimental',
            latestCommitSha: candidate.target.commitSha,
            manifestSha512: 'c'.repeat(128),
            publishedAt: build.buildTime,
          },
        ]);
        ipcMain.removeHandler('update:check');
        ipcMain.handle('update:check', () => candidate);
      },
      { build: buildInfo, config: updaterConfig, candidate: makeCandidate('EXP', true) },
    );
    await page.reload();
    await expect(page.getByRole('heading', { name: 'LUMI READ' })).toBeVisible();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+k' : 'Control+k');
    const palette = page.getByRole('dialog');
    await palette.getByRole('combobox').fill('检查软件更新');
    await expect(palette.getByRole('option', { name: '检查软件更新' })).toBeVisible();
    await palette.getByRole('combobox').press('Enter');
    const settings = page.getByRole('dialog', { name: '阅读器设置' });
    await expect(settings.getByRole('tab', { name: '软件更新', selected: true })).toBeVisible();
    await expect(settings.getByRole('button', { name: '立即检查更新' })).toBeFocused();
    await settings.getByRole('button', { name: /EXP.*实验/ }).click();
    const warning = page.getByRole('dialog', { name: '确认更新通道 EXP' });
    await expect(warning.getByText(/数据库版本更低/)).toBeVisible();
    await warning.getByRole('button', { name: '取消' }).click();
    await expect(warning).toBeHidden();
    expect(
      await page.evaluate(async () => (await window.electronAPI?.getUpdaterConfig?.())?.branch),
    ).toBeNull();
  } finally {
    await handle.close();
  }
});

test('guides database downgrade recovery and keeps the higher database until explicit confirmation', async () => {
  const handle = await launchLumiRead();
  const { app, page } = handle;
  try {
    await expect(page.getByRole('heading', { name: 'LUMI READ' })).toBeVisible();
    const backup = JSON.stringify({
      schemaVersion: 1,
      exportedAt: '2026-12-02T00:00:00Z',
      books: [],
      highlights: [],
      bookmarks: [],
      settings: { theme: 'sepia' },
    });
    await app.evaluate(({ ipcMain }, json) => {
      ipcMain.removeHandler('update:readPendingBackup');
      ipcMain.handle('update:readPendingBackup', () => json);
    }, backup);
    await page.evaluate(
      () =>
        new Promise<void>((resolve, reject) => {
          const request = indexedDB.open('lumiread_database', 4);
          request.onupgradeneeded = () => request.result.createObjectStore('newer-version');
          request.onsuccess = () => {
            request.result.close();
            resolve();
          };
          request.onerror = () => reject(request.error);
        }),
    );
    await page.reload();
    await expect(page.getByRole('heading', { name: '本地数据库需要恢复' })).toBeVisible();
    await expect(page.getByText(/磁盘上的数据库是 v4/)).toBeVisible();
    await page.getByRole('button', { name: '读取更新前备份' }).click();
    const reset = page.getByRole('button', { name: '确认重置并还原' });
    await expect(reset).toBeDisabled();
    expect(
      await page.evaluate(
        async () =>
          (await indexedDB.databases()).find(db => db.name === 'lumiread_database')?.version,
      ),
    ).toBe(4);
    await page.getByRole('checkbox', { name: /我确认删除现有本地数据库/ }).check();
    await reset.click();
    await expect(page.getByRole('heading', { name: 'LUMI READ' })).toBeVisible();
    await expect(page.locator('body')).toHaveClass(/theme-sepia/);
    expect(
      await page.evaluate(
        async () =>
          (await indexedDB.databases()).find(db => db.name === 'lumiread_database')?.version,
      ),
    ).toBe(3);
  } finally {
    await handle.close();
  }
});
