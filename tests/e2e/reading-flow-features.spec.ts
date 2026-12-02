import { expect, test } from '@playwright/test';
import { FIXTURE_EPUB, FIXTURE_MD, launchLumiRead } from './helpers/electronApp';
import { createCover, createEpubWithCover } from './helpers/epubCover';

test('dynamic accents replay at startup, follow an EPUB cover, and reset without tinting the reader', async () => {
  const handle = await launchLumiRead({ filePath: FIXTURE_MD });
  try {
    const { page } = handle;
    const dialog = page.getByRole('dialog');
    const dynamic = dialog.getByRole('switch', { name: '启用动态强调色' });
    const follow = dialog.getByRole('switch', { name: '跟随当前书籍封面取色' });
    const primary = () =>
      page.evaluate(() => document.body.style.getPropertyValue('--m3e-primary'));
    const readerPrimary = () =>
      page
        .locator('.reader-content')
        .evaluate(el => getComputedStyle(el).getPropertyValue('--m3e-primary'));
    const openAppearance = async () => {
      await page.getByRole('button', { name: /Reader Settings/i }).click();
      await dialog.getByRole('tab', { name: '外观与主题' }).click();
    };
    const closeAppearance = () => dialog.getByRole('button', { name: '关闭设置' }).click();
    await expect(page.locator('.reader-content')).toBeVisible();
    const staticPrimary = await readerPrimary();
    const paperBackground = await page
      .locator('body')
      .evaluate(body => getComputedStyle(body).backgroundColor);

    await openAppearance();
    await expect(dynamic).not.toBeChecked();
    await expect(follow).toBeDisabled();
    expect(await primary()).toBe('');
    await dynamic.click();
    await expect.poll(primary).toMatch(/^#[0-9a-f]{6}$/);
    const defaultAccent = await primary();
    const picker = dialog.getByLabel('自定义种子色');
    await picker.fill('#326baa');
    await expect.poll(primary).not.toBe(defaultAccent);
    await expect.poll(primary).toMatch(/^#[0-9a-f]{6}$/);
    const customAccent = await primary();
    await closeAppearance();
    expect(await readerPrimary()).toBe(staticPrimary);
    expect(
      await page.locator('body').evaluate(body => getComputedStyle(body).backgroundColor),
    ).toBe(paperBackground);

    const cacheKey = 'lumiread:m3e-palette-v1';
    const cachedPrimary = '#234567';
    await page.evaluate(
      ({ cacheKey, cachedPrimary }) => {
        const data = JSON.parse(localStorage.getItem(cacheKey)!);
        data.tokens['--m3e-primary'] = cachedPrimary;
        localStorage.setItem(cacheKey, JSON.stringify(data));
      },
      { cacheKey, cachedPrimary },
    );
    await page.addInitScript(() => {
      const setProperty = CSSStyleDeclaration.prototype.setProperty;
      CSSStyleDeclaration.prototype.setProperty = function (name, value, priority) {
        if (name === '--m3e-primary' && !Object.hasOwn(window, '__firstDynamicAccent')) {
          Object.defineProperty(window, '__firstDynamicAccent', { value });
        }
        setProperty.call(this, name, value, priority);
      };
    });
    await page.reload();
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, '__firstDynamicAccent')))
      .toBe(cachedPrimary);
    await expect.poll(primary).toBe(customAccent);

    await openAppearance();
    await expect(dynamic).toBeChecked();
    await expect(picker).toHaveValue('#326baa');
    await follow.click();
    await expect(picker).toBeHidden();
    await expect.poll(primary).toBe(defaultAccent);
    await closeAppearance();

    for (const [name, color] of [
      ['color', '#d32a28'],
      ['mono', '#000000'],
    ]) {
      await page.locator('.reader-print-shell > input[accept^=".md"]').setInputFiles({
        name: `${name}.epub`,
        mimeType: 'application/epub+zip',
        buffer: await createEpubWithCover(await createCover(page, color)),
      });
      await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
      if (name === 'color') {
        await expect.poll(primary).not.toBe(defaultAccent);
        await expect.poll(primary).toMatch(/^#[0-9a-f]{6}$/);
      } else {
        await expect.poll(primary).toBe(defaultAccent);
      }
      expect(await readerPrimary()).toBe(staticPrimary);
    }
    await openAppearance();
    await dynamic.click();
    await expect.poll(primary).toBe('');
    await expect.poll(() => page.evaluate(key => localStorage.getItem(key), cacheKey)).toBeNull();
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('Markdown footnote opens in place and quick jump accepts a document percentage', async () => {
  const handle = await launchLumiRead({ filePath: FIXTURE_MD });
  try {
    const { page } = handle;
    const viewport = page.locator('[data-reader-viewport]');
    const scrollRatio = () =>
      viewport.evaluate(el => el.scrollTop / (el.scrollHeight - el.clientHeight));
    const reference = page.locator('.reader-content .footnote-ref');
    await expect(reference).toBeVisible();
    const origin = await scrollRatio();
    await reference.click();
    const preview = page.getByRole('dialog', { name: '脚注预览' });
    await expect(preview).toContainText('这条脚注用于验证预览与跳转。');
    await expect(preview.locator('.footnote-backref')).toHaveCount(0);
    expect(await scrollRatio()).toBeCloseTo(origin, 2);
    await preview.getByRole('button', { name: /跳转至脚注区/ }).click();
    await expect(preview).toHaveCount(0);
    await expect.poll(scrollRatio).toBeGreaterThan(0.8);

    await page.keyboard.press('Control+g');
    const goTo = page.getByRole('dialog', { name: '快速跳转' });
    await goTo.getByRole('spinbutton', { name: '百分比' }).fill('25');
    await goTo.getByRole('button', { name: '跳转', exact: true }).click();
    await expect.poll(scrollRatio).toBeCloseTo(0.25, 2);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect.poll(scrollRatio).toBeGreaterThan(0.8);
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('EPUB scrubber previews chapters during drag and records one jump on release', async () => {
  const handle = await launchLumiRead({ filePath: FIXTURE_EPUB });
  try {
    const { page } = handle;
    const heading = page.locator('.epub-content h1');
    const slider = page.getByRole('slider', { name: '阅读进度' });
    const back = page.getByRole('button', { name: '后退阅读位置' });
    await expect(heading).toHaveText('第一章：序幕与启程');
    const track = (await slider.boundingBox())!;
    const y = track.y + track.height / 2;
    await page.mouse.move(track.x + 1, y);
    await page.mouse.down();
    await page.mouse.move(track.x + track.width - 0.1, y, { steps: 12 });
    await expect(slider).toHaveAttribute('aria-valuetext', /第三章.*100%/);
    await expect(heading).toHaveText('第一章：序幕与启程');
    await expect(back).toBeDisabled();
    await page.mouse.up();
    await expect(heading).toHaveText('第三章：全文检索与批注');
    await expect(back).toBeEnabled();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(heading).toHaveText('第一章：序幕与启程');
    await expect(back).toBeDisabled();

    await page.keyboard.press('Control+g');
    const dialog = page.getByRole('dialog', { name: '快速跳转' });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel('跳转方式').selectOption('chapter');
    await dialog.getByRole('spinbutton', { name: '章节号' }).fill('2');
    await dialog.getByRole('button', { name: '跳转', exact: true }).click();
    await expect(heading).toHaveText('第二章：惰性加载验证');
    await page.getByRole('button', { name: '章节 2 / 3' }).click();
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('Z toggles zen chrome, reveals both screen edges and restores the sidebar on Escape', async () => {
  const handle = await launchLumiRead({ filePath: FIXTURE_MD });
  try {
    const { page } = handle;
    await expect(page.locator('.reader-content h1')).toBeVisible();
    const sidebar = page.locator('aside');
    const top = page.locator('header');
    const bottom = page.locator('[data-zen-bar="bottom"] > div');
    const viewport = page.locator('[data-reader-viewport]');
    const originalHeight = await viewport.evaluate(element => element.clientHeight);
    await expect(sidebar).toHaveAttribute('data-open', 'true');
    await page.mouse.move(700, 300);
    await page.keyboard.press('z');
    await expect(sidebar).toBeHidden();
    await expect(top).toHaveCSS('opacity', '0');
    await expect(bottom).toHaveCSS('opacity', '0');
    await expect(page.getByRole('progressbar', { name: '禅模式阅读进度' })).toHaveCSS(
      'height',
      '2px',
    );
    await expect
      .poll(() => viewport.evaluate(element => element.clientHeight))
      .toBeGreaterThan(originalHeight);
    await page.mouse.move(700, 18);
    await expect(top).toHaveCSS('opacity', '1');
    const screenHeight = await page.evaluate(() => window.innerHeight);
    await page.mouse.move(700, screenHeight - 18);
    await expect(top).toHaveCSS('opacity', '0');
    await expect(bottom).toHaveCSS('opacity', '1');
    await page.keyboard.press('Escape');
    await expect(sidebar).toHaveAttribute('data-open', 'true');
    await expect(page.getByRole('button', { name: '禅模式' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('Alt arrows and mouse side buttons restore a Markdown reading position after a TOC jump', async () => {
  const handle = await launchLumiRead({
    filePath: FIXTURE_MD,
    windowSize: { width: 1100, height: 650 },
  });
  try {
    const { page } = handle;
    const viewport = page.locator('[data-reader-viewport]');
    await expect(page.locator('.reader-content h1')).toBeVisible();
    const back = page.getByRole('button', { name: '后退阅读位置' });
    const forward = page.getByRole('button', { name: '前进阅读位置' });
    await expect(back).toBeDisabled();
    await viewport.evaluate(element => {
      element.scrollTop = 120;
    });
    const scrollRatio = () =>
      viewport.evaluate(
        element => element.scrollTop / (element.scrollHeight - element.clientHeight),
      );
    const origin = await scrollRatio();
    await page
      .locator('aside')
      .getByRole('button', { name: /第六节：结语与收尾验证/ })
      .click();
    const scrollTop = () => viewport.evaluate(element => element.scrollTop);
    await expect.poll(scrollTop).toBeGreaterThan(900);
    await expect(back).toBeEnabled();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect.poll(scrollRatio).toBeCloseTo(origin, 2);
    await expect(forward).toBeEnabled();
    await page.keyboard.press('Alt+ArrowRight');
    await expect.poll(scrollTop).toBeGreaterThan(900);
    await viewport.dispatchEvent('mouseup', { button: 3, bubbles: true, cancelable: true });
    await expect.poll(scrollRatio).toBeCloseTo(origin, 2);
    await viewport.dispatchEvent('mouseup', { button: 4, bubbles: true, cancelable: true });
    await expect.poll(scrollTop).toBeGreaterThan(900);
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('local asset lightbox zooms, copies, and closes when switching books or EPUB chapters', async () => {
  const handle = await launchLumiRead({ filePath: FIXTURE_MD });
  try {
    const { page } = handle;
    const dialog = page.getByRole('dialog', { name: '图片灯箱' });
    const picture = page.locator('.reader-content img[alt="本地示意图"]');
    await expect(picture).toHaveAttribute('src', /^lumiread-asset:\/\//);
    await picture.click();
    await expect(dialog).toBeVisible();
    const image = dialog.getByRole('img', { name: '本地示意图' });
    await expect
      .poll(() => image.evaluate(element => (element as HTMLImageElement).naturalWidth))
      .toBeGreaterThan(32);
    const canvas = dialog.locator('[data-media-canvas]');
    const zoom = dialog.getByRole('status', { name: '缩放比例' });
    const initial = parseInt(await zoom.innerText(), 10);
    await canvas.hover();
    await page.mouse.wheel(0, -120);
    await expect.poll(async () => parseInt(await zoom.innerText(), 10)).toBeGreaterThan(initial);
    await dialog.getByRole('button', { name: '复制图片' }).click();
    await expect(dialog.getByText('已复制')).toBeVisible();
    expect(await handle.app.evaluate(({ clipboard }) => clipboard.readImage().isEmpty())).toBe(
      false,
    );
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await picture.click();
    await expect(dialog).toBeVisible();
    expect(await handle.spawnSecondInstance(FIXTURE_EPUB)).toBe(0);
    await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
    await expect(dialog).toHaveCount(0);
    await page.locator('.epub-content img[alt="第一章插图"]').click();
    await expect(dialog).toBeVisible();
    // Change chapter through the reader while the modal is open.
    await page
      .getByRole('button', { name: /下一节/ })
      .evaluate((button: HTMLButtonElement) => button.click());
    await expect(page.locator('.epub-content h1')).toHaveText('第二章：惰性加载验证');
    await expect(dialog).toHaveCount(0);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
    await expect(page.getByRole('button', { name: '前进阅读位置' })).toBeEnabled();
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(page.locator('.reader-content h1 .heading-text')).toHaveText(
      'LumiRead 实时运行时回归手册',
    );
    const markdownTitle = await page.locator('header span[title]').getAttribute('title');
    expect(markdownTitle).toBeTruthy();
    // The heading can commit before the navigation frame consumes the history entry.
    await expect(page.getByRole('button', { name: '后退阅读位置' })).toBeDisabled();
    await page.keyboard.press('Alt+ArrowRight');
    await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');

    await page.getByRole('tab', { name: '书架' }).click();
    const deleteMarkdown = page.getByRole('button', { name: `删除《${markdownTitle}》` });
    await deleteMarkdown.click({ force: true });
    await page.locator('[data-confirm-action]').click();
    await expect(deleteMarkdown).toHaveCount(0);
    await page.keyboard.press('Alt+ArrowLeft');
    await expect(page.getByText('已跳过不存在的书籍')).toBeVisible();
    await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('竖排实际视口从右向左翻页，切换繁简时正文与搜索保留对应关系', async () => {
  const handle = await launchLumiRead({ filePath: FIXTURE_MD });
  try {
    const { page } = handle;
    const content = page.locator('.reader-content');
    await expect(content).toBeVisible();
    await page.locator('.reader-print-shell > input[accept^=".md"]').setInputFiles({
      name: 'np3.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# 皇后后来\n\n软**件**记录。\n\n' + '干湿与干燥。'.repeat(3000)),
    });
    await expect(content.locator('strong')).toHaveText('件');
    const dialog = page.getByRole('dialog');
    const openSettings = async () => {
      await page.getByRole('button', { name: /Reader Settings/i }).click();
      await dialog.getByRole('tab', { name: '排版与版式' }).click();
    };
    await openSettings();
    await dialog.getByRole('button', { name: '转为繁体' }).click();
    await dialog.getByRole('button', { name: '竖排（从右向左）' }).click();
    await dialog.getByRole('button', { name: '关闭设置' }).click();
    await expect(dialog).toBeHidden();
    await expect(content.locator('strong')).toHaveText('體');
    await expect(content.locator('h1')).toContainText('皇后後來');
    const viewport = page.locator('[data-reader-viewport]');
    await expect(viewport).toHaveCSS('writing-mode', 'vertical-rl');
    const left = () => viewport.evaluate(el => el.scrollLeft);
    await page.keyboard.press('ArrowLeft');
    await expect.poll(left).toBeLessThan(-100);
    await page.keyboard.press('ArrowRight');
    await expect.poll(async () => Math.abs(await left())).toBeLessThanOrEqual(1);
    await page.keyboard.press('Control+f');
    const search = page.getByRole('searchbox', { name: '搜索文档全文' });
    await search.fill('软件');
    await search.press('Enter');
    await expect(content.locator('mark.search-highlight')).toHaveCount(2);
    await openSettings();
    await dialog.getByRole('button', { name: '保留原文' }).click();
    await dialog.getByRole('button', { name: '关闭设置' }).click();
    await expect(dialog).toBeHidden();
    await expect(content.locator('strong')).toHaveText('件');
    await expect(content.locator('mark.search-highlight')).toHaveCount(2);
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});
