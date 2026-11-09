import test from 'node:test';
import assert from 'node:assert/strict';

interface JsdomEnv {
  dom: InstanceType<(typeof import('jsdom'))['JSDOM']>;
  restore(): void;
}

/** 安装 jsdom + React act 所需全局，返回恢复句柄（模式对齐 tests/components/*）。 */
async function setupJsdomEnv(): Promise<JsdomEnv> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);
  const keys = [
    'window',
    'document',
    'HTMLElement',
    'HTMLDivElement',
    'Node',
    'Element',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'ResizeObserver',
  ];
  const previous: Record<string, unknown> = {};
  for (const key of keys) previous[key] = (globalThis as Record<string, unknown>)[key];

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).HTMLDivElement = dom.window.HTMLDivElement;
  (globalThis as Record<string, unknown>).Node = dom.window.Node;
  (globalThis as Record<string, unknown>).Element = dom.window.Element;
  (globalThis as Record<string, unknown>).MutationObserver = dom.window.MutationObserver;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  // node 环境没有 rAF：保留 undefined，让 useEpubPageNavigation 走同步测量分支。

  return {
    dom,
    restore: () => {
      for (const key of keys) {
        if (previous[key] === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          (globalThis as Record<string, unknown>)[key] = previous[key];
        }
      }
    },
  };
}

const chapters = [
  {
    id: 'ch-1',
    title: '第一章 始计',
    href: 'ch1.xhtml',
    htmlContent: '<p>第一章正文</p>',
    order: 0,
  },
  {
    id: 'ch-2',
    title: '第二章 作战',
    href: 'ch2.xhtml',
    htmlContent: '<p>第二章正文</p>',
    order: 1,
  },
];

test('[B-14] 分页控件只在传入 pageNavigation 时渲染，章节翻页行为保持不变', async () => {
  const env = await setupJsdomEnv();
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { EpubChapterPagination } =
      await import('../../src/components/epub/EpubChapterPagination.tsx');

    const container = env.dom.window.document.createElement('div');
    env.dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    const chapterChanges: number[] = [];
    const pageCalls: string[] = [];

    const renderWith = (props: Record<string, unknown>) =>
      root.render(
        React.createElement(EpubChapterPagination, {
          chapters,
          currentChapterIndex: 1,
          onChapterChange: (index: number) => chapterChanges.push(index),
          maxWidth: 820,
          ...props,
        }),
      );

    // 连续滚动模式：不传 pageNavigation，历史 DOM（只有章节按钮）保持不变。
    await act(async () => {
      await renderWith({});
    });
    assert.equal(
      env.dom.window.document.querySelector('[data-testid="epub-page-controls"]'),
      null,
      '连续滚动模式不得出现页面级翻页控件',
    );

    // 分页模式：页数、当前页与按钮回调。
    await act(async () => {
      await renderWith({
        pageNavigation: {
          currentPage: 0,
          pageCount: 3,
          onPrevPage: () => pageCalls.push('prev'),
          onNextPage: () => pageCalls.push('next'),
        },
      });
    });

    const controls = container.querySelector('[data-testid="epub-page-controls"]');
    assert.ok(controls, '分页模式必须渲染页面级翻页控件');
    const indicator = container.querySelector('[data-testid="epub-page-indicator"]');
    assert.equal(indicator?.textContent?.replace(/\s+/g, ' ').trim(), '第 1 / 3 页');
    const prev = container.querySelector<HTMLButtonElement>('[data-testid="epub-page-prev"]');
    const next = container.querySelector<HTMLButtonElement>('[data-testid="epub-page-next"]');
    assert.ok(prev && next);
    assert.equal(prev.disabled, true, '第一页时「上一页」必须禁用');
    assert.equal(next.disabled, false);

    await act(async () => {
      next.click();
    });
    assert.deepEqual(pageCalls, ['next'], '点击「下一页」必须触发翻页回调');

    // 最后一页时「下一页」禁用，章节按钮回调仍然有效。
    await act(async () => {
      await renderWith({
        pageNavigation: {
          currentPage: 2,
          pageCount: 3,
          onPrevPage: () => pageCalls.push('prev'),
          onNextPage: () => pageCalls.push('next'),
        },
      });
    });
    const nextAtEnd = container.querySelector<HTMLButtonElement>('[data-testid="epub-page-next"]');
    assert.equal(nextAtEnd?.disabled, true, '最后一页时「下一页」必须禁用');

    const prevChapter = Array.from(container.querySelectorAll('button')).find(button =>
      (button.textContent ?? '').includes('上一节'),
    );
    assert.ok(prevChapter, '章节上一节按钮必须保留');
    await act(async () => {
      prevChapter!.click();
    });
    assert.deepEqual(chapterChanges, [0], '分页模式下章节切换行为保持不变');

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});

test('[B-14] 分页模式下点击翻页按钮改变横向 scrollLeft 且页数按 clientWidth 计算', async () => {
  const env = await setupJsdomEnv();
  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { EpubViewer } = await import('../../src/components/EpubViewer.tsx');
    const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');
    const { ProgressSetContext } = await import('../../src/contexts/ProgressContext.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');

    type ReaderContextValue = import('../../src/contexts/ReaderContext.tsx').ReaderContextType;
    const readerValue = {
      epubParseResult: { chapters },
      currentChapterIndex: 0,
      setCurrentChapterIndex: () => {},
      setActiveTocId: () => {},
      persistProgress: () => {},
      pendingAnchor: null,
      setPendingAnchor: () => {},
    } as unknown as ReaderContextValue;

    const container = env.dom.window.document.createElement('div');
    env.dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          ReaderContext.Provider,
          { value: readerValue },
          React.createElement(
            ProgressSetContext.Provider,
            { value: () => {} },
            React.createElement(EpubViewer, {
              chapters,
              currentChapterIndex: 0,
              settings: { ...DEFAULT_SETTINGS, readingMode: 'paginated' },
              initialLocation: undefined,
              pendingAnchor: null,
            }),
          ),
        ),
      );
    });

    const viewport = container.querySelector<HTMLElement>('#reader-scroll-container');
    assert.ok(viewport, '分页模式必须渲染分页滚动视口');
    assert.ok(
      viewport!.classList.contains('epub-page-viewport'),
      '分页模式滚动容器必须带 .epub-page-viewport（overflow-x:auto / overflow-y:hidden）',
    );
    const article = viewport!.querySelector('article');
    assert.ok(article, '分页模式必须渲染正文 article');
    assert.ok(
      article!.classList.contains('epub-content--paginated'),
      '分页正文必须带 .epub-content--paginated（固定列高 + column-fill:auto）',
    );

    // jsdom 无布局：手动注入两页尺寸，并派发 resize 触发重新量页。
    Object.defineProperty(viewport!, 'clientWidth', { value: 800, configurable: true });
    Object.defineProperty(viewport!, 'scrollWidth', { value: 1600, configurable: true });
    await act(async () => {
      env.dom.window.dispatchEvent(new env.dom.window.Event('resize'));
    });

    const indicator = () =>
      container
        .querySelector('[data-testid="epub-page-indicator"]')
        ?.textContent?.replace(/\s+/g, ' ')
        .trim();
    assert.equal(indicator(), '第 1 / 2 页', '页数必须按 scrollWidth / clientWidth 计算');

    const next = container.querySelector<HTMLButtonElement>('[data-testid="epub-page-next"]');
    assert.ok(next, '分页模式必须有「下一页」按钮');
    await act(async () => {
      next!.click();
    });
    assert.equal(viewport!.scrollLeft, 800, '点击下一页必须按容器 clientWidth 翻页');
    assert.equal(indicator(), '第 2 / 2 页');
    assert.equal(next!.disabled, true, '最后一页时下一页必须禁用');

    const prev = container.querySelector<HTMLButtonElement>('[data-testid="epub-page-prev"]');
    await act(async () => {
      prev!.click();
    });
    assert.equal(viewport!.scrollLeft, 0, '点击上一页必须回到上一列页');
    assert.equal(indicator(), '第 1 / 2 页');

    await act(async () => {
      root.unmount();
    });
  } finally {
    env.restore();
  }
});
