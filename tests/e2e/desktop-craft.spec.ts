import AxeBuilder from '@axe-core/playwright';
import { expect, test, type ElectronApplication, type Locator } from '@playwright/test';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createIsolatedUserDataDir,
  FIXTURE_EPUB,
  FIXTURE_MD,
  launchLumiRead,
  removeUserDataDir,
} from './helpers/electronApp';

interface DesktopCalls {
  reveal: string[];
  edit: string[];
  recent: string[];
}

async function observeDesktopCalls(app: ElectronApplication): Promise<() => Promise<DesktopCalls>> {
  await app.evaluate(({ app, shell }) => {
    const calls: DesktopCalls = { reveal: [], edit: [], recent: [] };
    Object.assign(app, { desktopCraftCalls: calls });
    shell.showItemInFolder = filePath => {
      calls.reveal.push(filePath);
    };
    shell.openPath = async filePath => {
      calls.edit.push(filePath);
      return '';
    };
    app.addRecentDocument = filePath => {
      calls.recent.push(filePath);
    };
  });
  return () =>
    app.evaluate(
      ({ app }) => (app as typeof app & { desktopCraftCalls: DesktopCalls }).desktopCraftCalls,
    );
}

function pinContrast(pin: Locator): Promise<number> {
  return pin.evaluate(button => {
    const luminance = (color: string) => {
      const components = color.match(/[\d.]+/g)?.map(Number) ?? [];
      return [0.2126, 0.7152, 0.0722].reduce((sum, weight, index) => {
        const value = components[index] / 255;
        const linear = value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
        return sum + weight * linear;
      }, 0);
    };
    const style = getComputedStyle(button);
    const background =
      button.getAttribute('aria-pressed') === 'true'
        ? style.backgroundColor
        : getComputedStyle(button.closest('header') ?? button).backgroundColor;
    const fg = luminance(style.color);
    const bg = luminance(background);
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  });
}

test('打开长标题文档后，最窄窗口的关闭按钮完整可见且可点击', async () => {
  test.skip(process.platform === 'darwin', 'macOS uses native traffic-light controls');
  const portableRoot = createIsolatedUserDataDir('lumiread-narrow-window-');
  try {
    const handle = await launchLumiRead({
      portableExecutableDir: portableRoot,
      filePath: FIXTURE_MD,
    });
    try {
      const { app, page } = handle;
      await expect(page.locator('.reader-content h1')).toBeVisible();
      await expect(page.getByRole('button', { name: '在外部编辑器中打开' })).toBeVisible();
      const header = page.getByRole('banner');
      const close = header.getByRole('button', { name: '关闭窗口' });
      for (const zoom of [1, 2.5]) {
        const contentWidth = await app.evaluate(({ BrowserWindow }, zoom) => {
          const window = BrowserWindow.getAllWindows()[0];
          const [width] = window.getMinimumSize();
          window.setBounds({ ...window.getBounds(), width });
          window.webContents.setZoomFactor(zoom);
          return window.getContentBounds().width;
        }, zoom);
        await expect
          .poll(() => page.evaluate(() => window.innerWidth))
          .toBeLessThanOrEqual(Math.ceil(contentWidth / zoom));
        for (const label of ['最小化窗口', '最大化窗口', '关闭窗口']) {
          const button = header.getByRole('button', { name: label });
          await expect(button).toBeInViewport({ ratio: 1, timeout: 2500 });
          await button.click({ trial: true, timeout: 2500 });
        }
      }
      await page.getByRole('button', { name: '关闭侧边栏' }).click({ trial: true });
      await header.getByRole('button', { name: 'Reader Settings' }).click({ trial: true });
      await expect(close).toBeInViewport({ ratio: 1 });
      await handle.assertNoRuntimeErrors();
      await Promise.all([page.waitForEvent('close'), close.click()]);
    } finally {
      await handle.close();
    }
  } finally {
    removeUserDataDir(portableRoot);
  }
});

test('便携启动器隔离单实例锁、IndexedDB 和日志目录，并跳过系统最近文件', async () => {
  const portableRoot = createIsolatedUserDataDir('lumiread-portable-');
  const alternateProfile = createIsolatedUserDataDir();
  try {
    const filePath = join(portableRoot, 'portable-book.md');
    writeFileSync(filePath, '# Portable book');
    const expected = join(portableRoot, 'LumiRead-Data');
    const handle = await launchLumiRead({ portableExecutableDir: portableRoot });
    try {
      const { app, page } = handle;
      expect(
        await app.evaluate(({ app, session }) => ({
          userData: app.getPath('userData'),
          sessionData: session.defaultSession.storagePath,
          logs: app.getPath('logs'),
          locked: app.hasSingleInstanceLock(),
        })),
      ).toEqual({
        userData: expected,
        sessionData: expected,
        logs: join(expected, 'logs'),
        locked: true,
      });

      const readCalls = await observeDesktopCalls(app);
      expect(await handle.spawnSecondInstance(filePath, alternateProfile)).toBe(0);
      await expect(page.locator('.reader-content h1 .heading-text')).toHaveText('Portable book');
      await expect.poll(() => existsSync(join(expected, 'IndexedDB'))).toBe(true);
      expect(existsSync(join(handle.userDataDir, 'IndexedDB'))).toBe(false);
      expect((await readCalls()).recent).toEqual([]);

      const pin = page.getByRole('button', { name: '窗口置顶' });
      await pin.click();
      await expect(pin).toHaveAttribute('aria-pressed', 'true');
      await handle.assertNoRuntimeErrors();
    } finally {
      await handle.close();
    }

    const reopened = await launchLumiRead({ portableExecutableDir: portableRoot });
    try {
      await expect(reopened.page.getByRole('button', { name: '窗口置顶' })).toHaveAttribute(
        'aria-pressed',
        'false',
      );
      expect(
        await reopened.app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()[0]?.isAlwaysOnTop(),
        ),
      ).toBe(false);
    } finally {
      await reopened.close();
    }
  } finally {
    removeUserDataDir(alternateProfile);
    removeUserDataDir(portableRoot);
  }
});

test('置顶与本地文件操作可访问，五主题通过 axe-core，编辑后可重载', async () => {
  test.setTimeout(120_000);
  const fixtures = createIsolatedUserDataDir('lumiread-desktop-');
  try {
    const filePath = join(realpathSync(fixtures), 'local-notes.md');
    writeFileSync(filePath, '# Local notes');
    const handle = await launchLumiRead();
    try {
      const { app, page } = handle;
      const readCalls = await observeDesktopCalls(app);
      expect(await handle.spawnSecondInstance(filePath)).toBe(0);
      await expect(page.locator('.reader-content h1 .heading-text')).toHaveText('Local notes');

      const header = page.getByRole('banner');
      const pin = header.getByRole('button', { name: '窗口置顶' });
      const nativePinState = () =>
        app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.isAlwaysOnTop());
      const themeSwitch = header.getByRole('button', { name: /Switch Theme/ });
      const findings: string[] = [];
      for (const theme of ['paper', 'sepia', 'dark', 'forest', 'amber']) {
        await expect(themeSwitch).toHaveAccessibleName(`Switch Theme: ${theme}`);
        await expect(pin).toHaveAttribute('aria-pressed', 'false');
        await expect(pin).toBeEnabled();
        expect(await pinContrast(pin), `${theme} unpressed pin contrast`).toBeGreaterThanOrEqual(3);
        await pin.focus();
        await pin.press('Space');
        await expect(pin).toHaveAttribute('aria-pressed', 'true');
        await expect(pin).toBeFocused();
        expect(await pinContrast(pin), `${theme} pressed pin contrast`).toBeGreaterThanOrEqual(3);
        expect(await nativePinState()).toBe(true);

        const result = await new AxeBuilder({ page }).setLegacyMode(true).analyze();
        for (const violation of result.violations) {
          if (violation.impact === 'critical' || violation.impact === 'serious') {
            findings.push(
              `${theme}: ${violation.id} ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`,
            );
          }
        }
        await pin.click();
        await expect(pin).toHaveAttribute('aria-pressed', 'false');
        expect(await nativePinState()).toBe(false);
        await themeSwitch.click();
      }
      expect(findings).toEqual([]);

      await header.getByRole('button', { name: '在资源管理器中显示' }).click();
      await header.getByRole('button', { name: '在外部编辑器中打开' }).click();
      const expectedRecent =
        process.platform === 'win32' || process.platform === 'darwin' ? [filePath] : [];
      await expect
        .poll(readCalls)
        .toEqual({ reveal: [filePath], edit: [filePath], recent: expectedRecent });
      writeFileSync(filePath, '# Edited notes');
      await expect(page.getByText('原文件已在外部修改')).toBeVisible();
      await page.getByRole('button', { name: '重新加载' }).click();
      await expect(page.locator('.reader-content h1 .heading-text')).toHaveText('Edited notes');

      expect(await handle.spawnSecondInstance(FIXTURE_EPUB)).toBe(0);
      await expect(page.locator('.epub-content h1')).toBeVisible();
      await expect(header.getByRole('button', { name: '在资源管理器中显示' })).toBeVisible();
      await expect(header.getByRole('button', { name: '在外部编辑器中打开' })).toHaveCount(0);
      await page.getByRole('tab', { name: '书架' }).click();
      const libraryEdit = page.getByRole('button', { name: /^在外部编辑器中打开《/ });
      // 有系统凭证时，切到 EPUB 后仍可通过书架操作已保存的 Markdown 来源。
      if (process.platform === 'win32' || process.platform === 'darwin') {
        await expect(libraryEdit).toHaveCount(1);
        await libraryEdit.focus();
        await libraryEdit.press('Enter');
        await expect.poll(async () => (await readCalls()).edit).toEqual([filePath, filePath]);
      }
      await handle.assertNoRuntimeErrors();
    } finally {
      await handle.close();
    }
  } finally {
    removeUserDataDir(fixtures);
  }
});
