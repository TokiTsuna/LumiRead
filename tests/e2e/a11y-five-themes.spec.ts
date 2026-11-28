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
});
