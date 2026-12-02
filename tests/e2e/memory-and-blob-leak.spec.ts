import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { FIXTURE_EPUB, FIXTURE_MD, launchLumiRead } from './helpers/electronApp';

interface BlobTrackerSnapshot {
  activeCount: number;
  createdCount: number;
  revokedCount: number;
}

async function installBlobTracker(page: Page): Promise<void> {
  await page.evaluate(() => {
    const w = window as unknown as {
      __lumireadBlobTrackerInstalled?: boolean;
      __lumireadBlobTracker?: {
        active: Set<string>;
        createdCount: number;
        revokedCount: number;
      };
    };
    if (w.__lumireadBlobTrackerInstalled) return;
    w.__lumireadBlobTrackerInstalled = true;
    const state = {
      active: new Set<string>(),
      createdCount: 0,
      revokedCount: 0,
    };
    w.__lumireadBlobTracker = state;

    const originalCreate = URL.createObjectURL.bind(URL);
    const originalRevoke = URL.revokeObjectURL.bind(URL);

    URL.createObjectURL = ((obj: Blob | MediaSource) => {
      const url = originalCreate(obj);
      if (url.startsWith('blob:')) {
        state.active.add(url);
        state.createdCount += 1;
      }
      return url;
    }) as typeof URL.createObjectURL;

    URL.revokeObjectURL = ((url: string) => {
      if (state.active.delete(url)) {
        state.revokedCount += 1;
      }
      originalRevoke(url);
    }) as typeof URL.revokeObjectURL;
  });
}

async function readBlobTracker(page: Page): Promise<BlobTrackerSnapshot> {
  return page.evaluate(() => {
    const w = window as unknown as {
      __lumireadBlobTracker?: {
        active: Set<string>;
        createdCount: number;
        revokedCount: number;
      };
    };
    const state = w.__lumireadBlobTracker;
    return {
      activeCount: state?.active.size ?? 0,
      createdCount: state?.createdCount ?? 0,
      revokedCount: state?.revokedCount ?? 0,
    };
  });
}

async function collectGcAndReadHeapBytes(cdp: CDPSession, page: Page): Promise<number> {
  await page.evaluate(() => {
    const gcFn = (window as unknown as { gc?: () => void }).gc;
    gcFn?.();
  });
  await cdp.send('HeapProfiler.collectGarbage');
  await page.waitForTimeout(120);
  await cdp.send('HeapProfiler.collectGarbage');
  await page.waitForTimeout(80);
  const { metrics } = await cdp.send('Performance.getMetrics');
  const usedHeap = metrics.find(metric => metric.name === 'JSHeapUsedSize');
  if (!usedHeap) {
    throw new Error('CDP Performance.getMetrics did not return JSHeapUsedSize');
  }
  return usedHeap.value;
}

test.describe('Memory & Blob URL leak probe', () => {
  test('bounds JS Heap growth and leaks zero Blob URLs across 20 open/switch/close book cycles', async () => {
    test.setTimeout(180_000);
    const handle = await launchLumiRead({ exposeGc: true });
    try {
      const { app, page } = handle;
      await expect(page.getByRole('heading', { name: 'LUMI READ', exact: true })).toBeVisible();

      await installBlobTracker(page);
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('Performance.enable');

      // Intercept dialog.showOpenDialog in Electron main process so we can open real files cleanly.
      const setNextDialogFile = async (filePath: string) => {
        await app.evaluate(({ dialog }, targetPath) => {
          dialog.showOpenDialog = (async () => ({
            canceled: false,
            filePaths: [targetPath],
          })) as unknown as typeof dialog.showOpenDialog;
        }, filePath);
      };

      const openFileViaDialog = async (filePath: string) => {
        await setNextDialogFile(filePath);
        await page.getByRole('button', { name: '更多操作' }).click();
        await page
          .getByRole('menu', { name: '更多操作' })
          .getByRole('menuitem', { name: '打开本地文档…', exact: true })
          .click();
      };

      const deleteActiveBookFromLibrary = async (bookTitle: string) => {
        const toggle = page.getByRole('button', { name: 'Toggle sidebar' });
        if ((await toggle.getAttribute('aria-pressed')) === 'false') await toggle.click();
        await page.getByRole('tab', { name: '书架' }).click();
        const deleteBtn = page.getByRole('button', { name: `删除《${bookTitle}》` });
        await expect(deleteBtn).toBeAttached();
        await deleteBtn.click({ force: true });
        const confirmBtn = page.locator('[data-confirm-action]');
        await expect(confirmBtn).toBeVisible();
        await confirmBtn.click();
        await expect(confirmBtn).toBeHidden();
      };

      const CYCLES = 20;
      const WARMUP_CYCLES = 2;
      let baselineHeapBytes = 0;

      for (let cycle = 1; cycle <= CYCLES; cycle++) {
        // 1. Open multi-chapter EPUB, lazily advance to chapter 2.
        await openFileViaDialog(FIXTURE_EPUB);
        await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
        await page.getByRole('button', { name: /下一节/ }).click();
        await expect(page.locator('.epub-content h1')).toHaveText('第二章：惰性加载验证');

        // 2. Switch to Markdown with local image & Mermaid.
        await openFileViaDialog(FIXTURE_MD);
        await expect(page.locator('.reader-content')).toContainText('LumiRead 实时运行时回归手册');

        // 3. Close both books back to DropZone so no active session remains.
        await deleteActiveBookFromLibrary('guide');
        await expect(page.getByRole('button', { name: '回到书架', exact: true })).toBeHidden();
        await deleteActiveBookFromLibrary('multi-chapter');
        await expect(page.getByRole('heading', { name: 'LUMI READ', exact: true })).toBeVisible();

        if (cycle === WARMUP_CYCLES) {
          baselineHeapBytes = await collectGcAndReadHeapBytes(cdp, page);
        }
      }

      const finalHeapBytes = await collectGcAndReadHeapBytes(cdp, page);
      const blobSnapshot = await readBlobTracker(page);
      const heapGrowthMb = (finalHeapBytes - baselineHeapBytes) / (1024 * 1024);

      console.info(
        `[e2e:memory] baseline=${(baselineHeapBytes / 1024 / 1024).toFixed(2)}MiB ` +
          `final=${(finalHeapBytes / 1024 / 1024).toFixed(2)}MiB ` +
          `delta=${heapGrowthMb.toFixed(2)}MiB ` +
          `blobs(active=${blobSnapshot.activeCount}, created=${blobSnapshot.createdCount}, revoked=${blobSnapshot.revokedCount})`,
      );

      expect(
        blobSnapshot.activeCount,
        `20 次开合书循环后仍残留未释放的 Blob URL：${JSON.stringify(blobSnapshot)}`,
      ).toBe(0);
      expect(
        heapGrowthMb,
        `20 次开合书循环后 JS Heap 增长过高：+${heapGrowthMb.toFixed(2)} MiB`,
      ).toBeLessThan(64);

      await handle.assertNoRuntimeErrors();
    } finally {
      await handle.close();
    }
  });
});
