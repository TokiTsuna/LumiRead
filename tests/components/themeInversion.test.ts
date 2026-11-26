import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import postcss, { type AtRule, type Declaration, type Rule } from 'postcss';
import tailwindcss from 'tailwindcss';
import { createDomHarness } from '../helpers/jsdomHarness.ts';
import { getReaderStyles, selectReaderStyleRules } from '../helpers/readerStyles.ts';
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
      const upload = harness.container.querySelector('[aria-label="打开文件"]');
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
      assert.equal(serif.classList.contains('bg-m3e-primary-container'), true);
      assert.equal(serif.classList.contains('border-m3e-primary'), true);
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
      assert.equal(mono.classList.contains('bg-m3e-primary-container'), true);
      assert.equal(mono.classList.contains('border-m3e-primary'), true);
      assert.equal(serif.getAttribute('aria-pressed'), 'false');
      assert.equal(serif.classList.contains('bg-m3e-primary-container'), false);
      assert.equal(serif.classList.contains('border-m3e-primary'), false);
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

function relativeLuminance(hex: string): number {
  const value = Number.parseInt(hex.slice(1), 16);
  const channels = [(value >> 16) & 255, (value >> 8) & 255, value & 255].map(channel => {
    const srgb = channel / 255;
    return srgb <= 0.03928 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(foregroundHex: string, backgroundHex: string): number {
  const fgLum = relativeLuminance(foregroundHex);
  const bgLum = relativeLuminance(backgroundHex);
  return (Math.max(fgLum, bgLum) + 0.05) / (Math.min(fgLum, bgLum) + 0.05);
}

function parseLinearStops(value: string): number[] {
  const match = value.trim().match(/^linear\((.*)\)$/i);
  assert.ok(match, `必须是原生 CSS linear() 函数，实际为：${value}`);
  return match[1].split(',').map(part => {
    const num = Number(part.trim());
    assert.equal(Number.isFinite(num), true, `linear() 停靠点必须为有限数值：${part}`);
    return num;
  });
}

test('五套主题完整暴露 M3E 表面色阶与容器令牌，满足明暗阶梯方向与 WCAG AA 对比度', async () => {
  const colorTokenNames = [
    '--m3e-surface',
    '--m3e-surface-container-lowest',
    '--m3e-surface-container-low',
    '--m3e-surface-container',
    '--m3e-surface-container-high',
    '--m3e-surface-container-highest',
    '--m3e-on-surface',
    '--m3e-on-surface-variant',
    '--m3e-outline',
    '--m3e-outline-variant',
    '--m3e-primary',
    '--m3e-on-primary',
    '--m3e-primary-container',
    '--m3e-on-primary-container',
    '--m3e-secondary-container',
    '--m3e-on-secondary-container',
    '--m3e-tertiary-container',
    '--m3e-on-tertiary-container',
    '--m3e-error-container',
    '--m3e-on-error-container',
  ] as const;

  const surfaceLadder = [
    '--m3e-surface-container-lowest',
    '--m3e-surface',
    '--m3e-surface-container-low',
    '--m3e-surface-container',
    '--m3e-surface-container-high',
    '--m3e-surface-container-highest',
  ] as const;

  const contrastPairs: ReadonlyArray<readonly [string, string]> = [
    ['--m3e-on-surface', '--m3e-surface'],
    ['--m3e-on-surface', '--m3e-surface-container-highest'],
    ['--m3e-on-surface-variant', '--m3e-surface'],
    ['--m3e-on-surface-variant', '--m3e-surface-container-highest'],
    ['--m3e-on-primary', '--m3e-primary'],
    ['--m3e-on-primary-container', '--m3e-primary-container'],
    ['--m3e-on-secondary-container', '--m3e-secondary-container'],
    ['--m3e-on-tertiary-container', '--m3e-tertiary-container'],
    ['--m3e-on-error-container', '--m3e-error-container'],
  ];

  const harness = await createDomHarness();
  try {
    const style = harness.document.createElement('style');
    style.textContent = await selectReaderStyleRules(rule => isThemeRule(rule.selectors));
    harness.document.head.append(style);

    const lightThemes = new Set(['paper', 'sepia']);
    for (const theme of ['paper', 'sepia', 'dark', 'forest', 'amber'] as const) {
      harness.container.className = `theme-${theme}`;
      const computed = harness.window.getComputedStyle(harness.container);

      const colors: Record<string, string> = {};
      for (const token of colorTokenNames) {
        const value = computed.getPropertyValue(token).trim();
        assert.match(value, /^#[0-9a-f]{6}$/i, `${theme} 缺少有效 6 位十六进制 ${token}`);
        colors[token] = value;
      }

      assert.match(computed.getPropertyValue('--m3e-state-hover').trim(), /^rgba\(/);
      assert.match(computed.getPropertyValue('--m3e-state-pressed').trim(), /^rgba\(/);
      for (const level of ['1', '2', '3']) {
        assert.match(
          computed.getPropertyValue(`--m3e-elevation-${level}`).trim(),
          /rgba\(/,
          `${theme} 缺少 --m3e-elevation-${level}`,
        );
      }

      const ladderLum = surfaceLadder.map(token => relativeLuminance(colors[token]));
      if (lightThemes.has(theme)) {
        for (let i = 1; i < ladderLum.length; i++) {
          assert.ok(
            ladderLum[i - 1] > ladderLum[i],
            `${theme} 浅色表面层级亮度应逐级递减：${surfaceLadder[i - 1]} > ${surfaceLadder[i]}`,
          );
        }
        assert.ok(
          relativeLuminance(colors['--m3e-surface']) >
            relativeLuminance(colors['--m3e-on-surface']),
          `${theme} 浅色主题表面亮度必须高于前景文字`,
        );
      } else {
        for (let i = 1; i < ladderLum.length; i++) {
          assert.ok(
            ladderLum[i - 1] < ladderLum[i],
            `${theme} 暗色表面层级亮度应逐级递增：${surfaceLadder[i - 1]} < ${surfaceLadder[i]}`,
          );
        }
        assert.ok(
          relativeLuminance(colors['--m3e-surface']) <
            relativeLuminance(colors['--m3e-on-surface']),
          `${theme} 暗色主题表面亮度必须低于前景文字`,
        );
      }

      for (const [fgToken, bgToken] of contrastPairs) {
        const ratio = contrastRatio(colors[fgToken], colors[bgToken]);
        assert.ok(
          ratio >= 4.5,
          `${theme} ${fgToken} / ${bgToken} 对比度 ${ratio.toFixed(2)} 必须 >= 4.5:1`,
        );
      }
    }
  } finally {
    await harness.close();
  }
});

test('M3E 形态令牌、原生 CSS linear() 弹簧、reduced-motion 降级与 Tailwind 工具类配置完整', async () => {
  const harness = await createDomHarness();
  try {
    const style = harness.document.createElement('style');
    style.textContent = await selectReaderStyleRules(rule => rule.selectors.includes(':root'));
    harness.document.head.append(style);

    const root = harness.window.getComputedStyle(harness.document.documentElement);
    const expectedShapes: Record<string, string> = {
      '--m3e-shape-xs': '6px',
      '--m3e-shape-sm': '10px',
      '--m3e-shape-md': '16px',
      '--m3e-shape-lg': '20px',
      '--m3e-shape-xl': '28px',
      '--m3e-shape-full': '9999px',
    };
    for (const [token, expected] of Object.entries(expectedShapes)) {
      assert.equal(root.getPropertyValue(token).trim(), expected);
    }

    const fastStops = parseLinearStops(root.getPropertyValue('--m3e-spring-spatial-fast'));
    const defaultStops = parseLinearStops(root.getPropertyValue('--m3e-spring-spatial-default'));
    const effectsStops = parseLinearStops(root.getPropertyValue('--m3e-spring-effects-fast'));
    for (const stops of [fastStops, defaultStops, effectsStops]) {
      assert.equal(stops[0], 0);
      assert.equal(stops.at(-1), 1);
    }
    assert.ok(Math.max(...fastStops) > 1, '--m3e-spring-spatial-fast 必须具备轻回弹过冲');
    assert.ok(Math.max(...defaultStops) > 1, '--m3e-spring-spatial-default 必须具备柔和过冲');
    assert.ok(
      effectsStops.every(stop => stop >= 0 && stop <= 1),
      '--m3e-spring-effects-fast 不得过冲',
    );
  } finally {
    await harness.close();
  }

  const sheet = await getReaderStyles();
  const reducedMotionBlocks = sheet.nodes.filter(
    (node): node is AtRule =>
      node.type === 'atrule' &&
      node.name === 'media' &&
      node.params.includes('prefers-reduced-motion: reduce'),
  );
  assert.ok(reducedMotionBlocks.length > 0, '必须存在 prefers-reduced-motion: reduce 规则');

  const reducedRootDecls = new Map<string, string>();
  const reducedSpatialDecls = new Map<string, string>();
  for (const media of reducedMotionBlocks) {
    media.walkRules((rule: Rule) => {
      if (rule.selectors.includes(':root')) {
        rule.walkDecls((decl: Declaration) => {
          reducedRootDecls.set(decl.prop, decl.value);
        });
      }
      if (rule.selectors.includes("[data-m3e-motion='spatial']")) {
        rule.walkDecls((decl: Declaration) => {
          reducedSpatialDecls.set(
            decl.prop,
            decl.important ? `${decl.value} !important` : decl.value,
          );
        });
      }
    });
  }

  for (const prop of [
    '--m3e-spring-spatial-fast',
    '--m3e-spring-spatial-default',
    '--m3e-spring-effects-fast',
  ]) {
    const value = reducedRootDecls.get(prop);
    assert.ok(value && !value.includes('linear('), `${prop} 在 reduced-motion 下必须降级`);
  }
  assert.equal(reducedRootDecls.get('--m3e-motion-scale'), '1');
  assert.equal(reducedRootDecls.get('--m3e-motion-offset'), '0px');
  assert.equal(reducedSpatialDecls.get('transform'), 'none !important');
  assert.equal(reducedSpatialDecls.get('translate'), 'none !important');
  assert.equal(reducedSpatialDecls.get('scale'), 'none !important');

  const configModule = (await import(
    new URL('../../tailwind.config.js', import.meta.url).href
  )) as { default: tailwindcss.Config };
  const sampleClasses = [
    'bg-m3e-surface',
    'bg-m3e-container-low',
    'bg-m3e-container-default',
    'bg-m3e-container-high',
    'bg-m3e-container-highest',
    'bg-m3e-primary',
    'bg-m3e-primary-container',
    'text-m3e-on-primary-container',
    'bg-m3e-secondary-container',
    'border-m3e-outline-variant',
    'rounded-m3e-xs',
    'rounded-m3e-sm',
    'rounded-m3e-md',
    'rounded-m3e-lg',
    'rounded-m3e-xl',
    'ease-m3e-spatial-fast',
    'ease-m3e-spatial-default',
    'ease-m3e-effects',
  ];
  const result = await postcss([
    tailwindcss({
      ...configModule.default,
      content: [{ raw: sampleClasses.join(' '), extension: 'html' }],
    }),
  ]).process('@tailwind utilities;', {
    from: fileURLToPath(new URL('../../src/index.css', import.meta.url)),
  });

  for (const className of sampleClasses) {
    assert.ok(result.css.includes(`.${className}`), `Tailwind 必须生成工具类 .${className}`);
  }
  assert.ok(result.css.includes('var(--m3e-surface)'));
  assert.ok(result.css.includes('var(--m3e-surface-container-low)'));
  assert.ok(result.css.includes('var(--m3e-surface-container)'));
  assert.ok(result.css.includes('var(--m3e-surface-container-high)'));
  assert.ok(result.css.includes('var(--m3e-surface-container-highest)'));
  assert.ok(result.css.includes('var(--m3e-primary-container)'));
  assert.ok(result.css.includes('var(--m3e-on-primary-container)'));
  assert.ok(result.css.includes('var(--m3e-shape-md)'));
  assert.ok(result.css.includes('var(--m3e-spring-spatial-fast)'));
  assert.ok(result.css.includes('var(--m3e-spring-spatial-default)'));
  assert.ok(result.css.includes('var(--m3e-spring-effects-fast)'));
});
