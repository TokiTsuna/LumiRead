import AxeBuilder from '@axe-core/playwright';
import { expect, test, type ElectronApplication, type Locator, type Page } from '@playwright/test';
import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  createIsolatedUserDataDir,
  FIXTURE_EPUB,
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
    const fg = luminance(style.color);
    const bg = luminance(style.backgroundColor);
    return (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05);
  });
}

async function openMoreActions(page: Page): Promise<Locator> {
  await page.getByRole('banner').getByRole('button', { name: '更多操作' }).click();
  const menu = page.getByRole('menu', { name: '更多操作' });
  await expect(menu).toBeVisible();
  return menu;
}

test('840px 长标题顶栏各区互不重叠，高缩放下窗口按钮仍可点击', async () => {
  test.skip(process.platform === 'darwin', 'macOS uses native traffic-light controls');
  const portableRoot = createIsolatedUserDataDir('lumiread-narrow-window-');
  try {
    const title =
      'A deliberately long document title to verify truncation when the reader and window controls occupy the same header';
    const filePath = join(portableRoot, `${title}.md`);
    writeFileSync(filePath, '# Narrow window');
    const handle = await launchLumiRead({
      portableExecutableDir: portableRoot,
      filePath,
      windowSize: { width: 840, height: 650 },
    });
    try {
      const { app, page } = handle;
      await expect(page.locator('.reader-content h1')).toBeVisible();
      const header = page.getByRole('banner');
      const close = header.getByRole('button', { name: '关闭窗口' });
      const menu = await openMoreActions(page);
      await expect(menu.getByRole('menuitem', { name: '在外部编辑器中打开' })).toBeVisible();
      await expect(menu.getByRole('menuitem', { name: /后退阅读位置/ })).toBeDisabled();
      await expect(menu.getByRole('menuitem', { name: /前进阅读位置/ })).toBeDisabled();
      await expect(menu.getByRole('menuitemcheckbox', { name: /禅模式/ })).toBeVisible();
      await expect(header.getByRole('button', { name: '禅模式' })).toBeHidden();
      await expect(header.getByText('MD', { exact: true })).toBeHidden();
      await menu.getByRole('menuitemcheckbox', { name: '骨架速览' }).press('Enter');
      await expect(header.getByRole('button', { name: '骨架速览', pressed: true })).toBeVisible();
      await openMoreActions(page);
      const pinItem = menu.getByRole('menuitemcheckbox', { name: '窗口置顶' });
      await pinItem.click();
      await expect(header.getByRole('button', { name: '窗口置顶', pressed: true })).toBeVisible();

      for (const zoom of [1, 2.5]) {
        const { minimumWidth, contentWidth } = await app.evaluate(({ BrowserWindow }, zoom) => {
          const window = BrowserWindow.getAllWindows()[0];
          const [minimumWidth] = window.getMinimumSize();
          window.setBounds({ ...window.getBounds(), width: minimumWidth });
          window.webContents.setZoomFactor(zoom);
          return { minimumWidth, contentWidth: window.getContentBounds().width };
        }, zoom);
        await expect
          .poll(() => page.evaluate(() => window.innerWidth))
          .toBeLessThanOrEqual(Math.ceil(contentWidth / zoom));
        const { scrollWidth, clientWidth } = await header.evaluate(element => ({
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        }));
        expect(scrollWidth, `Zoom ${zoom}×`).toBeLessThanOrEqual(clientWidth);
        const footer = page.locator('footer');
        const footerMetrics = await footer.evaluate(element => ({
          scrollWidth: element.scrollWidth,
          clientWidth: element.clientWidth,
        }));
        expect(footerMetrics.scrollWidth, `Footer Zoom ${zoom}×`).toBeLessThanOrEqual(
          footerMetrics.clientWidth,
        );
        if (zoom === 1) {
          expect(minimumWidth).toBe(840);
          // Windows DPI rounding can make the content bounds one DIP narrower.
          expect(Math.abs(contentWidth - minimumWidth)).toBeLessThanOrEqual(1);
          const footerBox = (await footer.boundingBox())!;
          expect(footerBox).not.toBeNull();
          const scrubber = footer.getByRole('slider', { name: '阅读进度' });
          await expect(scrubber).toBeInViewport({ ratio: 1 });
          const scrubberBox = (await scrubber.boundingBox())!;
          expect(scrubberBox.width).toBeGreaterThanOrEqual(footerBox.width - 2);
          await scrubber.click({ trial: true });
          for (const footerControl of [
            footer.getByRole('button', { name: '0%' }),
            footer.getByRole('button', { name: '设定目标完成日期' }),
            footer.getByRole('button', { name: '自动滚屏' }),
            footer.getByRole('button', { name: '回到顶部' }),
          ]) {
            await expect(footerControl).toBeInViewport({ ratio: 1 });
            const controlBox = (await footerControl.boundingBox())!;
            expect(controlBox.x).toBeGreaterThanOrEqual(footerBox.x - 1);
            expect(controlBox.x + controlBox.width).toBeLessThanOrEqual(
              footerBox.x + footerBox.width + 1,
            );
            await footerControl.click({ trial: true });
          }
          const boxes = [];
          for (const zone of ['navigation', 'title', 'actions', 'window-controls']) {
            const box = await header.locator(`[data-header-zone="${zone}"]`).boundingBox();
            expect(box, zone).not.toBeNull();
            boxes.push(box!);
          }
          for (let i = 1; i < boxes.length; i += 1) {
            expect(boxes[i - 1].x + boxes[i - 1].width).toBeLessThanOrEqual(boxes[i].x + 1);
          }
          expect(boxes[1].width).toBeGreaterThanOrEqual(180);
          const documentTitle = header.getByTitle(title, { exact: true });
          await expect(documentTitle).toHaveText(title);
          expect(
            await documentTitle.evaluate(element => element.scrollWidth > element.clientWidth),
          ).toBe(true);
          const titleRegion = header.locator('[data-header-zone="title"]');
          await expect(header).toHaveCSS('-webkit-app-region', 'drag');
          await expect(titleRegion).not.toHaveCSS('-webkit-app-region', 'no-drag');
        }
        for (const label of ['最小化窗口', '最大化窗口', '关闭窗口']) {
          const button = header.getByRole('button', { name: label });
          await expect(button, `Zoom ${zoom}×`).toBeInViewport({ ratio: 1, timeout: 2500 });
          await button.click({ trial: true, timeout: 2500 });
        }
      }
      await page.getByRole('button', { name: '关闭侧边栏' }).click({ trial: true });
      await expect(page.getByRole('tablist', { name: '阅读器侧栏' })).toHaveCSS(
        'border-bottom-color',
        'rgba(0, 0, 0, 0)',
      );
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

test('设置页按弹窗宽度重排，键盘导航和实时预览在三种布局中生效', async () => {
  const handle = await launchLumiRead({ windowSize: { width: 840, height: 580 } });
  try {
    const { app, page } = handle;
    const trigger = page.getByRole('button', { name: 'Reader Settings' });
    await trigger.click();
    const dialog = page.getByRole('dialog', { name: '阅读器设置' });
    const tabs = dialog.getByRole('tablist', { name: '设置分类' });
    const typography = tabs.getByRole('tab', { name: '排版与版式' });
    const appearance = tabs.getByRole('tab', { name: '外观与主题' });
    const size = dialog.getByRole('slider', { name: '字号' });
    const lineHeight = dialog.getByRole('slider', { name: '行距' });
    const typographyPreview = dialog.getByRole('region', { name: '实时排印预览' });
    const appearancePreview = dialog.getByRole('region', { name: '实时外观预览' });
    const sample = typographyPreview.getByRole('region', { name: '样文' });

    await expect(tabs).toHaveAttribute('aria-orientation', 'vertical');
    await expect(typographyPreview).toBeHidden();
    const showPreview = dialog.getByRole('button', { name: '实时排印预览', exact: true });
    await showPreview.press('Enter');
    await expect(typographyPreview).toBeVisible();
    expect((await typographyPreview.boundingBox())!.y).toBeLessThan((await size.boundingBox())!.y);
    await dialog.getByRole('button', { name: '收起预览' }).press('Enter');
    await expect(typographyPreview).toBeHidden();

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0].setSize(1200, 800);
    });
    await expect(typographyPreview).toBeVisible();
    expect((await typographyPreview.boundingBox())!.x).toBeGreaterThan(
      (await lineHeight.boundingBox())!.x + (await lineHeight.boundingBox())!.width,
    );
    await dialog.getByRole('button', { name: '增大字号' }).click();
    await expect(sample.getByText(/窗边的书/)).toHaveCSS('font-size', '19px');
    await dialog.getByRole('button', { name: /纸质经典衬线/ }).click();
    await expect(sample.getByText(/窗边的书/)).toHaveCSS('font-family', /Source Serif 4/);
    await expect(dialog.getByText('已自动保存', { exact: true })).toBeVisible();

    const widthOfSampleText = () => sample.getByText(/窗边的书/).evaluate(el => el.clientWidth);
    const originalSampleWidth = await widthOfSampleText();
    await dialog.getByRole('slider', { name: '版宽' }).press('End');
    await expect(typographyPreview.getByText('100% 全宽')).toBeVisible();
    expect(await widthOfSampleText()).toBeGreaterThan(originalSampleWidth);
    await expect(typographyPreview).toBeInViewport();

    await typography.press('ArrowDown');
    await expect(appearance).toBeFocused();
    await expect(appearancePreview).toBeVisible();
    await appearance.press('End');
    const updates = tabs.getByRole('tab', { name: '软件更新' });
    await expect(updates).toBeFocused();
    await expect(appearancePreview).toBeHidden();
    await updates.press('ArrowUp');
    const extensions = tabs.getByRole('tab', { name: '扩展与联网' });
    await expect(extensions).toBeFocused();
    await extensions.press('ArrowUp');
    const data = tabs.getByRole('tab', { name: '数据与备份' });
    await expect(data).toBeFocused();
    await data.press('Home');

    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0];
      win.setSize(840, 740);
      win.webContents.setZoomFactor(1.5);
    });
    await expect(tabs).toHaveAttribute('aria-orientation', 'horizontal');
    await expect(typographyPreview).toBeHidden();
    const search = dialog.getByRole('searchbox', { name: '搜索设置' });
    await typography.press('/');
    await expect(search).toBeFocused();
    await search.fill('TXT 中文直角引号');
    await search.press('Enter');
    await expect(dialog.getByRole('switch', { name: 'TXT 中文直角引号' })).toBeFocused();
    await page.keyboard.press('Control+f');
    await search.fill('老板键');
    await search.press('Enter');
    await expect(
      dialog.getByText('老板键瞬隐伪装遮罩', { exact: true }).locator('..'),
    ).toBeFocused();
    await page.keyboard.press('Control+f');
    await search.fill('朗读语速');
    await page.keyboard.press('Escape');
    await expect(tabs.getByRole('tab', { name: '快捷键指南' })).toBeFocused();
    await tabs.getByRole('tab', { name: '快捷键指南' }).press('Home');

    await tabs.getByRole('tab', { name: '语音与朗读' }).click();
    await dialog.getByRole('button', { name: '1.25x', exact: true }).click();
    const rate = dialog.getByRole('slider', { name: '朗读语速' });
    await expect(rate).toHaveValue('1.25');
    await dialog.getByRole('button', { name: '重置本页' }).click();
    await expect(rate).toHaveValue('1');
    await typography.click();

    const reset = dialog.getByRole('button', { name: '恢复默认设置' });
    await reset.press('Enter');
    const confirmation = page.getByRole('dialog', { name: '恢复默认设置？' });
    await expect(confirmation.getByRole('button', { name: '取消' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(confirmation).toBeHidden();
    await expect(reset).toBeFocused();
    await expect(size).toHaveValue('19');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('侧栏导航高度固定，拖拽和键盘可调宽，重载后保留宽度并可双击复位', async () => {
  const handle = await launchLumiRead({ filePath: FIXTURE_EPUB });
  try {
    const { page } = handle;
    const sidebar = page.getByRole('complementary', { name: '阅读器侧边栏' });
    const navigation = sidebar.getByRole('tablist');
    const resize = sidebar.getByRole('separator', { name: '调整侧边栏宽度' });
    const reader = page.getByRole('main');
    await expect(page.locator('.reader-content')).toBeVisible();
    await expect(resize).toBeVisible();
    await expect(navigation).toHaveCSS('height', '46px');
    await expect(sidebar).toHaveCSS('width', '288px');
    await expect(sidebar).toHaveCSS('transition-property', 'opacity');
    const bounds = await resize.boundingBox();
    if (!bounds) throw new Error('侧栏拖拽手柄没有可用位置');
    const x = bounds.x + bounds.width / 2;
    const y = bounds.y + bounds.height / 2;
    const before = (await reader.boundingBox())!;
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 72, y);
    await expect(sidebar).toHaveCSS('width', '360px');
    expect((await reader.boundingBox())?.width).toBe(before.width);
    await page.mouse.up();
    await expect.poll(async () => (await reader.boundingBox())?.width).toBe(before.width - 72);
    await resize.press('End');
    await expect(sidebar).toHaveCSS('width', '400px');

    await page.reload();
    await expect(reader.getByRole('heading', { name: '书架', exact: true })).toBeVisible();
    const toggleSidebar = page.getByRole('button', { name: 'Toggle sidebar', exact: true });
    await expect(toggleSidebar).toHaveAttribute('aria-pressed', 'false');
    await toggleSidebar.click();
    await expect(resize).toHaveAttribute('aria-valuenow', '400');
    await expect(sidebar).toHaveCSS('width', '400px');
    await resize.dblclick();
    await expect(sidebar).toHaveCSS('width', '288px');
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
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

      const menu = await openMoreActions(page);
      await menu.getByRole('menuitemcheckbox', { name: '窗口置顶' }).click();
      const pin = page.getByRole('banner').getByRole('button', { name: '窗口置顶' });
      await expect(pin).toHaveAttribute('aria-pressed', 'true');
      await handle.assertNoRuntimeErrors();
    } finally {
      await handle.close();
    }

    const reopened = await launchLumiRead({ portableExecutableDir: portableRoot });
    try {
      await expect(reopened.page.getByRole('button', { name: '窗口置顶' })).toHaveCount(0);
      const menu = await openMoreActions(reopened.page);
      const pin = menu.getByRole('menuitemcheckbox', { name: '窗口置顶' });
      await expect(pin).toBeEnabled();
      await expect(pin).not.toBeChecked();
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
      const themeMenu = page.getByRole('menu', { name: '选择阅读主题' });
      const moreTrigger = header.getByRole('button', { name: '更多操作' });
      const moreMenu = page.getByRole('menu', { name: '更多操作' });
      const pinItem = moreMenu.getByRole('menuitemcheckbox', { name: '窗口置顶' });
      await themeSwitch.press('ArrowDown');
      await expect(themeMenu.getByRole('menuitemradio', { name: /纸白日间/ })).toBeFocused();
      await page.keyboard.press('Tab');
      await expect(themeMenu).toHaveCount(0);
      await expect(header.getByRole('button', { name: 'Reader Settings' })).toBeFocused();
      await expect(pin).toHaveCount(0);
      await moreTrigger.press('ArrowUp');
      await expect(pinItem).toBeFocused();
      await expect(pinItem).not.toBeChecked();
      await pinItem.press('Space');
      await expect(moreTrigger).toBeFocused();

      const findings: string[] = [];
      const themes = [
        { id: 'paper', name: '纸白日间' },
        { id: 'sepia', name: '羊皮纸' },
        { id: 'dark', name: '暗夜深空' },
        { id: 'forest', name: '森林静谧' },
        { id: 'amber', name: '暮光琥珀' },
      ];
      for (const [index, { id: theme }] of themes.entries()) {
        await expect(themeSwitch).toHaveAccessibleName(`Switch Theme: ${theme}`);
        await expect(pin).toHaveAttribute('aria-pressed', 'true');
        expect(await pinContrast(pin), `${theme} active pin contrast`).toBeGreaterThanOrEqual(3);
        expect(await nativePinState()).toBe(true);

        const result = await new AxeBuilder({ page }).setLegacyMode(true).analyze();
        for (const violation of result.violations) {
          if (violation.impact === 'critical' || violation.impact === 'serious') {
            findings.push(
              `${theme}: ${violation.id} ${violation.nodes.map(node => node.target.join(' ')).join(', ')}`,
            );
          }
        }
        const nextTheme = themes[index + 1];
        if (nextTheme) {
          await themeSwitch.click();
          await themeMenu.getByRole('menuitemradio', { name: new RegExp(nextTheme.name) }).click();
          await expect(themeSwitch).toBeFocused();
        }
      }
      expect(findings).toEqual([]);
      await openMoreActions(page);
      await expect(pinItem).toBeChecked();
      await page.keyboard.press('Escape');
      await pin.click();
      await expect(pin).toHaveCount(0);
      expect(await nativePinState()).toBe(false);
      await themeSwitch.press('t');
      await expect(themeSwitch).toHaveAccessibleName('Switch Theme: paper');

      await openMoreActions(page);
      await moreMenu.getByRole('menuitem', { name: '在资源管理器中显示' }).click();
      await openMoreActions(page);
      await moreMenu.getByRole('menuitem', { name: '在外部编辑器中打开' }).click();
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
      await openMoreActions(page);
      await expect(moreMenu.getByRole('menuitem', { name: '在资源管理器中显示' })).toBeVisible();
      await expect(moreMenu.getByRole('menuitem', { name: '在外部编辑器中打开' })).toHaveCount(0);
      await page.keyboard.press('Escape');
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
