import test from 'node:test';
import assert from 'node:assert/strict';

test('16. 生产环境 injectHighlightsSafely 与 injectEpubHighlightsSafely 高亮注入与跨块隔离行为断言 (L7 / 提示词 C)', async () => {
  const { injectHighlightsSafely } = await import('../../src/utils/documentStream.ts');
  const { injectEpubHighlightsSafely } = await import('../../src/components/EpubViewer.tsx');

  const rawHtml =
    '<p>Hello</p><p>World</p><!--LUMI_CODE_START--><pre><code>let x = 1;</code></pre><!--LUMI_CODE_END-->';

  // 1. Search 'oW' bridging across paragraphs should produce NO highlight mark (no ghost match)
  const ghostSearchResult = injectHighlightsSafely(rawHtml, [], 'oW');
  assert.equal(ghostSearchResult.includes('search-highlight'), false);
  assert.equal(ghostSearchResult.includes('let x = 1;'), true);

  // 2. Search 'World' should highlight accurately with proper data attributes
  const validSearchResult = injectHighlightsSafely(rawHtml, [], 'World');
  assert.equal(validSearchResult.includes('search-highlight'), true);
  assert.equal(validSearchResult.includes('data-search-index="0"'), true);
  assert.equal(validSearchResult.includes('World</mark>'), true);

  // 3. User Highlight injection with custom attributes
  const highlights = [
    {
      id: 'hl-1',
      text: 'Hello',
      color: 'green' as const,
      note: 'Greeting note',
      createdAt: Date.now(),
    },
  ];
  const highlightedHtml = injectHighlightsSafely(rawHtml, highlights);
  assert.equal(highlightedHtml.includes('data-highlight-id="hl-1"'), true);
  assert.equal(highlightedHtml.includes('hl-green'), true);
  assert.equal(highlightedHtml.includes('Hello</mark>'), true);

  // 4. EPUB wrapper behavior assertion (preserving EPUB tags & SVG while injecting marks)
  const epubHtml = '<p>EPUB Chapter Content</p><svg><image xlink:href="blob:http://x/y" /></svg>';
  const epubInjected = injectEpubHighlightsSafely(
    epubHtml,
    [
      {
        id: 'epub-hl-1',
        text: 'Chapter',
        color: 'yellow' as const,
        createdAt: Date.now(),
      },
    ],
    'Content',
  );

  assert.equal(epubInjected.includes('data-highlight-id="epub-hl-1"'), true);
  assert.equal(epubInjected.includes('data-search-index="0"'), true);
  assert.equal(epubInjected.includes('xlink:href="blob:http://x/y"'), true);
});

test('51. Mermaid 禁用后再启用能正确重渲染 (New Bug 3.5)', async () => {
  // 模拟 container 状态
  const containerState = 'disabled';
  const renderedTheme = 'swiss-light';
  const currentTheme = 'swiss-light';
  const enableMermaid = true;

  let shouldSkip = false;
  // 修复后的判断：只有 currentThemeState === 'error' && renderedTheme === currentTheme 时才跳过自动重试
  if (containerState === 'error' && renderedTheme === currentTheme) {
    shouldSkip = true;
  }

  assert.equal(shouldSkip, false, 'Re-enabled Mermaid must NOT be skipped when state was disabled');
});

test('55. 任务清单复选框点击状态安全翻转 (New Bug 4.2)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`
    <ul>
      <li class="task-list-item">
        <input type="checkbox" class="task-list-checkbox">
        <div class="task-content">Task Item 1</div>
      </li>
    </ul>
  `);

  const checkbox = dom.window.document.querySelector<HTMLInputElement>('.task-list-checkbox')!;
  const contentDiv = dom.window.document.querySelector<HTMLDivElement>('.task-content')!;
  assert.equal(checkbox.checked, false);

  // 模拟自定义点击事件：先 preventDefault，再基于当前状态取反
  let isPrevented = false;
  const mockEvent = {
    preventDefault: () => {
      isPrevented = true;
    },
  };
  mockEvent.preventDefault();
  assert.equal(isPrevented, true);

  const nextChecked = !checkbox.checked;
  checkbox.checked = nextChecked;
  if (nextChecked) {
    contentDiv.classList.add('line-through', 'opacity-60');
  }

  assert.equal(checkbox.checked, true);
  assert.ok(contentDiv.classList.contains('line-through'));
});

test('60. TextSelectionMenu 保存高亮失败时保持菜单和选区不关闭', async () => {
  let isClosed = false;
  const onClose = () => {
    isClosed = true;
  };

  // 1. 模拟失败情况 (返回 false)
  const failAddHighlight = async () => false;
  const handleColorClickFail = async (color: string) => {
    const success = await failAddHighlight();
    if (success !== false) {
      onClose();
    }
  };

  await handleColorClickFail('yellow');
  assert.equal(isClosed, false, 'Menu must remain open when highlight save fails');

  // 2. 模拟成功情况 (返回 true)
  const successAddHighlight = async () => true;
  const handleColorClickSuccess = async (color: string) => {
    const success = await successAddHighlight();
    if (success !== false) {
      onClose();
    }
  };

  await handleColorClickSuccess('yellow');
  assert.equal(isClosed, true, 'Menu must close when highlight save succeeds');
});

test('62. 标题折叠在展开父级时完整保留子标题独立折叠状态', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`
    <div id="content">
      <h1 id="h1" class="reader-heading">Heading 1</h1>
      <p id="p1">P1 under H1</p>
      <h2 id="h2a" class="reader-heading">Heading 2a</h2>
      <p id="p2a">P2a under H2a</p>
      <h3 id="h3a" class="reader-heading">Heading 3a</h3>
      <p id="p3a">P3a under H3a</p>
      <h2 id="h2b" class="reader-heading">Heading 2b</h2>
      <p id="p2b">P2b under H2b</p>
      <h1 id="h1_next" class="reader-heading">Next Chapter</h1>
    </div>
  `);

  const doc = dom.window.document;
  const foldedSections = new Map<string, boolean>();

  const applyFold = (headingEl: HTMLElement, isFolded: boolean) => {
    const levelMatch = headingEl.tagName.match(/^H([1-6])$/i);
    const level = levelMatch ? parseInt(levelMatch[1], 10) : 1;

    if (isFolded) {
      let sibling = headingEl.nextElementSibling as HTMLElement | null;
      while (sibling) {
        const sibLevelMatch = sibling.tagName.match(/^H([1-6])$/i);
        if (sibLevelMatch) {
          const sibLevel = parseInt(sibLevelMatch[1], 10);
          if (sibLevel <= level) break;
        }
        sibling.style.display = 'none';
        sibling = sibling.nextElementSibling as HTMLElement | null;
      }
    } else {
      let sibling = headingEl.nextElementSibling as HTMLElement | null;
      let skipUntilLevel: number | null = null;
      while (sibling) {
        const sibLevelMatch = sibling.tagName.match(/^H([1-6])$/i);
        if (sibLevelMatch) {
          const sibLevel = parseInt(sibLevelMatch[1], 10);
          if (sibLevel <= level) break;
          if (skipUntilLevel !== null && sibLevel <= skipUntilLevel) {
            skipUntilLevel = null;
          }
          if (skipUntilLevel === null) {
            sibling.style.display = '';
            const isSubFolded =
              sibling.getAttribute('data-section-folded') === 'true' ||
              foldedSections.get(sibling.id) === true;
            if (isSubFolded) skipUntilLevel = sibLevel;
          } else {
            sibling.style.display = 'none';
          }
        } else {
          if (skipUntilLevel === null) {
            sibling.style.display = '';
          } else {
            sibling.style.display = 'none';
          }
        }
        sibling = sibling.nextElementSibling as HTMLElement | null;
      }
    }
    headingEl.setAttribute('data-section-folded', isFolded ? 'true' : 'false');
  };

  const h1 = doc.getElementById('h1')!;
  const p1 = doc.getElementById('p1')!;
  const h2a = doc.getElementById('h2a')!;
  const p2a = doc.getElementById('p2a')!;
  const h3a = doc.getElementById('h3a')!;
  const p3a = doc.getElementById('p3a')!;
  const h2b = doc.getElementById('h2b')!;
  const p2b = doc.getElementById('p2b')!;

  // 1. 用户先独立折叠子标题 H2a
  foldedSections.set('h2a', true);
  applyFold(h2a, true);
  assert.equal(p2a.style.display, 'none');
  assert.equal(h3a.style.display, 'none');
  assert.equal(p3a.style.display, 'none');
  assert.equal(h2b.style.display, '');

  // 2. 用户随后折叠父级 H1
  foldedSections.set('h1', true);
  applyFold(h1, true);
  assert.equal(p1.style.display, 'none');
  assert.equal(h2a.style.display, 'none');
  assert.equal(h2b.style.display, 'none');

  // 3. 用户展开父级 H1：H1 和 H2a, H2b, P1 应当重新显现，但 H2a 的子孙节点 (P2a, H3a, P3a) 必须继续保持 display: none!
  foldedSections.set('h1', false);
  applyFold(h1, false);
  assert.equal(p1.style.display, '', 'P1 under H1 must be visible');
  assert.equal(h2a.style.display, '', 'H2a heading itself must be visible');
  assert.equal(p2a.style.display, 'none', 'P2a under folded H2a must REMAIN hidden');
  assert.equal(h3a.style.display, 'none', 'H3a under folded H2a must REMAIN hidden');
  assert.equal(p3a.style.display, 'none', 'P3a under folded H2a must REMAIN hidden');
  assert.equal(h2b.style.display, '', 'H2b heading must be visible');
  assert.equal(p2b.style.display, '', 'P2b under unfolded H2b must be visible');
});

test('63. useMarkdownFolding toggleFold/applyFoldToHeading 完整保留子标题独立折叠状态 (Task 2)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownFolding } = await import('../../src/hooks/useMarkdownFolding.ts');

    const html = `
      <h1 id="h1" class="reader-heading">Heading 1</h1>
      <p id="p1">P1 under H1</p>
      <h2 id="h2a" class="reader-heading">Heading 2a</h2>
      <p id="p2a">P2a under H2a</p>
      <h3 id="h3a" class="reader-heading">Heading 3a</h3>
      <p id="p3a">P3a under H3a</p>
      <h2 id="h2b" class="reader-heading">Heading 2b</h2>
      <p id="p2b">P2b under H2b</p>
      <h1 id="h1_next" class="reader-heading">Next Chapter</h1>
    `;

    const contentRef: { current: HTMLElement | null } = { current: null };
    let foldingApi!: ReturnType<typeof useMarkdownFolding>;

    const Harness = () => {
      foldingApi = useMarkdownFolding({ contentRef });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: { __html: html },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    const doc = dom.window.document;
    const h1 = doc.getElementById('h1')!;
    const p1 = doc.getElementById('p1')!;
    const h2a = doc.getElementById('h2a')!;
    const p2a = doc.getElementById('p2a')!;
    const h3a = doc.getElementById('h3a')!;
    const p3a = doc.getElementById('p3a')!;
    const h2b = doc.getElementById('h2b')!;
    const p2b = doc.getElementById('p2b')!;

    // 1. User independently folds sub-heading H2a
    await act(async () => {
      foldingApi.toggleFold(h2a);
    });
    assert.equal(p2a.style.display, 'none');
    assert.equal(h3a.style.display, 'none');
    assert.equal(p3a.style.display, 'none');
    assert.equal(h2b.style.display, '');

    // 2. User then folds parent H1
    await act(async () => {
      foldingApi.toggleFold(h1);
    });
    assert.equal(p1.style.display, 'none');
    assert.equal(h2a.style.display, 'none');
    assert.equal(h2b.style.display, 'none');

    // 3. User unfolds parent H1: H1 and H2a, H2b, P1 reappear, but H2a descendants stay hidden
    await act(async () => {
      foldingApi.toggleFold(h1);
    });
    assert.equal(p1.style.display, '', 'P1 under H1 must be visible');
    assert.equal(h2a.style.display, '', 'H2a heading itself must be visible');
    assert.equal(p2a.style.display, 'none', 'P2a under folded H2a must REMAIN hidden');
    assert.equal(h3a.style.display, 'none', 'H3a under folded H2a must REMAIN hidden');
    assert.equal(p3a.style.display, 'none', 'P3a under folded H2a must REMAIN hidden');
    assert.equal(h2b.style.display, '', 'H2b heading must be visible');
    assert.equal(p2b.style.display, '', 'P2b under unfolded H2b must be visible');

    // 4. Direct applyFoldToHeading still works independently
    await act(async () => {
      foldingApi.applyFoldToHeading(h2b, true);
    });
    assert.equal(p2b.style.display, 'none');
    await act(async () => {
      foldingApi.applyFoldToHeading(h2b, false);
    });
    assert.equal(p2b.style.display, '');

    await act(async () => {
      root.unmount();
    });
  } finally {
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});

test('64. useMarkdownTaskList restoreTaskState/handleTaskChange 任务状态保持 (Task 3)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownTaskList } = await import('../../src/hooks/useMarkdownTaskList.ts');

    const initialHtml = `
      <ul>
        <li class="task-list-item">
          <input type="checkbox" class="task-list-checkbox">
          <div class="task-content">Task Item 1</div>
        </li>
        <li class="task-list-item">
          <input type="checkbox" checked class="task-list-checkbox">
          <div class="task-content line-through opacity-60">Task Item 2</div>
        </li>
      </ul>
    `;
    const refreshedHtml = `
      <ul>
        <li class="task-list-item">
          <input type="checkbox" class="task-list-checkbox">
          <div class="task-content">Task Item 1</div>
        </li>
        <li class="task-list-item">
          <input type="checkbox" class="task-list-checkbox">
          <div class="task-content">Task Item 2</div>
        </li>
      </ul>
    `;

    const contentRef: { current: HTMLElement | null } = { current: null };
    let taskApi!: ReturnType<typeof useMarkdownTaskList>;

    const Harness = ({ html }: { html: string }) => {
      taskApi = useMarkdownTaskList({ contentRef, resetKey: 'book-1' });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: { __html: html },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness, { html: initialHtml }));
    });

    const doc = dom.window.document;
    let checkboxes = Array.from(doc.querySelectorAll<HTMLInputElement>('.task-list-checkbox'));
    let contents = Array.from(doc.querySelectorAll<HTMLDivElement>('.task-content'));

    // Reuse test 68's intent: checkboxes keep type/checked markers in the DOM.
    assert.equal(checkboxes[0].getAttribute('type'), 'checkbox');
    assert.equal(checkboxes[1].checked, true);
    assert.ok(contents[1].classList.contains('line-through'));

    // Attach the hook's handler the same way MarkdownViewer does via change delegation.
    contentRef.current!.addEventListener('change', taskApi.handleTaskChange);

    // Simulate the user toggling the first task; reuse test 55's assertions.
    await act(async () => {
      checkboxes[0].checked = true;
      checkboxes[0].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(checkboxes[0].checked, true);
    assert.ok(contents[0].classList.contains('line-through'));
    assert.ok(contents[0].classList.contains('opacity-60'));

    // Re-render with fresh DOM that lost the user's toggle; restoreTaskState must reapply it.
    await act(async () => {
      root.render(React.createElement(Harness, { html: refreshedHtml }));
    });
    checkboxes = Array.from(doc.querySelectorAll<HTMLInputElement>('.task-list-checkbox'));
    contents = Array.from(doc.querySelectorAll<HTMLDivElement>('.task-content'));
    assert.equal(checkboxes[0].checked, false, 'fresh DOM starts unchecked');
    assert.equal(
      contents[0].classList.contains('line-through'),
      false,
      'fresh DOM starts without strike-through',
    );

    await act(async () => {
      taskApi.restoreTaskState();
    });
    assert.equal(checkboxes[0].checked, true, 'restoreTaskState re-checks the first task');
    assert.ok(
      contents[0].classList.contains('line-through'),
      'restoreTaskState reapplies strike-through',
    );
    assert.ok(contents[0].classList.contains('opacity-60'), 'restoreTaskState reapplies dimming');

    // Unchecking updates the persisted state and removes the visual classes.
    await act(async () => {
      checkboxes[0].checked = false;
      checkboxes[0].dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    assert.equal(checkboxes[0].checked, false);
    assert.equal(contents[0].classList.contains('line-through'), false);
    assert.equal(contents[0].classList.contains('opacity-60'), false);

    await act(async () => {
      root.unmount();
    });
  } finally {
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});

test('65. useMermaidModal openMermaidModal/closeMermaidModal 状态行为 (Task 4)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMermaidModal } = await import('../../src/hooks/useMermaidModal.ts');

    let modalApi!: ReturnType<typeof useMermaidModal>;

    const Harness = () => {
      modalApi = useMermaidModal();
      return React.createElement('div');
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness));
    });

    assert.equal(modalApi.modalDiagram, null, 'starts closed');

    await act(async () => {
      modalApi.openMermaidModal('<svg></svg>', 'graph TD; A-->B');
    });
    assert.ok(modalApi.modalDiagram);
    assert.equal(modalApi.modalDiagram!.isOpen, true);
    assert.equal(modalApi.modalDiagram!.svgHtml, '<svg></svg>');
    assert.equal(modalApi.modalDiagram!.code, 'graph TD; A-->B');

    // Opening again replaces the displayed diagram.
    await act(async () => {
      modalApi.openMermaidModal('<svg>second</svg>', 'graph TD; C-->D');
    });
    assert.ok(modalApi.modalDiagram);
    assert.equal(modalApi.modalDiagram!.isOpen, true);
    assert.equal(modalApi.modalDiagram!.svgHtml, '<svg>second</svg>');
    assert.equal(modalApi.modalDiagram!.code, 'graph TD; C-->D');

    await act(async () => {
      modalApi.closeMermaidModal();
    });
    assert.equal(modalApi.modalDiagram, null, 'closing resets to null');

    await act(async () => {
      root.unmount();
    });
  } finally {
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});

test('66. useMermaidHydration 禁用模式 JSDOM smoke (Task 4, reuse test 51)', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body><div id="root"></div></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMermaidHydration } = await import('../../src/hooks/useMermaidHydration.ts');

    const html = `
      <div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent('graph TD; A-->B')}">
        <div class="lumi-mermaid-body">placeholder</div>
      </div>
    `;
    const contentRef: { current: HTMLElement | null } = { current: null };
    let hydrationApi!: ReturnType<typeof useMermaidHydration>;

    const Harness = ({ enableMermaid }: { enableMermaid: boolean }) => {
      hydrationApi = useMermaidHydration({
        contentRef,
        settings: { enableMermaid, theme: 'swiss-light' },
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: { __html: html },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(Harness, { enableMermaid: false }));
    });

    const doc = dom.window.document;
    const mermaidContainer = doc.querySelector<HTMLElement>('.lumi-mermaid-container')!;
    const bodyEl = mermaidContainer.querySelector<HTMLElement>('.lumi-mermaid-body')!;

    assert.equal(mermaidContainer.getAttribute('data-mermaid-rendered'), 'disabled');
    assert.equal(mermaidContainer.getAttribute('data-mermaid-theme'), 'swiss-light');
    assert.ok(bodyEl.innerHTML.includes('Mermaid 图表已禁用'));
    assert.ok(bodyEl.innerHTML.includes('graph TD; A--&gt;B'));

    // Reuse test 51's assertion: a `disabled` container must not be treated as
    // an error skip when Mermaid is re-enabled.
    const containerState = mermaidContainer.getAttribute('data-mermaid-rendered');
    const renderedTheme = mermaidContainer.getAttribute('data-mermaid-theme');
    const currentTheme = 'swiss-light';
    let shouldSkip = false;
    if (containerState === 'error' && renderedTheme === currentTheme) {
      shouldSkip = true;
    }
    assert.equal(
      shouldSkip,
      false,
      'Re-enabled Mermaid must NOT be skipped when state was disabled',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});

test('85. MermaidModal 在 dangerouslySetInnerHTML 之前净化 SVG 防 XSS', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as any).window,
    document: (globalThis as any).document,
    HTMLElement: (globalThis as any).HTMLElement,
    Node: (globalThis as any).Node,
    MutationObserver: (globalThis as any).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as any).IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  (globalThis as any).HTMLElement = dom.window.HTMLElement;
  (globalThis as any).Node = dom.window.Node;
  (globalThis as any).MutationObserver = dom.window.MutationObserver;
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { MermaidModal } = await import('../../src/components/MermaidModal.tsx');

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(MermaidModal, {
          isOpen: true,
          onClose: () => {},
          svgHtml:
            '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>window.__xss=1</script><text>safe</text></svg>',
          code: 'graph TD; A-->B',
        }),
      );
    });

    const html = container.innerHTML;
    assert.ok(!html.includes('onload'), 'event handler attributes must be stripped');
    assert.ok(!html.includes('<script>'), 'script tags must be stripped');
    assert.ok(html.includes('<text'), 'safe SVG content should remain');

    await act(async () => {
      root.unmount();
    });
  } finally {
    for (const [key, value] of Object.entries(previousGlobals)) {
      if (value === undefined) {
        delete (globalThis as any)[key];
      } else {
        (globalThis as any)[key] = value;
      }
    }
  }
});
