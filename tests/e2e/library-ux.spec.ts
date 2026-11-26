import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import JSZip from 'jszip';
import {
  createIsolatedUserDataDir,
  FIXTURE_EPUB,
  launchLumiRead,
  removeUserDataDir,
} from './helpers/electronApp';

async function createCover(page: Page, color: string): Promise<Buffer> {
  const png = await page.evaluate(fill => {
    const canvas = document.createElement('canvas');
    canvas.width = 540;
    canvas.height = 780;
    const context = canvas.getContext('2d')!;
    context.fillStyle = fill;
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.fillStyle = '#ffffff';
    context.fillRect(100, 360, 340, 55);
    return canvas.toDataURL('image/png').split(',')[1];
  }, color);
  return Buffer.from(png, 'base64');
}

async function createEpubWithCover(png: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(await readFile(FIXTURE_EPUB));
  const opf = await zip.file('OEBPS/content.opf')!.async('string');
  zip.file(
    'OEBPS/content.opf',
    opf.replace(
      '</manifest>',
      '<item id="test-cover" href="images/cover.png" media-type="image/png" properties="cover-image"/></manifest>',
    ),
  );
  zip.file('OEBPS/images/cover.png', png);
  return zip.generateAsync({ type: 'nodebuffer' });
}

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
      await expect(original.locator('img')).toHaveAttribute(
        'src',
        /^data:image\/(webp|jpeg);base64,/,
      );
      const automaticCover = await original.locator('img').getAttribute('src');
      expect(await bookPuts()).toBe(1);

      await shelf.getByRole('button', { name: '编辑《library-ux》' }).click();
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
      const cover = shelf.getByRole('button', { name: '打开《档案书架》' }).locator('img');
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
      await shelf.getByLabel('按格式筛选').selectOption('epub');
      await shelf.getByLabel('按阅读状态筛选').selectOption('finished');
      const book = shelf.getByRole('button', { name: '打开《档案书架》' });
      await expect(book.locator('img')).toHaveAttribute('src', savedCover!);
      await expect(shelf.getByRole('button', { name: '置顶《档案书架》' })).toHaveAttribute(
        'aria-pressed',
        'true',
      );
      await expect(shelf.getByText('历史 · 精读')).toBeVisible();
      await book.click();
      await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
      await page.getByRole('tab', { name: '书架' }).click();
      const library = page.locator('aside').getByRole('tabpanel', { name: '书架' });
      await library.getByRole('searchbox', { name: '搜索书架' }).fill('书架作者');
      await expect(library.getByRole('button', { name: /档案书架.*书架作者/ })).toBeVisible();
      await page.getByRole('button', { name: '回到书架' }).click();
      await expect(book.locator('img')).toHaveAttribute('src', savedCover!);
      expect(await bookPuts()).toBe(0);
      await restarted.assertNoRuntimeErrors();
    } finally {
      await restarted.close();
    }
  } finally {
    removeUserDataDir(userDataDir);
  }
});
