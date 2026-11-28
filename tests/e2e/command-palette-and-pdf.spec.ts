import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type ElectronApplication, type Page } from '@playwright/test';
import { FIXTURE_EPUB, FIXTURE_MD, launchLumiRead } from './helpers/electronApp';

function palette(page: Page) {
  return page.getByRole('dialog', { name: '命令面板' });
}

async function runCommand(page: Page, query: string, label: string | RegExp): Promise<void> {
  await page.keyboard.press('Control+k');
  const input = palette(page).getByRole('combobox');
  await expect(input).toBeFocused();
  await input.fill(query);
  await expect(palette(page).getByRole('option', { name: label }).first()).toHaveAttribute(
    'aria-selected',
    'true',
  );
  await input.press('Enter');
  await expect(palette(page)).toBeHidden();
}

async function stubSaveDialog(app: ElectronApplication, filePath: string): Promise<void> {
  await app.evaluate(({ dialog }, target) => {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
  }, filePath);
}

async function readExportedPdf(filePath: string): Promise<Buffer> {
  await expect
    .poll(async () => (await readFile(filePath).catch(() => null))?.length ?? 0)
    .toBeGreaterThan(10 * 1024);
  const pdf = await readFile(filePath);
  expect(pdf.subarray(0, 5).toString('ascii')).toBe('%PDF-');
  return pdf;
}

test('Ctrl+K 打开和关闭命令面板，可切换主题并跳转到 Markdown 大纲', async () => {
  const handle = await launchLumiRead({ filePath: FIXTURE_MD });
  try {
    const { page } = handle;
    await expect(page.locator('.reader-content h1')).toBeVisible();
    const opener = page.getByRole('button', { name: '更多操作' });
    await opener.focus();
    await page.keyboard.press('Control+k');
    await expect(palette(page).getByRole('combobox')).toBeFocused();
    await page.keyboard.press('Control+k');
    await expect(palette(page)).toBeHidden();
    await expect(opener).toBeFocused();

    await runCommand(page, '>dark', /暗夜深空/);
    await expect(page.locator('body')).toHaveClass(/theme-dark/);
    await runCommand(page, '#深度滚动', /深度滚动锚点区域/);
    await expect(
      page.locator('.reader-content h2', { hasText: '深度滚动锚点区域' }),
    ).toBeInViewport();
    await runCommand(page, '>导出笔记', '导出笔记');
    await expect(page.getByRole('dialog', { name: '导出高亮与批注' })).toBeVisible();
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('命令面板在五套阅读主题中均无 axe 违规', async () => {
  test.setTimeout(120_000);
  const handle = await launchLumiRead({ filePath: FIXTURE_MD });
  try {
    const { page } = handle;
    await expect(page.locator('.reader-content h1')).toBeVisible();
    for (const [id, label] of [
      ['paper', '纸白日间'],
      ['sepia', '羊皮纸'],
      ['dark', '暗夜深空'],
      ['forest', '森林静谧'],
      ['amber', '暮光琥珀'],
    ]) {
      await runCommand(page, `>${id}`, `切换主题：${label}`);
      await expect(page.locator('body')).toHaveClass(new RegExp(`theme-${id}`));
      await page.keyboard.press('Control+k');
      await expect(palette(page)).toBeVisible();
      const { violations } = await new AxeBuilder({ page })
        .setLegacyMode(true)
        .include('[data-modal="command-palette"]')
        .analyze();
      expect(violations, id).toEqual([]);
      await page.keyboard.press('Escape');
      await expect(palette(page)).toBeHidden();
    }
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('Ctrl+P 准备屏幕外的 Mermaid，PDF 导出包含多页正文', async ({}, testInfo) => {
  const source = testInfo.outputPath('print-fixture.md');
  const destination = testInfo.outputPath('document.pdf');
  await mkdir(dirname(source), { recursive: true });
  const article = await readFile(FIXTURE_MD, 'utf8');
  await writeFile(
    source,
    [
      article.replace('![本地示意图](./assets/diagram.png)', ''),
      '## 打印范围末尾',
      '',
      '```mermaid',
      'graph LR',
      '  A[屏幕外的图表] --> B[最后一页]',
      '```',
    ].join('\n'),
  );
  const handle = await launchLumiRead({
    filePath: source,
    windowSize: { width: 1000, height: 600 },
  });
  try {
    const { app, page } = handle;
    const sections = page.locator('.reader-content .reader-section');
    const lastDiagram = page.locator('.lumi-mermaid-container').last();
    await expect(sections.last()).toHaveCSS('content-visibility', 'auto');
    await runCommand(page, '>dark', '切换主题：暗夜深空');
    await expect(lastDiagram).toHaveAttribute('data-mermaid-rendered', 'false');
    await page.evaluate(() => {
      window.print = () => {
        const diagrams = Array.from(document.querySelectorAll('.lumi-mermaid-container'));
        document.body.dataset.printedWithDiagrams = String(
          Boolean(diagrams.at(-1)?.querySelector('.mermaid-svg-container svg')),
        );
      };
    });
    await page.keyboard.press('Control+p');
    await expect(lastDiagram).toHaveAttribute('data-mermaid-rendered', 'rendered');
    await expect(page.locator('body')).toHaveAttribute('data-printed-with-diagrams', 'true');
    await page.locator('.reader-content h2 .heading-fold-btn').first().click();
    const folded = page.locator('.reader-content [data-reader-fold-hidden]').first();
    await expect(folded).toHaveCSS('display', 'none');

    await page.emulateMedia({ media: 'print' });
    for (const section of await sections.all()) {
      await expect(section).toHaveCSS('content-visibility', 'visible');
      await expect(section).toHaveCSS('contain', 'none');
    }
    await expect(page.locator('[data-zen-bar="top"]')).toBeHidden();
    await expect(page.locator('.copy-code-btn').first()).toBeHidden();
    await expect(folded).not.toHaveCSS('display', 'none');
    // Clear the DevTools override so Chromium can choose print media for printToPDF.
    await page.emulateMedia({ media: null });

    await writeFile(destination, 'previous file');
    await stubSaveDialog(app, destination);
    await runCommand(page, '>export pdf', '导出 PDF');
    const pdf = await readExportedPdf(destination);
    expect(pdf.toString('latin1').match(/\/Type\s*\/Page\b/g)?.length ?? 0).toBeGreaterThan(1);
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});

test('分页 EPUB 展平正文并通过顶栏导出当前章节', async ({}, testInfo) => {
  const destination = testInfo.outputPath('epub-chapter.pdf');
  await mkdir(dirname(destination), { recursive: true });
  const handle = await launchLumiRead({ filePath: FIXTURE_EPUB });
  try {
    const { app, page } = handle;
    const chapter = page.locator('.epub-content');
    await expect(chapter.getByRole('heading', { level: 1 })).toHaveText('第一章：序幕与启程');
    await runCommand(page, '>双栏分页', '切换阅读模式：双栏分页');
    await expect(chapter).toHaveClass(/epub-content--paginated/);
    await page.emulateMedia({ media: 'print' });
    await expect(chapter).toHaveCSS('column-count', 'auto');
    await expect(page.locator('#reader-scroll-container')).toHaveCSS('overflow', 'visible');
    await page.emulateMedia({ media: null });

    await stubSaveDialog(app, destination);
    await page.getByRole('button', { name: '更多操作' }).click();
    await page
      .getByRole('menu', { name: '更多操作' })
      .getByRole('menuitem', { name: '导出当前章节为 PDF' })
      .click();
    await readExportedPdf(destination);
    await handle.assertNoRuntimeErrors();
  } finally {
    await handle.close();
  }
});
