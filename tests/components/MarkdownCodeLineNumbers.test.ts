import assert from 'node:assert/strict';
import test, { before } from 'node:test';
import { createElement } from 'react';
import { MarkdownViewer } from '@/components/MarkdownViewer';
import { ProgressSetContext } from '@/contexts/ProgressContext';
import { ReaderContext, type ReaderContextType } from '@/contexts/ReaderContext';
import { parseMarkdown } from '@/services/markdownParser';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { buildTextNodeIndex } from '@/utils/documentStream';
import { createTextDecorationLayer } from '@/utils/domHighlights';
import { createPurifier } from '@/utils/sanitizeFactory';
import { createDomHarness } from '../helpers/jsdomHarness';

before(() => {
  createPurifier();
});

test('Markdown 代码行号保持代码原文、复制和划词 Highlight 偏移', async () => {
  const source = 'const first = 1;\n\n\tconst second = "<&";';
  const { html } = await parseMarkdown(`前文\n\n~~~js\n${source}\n~~~\n\n选中这段正文`);
  const next = await parseMarkdown('~~~\n另一段代码\n~~~');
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
    currentBook: { id: 'code-lines', format: 'markdown' },
    pendingAnchor: null,
    setPendingAnchor() {},
    setActiveTocId() {},
    persistProgress() {},
  } as unknown as ReaderContextType;
  const render = (showCodeLineNumbers: boolean, htmlContent = html) =>
    dom.render(
      createElement(
        ReaderContext.Provider,
        { value: reader },
        createElement(
          ProgressSetContext.Provider,
          { value: () => {} },
          createElement(MarkdownViewer, {
            htmlContent,
            settings: { ...DEFAULT_SETTINGS, showCodeLineNumbers },
          }),
        ),
      ),
    );

  try {
    await render(false);
    const article = dom.container.querySelector('article');
    const body = article?.querySelector('.code-body');
    const pre = body?.querySelector('pre');
    const code = pre?.querySelector('code');
    const copy = article?.querySelector<HTMLButtonElement>('.copy-code-btn');
    const paragraph = article?.querySelector('p:last-of-type');
    assert.ok(article && body && pre && code && copy && paragraph);
    assert.equal(body.querySelector('.code-gutter'), null);
    const originalMarkup = code.innerHTML;
    const bodyText = body.textContent;
    const initialIndex = buildTextNodeIndex(article);
    const layer = createTextDecorationLayer(article);
    const range = dom.document.createRange();
    range.setStart(paragraph.firstChild!, 1);
    range.setEnd(paragraph.firstChild!, 3);
    const offsets = layer.resolveDomRange(range);
    assert.ok(offsets);

    await dom.run(() => copy.click());
    await render(true);
    const gutter = body.querySelector('.code-gutter');
    assert.ok(gutter);
    assert.equal(gutter.nextElementSibling, pre);
    assert.equal(gutter.getAttribute('aria-hidden'), 'true');
    assert.equal(gutter.getAttribute('data-line-numbers'), '1\n2\n3');
    assert.equal(body.textContent, bodyText);
    assert.equal(body.getAttribute('data-code-gutter'), 'true');
    assert.equal(code.innerHTML, originalMarkup);
    assert.equal(code.textContent, source);
    assert.deepEqual(buildTextNodeIndex(article), initialIndex);
    assert.deepEqual(layer.resolveDomRange(range), offsets);
    await dom.run(() => {
      pre.scrollTop = 40;
      pre.dispatchEvent(new dom.window.Event('scroll'));
    });
    assert.equal(gutter.scrollTop, 40);
    await dom.run(() => copy.click());

    await render(false);
    assert.equal(body.querySelector('.code-gutter'), null);
    assert.equal(body.hasAttribute('data-code-gutter'), false);
    assert.deepEqual(layer.resolveDomRange(range), offsets);
    await dom.run(() => copy.click());
    assert.deepEqual(written, [source, source, source]);

    await render(true);
    await render(true, next.html);
    assert.equal(body.isConnected, false);
    assert.equal(
      dom.container.querySelector('.code-gutter')?.getAttribute('data-line-numbers'),
      '1',
    );
    assert.equal(dom.container.querySelectorAll('.code-gutter').length, 1);
    layer.clear();
  } finally {
    await dom.close();
  }
});
