import test from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio } from '../helpers/colorContrast.ts';
import { createDomHarness } from '../helpers/jsdomHarness.ts';
import { selectReaderStyleRules } from '../helpers/readerStyles.ts';

test('五套阅读主题的代码语法 Token 对容器底色符合 WCAG AA', async () => {
  const syntaxTokens = {
    hljs: 'fg',
    'hljs-keyword': 'keyword',
    'hljs-title': 'title',
    'hljs-number': 'const',
    'hljs-string': 'string',
    'hljs-built_in': 'builtin',
    'hljs-comment': 'comment',
    'hljs-tag': 'tag',
  };
  const harness = await createDomHarness();
  try {
    const style = harness.document.createElement('style');
    style.textContent = await selectReaderStyleRules(rule =>
      rule.selectors.some(
        selector =>
          selector === ':root' || selector.includes('.theme-') || selector.includes('.hljs'),
      ),
    );
    harness.document.head.append(style);
    harness.container.innerHTML = `<article class="reader-content"><pre><code class="hljs">${Object.keys(
      syntaxTokens,
    )
      .filter(className => className !== 'hljs')
      .map(className => `<span class="${className}">token</span>`)
      .join('')}</code></pre></article>`;

    for (const theme of ['paper', 'sepia', 'dark', 'forest', 'amber']) {
      harness.container.className = `theme-${theme}`;
      const colors = harness.window.getComputedStyle(harness.container);
      const background = colors.getPropertyValue('--m3e-surface-container-low').trim();
      assert.match(background, /^#[0-9a-f]{6}$/i, `${theme} 代码容器底色`);

      for (const [className, token] of Object.entries(syntaxTokens)) {
        const foreground = colors.getPropertyValue(`--code-${token}`).trim();
        assert.match(foreground, /^#[0-9a-f]{6}$/i, `${theme} --code-${token}`);
        const ratio = contrastRatio(foreground, background);
        assert.ok(ratio >= 4.5, `${theme} --code-${token} 对比度 ${ratio.toFixed(2)}:1 < 4.5:1`);
        const element = harness.container.querySelector(`.${className}`);
        assert.ok(element);
        assert.equal(harness.window.getComputedStyle(element).color, `var(--code-${token})`);
      }
    }
  } finally {
    await harness.close();
  }
});
