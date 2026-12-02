import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { contrastRatio } from '../helpers/colorContrast';
import { FIXTURE_MD, launchLumiRead } from './helpers/electronApp';

const FIVE_THEMES = [
  { id: 'paper', label: '纸白日间' },
  { id: 'sepia', label: '羊皮纸' },
  { id: 'dark', label: '暗夜深空' },
  { id: 'forest', label: '森林静谧' },
  { id: 'amber', label: '暮光琥珀' },
] as const;

function rgbToHex(color: string): string {
  const channels = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)?.slice(1);
  if (!channels) throw new Error(`Expected opaque sRGB color, got ${color}`);
  return '#' + channels.map(channel => Number(channel).toString(16).padStart(2, '0')).join('');
}

async function expectCopiedButtonContrast(page: Page, theme: string): Promise<void> {
  for (const selector of ['.copy-code-btn', '.lumi-mermaid-copy-btn']) {
    const button = page.locator(selector).first();
    await button.click();
    await expect(button).toHaveAttribute('data-copied', 'true');
    await expect(button).toHaveText('COPIED');

    const { background, text, icon, primaryContainer, onPrimaryContainer } = await button.evaluate(
      node => {
        const styles = getComputedStyle(node);
        return {
          background: styles.backgroundColor,
          text: getComputedStyle(node.querySelector('span')!).color,
          icon: getComputedStyle(node.querySelector('svg')!).stroke,
          primaryContainer: styles.getPropertyValue('--m3e-primary-container').trim(),
          onPrimaryContainer: styles.getPropertyValue('--m3e-on-primary-container').trim(),
        };
      },
    );
    const backgroundHex = rgbToHex(background);
    const textHex = rgbToHex(text);
    expect(backgroundHex).toBe(primaryContainer);
    expect(textHex).toBe(onPrimaryContainer);
    expect(icon).toBe(text);
    expect(contrastRatio(textHex, backgroundHex), `${theme} ${selector}`).toBeGreaterThanOrEqual(
      4.5,
    );
  }
}

async function collectSeriousAndCritical(
  page: Page,
  contextLabel: string,
  includeSelector?: string,
): Promise<string[]> {
  // Electron BrowserContext does not implement CDP Target.createTarget (browserContext.newPage),
  // and LumiRead enforces frame-src 'none', so legacy single-page axe execution covers the full DOM.
  let builder = new AxeBuilder({ page }).setLegacyMode(true);
  if (includeSelector) {
    builder = builder.include(includeSelector);
  }
  const results = await builder.analyze();
  const blocking = results.violations.filter(
    violation => violation.impact === 'critical' || violation.impact === 'serious',
  );
  return blocking.map(v => {
    const nodes = v.nodes
      .slice(0, 8)
      .map(n => `    - ${n.target.join(' ')} :: ${(n.failureSummary ?? '').replace(/\s+/g, ' ')}`)
      .join('\n');
    return `${contextLabel} [${v.impact}] ${v.id} (${v.nodes.length} nodes): ${v.help}\n${nodes}`;
  });
}

async function setLibraryTheme(
  page: Page,
  theme: (typeof FIVE_THEMES)[number],
  dynamic: boolean,
): Promise<void> {
  await page
    .getByRole('banner')
    .getByRole('button', { name: 'Reader Settings', exact: true })
    .click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('tab', { name: '外观与主题' }).click();
  await dialog.getByRole('button', { name: new RegExp(theme.label) }).click();
  const toggle = dialog.getByRole('switch', { name: '启用动态强调色' });
  if ((await toggle.getAttribute('aria-checked')) !== String(dynamic)) await toggle.click();
  if (dynamic) {
    await expect
      .poll(() => page.evaluate(() => document.body.style.getPropertyValue('--m3e-primary')))
      .toMatch(/^#[0-9a-f]{6}$/);
  }
  await expect(page.locator('body')).toHaveClass(new RegExp(`\\btheme-${theme.id}\\b`));
  await dialog.getByRole('button', { name: '关闭设置' }).click();
  await expect(dialog).toBeHidden();
}

async function expectGeneratedCoverContrast(page: Page): Promise<void> {
  const covers = await page.locator('main [data-generated-cover]').evaluateAll(nodes => {
    // Resolve CSS Color 4 color-mix values to 8-bit sRGB for the contrast calculation.
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 1;
    const ctx = canvas.getContext('2d')!;
    function toHex(color: string): string {
      ctx.clearRect(0, 0, 1, 1);
      ctx.fillStyle = color;
      ctx.fillRect(0, 0, 1, 1);
      const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
      return '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('');
    }
    return nodes.map(node => {
      const { backgroundColor } = getComputedStyle(node);
      const text = [...node.querySelectorAll('span')].filter(
        child => child.childElementCount === 0 && child.textContent,
      );
      return {
        background: toHex(backgroundColor),
        foregrounds: text.map(child => toHex(getComputedStyle(child).color)),
      };
    });
  });
  expect(covers.length).toBeGreaterThan(0);
  for (const { background, foregrounds } of covers) {
    for (const foreground of foregrounds) {
      expect(
        contrastRatio(foreground, background),
        `封面文字 ${foreground} / ${background}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
  }
}

test.describe('Five-theme pixel-level A11y gate', () => {
  for (const dynamic of [false, true]) {
    test(`has zero critical/serious axe violations across five themes with ${dynamic ? 'dynamic' : 'static'} accents`, async () => {
      test.setTimeout(120_000);
      const handle = await launchLumiRead({ filePath: FIXTURE_MD });
      try {
        const { page } = handle;

        // Ensure document and sidebar are rendered before scanning across all 5 themes.
        await expect(page.locator('.reader-content')).toBeVisible();
        await expect(page.locator('aside')).toBeVisible();
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', {
            configurable: true,
            value: { writeText: async () => {} },
          });
        });

        const allFindings: string[] = [];

        for (const theme of FIVE_THEMES) {
          // Open settings modal and select the target theme.
          await page
            .getByRole('banner')
            .getByRole('button', { name: 'Reader Settings', exact: true })
            .click();
          const dialog = page.getByRole('dialog');
          await expect(dialog).toBeVisible();

          await dialog.getByRole('tab', { name: '外观与主题' }).click();
          await dialog.getByRole('button', { name: new RegExp(theme.label) }).click();
          if (dynamic) {
            if (theme.id === 'paper') {
              await dialog.getByRole('switch', { name: '启用动态强调色' }).click();
            }
            await expect
              .poll(() =>
                page.evaluate(() => document.body.style.getPropertyValue('--m3e-primary')),
              )
              .toMatch(/^#[0-9a-f]{6}$/);
          }
          await expect
            .poll(async () =>
              page.evaluate(id => document.body.classList.contains(`theme-${id}`), theme.id),
            )
            .toBe(true);

          // Allow CSS transition-colors (150ms) to finish so computed colors are final.
          await page.waitForTimeout(220);

          // 1. Audit Settings Modal under this theme.
          allFindings.push(
            ...(await collectSeriousAndCritical(
              page,
              `theme=${theme.id} (Settings Modal)`,
              '[role="dialog"]',
            )),
          );
          await dialog.getByRole('tab', { name: '软件更新' }).click();
          await expect(dialog.getByRole('switch', { name: /启动时自动检查更新/ })).toBeVisible();
          allFindings.push(
            ...(await collectSeriousAndCritical(
              page,
              `theme=${theme.id} (软件更新)`,
              '[role="dialog"]',
            )),
          );

          // Close Settings Modal and wait for exit animation to unmount dialog.
          await dialog.getByRole('button', { name: '关闭设置' }).click();
          await expect(dialog).toBeHidden();
          await page.waitForTimeout(180);

          // 2. Audit Main Reading Interface + Sidebar under this theme.
          allFindings.push(
            ...(await collectSeriousAndCritical(page, `theme=${theme.id} (Main Reader + Sidebar)`)),
          );
          await expectCopiedButtonContrast(page, theme.id);
        }

        expect(
          allFindings,
          `五主题无障碍扫描发现 critical/serious 违规：\n\n${allFindings.join('\n\n')}`,
        ).toEqual([]);

        await handle.assertNoRuntimeErrors();
      } finally {
        await handle.close();
      }
    });
  }

  test('冷启动和多书画廊的五主题控件与生成式封面对比度', async ({}, testInfo) => {
    test.setTimeout(180_000);
    const handle = await launchLumiRead();
    try {
      const { page } = handle;
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const main = page.getByRole('main');
      await expect(main.getByRole('heading', { name: 'LUMI READ' })).toBeVisible();
      const findings: string[] = [];

      for (const dynamic of [false, true]) {
        for (const theme of FIVE_THEMES) {
          await setLibraryTheme(page, theme, dynamic);
          findings.push(
            ...(await collectSeriousAndCritical(
              page,
              `冷启动 ${theme.id} dynamic=${dynamic}`,
              'main',
            )),
          );
          await expectGeneratedCoverContrast(page);
          if (!dynamic)
            await main.screenshot({
              path: testInfo.outputPath(`welcome-${theme.id}.png`),
              animations: 'disabled',
              scale: 'css',
            });
        }
      }

      for (let index = 0; index < 12; index++) {
        const format = ['md', 'txt', 'html'][index % 3];
        const content = `出版画廊样本 ${index + 1}`;
        const document =
          format === 'html' ? `<html><body><h1>${content}</h1></body></html>` : content;
        await page
          .locator('input[type="file"][accept^=".md"]')
          .last()
          .setInputFiles({
            name: `gallery-${index + 1}.${format}`,
            mimeType: `text/${format === 'txt' ? 'plain' : format === 'md' ? 'markdown' : 'html'}`,
            buffer: Buffer.from(document),
          });
        await expect(page.locator('.reader-content')).toContainText(content);
      }
      await page.getByRole('button', { name: '回到书架' }).click();
      const shelf = main.getByRole('region', { name: '书架', exact: true });
      await expect(shelf.getByRole('list', { name: '书架书籍' }).getByRole('listitem')).toHaveCount(
        12,
      );

      for (const dynamic of [false, true]) {
        for (const theme of FIVE_THEMES) {
          await setLibraryTheme(page, theme, dynamic);
          findings.push(
            ...(await collectSeriousAndCritical(
              page,
              `书架 ${theme.id} dynamic=${dynamic}`,
              'main',
            )),
          );
          await expectGeneratedCoverContrast(page);
          if (!dynamic)
            await main.screenshot({
              path: testInfo.outputPath(`gallery-${theme.id}.png`),
              animations: 'disabled',
              scale: 'css',
            });
        }
      }
      await shelf.getByRole('button', { name: '列表视图' }).click();
      findings.push(...(await collectSeriousAndCritical(page, '书架列表', 'main')));
      expect(findings, findings.join('\n\n')).toEqual([]);
      await handle.assertNoRuntimeErrors();
    } finally {
      await handle.close();
    }
  });
});
