import { expect, test, type Page } from '@playwright/test';
import {
  createIsolatedUserDataDir,
  launchLumiRead,
  removeUserDataDir,
} from './helpers/electronApp';
import { createCover, createEpubWithCover } from './helpers/epubCover';

async function observeBookPuts(page: Page): Promise<() => Promise<number>> {
  await page.evaluate(() => {
    const observer = { count: 0 };
    Object.defineProperty(window, '__bookPutObserver', { value: observer });
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'books') observer.count++;
      return put.apply(this, args);
    };
  });
  return () => page.evaluate(() => Reflect.get(window, '__bookPutObserver').count);
}

test('书架持久化自动封面、书名、标签和自定义封面，编辑与重开只写 bookMeta', async () => {
  const userDataDir = createIsolatedUserDataDir('lumiread-e2e-library-');
  let savedCover: string | null = null;
  try {
    const first = await launchLumiRead({ userDataDir });
    try {
      const { page } = first;
      const bookPuts = await observeBookPuts(page);
      const automatic = await createCover(page, '#305080');
      const custom = await createCover(page, '#913818');
      await page.locator('main input[accept^=".md"]').setInputFiles({
        name: 'library-ux.epub',
        mimeType: 'application/epub+zip',
        buffer: await createEpubWithCover(automatic),
      });
      await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
      await page.getByRole('button', { name: '回到书架' }).click();
      const shelf = page.getByRole('main').getByRole('region', { name: '书架' });
      const original = shelf.getByRole('button', { name: '打开《library-ux》' });
      const originalCover = shelf
        .getByRole('listitem')
        .filter({ has: page.getByRole('button', { name: '打开《library-ux》' }) })
        .locator('img');
      await expect(originalCover).toHaveAttribute('src', /^data:image\/(webp|jpeg);base64,/);
      const automaticCover = await originalCover.getAttribute('src');
      expect(await bookPuts()).toBe(1);

      await original.hover();
      await shelf.getByRole('button', { name: '更多操作《library-ux》' }).click();
      await page.getByRole('menuitem', { name: '编辑书籍资料' }).click();
      const editor = page.getByRole('dialog', { name: '编辑书籍资料' });
      await editor.getByLabel('书名').fill('档案书架');
      await editor.getByLabel('作者').fill('书架作者');
      await editor.getByLabel('标签').fill('历史，精读');
      await editor.getByLabel('阅读状态').selectOption('finished');
      await editor.getByLabel('置顶').check();
      await editor
        .getByLabel('自定义封面')
        .setInputFiles({ name: 'cover.png', mimeType: 'image/png', buffer: custom });
      await expect(editor.locator('img')).not.toHaveAttribute('src', automaticCover!);
      await editor.getByRole('button', { name: '保存', exact: true }).click();
      await expect(editor).toBeHidden();
      const cover = shelf
        .getByRole('listitem')
        .filter({
          has: page.getByRole('button', { name: '打开《档案书架》' }),
        })
        .locator('img');
      await expect(cover).toHaveAttribute('src', /^data:image\/(webp|jpeg);base64,/);
      savedCover = await cover.getAttribute('src');
      expect(savedCover).not.toBe(automaticCover);
      expect(savedCover!.length).toBeLessThanOrEqual(24 * 1024);
      await expect
        .poll(() =>
          cover.evaluate((img: HTMLImageElement) => [img.naturalWidth, img.naturalHeight]),
        )
        .toEqual([180, 260]);
      expect(await bookPuts()).toBe(1);
      await first.assertNoRuntimeErrors();
    } finally {
      await first.close();
    }

    const restarted = await launchLumiRead({ userDataDir });
    try {
      const { page } = restarted;
      const bookPuts = await observeBookPuts(page);
      const shelf = page.getByRole('main').getByRole('region', { name: '书架' });
      await shelf.getByRole('searchbox', { name: '搜索书架' }).fill('历史');
      await shelf.getByRole('button', { name: '按格式筛选' }).press('ArrowDown');
      await page.getByRole('menuitemradio', { name: 'EPUB', exact: true }).click();
      await shelf
        .getByRole('group', { name: '按阅读状态筛选' })
        .getByRole('button', { name: /^已读完/ })
        .click();
      const book = shelf.getByRole('button', { name: '打开《档案书架》' });
      const item = shelf
        .getByRole('listitem')
        .filter({ has: page.getByRole('button', { name: '打开《档案书架》' }) });
      await expect(item.locator('img')).toHaveAttribute('src', savedCover!);
      await expect(shelf.getByRole('button', { name: '置顶《档案书架》' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(item.getByText('书架作者 · 历史')).toBeVisible();
      await shelf.getByRole('button', { name: '列表视图' }).click();
      await expect(item.getByText('历史 · 精读')).toBeVisible();
      await book.click();
      await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
      await page.getByRole('tab', { name: '书架' }).click();
      const library = page.locator('aside').getByRole('tabpanel', { name: '书架' });
      await library.getByRole('searchbox', { name: '搜索书架' }).fill('书架作者');
      await expect(library.getByRole('button', { name: /档案书架.*书架作者/ })).toBeVisible();
      await page.getByRole('button', { name: '回到书架' }).click();
      await expect(item.locator('img')).toHaveAttribute('src', savedCover!);
      expect(await bookPuts()).toBe(0);
      const more = shelf.getByRole('button', { name: '更多操作《档案书架》' });
      await more.focus();
      await more.press('ArrowUp');
      await page.getByRole('menuitem', { name: '从书架移出' }).press('Enter');
      const confirm = page.getByRole('dialog', { name: '从书架移出' });
      await expect(confirm.getByRole('button', { name: '取消' })).toBeFocused();
      await confirm.getByRole('button', { name: '取消' }).press('Escape');
      await expect(more).toBeFocused();
      await more.press('ArrowUp');
      await page.getByRole('menuitem', { name: '从书架移出' }).click();
      await confirm.getByRole('button', { name: '移出书架' }).click();
      await expect(page.getByRole('heading', { name: 'LUMI READ', exact: true })).toBeVisible();
      await restarted.assertNoRuntimeErrors();
    } finally {
      await restarted.close();
    }
  } finally {
    removeUserDataDir(userDataDir);
  }
});

test('冷启动拖放与成熟态全窗口拖放、续读和侧栏独立开合', async () => {
  const handle = await launchLumiRead();
  try {
    const { page } = handle;
    const main = page.getByRole('main');
    const toggle = page.getByRole('button', { name: 'Toggle sidebar' });
    const zone = main.getByRole('button', { name: '选取本地文件' });
    const back = page.getByRole('button', { name: '回到书架' });
    const shelf = main.getByRole('region', { name: '书架', exact: true });
    const file = async (name: string, source: string) =>
      page.evaluateHandle(
        ({ name, source }) => {
          const transfer = new DataTransfer();
          transfer.items.add(new File([source], name, { type: 'text/markdown' }));
          return transfer;
        },
        { name, source },
      );

    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('aside')).toBeHidden();
    await page.keyboard.press('m');
    await expect(page.locator('aside')).toBeVisible();
    await toggle.click();
    await expect(page.locator('aside')).toBeHidden();
    const intro = await file('gallery-intro.md', '# 画廊首次导入');
    await zone.dispatchEvent('dragenter', { dataTransfer: intro });
    await zone.dispatchEvent('dragover', { dataTransfer: intro });
    await expect(zone).toHaveAttribute('data-drag-active', 'true');
    await expect(zone).toHaveAccessibleDescription('松开即可导入并开始阅读');
    await zone.dispatchEvent('drop', { dataTransfer: intro });
    await expect(page.locator('.reader-content')).toContainText('画廊首次导入');
    await expect(page.locator('aside')).toBeVisible();
    await page.evaluate(() => {
      const today = new Date();
      const date = [
        today.getFullYear(),
        String(today.getMonth() + 1).padStart(2, '0'),
        String(today.getDate()).padStart(2, '0'),
      ].join('-');
      localStorage.setItem('lumiread:reading-stats', JSON.stringify({ [date]: 90 }));
    });
    await back.click();
    await expect(page.locator('aside')).toBeHidden();
    await expect(main.getByRole('heading', { name: '书架', exact: true })).toBeVisible();
    await shelf.getByRole('button', { name: '连续阅读 1 天' }).click();
    const insights = page.getByRole('dialog', { name: '阅读统计' });
    await expect(insights).toBeVisible();
    await insights.getByRole('button', { name: '关闭阅读统计' }).click();
    await expect(shelf.getByRole('button', { name: /^继续阅读《/ })).toHaveCount(1);
    await expect(shelf.getByText('全书剩余约 1 分钟')).toBeVisible();
    await shelf.getByRole('button', { name: '折叠继续阅读' }).click();
    await expect(shelf.getByRole('button', { name: /^继续阅读《/ })).toHaveCount(0);
    await shelf.getByRole('button', { name: '展开继续阅读' }).click();
    await expect(shelf.getByRole('button', { name: /^继续阅读《/ })).toHaveCount(1);
    await shelf.getByRole('searchbox', { name: '搜索书架' }).fill('gallery');
    await expect(shelf.getByRole('region', { name: '继续阅读' })).toBeHidden();

    await shelf.getByRole('button', { name: '更多打开方式' }).press('ArrowUp');
    await page.getByRole('menuitem', { name: '打开侧栏本地文件夹' }).press('Enter');
    await expect(
      page.locator('aside').getByRole('tab', { name: '文件', exact: true }),
    ).toHaveAttribute('aria-selected', 'true');
    await toggle.click();
    const second = await file('gallery-next.md', '# 画廊全窗口导入');
    await main.dispatchEvent('dragenter', { dataTransfer: second });
    await main.dispatchEvent('dragover', { dataTransfer: second });
    await expect(page.getByText('松开以打开书籍')).toBeVisible();
    await main.dispatchEvent('drop', { dataTransfer: second });
    await expect(page.locator('.reader-content')).toContainText('画廊全窗口导入');
    await expect(page.locator('aside')).toBeVisible();
    await toggle.click();
    await back.click();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await shelf.getByRole('button', { name: '打开《gallery-next》' }).click();
    await expect(page.locator('.reader-content')).toContainText('画廊全窗口导入');
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});
