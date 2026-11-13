import * as React from 'react';
import test from 'node:test';
import assert from 'node:assert/strict';
import { MarkdownViewer } from '../../src/components/MarkdownViewer';
import { ReaderContext, type ReaderContextType } from '../../src/contexts/ReaderContext';
import { ProgressSetContext } from '../../src/contexts/ProgressContext';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import { clearMermaidCache, renderMermaidSvgSafe } from '../../src/services/mermaidService';
import type { Highlight, ReaderSettings } from '../../src/types/reader';
import { createDomHarness } from '../helpers/jsdomHarness';

test('MarkdownViewer 搜索和 Highlight 更新在绘制前同步恢复 Mermaid SVG，缓存按源码和主题隔离', async () => {
  const dom = await createDomHarness();
  clearMermaidCache();
  const firstCode = 'graph TD; A-->B';
  const secondCode = 'graph TD; C-->D';
  const diagram = (code: string) =>
    `<div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(code)}" data-mermaid-rendered="false"><div class="lumi-mermaid-body"></div></div>`;
  const reader = {
    books: [],
    currentBook: { id: 'mermaid-book', format: 'markdown' },
    pendingAnchor: null,
    setPendingAnchor: () => {},
    setActiveTocId: () => {},
    persistProgress: () => {},
  } as unknown as ReaderContextType;
  const snapshots: { state: string | null; theme: string | null; text: string | null }[] = [];
  interface Props {
    query?: string;
    highlights?: Highlight[];
    theme?: ReaderSettings['theme'];
    code?: string;
    enableMermaid?: boolean;
  }
  function Harness({
    query,
    highlights,
    theme = 'paper',
    code = firstCode,
    enableMermaid = true,
  }: Props) {
    React.useLayoutEffect(() => {
      const container = dom.container.querySelector('.lumi-mermaid-container');
      snapshots.push({
        state: container?.getAttribute('data-mermaid-rendered') ?? null,
        theme: container?.getAttribute('data-mermaid-theme') ?? null,
        text: container?.querySelector('[data-lumi-diagram] svg')?.textContent ?? null,
      });
    }, [query, highlights, theme, code, enableMermaid]);
    return React.createElement(
      ReaderContext.Provider,
      { value: reader },
      React.createElement(
        ProgressSetContext.Provider,
        { value: () => {} },
        React.createElement(MarkdownViewer, {
          htmlContent: `<p>Hello World</p>${diagram(code)}`,
          activeSearchQuery: query,
          highlights,
          settings: { ...DEFAULT_SETTINGS, theme, enableMermaid },
        }),
      ),
    );
  }
  const highlight: Highlight = {
    id: 'hl-mermaid',
    bookId: 'mermaid-book',
    text: 'Hello',
    color: 'yellow',
    createdAt: 1,
  };
  try {
    for (const [code, theme, marker] of [
      [firstCode, 'light', 'FIRST_LIGHT'],
      [firstCode, 'dark', 'FIRST_DARK'],
      [secondCode, 'light', 'SECOND_LIGHT'],
    ]) {
      const result = await renderMermaidSvgSafe(code, theme, {
        renderFn: async () => ({
          svg: `<svg xmlns="http://www.w3.org/2000/svg" height="240"><text>${marker}</text></svg>`,
        }),
      });
      assert.equal(result.success, true);
    }
    for (const props of [
      {},
      { query: 'World' },
      { highlights: [highlight] },
      { query: 'Hello', highlights: [highlight] },
    ]) {
      await dom.render(React.createElement(Harness, props));
      assert.deepEqual(snapshots.at(-1), {
        state: 'rendered',
        theme: 'paper',
        text: 'FIRST_LIGHT',
      });
      assert.equal(dom.container.querySelector('.lumi-mermaid-loading'), null);
    }
    await dom.render(React.createElement(Harness, { theme: 'dark' }));
    assert.deepEqual(snapshots.at(-1), { state: 'rendered', theme: 'dark', text: 'FIRST_DARK' });
    await dom.render(React.createElement(Harness, { code: secondCode }));
    assert.deepEqual(snapshots.at(-1), { state: 'rendered', theme: 'paper', text: 'SECOND_LIGHT' });
    await dom.render(React.createElement(Harness, { enableMermaid: false }));
    assert.equal(snapshots.at(-1)?.state, 'disabled');
    assert.equal(snapshots.at(-1)?.text, null);
    await dom.render(React.createElement(Harness, {}));
    assert.deepEqual(snapshots.at(-1), { state: 'rendered', theme: 'paper', text: 'FIRST_LIGHT' });
  } finally {
    clearMermaidCache();
    await dom.close();
  }
});
