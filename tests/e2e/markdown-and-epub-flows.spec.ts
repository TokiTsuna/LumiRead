import { expect, test } from '@playwright/test';
import {
  createIsolatedUserDataDir,
  FIXTURE_EPUB,
  FIXTURE_MD,
  launchLumiRead,
  removeUserDataDir,
} from './helpers/electronApp';

test.describe('Core Markdown & EPUB reading flows', () => {
  test('Ctrl+F 正则搜索和 F3 在惰性 EPUB 的全书命中中步进', async () => {
    const handle = await launchLumiRead({ filePath: FIXTURE_EPUB });
    try {
      const { page } = handle;
      const heading = page.locator('.epub-content h1');
      await expect(heading).toHaveText('第一章：序幕与启程');
      await page.keyboard.press('Control+f');
      const input = page.getByRole('searchbox', { name: '搜索文档全文' });
      await expect(input).toBeFocused();
      const regex = page.getByRole('button', { name: '正则表达式' });
      await regex.click();
      await expect(regex).toHaveAttribute('aria-pressed', 'true');
      const scope = page.getByRole('button', { name: '仅本章' });
      await scope.click();
      const query = '第[一二三]章：';
      await input.fill(query);
      await input.press('Enter');
      const stepper = page.getByRole('group', { name: '搜索命中导航' });
      await expect(stepper.getByRole('status')).toHaveText('0/1');
      await scope.click();
      await expect(stepper.getByRole('status')).toHaveText('0/3');

      const activeMark = page.locator('.epub-content mark[data-search-current]');
      await page.keyboard.press('F3');
      await expect(stepper.getByRole('status')).toHaveText('1/3');
      await expect(activeMark).toHaveText('第一章：');
      await page.keyboard.press('F3');
      await expect(stepper.getByRole('status')).toHaveText('2/3');
      await expect(activeMark).toHaveText('第二章：');
      await page.keyboard.press('Shift+F3');
      await expect(stepper.getByRole('status')).toHaveText('1/3');
      await expect(activeMark).toHaveText('第一章：');
      await page.keyboard.press('Shift+F3');
      await expect(stepper.getByRole('status')).toHaveText('3/3');
      await expect(activeMark).toHaveText('第三章：');

      await page.getByRole('button', { name: '清空搜索' }).click();
      await expect(stepper).toBeHidden();
      await page.getByText('搜索历史', { exact: true }).click();
      await page.getByRole('button', { name: query, exact: true }).click();
      await expect(input).toHaveValue(query);
      await expect(stepper.getByRole('status')).toHaveText('0/3');

      await page.getByRole('button', { name: '更多操作' }).click();
      await page
        .getByRole('menu', { name: '更多操作' })
        .getByRole('menuitem', { name: '阅读统计', exact: true })
        .click();
      const insights = page.getByRole('dialog', { name: '阅读统计' });
      await expect(insights.getByRole('listitem')).toHaveCount(84);
      await expect(insights.getByText('连续阅读')).toBeVisible();
      await insights.getByRole('button', { name: '关闭阅读统计' }).click();
      await expect(insights).toBeHidden();
      await handle.assertNoRuntimeErrors();
    } finally {
      await handle.close();
    }
  });

  test('renders local Markdown features and preserves reading position & icon geometry across scroll/paginated modes', async () => {
    const handle = await launchLumiRead({ filePath: FIXTURE_MD });
    try {
      const { page } = handle;

      // 1. Verify Markdown loaded via argv with KaTeX, syntax highlight, local image, and Mermaid.
      await expect(page.locator('.reader-content')).toBeVisible();
      await expect(page.locator('.reader-content h1')).toContainText('LumiRead 实时运行时回归手册');

      // KaTeX inline & display formulas
      await expect(page.locator('.reader-content .katex').first()).toBeVisible();
      expect(await page.locator('.reader-content .katex').count()).toBeGreaterThanOrEqual(2);
      await expect(page.locator('.reader-content .katex-display')).toBeVisible();

      // Syntax highlighted code block
      const codeBlock = page.locator('.reader-content pre code').first();
      await expect(codeBlock).toContainText('ReadingCheckpoint');
      await expect(codeBlock.locator('.hljs-keyword').first()).toBeVisible();

      // Local relative image loaded via lumiread-asset:// protocol (P8)
      const localImg = page.locator('.reader-content img[alt="本地示意图"]');
      await expect(localImg).toBeVisible();
      await expect
        .poll(async () =>
          localImg.evaluate(el => {
            const img = el as HTMLImageElement;
            return {
              src: img.getAttribute('src') ?? '',
              complete: img.complete,
              naturalWidth: img.naturalWidth,
              naturalHeight: img.naturalHeight,
            };
          }),
        )
        .toEqual({
          src: expect.stringMatching(/^lumiread-asset:\/\/md\//),
          complete: true,
          naturalWidth: 120,
          naturalHeight: 80,
        });

      // Mermaid diagram lazily hydrates via IntersectionObserver when scrolled near the viewport.
      const mermaidContainer = page.locator('.lumi-mermaid-container').first();
      await mermaidContainer.scrollIntoViewIfNeeded();
      await expect(mermaidContainer).toHaveAttribute('data-mermaid-rendered', 'rendered', {
        timeout: 20_000,
      });
      const mermaidSvg = mermaidContainer.locator('.lumi-mermaid-body svg').first();
      await expect(mermaidSvg).toBeVisible();
      const mermaidBox = await mermaidSvg.boundingBox();
      expect(mermaidBox).not.toBeNull();
      expect(mermaidBox!.width).toBeGreaterThan(50);
      expect(mermaidBox!.height).toBeGreaterThan(30);

      // Scroll back to top before testing heading folding & scroll-progress transition.
      await page.locator('#reader-scroll-container').evaluate(el => {
        el.scrollTop = 0;
        el.dispatchEvent(new Event('scroll'));
      });

      // Heading folding toggles section visibility
      const firstSectionHeading = page.locator('.reader-heading', {
        hasText: '第一节：折叠与公式渲染',
      });
      const foldBtn = firstSectionHeading.locator('.heading-fold-btn');
      const foldBodyPara = page.locator('.reader-content p', {
        hasText: '本节用于测试标题折叠交互与 KaTeX 数学公式渲染',
      });
      await expect(foldBodyPara).toBeVisible();
      await foldBtn.click();
      await expect(foldBtn).toHaveAttribute('aria-expanded', 'false');
      await expect(foldBodyPara).toBeHidden();
      await foldBtn.click();
      await expect(foldBtn).toHaveAttribute('aria-expanded', 'true');
      await expect(foldBodyPara).toBeVisible();

      // 2. Scroll to middle-deep section in continuous scroll mode.
      const viewport = page.locator('#reader-scroll-container');
      await expect(viewport).toHaveAttribute('data-reading-mode', 'scroll');
      await viewport.evaluate(el => {
        const maxScroll = el.scrollHeight - el.clientHeight;
        el.scrollTop = Math.round(maxScroll * 0.55);
        el.dispatchEvent(new Event('scroll'));
      });

      const progressBar = page.getByRole('slider', { name: '阅读进度' });
      await expect
        .poll(async () => Number(await progressBar.getAttribute('aria-valuenow')))
        .toBeGreaterThan(30);

      // 3. Switch to dual-column paginated mode and verify reading position & geometry.
      await page.getByRole('button', { name: 'Reader Settings' }).click();
      const settingsDialog = page.getByRole('dialog');
      await expect(settingsDialog).toBeVisible();
      await settingsDialog.getByRole('button', { name: '双栏分页', exact: true }).click();
      await settingsDialog.getByRole('button', { name: '完成', exact: true }).click();
      await expect(settingsDialog).toBeHidden();

      await expect(viewport).toHaveAttribute('data-reading-mode', 'paginated');
      const pageNav = page.getByRole('navigation', { name: '分页导航' });
      await expect(pageNav).toBeVisible();

      // Wait for pagination layout and scroll restoration to settle.
      await expect
        .poll(async () => {
          const text = (await pageNav.textContent()) ?? '';
          const match = text.match(/第\s*(\d+)\s*\/\s*(\d+)\s*页/);
          if (!match) return { current: 0, total: 0 };
          return { current: Number(match[1]), total: Number(match[2]) };
        })
        .toMatchObject({
          current: expect.any(Number),
          total: expect.any(Number),
        });

      const pageMetrics = await pageNav.evaluate(el => {
        const match = (el.textContent ?? '').match(/第\s*(\d+)\s*\/\s*(\d+)\s*页/);
        return match ? { current: Number(match[1]), total: Number(match[2]) } : null;
      });
      expect(pageMetrics).not.toBeNull();
      expect(pageMetrics!.total).toBeGreaterThanOrEqual(2);
      expect(pageMetrics!.current).toBeGreaterThanOrEqual(2);

      await page.keyboard.press('Control+g');
      const goTo = page.getByRole('dialog', { name: '快速跳转' });
      await goTo.getByLabel('跳转方式').selectOption('page');
      await goTo.getByRole('spinbutton', { name: '页码' }).fill('1');
      await goTo.getByRole('button', { name: '跳转', exact: true }).click();
      await expect(pageNav).toContainText(/第 1 \/ \d+ 页/);
      await page.keyboard.press('Alt+ArrowLeft');
      await expect(pageNav).toContainText(`第 ${pageMetrics!.current} /`);

      // Check UI icons & local image are not distorted in paginated mode.
      const geometry = await page.evaluate(() => {
        const img = document.querySelector<HTMLImageElement>(
          '.reader-content img[alt="本地示意图"]',
        );
        const imgRect = img?.getBoundingClientRect();
        const imgRatio = imgRect && imgRect.height > 0 ? imgRect.width / imgRect.height : 0;

        const iconBoxes = Array.from(
          document.querySelectorAll<SVGElement>('header svg, nav[aria-label="分页导航"] svg'),
        ).map(svg => {
          const rect = svg.getBoundingClientRect();
          return { width: rect.width, height: rect.height };
        });
        return { imgRatio, iconBoxes };
      });

      expect(geometry.imgRatio).toBeGreaterThan(1.3);
      expect(geometry.imgRatio).toBeLessThan(1.7);
      expect(geometry.iconBoxes.length).toBeGreaterThan(0);
      for (const box of geometry.iconBoxes) {
        expect(box.width).toBeGreaterThan(8);
        expect(box.height).toBeGreaterThan(8);
        expect(Math.abs(box.width - box.height)).toBeLessThanOrEqual(2);
      }

      // 4. Switch back to continuous scroll mode and confirm position stays deep in document.
      await page.getByRole('button', { name: 'Reader Settings' }).click();
      await expect(settingsDialog).toBeVisible();
      await settingsDialog.getByRole('button', { name: '连续滚动', exact: true }).click();
      await settingsDialog.getByRole('button', { name: '完成', exact: true }).click();
      await expect(viewport).toHaveAttribute('data-reading-mode', 'scroll');

      await expect.poll(async () => viewport.evaluate(el => el.scrollTop)).toBeGreaterThan(100);

      await handle.assertNoRuntimeErrors();
    } finally {
      await handle.close();
    }
  });

  test('opens multi-chapter EPUB via single-instance argv, searches lazily, annotates, and persists across restart', async () => {
    const userDataDir = createIsolatedUserDataDir('lumiread-e2e-epub-');
    try {
      // Session 1: boot cleanly on DropZone, then deliver EPUB through single-instance second argv.
      const firstSession = await launchLumiRead({ userDataDir });
      try {
        const { page } = firstSession;
        await expect(page.getByRole('heading', { name: /LUMI\/READ/i })).toBeVisible();

        const secondExitCode = await firstSession.spawnSecondInstance(FIXTURE_EPUB);
        expect(secondExitCode).toBe(0);

        // Chapter 1 renders along with its embedded illustration via disk EPUB session.
        await expect(page.locator('.epub-content h1')).toHaveText('第一章：序幕与启程');
        const remainingTime = page.getByRole('button', { name: /全书剩余约 [1-9]\d* 分钟/ });
        await expect(remainingTime).toBeVisible();
        await remainingTime.click();
        await expect(page.getByRole('button', { name: /本章剩余约 [1-9]\d* 分钟/ })).toBeVisible();
        const epubImg = page.locator('.epub-content img[alt="第一章插图"]');
        await expect(epubImg).toBeVisible();
        await expect
          .poll(async () =>
            epubImg.evaluate(el => {
              const img = el as HTMLImageElement;
              return {
                complete: img.complete,
                naturalWidth: img.naturalWidth,
                naturalHeight: img.naturalHeight,
              };
            }),
          )
          .toEqual({ complete: true, naturalWidth: 160, naturalHeight: 100 });

        // Lazy chapter switching to Chapter 2.
        await page.getByRole('button', { name: /下一节/ }).click();
        await expect(page.locator('.epub-content h1')).toHaveText('第二章：惰性加载验证');
        await expect(page.locator('.epub-content')).toContainText('第二章惰性加载内容已就绪');

        // Full-text search across unopened Chapter 3.
        await page.getByRole('tab', { name: '搜索' }).click();
        const searchInput = page.getByRole('searchbox', { name: '搜索文档全文' });
        await searchInput.fill('LUMINEBULA_SEARCH_TOKEN');
        await page.getByRole('button', { name: '查找' }).click();

        const searchResultBtn = page
          .locator('aside')
          .getByRole('button', { name: /LUMINEBULA_SEARCH_TOKEN/ })
          .first();
        await expect(searchResultBtn).toBeVisible();
        await searchResultBtn.click();

        await expect(page.locator('.epub-content h1')).toHaveText('第三章：全文检索与批注');
        await expect(page.locator('.epub-content mark.search-highlight').first()).toBeVisible();

        // Clear search highlight so selection text node offsets are crisp, then create highlight + annotation.
        await page.getByRole('button', { name: '清空搜索' }).click();
        const targetPara = page.locator('#highlight-target-para');
        await expect(targetPara).toBeVisible();

        await targetPara.evaluate(el => {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          const textNode = walker.nextNode();
          if (!textNode || !textNode.textContent) {
            throw new Error('Expected text node in #highlight-target-para');
          }
          const phrase = '第三章持久批注锚点文本';
          const start = textNode.textContent.indexOf(phrase);
          if (start < 0) {
            throw new Error(`Phrase not found in paragraph: ${textNode.textContent}`);
          }
          const range = document.createRange();
          range.setStart(textNode, start);
          range.setEnd(textNode, start + phrase.length);
          const selection = window.getSelection();
          selection?.removeAllRanges();
          selection?.addRange(range);
          const rect = range.getBoundingClientRect();
          el.dispatchEvent(
            new MouseEvent('mouseup', {
              bubbles: true,
              cancelable: true,
              clientX: rect.left + rect.width / 2,
              clientY: rect.top + rect.height / 2,
            }),
          );
        });

        const selectionToolbar = page.getByRole('toolbar', { name: '选中文字操作工具栏' });
        await expect(selectionToolbar).toBeVisible();
        await selectionToolbar.getByRole('button', { name: '写批注' }).click();
        await selectionToolbar.getByPlaceholder('输入阅读批注与灵感...').fill('E2E 持久化批注验证');
        await selectionToolbar.getByRole('button', { name: '保存高亮' }).click();

        const mark = page.locator('.epub-content mark[data-highlight-id]').first();
        await expect(mark).toBeVisible();
        await mark.click();
        const highlight = page.getByRole('dialog', { name: '高亮详情' });
        await expect(highlight).toBeVisible();
        await highlight.getByRole('button', { name: '蓝色' }).click();
        await expect(mark).toHaveClass(/\bhl-blue\b/);
        await highlight.getByRole('textbox', { name: '批注' }).fill('E2E 编辑后的批注');
        await highlight.getByRole('button', { name: '保存批注' }).click();
        await expect(mark).toHaveAttribute('title', 'E2E 编辑后的批注');
        await highlight.getByRole('button', { name: '关闭' }).click();
        await page.getByRole('tab', { name: '笔记' }).click();
        await expect(page.locator('aside')).toContainText('E2E 编辑后的批注');

        // Give debounced progress & IndexedDB write queue time to commit before restart.
        await page.waitForTimeout(600);
        await firstSession.assertNoRuntimeErrors();
      } finally {
        await firstSession.close({ preserveUserData: true });
      }

      // Session 2: relaunch with the same userDataDir and confirm persistence recovery.
      const secondSession = await launchLumiRead({ userDataDir });
      try {
        const { page } = secondSession;
        await expect(page.getByRole('heading', { name: /LUMI\/READ/i })).toBeVisible();

        // Reopen the persisted EPUB from recent books on DropZone.
        const recentBookBtn = page.getByRole('button', { name: /multi-chapter/i }).first();
        await expect(recentBookBtn).toBeVisible();
        await recentBookBtn.click();

        // Restores to chapter 3 with persisted highlight and annotation note intact.
        await expect(page.locator('.epub-content h1')).toHaveText('第三章：全文检索与批注');
        const mark = page.locator('.epub-content mark[data-highlight-id]').first();
        await expect(mark).toHaveClass(/\bhl-blue\b/);
        await expect(mark).toHaveAttribute('title', 'E2E 编辑后的批注');

        await page.getByRole('tab', { name: '笔记' }).click();
        await expect(page.locator('aside')).toContainText('E2E 编辑后的批注');
        await expect(page.locator('aside')).toContainText('第三章持久批注锚点文本');

        await secondSession.assertNoRuntimeErrors();
      } finally {
        await secondSession.close({ preserveUserData: true });
      }
    } finally {
      removeUserDataDir(userDataDir);
    }
  });
});
