import test from 'node:test';
import assert from 'node:assert/strict';
import { createDomHarness } from '../helpers/jsdomHarness.ts';
import { selectReaderStyleRules } from '../helpers/readerStyles.ts';
import type { ReaderContextType } from '../../src/contexts/ReaderContext.tsx';
import type { ReaderSettings } from '../../src/types/reader.ts';

const isThemeRule = (selectors: string[]): boolean =>
  selectors.some(selector => selector === ':root' || selector.includes('.theme-'));

test('五套主题在解析后的 CSSOM 中提供不同的前景、背景和语义表面令牌', async () => {
  const harness = await createDomHarness();
  try {
    const style = harness.document.createElement('style');
    style.textContent = await selectReaderStyleRules(rule => isThemeRule(rule.selectors));
    harness.document.head.append(style);
    assert.ok(style.sheet, '主题规则必须能被样式解析器解析');
    const inverse = harness.document.createElement('button');
    inverse.className = 'theme-invert';
    harness.container.append(inverse);
    for (const theme of ['paper', 'sepia', 'dark', 'forest', 'amber']) {
      harness.container.className = `theme-${theme}`;
      const computed = harness.window.getComputedStyle(harness.container);
      assert.equal(computed.getPropertyValue('--theme-bg'), `var(--color-${theme}-bg)`);
      assert.equal(computed.getPropertyValue('--theme-fg'), `var(--color-${theme}-text)`);
      assert.equal(computed.getPropertyValue('--theme-surface'), `var(--color-${theme}-surface)`);
      assert.match(computed.getPropertyValue('--theme-overlay'), /^rgba\(/);
      const root = harness.window.getComputedStyle(harness.document.documentElement);
      const background = root.getPropertyValue(`--color-${theme}-bg`);
      const foreground = root.getPropertyValue(`--color-${theme}-text`);
      assert.match(background, /^#[0-9a-f]{6}$/i);
      assert.match(foreground, /^#[0-9a-f]{6}$/i);
      assert.notEqual(background, foreground, `${theme} 前景和背景不能同色`);

      // JSDOM preserves var() expressions; verify their direction without inventing color resolution.
      const inverted = harness.window.getComputedStyle(inverse);
      assert.equal(inverted.backgroundColor, 'var(--theme-fg, currentColor)');
      assert.equal(inverted.color, 'var(--theme-bg, #ffffff)');
    }

    const rules = Array.from(style.sheet.cssRules).filter(
      (rule): rule is CSSStyleRule => rule instanceof harness.window.CSSStyleRule,
    );
    for (const selector of [
      '.group:hover .theme-invert-on-group',
      '.group:focus-visible .theme-invert-on-group',
      '.theme-invert-hover:hover',
      '.theme-invert-hover:focus-visible',
    ]) {
      const rule = rules.find(rule =>
        rule.selectorText
          .split(',')
          .map(selector => selector.trim())
          .includes(selector),
      );
      assert.ok(rule, `${selector} 必须有可解析的规则`);
      assert.equal(rule.style.backgroundColor, 'var(--theme-fg, currentColor)');
      assert.equal(rule.style.color, 'var(--theme-bg, #ffffff)');
    }
  } finally {
    await harness.close();
  }
});

for (const theme of ['paper', 'dark'] as const) {
  test(`${theme} 主题下 DropZone、ErrorBoundary 和设置/帮助弹窗遵守主题语义`, async t => {
    const harness = await createDomHarness();
    t.mock.method(console, 'error', () => {});
    try {
      const React = await import('react');
      const { DropZone } = await import('../../src/components/DropZone.tsx');
      const { ErrorBoundary } = await import('../../src/components/ErrorBoundary.tsx');
      const { HelpModal } = await import('../../src/components/HelpModal.tsx');
      const { SettingsModal } = await import('../../src/components/SettingsModal.tsx');
      const { SettingsTypographyTab } =
        await import('../../src/components/settings/SettingsTypographyTab.tsx');
      const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');
      const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');
      const settings: ReaderSettings = { ...DEFAULT_SETTINGS, theme, fontFamily: 'serif' };
      harness.document.body.className = `theme-${theme}`;
      const style = harness.document.createElement('style');
      // Include utility rules so an accidental fixed background can override and break the contract.
      style.textContent = await selectReaderStyleRules(() => true);
      harness.document.head.append(style);

      function assertSurface(selector: string, className: 'theme-overlay' | 'theme-surface'): void {
        const element = harness.document.querySelector(selector);
        assert.ok(element, `${selector} 必须渲染`);
        assert.equal(element.classList.contains(className), true);
        const computed = harness.window.getComputedStyle(element);
        assert.equal(
          computed.backgroundColor,
          className === 'theme-surface'
            ? 'var(--theme-surface, transparent)'
            : 'var(--theme-overlay, rgba(0, 0, 0, 0.6))',
        );
        assert.equal(computed.getPropertyValue('--theme-fg'), `var(--color-${theme}-text)`);
        assert.equal(harness.container.querySelector('.text-theme-paper-bg'), null);
      }

      await harness.render(
        React.createElement(
          ReaderContext.Provider,
          { value: {} as ReaderContextType },
          React.createElement(DropZone, { recentBooks: [] }),
        ),
      );
      const upload = harness.container.querySelector('[aria-label="打开 Markdown 或 EPUB 文件"]');
      assert.ok(upload);
      const uploadIcon = upload.querySelector('svg')?.parentElement;
      assert.ok(uploadIcon, '上传区域必须渲染图标容器');
      assert.equal(uploadIcon.classList.contains('theme-invert-on-group'), true);
      assert.ok(uploadIcon.closest('.group'), '上传图标必须由可交互的 group 驱动反色');
      assert.equal(harness.container.querySelector('.text-theme-paper-bg'), null);

      function Boom(): never {
        throw new Error('theme surface fallback');
      }
      await harness.render(React.createElement(ErrorBoundary, null, React.createElement(Boom)));
      const retry = Array.from(harness.container.querySelectorAll('button')).find(
        button => button.textContent === '重试',
      );
      assert.ok(retry?.classList.contains('theme-invert'));
      assertSurface('.theme-surface', 'theme-surface');

      await harness.render(React.createElement(HelpModal, { isOpen: true }));
      assertSurface('[data-modal="help"]', 'theme-overlay');
      assertSurface('[data-modal="help"] [role="dialog"]', 'theme-surface');
      const iconClose = harness.document.querySelector('[aria-label="关闭帮助"]');
      assert.ok(iconClose?.classList.contains('theme-invert-hover'));
      const textClose = Array.from(harness.document.querySelectorAll('button')).find(
        button => button.textContent === '关闭',
      );
      assert.ok(textClose?.classList.contains('theme-invert'));

      await harness.render(React.createElement(SettingsModal, { isOpen: true, settings }));
      assertSurface('[data-modal="settings"]', 'theme-overlay');
      assertSurface('[data-modal="settings"] [role="dialog"]', 'theme-surface');
      const preview = harness.document.querySelector('[data-settings-preview="paragraph"]');
      assert.ok(preview?.classList.contains('font-serif'));

      const changes: Partial<ReaderSettings>[] = [];
      await harness.render(
        React.createElement(SettingsTypographyTab, {
          settings,
          onUpdateSettings: change => changes.push(change),
        }),
      );
      const serif = Array.from(harness.container.querySelectorAll('button')).find(button =>
        button.textContent?.includes('Source Serif 4'),
      );
      assert.ok(serif, '排版设置必须显示真实衬线字体名称');
      assert.equal(serif.getAttribute('aria-pressed'), 'true');
      assert.equal(serif.classList.contains('bg-current/15'), true);
      assert.equal(serif.classList.contains('border-swiss-red'), true);
      assert.ok(serif.querySelector('.font-serif'), '字体示例必须使用实际字体类');
      const mono = Array.from(harness.container.querySelectorAll('button')).find(button =>
        button.textContent?.includes('JetBrains Mono'),
      );
      assert.ok(mono);
      assert.equal(mono.getAttribute('aria-pressed'), 'false');
      await harness.run(() => mono.click());
      assert.deepEqual(changes, [{ fontFamily: 'mono' }]);
      await harness.render(
        React.createElement(SettingsTypographyTab, {
          settings: { ...settings, fontFamily: 'mono' },
          onUpdateSettings: change => changes.push(change),
        }),
      );
      assert.equal(mono.getAttribute('aria-pressed'), 'true');
      assert.equal(mono.classList.contains('bg-current/15'), true);
      assert.equal(serif.getAttribute('aria-pressed'), 'false');
      assert.equal(serif.classList.contains('bg-current/15'), false);
      assert.equal(harness.container.querySelector('.text-theme-paper-bg'), null);
    } finally {
      await harness.close();
    }
  });
}

test('衬线正文使用生成的系统 CJK 字体栈，标题不合成粗体且大标题字重为 600', async () => {
  const harness = await createDomHarness();
  try {
    const style = harness.document.createElement('style');
    style.textContent = await selectReaderStyleRules(rule =>
      rule.selectors.some(
        selector =>
          selector === '.font-serif' || selector.startsWith('.reader-content.font-serif h'),
      ),
    );
    harness.document.head.append(style);
    harness.container.className = 'reader-content font-serif';
    const family = harness.window.getComputedStyle(harness.container).fontFamily;
    for (const font of ['Source Serif 4', 'Songti SC', 'SimSun', 'Noto Serif CJK SC']) {
      assert.ok(family.includes(font), `实际字体栈必须包含 ${font}`);
    }
    assert.equal(family.includes('Chill Jinshu Song Pro'), false);
    assert.equal(family.includes('Playfair Display'), false);
    for (let level = 1; level <= 6; level++) {
      const heading = harness.document.createElement(`h${level}`);
      heading.textContent = '标题';
      harness.container.append(heading);
      const computed = harness.window.getComputedStyle(heading);
      assert.equal(computed.getPropertyValue('font-synthesis-weight'), 'none');
      if (level <= 2) assert.equal(computed.fontWeight, '600');
    }
  } finally {
    await harness.close();
  }
});

test('Markdown 代码块在生成的工具类样式中保留横向滚动', async () => {
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const { parseMarkdown } = await import('../../src/services/markdownParser.ts');
    const style = harness.document.createElement('style');
    style.textContent = await selectReaderStyleRules(rule =>
      rule.selectors.includes('.overflow-x-auto'),
    );
    harness.document.head.append(style);
    const parsed = await parseMarkdown(
      '```text\nA long line that must remain horizontally scrollable\n```',
    );
    await harness.render(
      React.createElement('article', {
        className: 'reader-content',
        dangerouslySetInnerHTML: { __html: parsed.html },
      }),
    );
    const codeBlock = harness.container.querySelector('pre');
    assert.ok(codeBlock, '必须渲染真实解析器生成的代码块');
    assert.equal(harness.window.getComputedStyle(codeBlock).overflowX, 'auto');
  } finally {
    await harness.close();
  }
});
