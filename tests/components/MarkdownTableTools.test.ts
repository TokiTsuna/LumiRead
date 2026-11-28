import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { createElement } from 'react';
import { MarkdownViewer } from '@/components/MarkdownViewer';
import { ProgressSetContext } from '@/contexts/ProgressContext';
import { ReaderContext, type ReaderContextType } from '@/contexts/ReaderContext';
import { parseMarkdown } from '@/services/markdownParser';
import { buildMatchCorpus, buildTextNodeIndex } from '@/utils/documentStream';
import { createTextDecorationLayer } from '@/utils/domHighlights';
import { createPurifier } from '@/utils/sanitizeFactory';
import { isNonReadingNode, walkReadingTextNodes } from '@/utils/ttsPosition';
import { createDomHarness } from '../helpers/jsdomHarness';

before(() => {
  createPurifier();
});

test('Markdown 表格工具栏保持划词偏移与 TTS，并委托复制和打开宽表', async () => {
  const parsed = await parseMarkdown(
    '前文\n\n| 名称 | 数值 |\n| :--- | ---: |\n| **a \\| b** | 42 &amp;copy; |\n\n后续正文',
  );
  const written: string[] = [];
  const dom = await createDomHarness({
    overrides: {
      navigator: {
        userAgent: navigator.userAgent,
        clipboard: { writeText: async (text: string) => written.push(text) },
      },
    },
  });
  const reader = {
    books: [],
    currentBook: { id: 'table-tools', format: 'markdown' },
    pendingAnchor: null,
    setPendingAnchor() {},
    setActiveTocId() {},
    persistProgress() {},
  } as unknown as ReaderContextType;

  try {
    await dom.render(
      createElement(
        ReaderContext.Provider,
        { value: reader },
        createElement(
          ProgressSetContext.Provider,
          { value: () => {} },
          createElement(MarkdownViewer, { htmlContent: parsed.html }),
        ),
      ),
    );
    const article = dom.container.querySelector('article');
    const wrapper = article?.querySelector('.table-wrapper');
    const toolbar = wrapper?.querySelector('.table-toolbar');
    const buttons = toolbar?.querySelectorAll('button');
    const valueCell = wrapper?.querySelector('tbody td:last-child');
    assert.ok(article && wrapper && toolbar && buttons && valueCell);
    assert.equal(wrapper.getAttribute('tabindex'), '0');
    assert.equal(buttons.length, 3);
    for (const control of [toolbar, ...buttons]) {
      assert.equal(control.getAttribute('data-lumi-decoration'), 'true');
      assert.equal(control.getAttribute('aria-hidden'), 'true');
      assert.equal(control.classList.contains('select-none'), true);
      assert.equal(isNonReadingNode(control), true);
    }

    const clean = dom.document.createElement('article');
    clean.innerHTML = article.innerHTML;
    clean.querySelector('.table-toolbar')?.remove();
    const expected = buildMatchCorpus(clean.innerHTML, 'markdown');
    assert.equal(parsed.searchText, expected);
    assert.equal(buildTextNodeIndex(article).corpus, expected);
    function readingText(root: HTMLElement): string {
      const parts: string[] = [];
      walkReadingTextNodes(root, 'markdown', node => {
        parts.push(node.data);
      });
      return parts.join('');
    }
    assert.equal(readingText(article), readingText(clean));
    assert.match(readingText(article), /a \| b/);

    const layer = createTextDecorationLayer(article);
    const range = dom.document.createRange();
    range.selectNodeContents(article.querySelector('p:last-of-type')!);
    const start = expected.indexOf('后续正文');
    assert.deepEqual(layer.resolveDomRange(range), {
      startOffset: start,
      endOffset: start + 4,
      text: '后续正文',
    });

    await dom.run(() => buttons[0].click());
    valueCell.textContent = '更新值';
    await dom.run(() => buttons[1].click());
    assert.deepEqual(written, [
      '| 名称 | 数值 |\n| :--- | ---: |\n| a \\| b | 42 &amp;copy; |',
      '名称\t数值\na | b\t更新值',
    ]);

    await dom.run(() => {
      buttons[2].focus();
      buttons[2].click();
    });
    const modal = dom.document.querySelector('[data-modal="wide-table"] [role="dialog"]');
    assert.ok(modal);
    assert.equal(modal.querySelector('tbody td:last-child')?.textContent, '更新值');
    assert.equal(modal.querySelector('tbody strong')?.textContent, 'a | b');
    assert.equal(modal.querySelector('.table-toolbar'), null);
    await dom.run(() =>
      dom.window.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' })),
    );
    assert.equal(dom.document.querySelector('[data-modal="wide-table"]'), null);
    assert.equal(dom.document.activeElement, buttons[2]);
    assert.ok(wrapper.isConnected);
  } finally {
    await dom.close();
  }
});
