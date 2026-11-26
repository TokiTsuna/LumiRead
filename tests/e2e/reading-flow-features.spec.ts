import { expect, test } from '@playwright/test';
import { FIXTURE_EPUB, FIXTURE_MD, launchLumiRead } from './helpers/electronApp';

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
