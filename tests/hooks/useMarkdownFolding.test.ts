import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import type { UseMarkdownFoldingResult } from '../../src/hooks/useMarkdownFolding';

/** Heading DOM exactly as emitted by the markdownParser heading renderer. */
const HEADING_HTML = `
  <h2 id="heading-0" class="reader-heading scroll-mt-20 group relative flex items-center gap-2" data-heading-level="2" data-heading-id="heading-0">
    <button type="button" class="heading-fold-btn -ml-6 w-5 h-5 flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity text-current/40 hover:text-current hover:bg-current/10 rounded cursor-pointer select-none" aria-expanded="true" data-heading-id="heading-0" data-heading-level="2" title="折叠/展开当前章节 (Fold/Unfold Section)">
      <svg class="w-3.5 h-3.5 fold-icon transform transition-transform duration-200" fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M19 9l-7 7-7-7"></path>
      </svg>
    </button>
    <span class="heading-anchor text-swiss-red/40 group-hover:text-swiss-red select-none text-[0.8em] font-mono">#</span>
    <span class="heading-text flex-1">第一章 标题</span>
  </h2>
  <p class="chapter-body">第一章的正文内容。</p>
  <h2 id="heading-1" class="reader-heading" data-heading-level="2" data-heading-id="heading-1">
    <button type="button" class="heading-fold-btn" aria-expanded="true"><svg class="w-3.5 h-3.5 fold-icon transform transition-transform duration-200"></svg></button>
    <span class="heading-text flex-1">第二章 标题</span>
  </h2>
  <p class="chapter-body">第二章的正文内容。</p>
`;

type FoldingApi = UseMarkdownFoldingResult;

test('revealFoldScope 一次展开十二层折叠与 details，重渲染及重新打开 BookId 后不再隐藏', async () => {
  const { revealFoldScope } = await import('../../src/utils/readerNavigation.ts');
  const html = Array.from({ length: 12 }, (_, index) => index).reduceRight(
    (body, index) =>
      `<h2 class="reader-heading" id="heading-${index}"><button class="heading-fold-btn" aria-expanded="true"></button>节</h2><details><summary>提示</summary>${body}</details>`,
    '<p id="target">目标段落</p>',
  );
  const first = await renderFoldingHarness({ bookId: 'deep-unfold', html });
  const storage = first.dom.window.localStorage;
  try {
    Object.defineProperty(first.dom.window.Element.prototype, 'getClientRects', {
      configurable: true,
      value: function (this: HTMLElement): DOMRect[] {
        if (this.style.display === 'none' || this.closest('details:not([open])')) return [];
        let current = this.parentElement;
        while (current) {
          if (current.style.display === 'none' || current.matches('details:not([open])')) return [];
          current = current.parentElement;
        }
        return [new first.dom.window.DOMRect(0, 0, 10, 10)];
      },
    });
    const headings = Array.from(first.container.querySelectorAll<HTMLElement>('.reader-heading'));
    headings.forEach(heading => first.api.toggleFold(heading));
    const target = first.container.querySelector<HTMLElement>('#target')!;
    assert.equal(target.getClientRects().length, 0);
    let clicks = 0;
    first.container.addEventListener('click', () => clicks++);
    assert.equal(revealFoldScope(target), true);
    assert.equal(clicks, 0, '批量展开不得模拟折叠按钮点击');
    assert.ok(headings.every(heading => heading.dataset.sectionFolded === 'false'));
    assert.ok(
      Array.from(first.container.querySelectorAll('details')).every(details => details.open),
    );
    const stored: unknown = JSON.parse(storage.getItem('lumiread:folds:deep-unfold')!);
    assert.deepEqual(
      stored,
      headings.map(heading => [heading.id, false]),
    );
    await first.reRenderContent();
    first.api.restoreFoldAndTaskState();
    target.style.display = 'none';
    headings[headings.length - 1].dataset.sectionFolded = 'true';
    assert.equal(revealFoldScope(target), false, '旧根节点的协调器必须随重渲染注销');
    assert.ok(
      Array.from(first.container.querySelectorAll<HTMLElement>('details')).every(
        details => details.style.display === '',
      ),
    );
    const freshTarget = first.container.querySelector<HTMLElement>('#target')!;
    assert.equal(revealFoldScope(freshTarget), true, '新根节点上仍能展开 details');
    const freshHeading = first.container.querySelector<HTMLElement>('.reader-heading')!;
    first.api.toggleFold(freshHeading);
    assert.equal(revealFoldScope(freshTarget), true, '协调器跟随新根节点继续批量展开');
    await first.switchBook('another-book');
    first.api.toggleFold(first.container.querySelector<HTMLElement>('.reader-heading')!);
    assert.equal(
      revealFoldScope(first.container.querySelector<HTMLElement>('#target')!),
      true,
      '切书后协调器必须使用当前 BookId 的状态',
    );
    assert.deepEqual(JSON.parse(storage.getItem('lumiread:folds:another-book')!), [
      ['heading-0', false],
    ]);
  } finally {
    await first.cleanup();
  }
  const reopened = await renderFoldingHarness({
    bookId: 'deep-unfold',
    html,
    storage,
    restoreInLayout: true,
  });
  try {
    assert.ok(
      Array.from(reopened.container.querySelectorAll<HTMLElement>('details')).every(
        details => details.style.display === '',
      ),
    );
    assert.equal(reopened.container.querySelector<HTMLElement>('#target')!.style.display, '');
  } finally {
    await reopened.cleanup();
  }
});

test('unfoldHeadings 一次展开 H1 到 H4 并持久化，重建内容仍可见且保留其他小节折叠', async () => {
  const html = `<h1 class="reader-heading" id="parent">章</h1>
    <h2 class="reader-heading" id="section">节</h2>
    <h3 class="reader-heading" id="old-child">旧小节</h3><p id="old-body">旧正文</p>
    <h3 class="reader-heading" id="child">当前小节</h3>
    <h4 class="reader-heading" id="leaf"><button class="heading-fold-btn" aria-expanded="true">
      <svg class="fold-icon"></svg></button>段</h4><p id="target">目标段落</p>
    <h4 class="reader-heading" id="other-leaf">其他段</h4><p id="other-body">其他正文</p>`;
  const harness = await renderFoldingHarness({ bookId: 'batch-unfold', html });
  try {
    const headingIds = ['parent', 'section', 'old-child', 'child', 'leaf', 'other-leaf'];
    for (const id of headingIds) {
      harness.api.toggleFold(harness.container.querySelector<HTMLElement>(`#${id}`)!);
    }
    const target = () => harness.container.querySelector<HTMLElement>('#target')!;
    assert.equal(target().style.display, 'none');
    const storage = harness.dom.window.localStorage;
    const writes = mock.method(harness.dom.window.Storage.prototype, 'setItem');
    try {
      harness.api.unfoldHeadings(['leaf', 'child', 'section', 'parent', 'leaf', 'missing']);
      assert.equal(writes.mock.callCount(), 1, '一次批量展开只持久化一次');
    } finally {
      writes.mock.restore();
    }
    assert.deepEqual(JSON.parse(storage.getItem('lumiread:folds:batch-unfold')!), [
      ['parent', false],
      ['section', false],
      ['old-child', true],
      ['child', false],
      ['leaf', false],
      ['other-leaf', true],
    ]);
    assert.equal(target().style.display, '');
    assert.equal(
      harness.container.querySelector('#leaf .heading-fold-btn')?.getAttribute('aria-expanded'),
      'true',
    );
    assert.equal(
      harness.container.querySelector('#leaf .fold-icon')?.classList.contains('-rotate-90'),
      false,
    );

    await harness.reRenderContent();
    harness.api.restoreFoldAndTaskState();
    assert.equal(target().style.display, '', 'restore 不能将已展开的目标折回隐藏');
    assert.equal(harness.container.querySelector<HTMLElement>('#old-body')!.style.display, 'none');
    assert.equal(
      harness.container.querySelector<HTMLElement>('#other-body')!.style.display,
      'none',
    );
  } finally {
    await harness.cleanup();
  }
});

test('useMarkdownFolding 按 BookId 恢复布局中的折叠状态，同样的 Markdown DOM 也不串书', async () => {
  const harness = await renderFoldingHarness({ bookId: 'fold-a', restoreInLayout: true });
  try {
    const heading = () => harness.container.querySelector<HTMLElement>('#heading-0')!;
    const body = () => harness.container.querySelector<HTMLElement>('.chapter-body')!;
    harness.api.toggleFold(heading());
    assert.equal(body().style.display, 'none');

    await harness.switchBook('fold-b');
    assert.equal(body().style.display, '', '新书不能继承旧书在 DOM 上的隐藏状态');
    assert.equal(
      heading().querySelector('.heading-fold-btn')?.getAttribute('aria-expanded'),
      'true',
    );
    await harness.switchBook('fold-a');
    assert.equal(body().style.display, 'none', '切回原书恢复折叠');
    assert.equal(
      heading().querySelector('.heading-fold-btn')?.getAttribute('aria-expanded'),
      'false',
    );

    harness.api.toggleFold(heading());
    await harness.switchBook('fold-b');
    await harness.switchBook('fold-a');
    assert.equal(body().style.display, '', '主动展开也必须持久保留');
  } finally {
    await harness.cleanup();
  }
});

test('useMarkdownFolding 重新打开 BookId 恢复嵌套折叠，展开父标题仍保留子标题折叠', async () => {
  const html = `<h2 class="reader-heading" id="parent" data-heading-level="2">
      <button class="heading-fold-btn" aria-expanded="true"></button>父标题</h2>
    <p id="parent-body">父章节正文</p>
    <h3 class="reader-heading" id="child" data-heading-level="3">
      <button class="heading-fold-btn" aria-expanded="true"></button>子标题</h3>
    <p id="child-body">子章节正文</p>
    <h2 class="reader-heading" id="next" data-heading-level="2">下一章</h2>`;
  const first = await renderFoldingHarness({ bookId: 'fold-reopen', html });
  const storage = first.dom.window.localStorage;
  try {
    first.api.toggleFold(first.container.querySelector<HTMLElement>('#child')!);
    first.api.toggleFold(first.container.querySelector<HTMLElement>('#parent')!);
    assert.notEqual(storage.getItem('lumiread:folds:fold-reopen'), null);
  } finally {
    await first.cleanup();
  }

  const reopened = await renderFoldingHarness({
    bookId: 'fold-reopen',
    storage,
    html,
    restoreInLayout: true,
  });
  try {
    const parent = reopened.container.querySelector<HTMLElement>('#parent')!;
    const child = reopened.container.querySelector<HTMLElement>('#child')!;
    const childBody = reopened.container.querySelector<HTMLElement>('#child-body')!;
    assert.equal(parent.dataset.sectionFolded, 'true');
    assert.equal(child.style.display, 'none');
    assert.equal(child.dataset.sectionFolded, 'true');
    reopened.api.toggleFold(parent);
    assert.equal(child.style.display, '');
    assert.equal(childBody.style.display, 'none', '展开父章节仍保留独立的子章节折叠');
    assert.equal(child.querySelector('.heading-fold-btn')?.getAttribute('aria-expanded'), 'false');
  } finally {
    await reopened.cleanup();
  }
});

async function renderFoldingHarness(
  options: {
    bookId?: string;
    storage?: Storage;
    restoreInLayout?: boolean;
    html?: string;
  } = {},
): Promise<{
  dom: import('jsdom').JSDOM;
  container: HTMLElement;
  api: FoldingApi;
  reRenderContent: () => Promise<void>;
  switchBook: (bookId: string) => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`, {
    url: 'https://lumiread.test',
  });
  if (options.storage)
    Object.defineProperty(dom.window, 'localStorage', { value: options.storage });

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
    requestAnimationFrame: (globalThis as any).requestAnimationFrame,
    cancelAnimationFrame: (globalThis as any).cancelAnimationFrame,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as any).requestAnimationFrame = () => 1;
  (globalThis as any).cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useMarkdownFolding } = await import('../../src/hooks/useMarkdownFolding.ts');

  let api: FoldingApi | null = null;
  let bumpRenderKey: ((updater: (k: number) => number) => void) | null = null;
  let setBookId: ((bookId: string) => void) | null = null;
  const Harness = () => {
    const contentRef = React.useRef<HTMLElement | null>(null);
    const [renderKey, setRenderKey] = React.useState(0);
    bumpRenderKey = setRenderKey;
    const [bookId, updateBookId] = React.useState(options.bookId ?? 'book-1');
    setBookId = updateBookId;
    api = useMarkdownFolding({ contentRef, resetKey: bookId });
    const { restoreFoldAndTaskState } = api;
    React.useLayoutEffect(() => {
      if (options.restoreInLayout) restoreFoldAndTaskState();
    }, [restoreFoldAndTaskState]);
    return React.createElement('div', {
      key: renderKey,
      className: 'reader-content',
      ref: contentRef,
      dangerouslySetInnerHTML: { __html: options.html ?? HEADING_HTML },
    });
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness));
  });

  return {
    dom,
    container,
    get api() {
      return api!;
    },
    reRenderContent: async () => {
      await act(async () => {
        bumpRenderKey!(k => k + 1);
      });
    },
    switchBook: async bookId => {
      await act(async () => {
        setBookId!(bookId);
      });
    },
    cleanup: async () => {
      await act(async () => {
        root.unmount();
      });
      for (const [key, value] of Object.entries(previousGlobals)) {
        if (value === undefined) {
          delete (globalThis as any)[key];
        } else {
          (globalThis as any)[key] = value;
        }
      }
      dom.window.close();
    },
  };
}

test('99. [M7] 折叠时折叠图标旋转与标题高亮反馈作用于真实 .fold-icon 元素', async () => {
  const harness = await renderFoldingHarness();
  try {
    const heading = harness.container.querySelector<HTMLElement>('h2#heading-0')!;
    const bodyParagraph = harness.container.querySelector<HTMLElement>('p.chapter-body')!;
    const foldIcon = heading.querySelector<SVGElement>('.fold-icon')!;

    // 折叠前：无视觉反馈 class
    assert.equal(foldIcon.classList.contains('-rotate-90'), false);
    assert.equal(heading.classList.contains('bg-swiss-red/5'), false);

    // 折叠
    harness.api.toggleFold(heading);

    // 兄弟内容隐藏 + 状态标记
    assert.equal(bodyParagraph.style.display, 'none', 'chapter body must be hidden');
    assert.equal(heading.getAttribute('data-section-folded'), 'true');

    // M7 核心：视觉反馈必须作用于 markdownParser 实际生成的 .fold-icon svg
    assert.equal(
      foldIcon.classList.contains('-rotate-90'),
      true,
      'fold icon svg must rotate when section is folded',
    );
    assert.equal(
      foldIcon.classList.contains('text-swiss-red'),
      true,
      'fold icon must be highlighted in red when folded',
    );
    assert.equal(
      heading.classList.contains('bg-swiss-red/5'),
      true,
      'folded heading must carry the highlight background',
    );

    // 展开：反馈清除、内容恢复
    harness.api.toggleFold(heading);
    assert.equal(bodyParagraph.style.display, '', 'chapter body must be restored');
    assert.equal(heading.getAttribute('data-section-folded'), 'false');
    assert.equal(foldIcon.classList.contains('-rotate-90'), false);
    assert.equal(foldIcon.classList.contains('text-swiss-red'), false);
    assert.equal(heading.classList.contains('bg-swiss-red/5'), false);
  } finally {
    await harness.cleanup();
  }
});

test('100. [M7] 内容重渲染后 restoreFoldAndTaskState 恢复折叠与视觉反馈', async () => {
  const harness = await renderFoldingHarness();
  try {
    const heading = harness.container.querySelector<HTMLElement>('h2#heading-0')!;
    harness.api.toggleFold(heading);
    assert.equal(heading.getAttribute('data-section-folded'), 'true');

    // 模拟内容重渲染（React 重建 DOM 子树，fold 状态丢失）
    await harness.reRenderContent();
    const freshHeading = harness.container.querySelector<HTMLElement>('h2#heading-0')!;
    const freshIcon = freshHeading.querySelector<SVGElement>('.fold-icon')!;
    assert.notEqual(freshHeading, heading, 'sanity: fresh DOM node after re-render');
    assert.equal(freshIcon.classList.contains('-rotate-90'), false);

    // restore 恢复折叠状态（含视觉反馈）
    harness.api.restoreFoldAndTaskState();
    assert.equal(freshHeading.getAttribute('data-section-folded'), 'true');
    assert.equal(
      freshIcon.classList.contains('-rotate-90'),
      true,
      'restored fold must re-apply icon rotation feedback',
    );
    const freshBody = harness.container.querySelectorAll<HTMLElement>('p.chapter-body')[0];
    assert.equal(freshBody.style.display, 'none', 'restored fold must re-hide chapter body');
  } finally {
    await harness.cleanup();
  }
});

test('101. [F-D04-N02] toggleFold 同步折叠按钮 aria-expanded（true → false → true）', async () => {
  const harness = await renderFoldingHarness();
  try {
    const heading = harness.container.querySelector<HTMLElement>('h2#heading-0')!;
    const foldButton = heading.querySelector<HTMLButtonElement>('.heading-fold-btn')!;

    // markdownParser 初始按钮 HTML 即为展开态
    assert.equal(
      foldButton.getAttribute('aria-expanded'),
      'true',
      '初始展开态必须暴露 aria-expanded="true"',
    );

    harness.api.toggleFold(heading);
    assert.equal(heading.getAttribute('data-section-folded'), 'true');
    assert.equal(
      foldButton.getAttribute('aria-expanded'),
      'false',
      '折叠后按钮必须报告 aria-expanded="false"（方向不能写反）',
    );

    harness.api.toggleFold(heading);
    assert.equal(heading.getAttribute('data-section-folded'), 'false');
    assert.equal(
      foldButton.getAttribute('aria-expanded'),
      'true',
      '展开后按钮必须恢复 aria-expanded="true"',
    );

    // 只更新该标题自己的按钮，兄弟标题的状态不受影响
    const siblingButton = harness.container.querySelector<HTMLButtonElement>(
      'h2#heading-1 .heading-fold-btn',
    )!;
    assert.equal(siblingButton.getAttribute('aria-expanded'), 'true');
  } finally {
    await harness.cleanup();
  }
});

test('102. [F-D04-N02] 内容重建后 restore 恢复折叠时 aria-expanded 同步为 false', async () => {
  const harness = await renderFoldingHarness();
  try {
    const heading = harness.container.querySelector<HTMLElement>('h2#heading-0')!;
    harness.api.toggleFold(heading);
    assert.equal(
      heading.querySelector('.heading-fold-btn')!.getAttribute('aria-expanded'),
      'false',
    );

    // 模拟内容重渲染：新的 DOM 子树回到 markdownParser 的初始展开态
    await harness.reRenderContent();
    const freshHeading = harness.container.querySelector<HTMLElement>('h2#heading-0')!;
    const freshButton = freshHeading.querySelector<HTMLButtonElement>('.heading-fold-btn')!;
    assert.notEqual(freshHeading, heading, 'sanity: fresh DOM node after re-render');
    assert.equal(freshButton.getAttribute('aria-expanded'), 'true');

    harness.api.restoreFoldAndTaskState();
    assert.equal(freshHeading.getAttribute('data-section-folded'), 'true');
    assert.equal(
      freshButton.getAttribute('aria-expanded'),
      'false',
      'restore 恢复折叠时 aria-expanded 必须同步为 false',
    );
  } finally {
    await harness.cleanup();
  }
});
