import { expect, test } from '@playwright/test';
import { launchLumiRead } from './helpers/electronApp';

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
