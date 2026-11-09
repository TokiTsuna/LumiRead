import test from 'node:test';
import assert from 'node:assert/strict';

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

interface FoldingApi {
  applyFoldToHeading(headingEl: HTMLElement, isFolded: boolean): void;
  restoreFoldAndTaskState(): void;
  toggleFold(headingEl: HTMLElement): void;
}

async function renderFoldingHarness(): Promise<{
  dom: import('jsdom').JSDOM;
  container: HTMLElement;
  api: FoldingApi;
  reRenderContent: () => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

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
  const Harness = () => {
    const contentRef = React.useRef<HTMLElement | null>(null);
    const [renderKey, setRenderKey] = React.useState(0);
    bumpRenderKey = setRenderKey;
    api = useMarkdownFolding({ contentRef, resetKey: 'book-1' });
    return React.createElement('div', {
      key: renderKey,
      ref: contentRef,
      dangerouslySetInnerHTML: { __html: HEADING_HTML },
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
    api: api as unknown as FoldingApi,
    reRenderContent: async () => {
      await act(async () => {
        bumpRenderKey!(k => k + 1);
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
    assert.equal(heading.querySelector('.heading-fold-btn')!.getAttribute('aria-expanded'), 'false');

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
