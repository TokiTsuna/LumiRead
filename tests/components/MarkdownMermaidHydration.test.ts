import * as React from 'react';
import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { MarkdownViewer } from '../../src/components/MarkdownViewer';
import { EpubViewer } from '../../src/components/EpubViewer';
import { ReaderContext, type ReaderContextType } from '../../src/contexts/ReaderContext';
import { ProgressSetContext } from '../../src/contexts/ProgressContext';
import { DEFAULT_SETTINGS } from '../../src/services/storage';
import { clearMermaidCache, renderMermaidSvgSafe } from '../../src/services/mermaidService';
import type { EpubChapter, Highlight, ReaderSettings } from '../../src/types/reader';
import { createDomHarness } from '../helpers/jsdomHarness';
import { createPurifier } from '@/utils/sanitizeFactory';
import { selectReaderStyleRules } from '../helpers/readerStyles';

before(() => {
  // The purifier must own a document that outlives individual viewer harnesses.
  createPurifier();
});

test('高亮与搜索叠层继承正文排版且不增加盒模型尺寸', async () => {
  const css = await selectReaderStyleRules(rule =>
    rule.selectors.includes('.reader-content mark.search-highlight'),
  );
  const dom = await createDomHarness();
  try {
    const style = dom.document.createElement('style');
    style.textContent = css;
    dom.document.head.append(style);
    const decorationRule = Array.from(style.sheet?.cssRules ?? []).find(
      rule =>
        rule instanceof dom.window.CSSStyleRule &&
        rule.selectorText.includes('[data-highlight-id]'),
    );
    assert.ok(decorationRule instanceof dom.window.CSSStyleRule);
    assert.equal(decorationRule.style.font, 'inherit');
    assert.equal(decorationRule.style.letterSpacing, 'inherit');
    assert.equal(decorationRule.style.wordSpacing, 'inherit');
    dom.container.innerHTML =
      '<article class="reader-content"><p><mark class="search-highlight">搜索</mark><mark data-highlight-id="one" class="hl-green">高亮</mark></p></article>';
    for (const mark of dom.container.querySelectorAll('mark')) {
      const computed = dom.window.getComputedStyle(mark);
      assert.equal(computed.padding, '0px');
      assert.equal(computed.margin, '0px');
      assert.equal(computed.borderWidth, '0px');
    }
  } finally {
    await dom.close();
  }
});

test('MarkdownViewer 高亮与搜索更新保持 Mermaid SVG、折叠、任务状态及滚动位置，缓存按源码和主题隔离', async () => {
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
          htmlContent: `<h1 id="section" class="reader-heading" data-heading-level="1"><button class="heading-fold-btn" aria-expanded="true">Fold</button>Heading</h1><p>Hello <em>World</em></p><ul><li class="task-list-item"><input type="checkbox" class="task-list-checkbox"><span class="task-content">Task</span></li></ul>${diagram(code)}<img src="https://example.com/tracker" onerror="alert(1)"><script>alert(1)</script>`,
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
      [firstCode, 'paper', 'FIRST_LIGHT'],
      [firstCode, 'dark', 'FIRST_DARK'],
      [secondCode, 'paper', 'SECOND_LIGHT'],
    ]) {
      const result = await renderMermaidSvgSafe(code, theme, {
        renderFn: async () => ({
          svg: `<svg xmlns="http://www.w3.org/2000/svg" height="240"><text>${marker}</text></svg>`,
        }),
      });
      assert.equal(result.success, true);
    }
    await dom.render(React.createElement(Harness, {}));
    const article = dom.container.querySelector('article');
    const svg = article?.querySelector('[data-lumi-diagram] svg');
    const heading = article?.querySelector<HTMLElement>('.reader-heading');
    const paragraph = article?.querySelector('p');
    const checkbox = article?.querySelector<HTMLInputElement>('.task-list-checkbox');
    const viewport = dom.container.querySelector<HTMLElement>('#reader-scroll-container');
    assert.ok(article && svg && heading && paragraph && checkbox && viewport);
    assert.equal(article.querySelector('script'), null);
    assert.equal(article.querySelector('img')?.hasAttribute('src'), false);
    assert.equal(article.querySelector('img')?.hasAttribute('onerror'), false);
    await dom.run(() => {
      checkbox.checked = true;
      checkbox.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      heading.querySelector<HTMLButtonElement>('.heading-fold-btn')!.click();
      viewport.scrollTop = 317;
      viewport.scrollLeft = 81;
    });
    assert.equal(heading.dataset.sectionFolded, 'true');
    assert.equal(paragraph.style.display, 'none');
    Object.defineProperty(article, 'innerHTML', {
      configurable: true,
      get: () => '',
      set: () => {
        assert.fail('高亮和搜索变化不得重设正文 innerHTML');
      },
    });
    const updates: Props[] = [
      { query: 'World' },
      { highlights: [highlight] },
      { highlights: [{ ...highlight, color: 'green' as const }] },
      { query: 'Hello', highlights: [highlight] },
      { query: 'Hel', highlights: [highlight] },
      { query: 'H', highlights: [highlight] },
      { query: '' },
      {},
    ];
    for (const props of updates) {
      await dom.render(React.createElement(Harness, props));
      assert.deepEqual(snapshots.at(-1), {
        state: 'rendered',
        theme: 'paper',
        text: 'FIRST_LIGHT',
      });
      assert.equal(dom.container.querySelector('.lumi-mermaid-loading'), null);
      assert.equal(article.querySelector('[data-lumi-diagram] svg'), svg);
      assert.equal(article.querySelector('.reader-heading'), heading);
      assert.equal(article.querySelector('p'), paragraph);
      assert.equal(article.querySelector('.task-list-checkbox'), checkbox);
      assert.equal(checkbox.checked, true);
      assert.equal(heading.dataset.sectionFolded, 'true');
      assert.equal(paragraph.style.display, 'none');
      assert.equal(viewport.scrollTop, 317);
      assert.equal(viewport.scrollLeft, 81);
      assert.equal(article.querySelector('.search-highlight') !== null, !!props.query);
      if (!props.query) {
        const mark: Element | null = article.querySelector('[data-highlight-id]');
        assert.equal(mark?.textContent ?? '', props.highlights?.length ? 'Hello' : '');
        if (props.highlights?.length)
          assert.ok(mark?.classList.contains(`hl-${props.highlights[0].color}`));
      }
    }
    Reflect.deleteProperty(article, 'innerHTML');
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

for (const readingMode of ['scroll', 'paginated'] as const) {
  test(`EpubViewer ${readingMode} 高亮与搜索变化只更新叠层，章节基础 DOM 保持同一实例`, async () => {
    const dom = await createDomHarness();
    const reader = {
      currentBook: null,
      currentChapterIndex: 0,
      pendingAnchor: null,
      setPendingAnchor: () => {},
      setActiveTocId: () => {},
      persistProgress: () => {},
    } as unknown as ReaderContextType;
    const chapters: EpubChapter[] = [
      {
        id: 'first',
        href: 'first.xhtml',
        title: 'First',
        order: 0,
        htmlContent:
          '<p id="body">Hello <em>World</em></p><svg><text>Protected</text></svg><img src="https://example.com/tracker" onerror="alert(1)"><script>alert(1)</script>',
      },
      {
        id: 'next',
        href: 'next.xhtml',
        title: 'Next',
        order: 1,
        htmlContent: '<p>Next chapter</p>',
      },
    ];
    const highlight: Highlight = {
      id: 'epub-highlight',
      bookId: 'epub-stable',
      text: 'Hello World',
      color: 'pink',
      chapterHref: chapters[0].href,
      createdAt: 1,
    };
    function Harness({
      query,
      highlights,
      chapter = 0,
    }: {
      query?: string;
      highlights?: Highlight[];
      chapter?: number;
    }) {
      return React.createElement(
        ReaderContext.Provider,
        { value: reader },
        React.createElement(
          ProgressSetContext.Provider,
          { value: () => {} },
          React.createElement(EpubViewer, {
            bookId: highlight.bookId,
            chapters,
            currentChapterIndex: chapter,
            activeSearchQuery: query,
            highlights,
            settings: { ...DEFAULT_SETTINGS, readingMode },
          }),
        ),
      );
    }
    try {
      await dom.render(React.createElement(Harness, {}));
      const article = dom.container.querySelector('article');
      const paragraph = article?.querySelector('p');
      const emphasis = article?.querySelector('em');
      const svg = article?.querySelector('svg');
      const viewport = dom.container.querySelector<HTMLElement>('#reader-scroll-container');
      assert.ok(article, '章节正文已挂载');
      assert.ok(paragraph, '章节段落已挂载');
      assert.ok(emphasis, '章节行内格式已挂载');
      assert.ok(svg, '受保护 SVG 已挂载');
      assert.ok(viewport, '阅读视口已挂载');
      assert.equal(article.querySelector('script'), null);
      assert.equal(article.querySelector('img')?.hasAttribute('src'), false);
      assert.equal(article.querySelector('img')?.hasAttribute('onerror'), false);
      viewport.scrollTop = 290;
      viewport.scrollLeft = 800;
      Object.defineProperty(article, 'innerHTML', {
        configurable: true,
        set: () => assert.fail('高亮和搜索变化不得重设章节 innerHTML'),
      });
      const updates: { query?: string; highlights?: Highlight[] }[] = [
        { highlights: [highlight] },
        { query: 'World', highlights: [highlight] },
        { query: 'Wor' },
        { query: 'Hello', highlights: [{ ...highlight, color: 'blue' as const }] },
        {},
      ];
      for (const props of updates) {
        await dom.render(React.createElement(Harness, props));
        assert.equal(article.querySelector('p'), paragraph);
        assert.equal(article.querySelector('em'), emphasis);
        assert.equal(article.querySelector('svg'), svg);
        assert.equal(viewport.scrollTop, 290);
        assert.equal(viewport.scrollLeft, 800);
        assert.equal(article.querySelector('.search-highlight') !== null, !!props.query);
        if (!props.query) {
          const text = Array.from(article.querySelectorAll('[data-highlight-id]'))
            .map(mark => mark.textContent)
            .join('');
          assert.equal(text, props.highlights?.length ? 'Hello World' : '');
        }
      }
      Reflect.deleteProperty(article, 'innerHTML');
      await dom.render(
        React.createElement(Harness, { chapter: 1, highlights: [highlight], query: 'Next' }),
      );
      assert.equal(article.querySelector('#body'), null);
      assert.equal(article.querySelector('[data-highlight-id]'), null);
      assert.equal(article.querySelector('[data-search-index="0"]')?.textContent, 'Next');
    } finally {
      await dom.close();
    }
  });
}
