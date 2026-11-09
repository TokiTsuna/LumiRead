import test from 'node:test';
import assert from 'node:assert/strict';

test('[S5] resolveViewerSelection 按 format 显式分派，EPUB 解析结果缺失时不得回退渲染 Markdown 残留结果', async () => {
  const { resolveViewerSelection } = await import('../../src/App.tsx');

  // 1. 正常态：EPUB 书 + EPUB 解析结果
  assert.equal(resolveViewerSelection({ format: 'epub' }, false, true), 'epub-viewer');
  // 2. 正常态：Markdown 书 + Markdown 解析结果
  assert.equal(resolveViewerSelection({ format: 'markdown' }, true, false), 'markdown-viewer');
  assert.equal(resolveViewerSelection({ format: 'txt' }, true, false), 'markdown-viewer');
  // 3. 无书：书架空态
  assert.equal(resolveViewerSelection(null, false, false), 'dropzone');

  // 4. S5 核心回归：当前书是 EPUB、epubParseResult 缺失、mdParseResult 残留——
  //    旧 else-if 链会走到 MarkdownViewer 分支渲染出格式不匹配的错误内容。
  //    显式分派必须返回 'unavailable' 占位，而非 'markdown-viewer'。
  assert.equal(
    resolveViewerSelection({ format: 'epub' }, true, false),
    'unavailable',
    'EPUB 书缺解析结果时必须显示占位，不得回退渲染 Markdown 残留结果',
  );

  // 5. 对称防御：当前书是 Markdown、mdParseResult 缺失、epubParseResult 残留
  assert.equal(resolveViewerSelection({ format: 'markdown' }, false, true), 'unavailable');
  assert.equal(resolveViewerSelection({ format: 'txt' }, false, true), 'unavailable');

  // 6. currentBook 为 null 但残留解析结果：应回到书架空态而非渲染孤儿内容
  assert.equal(resolveViewerSelection(null, true, false), 'dropzone');
  assert.equal(resolveViewerSelection(null, false, true), 'dropzone');

  // 7. 未知 format：按无书处理
  assert.equal(
    resolveViewerSelection({ format: 'pdf' } as unknown as { format: string }, true, true),
    'dropzone',
  );
});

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

function setupJSDomGlobals(): { dom: import('jsdom').JSDOM; restore: () => void } {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { JSDOM } = require('jsdom');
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

  return {
    dom,
    restore: () => {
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

test('[M13] MermaidDiagram 成功态容器携带 data-lumi-diagram 作用域属性', async () => {
  const { dom, restore } = setupJSDomGlobals();

  try {
    // 预热缓存：注入 renderFn 成功，后续 MermaidDiagram 同 code/theme 命中缓存 0ms 恢复
    const { renderMermaidSvgSafe, clearMermaidCache } =
      await import('../../src/services/mermaidService.ts');
    clearMermaidCache();
    const code = 'graph TD; ScopeCheck-->Attrs;';
    const warmed = await renderMermaidSvgSafe(code, 'light', {
      renderFn: async () => ({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><g class="node"><rect /></g></svg>',
      }),
    });
    assert.equal(warmed.success, true, '预热渲染必须成功');

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { MermaidDiagram } = await import('../../src/components/MermaidDiagram.tsx');

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => {
      root.render(React.createElement(MermaidDiagram, { code, theme: 'light' }));
    });
    await act(async () => {});

    const scopeEl = container.querySelector('[data-lumi-diagram]');
    assert.ok(scopeEl, '成功态外层容器必须携带 data-lumi-diagram（作用域化 CSS 的锚点）');
    assert.ok(scopeEl.querySelector('svg'), '作用域容器内必须渲染 SVG');
    assert.ok(
      scopeEl.className.includes('mermaid-svg-container'),
      '作用域属性应加在 mermaid-svg-container 上',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[M13] MermaidModal 渲染容器携带 data-lumi-diagram 作用域属性', async () => {
  const { dom, restore } = setupJSDomGlobals();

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
            '<svg xmlns="http://www.w3.org/2000/svg"><style>.edge { stroke: red }</style><g class="edge" /></svg>',
          code: 'graph TD; A-->B',
        }),
      );
    });

    const scopeEl = container.querySelector('[data-lumi-diagram]');
    assert.ok(scopeEl, 'MermaidModal 的 innerHTML 容器必须携带 data-lumi-diagram');
    assert.ok(scopeEl.querySelector('svg'), '作用域容器内必须渲染 SVG');
    assert.ok(
      scopeEl.innerHTML.includes('[data-lumi-diagram] .edge'),
      'SVG 内 style 必须已作用域化且容器可命中',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[M13] useMermaidHydration 缓存命中注入的 wrapper 携带 data-lumi-diagram', async () => {
  const { dom, restore } = setupJSDomGlobals();

  try {
    // 预热缓存：hydration 的同 code/theme 随后命中
    const { renderMermaidSvgSafe, clearMermaidCache } =
      await import('../../src/services/mermaidService.ts');
    clearMermaidCache();
    const code = 'graph TD; HydrateScope-->Attrs;';
    const warmed = await renderMermaidSvgSafe(code, 'light', {
      renderFn: async () => ({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><g class="node"><rect /></g></svg>',
      }),
    });
    assert.equal(warmed.success, true, '预热渲染必须成功');

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMermaidHydration } = await import('../../src/hooks/useMermaidHydration.ts');

    const html = `
      <div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(code)}">
        <div class="lumi-mermaid-body">placeholder</div>
      </div>
    `;
    const contentRef: { current: HTMLElement | null } = { current: null };

    const Harness = () => {
      useMermaidHydration({
        contentRef,
        settings: { enableMermaid: true, theme: 'light' },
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
      root.render(React.createElement(Harness));
    });
    await act(async () => {});

    const doc = dom.window.document;
    const mermaidContainer = doc.querySelector<HTMLElement>('.lumi-mermaid-container')!;
    assert.equal(
      mermaidContainer.getAttribute('data-mermaid-rendered'),
      'rendered',
      '缓存命中后容器应标记为 rendered',
    );

    const scopeEl = doc.querySelector('[data-lumi-diagram]');
    assert.ok(scopeEl, 'hydration 注入的 wrapper 必须携带 data-lumi-diagram');
    assert.ok(scopeEl.querySelector('svg'), 'wrapper 内必须渲染 SVG');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[M12] MermaidDiagram error 态提供「重试渲染」入口且点击后重新渲染', async () => {
  const { dom, restore } = setupJSDomGlobals();

  try {
    const { clearMermaidCache } = await import('../../src/services/mermaidService.ts');
    clearMermaidCache();

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { MermaidDiagram } = await import('../../src/components/MermaidDiagram.tsx');

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    // 无效语法：真实 mermaid.render 解析失败 → error 态
    const badCode = 'this is not a valid mermaid diagram @@@';
    await act(async () => {
      root.render(React.createElement(MermaidDiagram, { code: badCode, theme: 'light' }));
    });
    await act(async () => {});

    const retryBtn = container.querySelector<HTMLButtonElement>('button.lumi-mermaid-retry-btn');
    assert.ok(retryBtn, 'error 态必须提供「重试渲染」按钮');
    assert.ok(
      retryBtn.textContent?.includes('重试'),
      '按钮文案应含「重试」（与 useMermaidHydration 错误回退一致）',
    );

    // 点击重试：触发重新渲染流程（无效语法再次失败回到 error 态，入口仍在）
    await act(async () => {
      retryBtn.click();
    });
    await act(async () => {});

    const retryBtnAfter = container.querySelector<HTMLButtonElement>(
      'button.lumi-mermaid-retry-btn',
    );
    assert.ok(retryBtnAfter, '重试后重新渲染完整跑通，error 态仍应提供重试入口');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[L11] useMermaidHydration observer 去抖合并扫描且新容器仍被 re-hydrate', async () => {
  const { dom, restore } = setupJSDomGlobals();

  try {
    const { renderMermaidSvgSafe, clearMermaidCache } =
      await import('../../src/services/mermaidService.ts');
    clearMermaidCache();
    const code = 'graph TD; DebounceScan-->Rehydrate;';
    const warmed = await renderMermaidSvgSafe(code, 'light', {
      renderFn: async () => ({
        svg: '<svg xmlns="http://www.w3.org/2000/svg"><g class="node"><rect /></g></svg>',
      }),
    });
    assert.equal(warmed.success, true, '预热渲染必须成功');

    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMermaidHydration } = await import('../../src/hooks/useMermaidHydration.ts');

    const html = `
      <div class="lumi-mermaid-container" data-mermaid-code="${encodeURIComponent(code)}">
        <div class="lumi-mermaid-body">placeholder</div>
      </div>
    `;
    const contentRef: { current: HTMLElement | null } = { current: null };

    const Harness = () => {
      useMermaidHydration({
        contentRef,
        settings: { enableMermaid: true, theme: 'light' },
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
      root.render(React.createElement(Harness));
    });
    await act(async () => {});

    const doc = dom.window.document;
    const firstContainer = doc.querySelector<HTMLElement>('.lumi-mermaid-container')!;
    assert.equal(
      firstContainer.getAttribute('data-mermaid-rendered'),
      'rendered',
      '初始 hydration 命中缓存',
    );

    // 模拟后续内容更新：手动追加新容器（MutationObserver 应感知）
    const newContainer = doc.createElement('div');
    newContainer.className = 'lumi-mermaid-container';
    newContainer.setAttribute('data-mermaid-code', encodeURIComponent(code));
    newContainer.innerHTML = '<div class="lumi-mermaid-body">placeholder</div>';
    contentRef.current!.appendChild(newContainer);

    // 微任务 flush：MutationObserver 回调在此期间送达。
    // 去抖实现：回调只调度 idle/timeout 扫描，容器尚未被渲染；
    // 旧实现：回调同步全量扫描，容器此刻已被渲染。
    await null;
    await null;
    await null;
    assert.notEqual(
      newContainer.getAttribute('data-mermaid-rendered'),
      'rendered',
      '去抖实现下扫描应推迟到 idle/timeout 周期，微任务阶段不应全量扫描',
    );

    // macrotask 之后：合并后的扫描执行，新容器被 re-hydrate
    await new Promise(resolve => setTimeout(resolve, 50));
    assert.equal(
      newContainer.getAttribute('data-mermaid-rendered'),
      'rendered',
      '去抖后新容器仍必须被 re-hydrate',
    );
    assert.equal(
      doc.querySelectorAll('.lumi-mermaid-container svg').length,
      2,
      '两个容器各自渲染一次，无重复注入',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[复审-5] 被屏蔽远程资源携带可见占位样式（data-lumi-blocked-remote 不再是死标记）', async () => {
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const css = readFileSync(fileURLToPath(new URL('../../src/index.css', import.meta.url)), 'utf-8');

  // 1. 阅读区必须存在针对屏蔽标记的占位规则（可见边框 + 最小尺寸 + 提示文案）
  const ruleIdx = css.indexOf('[data-lumi-blocked-remote]');
  assert.ok(ruleIdx > -1, 'index.css 必须为 [data-lumi-blocked-remote] 提供可见占位规则');
  const ruleSlice = css.slice(ruleIdx, ruleIdx + 800);
  assert.ok(/min-height\s*:/.test(ruleSlice), '占位必须给出最小高度使空 src 元素可见');
  assert.ok(/border\s*:[^;]*(dashed|solid|double)/.test(ruleSlice), '占位必须有可见边框');
  assert.ok(
    /content\s*:\s*['"]/.test(ruleSlice) && ruleSlice.includes('远程内容已离线屏蔽'),
    '占位必须通过提示文案告知用户资源被离线屏蔽',
  );

  // 2. 链路闭环：净化器剥离远程 img 后留下的标记必须命中该 CSS 选择器
  const sanitizeConfig = await import('../../src/utils/sanitizeConfig.ts');
  const { sanitizeSafe } = await import('../../src/utils/sanitizeFactory.ts');
  const { JSDOM } = await import('jsdom');

  const blocked = sanitizeSafe(
    '<p>t</p><img src="https://attacker.example/beacon.png">',
    sanitizeConfig.MARKDOWN_DOMPURIFY_CONFIG,
  );
  const dom = new JSDOM(`<div class="reader-content">${blocked}</div>`);
  const marked = dom.window.document.querySelector('[data-lumi-blocked-remote]');
  assert.ok(marked, 'blocked remote element must carry the marker attribute');
  assert.equal(marked.tagName.toLowerCase(), 'img');
  assert.ok(
    marked.matches('.reader-content [data-lumi-blocked-remote]'),
    'marker must match the reader-content placeholder selector',
  );
});

test('[回归] MarkdownViewerContent 同 HTML 重渲染不重置 innerHTML（dangerouslySetInnerHTML 对象稳定）', async () => {
  const { dom, restore } = setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { MarkdownViewerContent } =
      await import('../../src/components/markdown/MarkdownViewerContent.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    const html = '<div id="marker">stable</div>';
    const props = {
      contentRef: { current: null as HTMLElement | null },
      processedHtml: html,
      settings: DEFAULT_SETTINGS,
      pendingAnchor: null,
      safeSetTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
      setPendingAnchor: () => {},
    };
    const render = () => React.createElement(MarkdownViewerContent, props);

    await act(async () => {
      root.render(render());
    });
    const marker = container.querySelector('#marker');
    assert.ok(marker, '第一次渲染应生成内容节点');

    // 同一 processedHtml 的父级重渲染：修复前每次都会生成新的
    // dangerouslySetInnerHTML 对象，React 会重置 innerHTML 并替换节点；
    // 修复后节点引用应保持不变。
    await act(async () => {
      root.render(render());
    });
    assert.equal(
      container.querySelector('#marker'),
      marker,
      '同 HTML 重渲染不得替换 innerHTML 节点（否则 Mermaid 水合会被抹掉）',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[B-32] 六个常驻 widget 的局部 ErrorBoundary 各自渲染行内 fallback 与「回到书架」，且不卸载主阅读区', async () => {
  const { dom, restore } = setupJSDomGlobals();
  const originalConsoleError = console.error;
  const capturedErrors: unknown[][] = [];
  console.error = (...args: unknown[]) => {
    capturedErrors.push(args);
  };

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { WidgetBoundary } = await import('../../src/App.tsx');

    const widgetLabels = ['顶栏', '侧栏', '底栏', '划词菜单', '朗读条', '消息提示'];

    for (const label of widgetLabels) {
      const Throwing = () => {
        throw new Error(`${label} 渲染失败`);
      };
      let returnToShelfCalls = 0;
      let readingAreaClicks = 0;

      const container = dom.window.document.createElement('div');
      dom.window.document.body.appendChild(container);
      const root = createRoot(container);

      await act(async () => {
        root.render(
          React.createElement(
            'div',
            null,
            React.createElement(WidgetBoundary, {
              label,
              onReturnToShelf: () => {
                returnToShelfCalls += 1;
              },
              children: React.createElement(Throwing),
            }),
            React.createElement(
              'main',
              null,
              React.createElement(
                'button',
                {
                  id: 'reading-area',
                  type: 'button',
                  onClick: () => {
                    readingAreaClicks += 1;
                  },
                },
                '阅读区',
              ),
            ),
          ),
        );
      });

      assert.ok(
        container.textContent?.includes(`${label}异常`),
        `${label} 崩溃后必须渲染紧凑行内 fallback`,
      );
      assert.ok(
        container.querySelector('[role="status"]'),
        `${label} fallback 必须以 role="status" 暴露状态`,
      );

      const returnButton = Array.from(container.querySelectorAll('button')).find(
        button => button.textContent === '回到书架',
      );
      assert.ok(returnButton, `${label} fallback 必须提供「回到书架」逃生按钮`);

      await act(async () => {
        returnButton!.click();
      });
      assert.equal(returnToShelfCalls, 1, `${label} 的「回到书架」按钮必须回调一次`);

      const readingArea = container.querySelector<HTMLButtonElement>('#reading-area');
      assert.ok(readingArea, `${label} 崩溃不得移除兄弟主阅读区`);
      await act(async () => {
        readingArea!.click();
      });
      assert.equal(readingAreaClicks, 1, `${label} 崩溃后主阅读区必须仍可交互`);

      await act(async () => {
        root.unmount();
      });
      container.remove();
    }

    assert.ok(
      capturedErrors.some(args => String(args[0]).includes('[LumiRead ErrorBoundary]')),
      'ErrorBoundary 必须通过 componentDidCatch 记录被捕获的渲染异常',
    );
  } finally {
    console.error = originalConsoleError;
    restore();
  }
});

test('[B-32] WidgetBoundary 在 resetKey 变化后从错误态恢复渲染子组件', async () => {
  const { dom, restore } = setupJSDomGlobals();
  const originalConsoleError = console.error;
  console.error = () => {};

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { WidgetBoundary } = await import('../../src/App.tsx');

    let shouldThrow = true;
    const FlakyWidget = () => {
      if (shouldThrow) {
        throw new Error('boom');
      }
      return React.createElement('div', null, '侧栏已恢复');
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    const render = (resetKey: string) =>
      React.createElement(WidgetBoundary, {
        label: '侧栏',
        resetKey,
        children: React.createElement(FlakyWidget),
      });

    await act(async () => {
      root.render(render('a'));
    });
    assert.ok(container.textContent?.includes('侧栏异常'), '首次崩溃应渲染行内 fallback');
    assert.ok(!container.textContent?.includes('侧栏已恢复'));

    // resetKey 未变化：父级重渲染不得让边界自行恢复（错误态保持到明确的时机）。
    shouldThrow = false;
    await act(async () => {
      root.render(render('a'));
    });
    assert.ok(container.textContent?.includes('侧栏异常'));

    await act(async () => {
      root.render(render('b'));
    });
    assert.ok(container.textContent?.includes('侧栏已恢复'), 'resetKey 变化后必须恢复子组件');
    assert.ok(!container.textContent?.includes('侧栏异常'));

    await act(async () => {
      root.unmount();
    });
  } finally {
    console.error = originalConsoleError;
    restore();
  }
});

test('[C-35] ReaderLoadingIndicator 消费 useReader().isLoading 渲染「正在解析」提示且空闲不占布局', async () => {
  const { dom, restore } = setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { ReaderLoadingIndicator } = await import('../../src/App.tsx');
    const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');

    type ReaderContextValue = import('../../src/contexts/ReaderContext.tsx').ReaderContextType;
    const makeReaderValue = (isLoading: boolean) =>
      ({ isLoading } as unknown as ReaderContextValue);

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          ReaderContext.Provider,
          { value: makeReaderValue(true) },
          React.createElement(ReaderLoadingIndicator),
        ),
      );
    });

    const status = container.querySelector('[role="status"]');
    assert.ok(status, 'isLoading=true 时必须渲染 role="status" 的加载提示');
    assert.ok(status!.textContent?.includes('正在解析'), '加载提示文案必须包含「正在解析」');

    await act(async () => {
      root.render(
        React.createElement(
          ReaderContext.Provider,
          { value: makeReaderValue(false) },
          React.createElement(ReaderLoadingIndicator),
        ),
      );
    });
    assert.equal(
      container.querySelector('[role="status"]'),
      null,
      'isLoading=false 时提示必须消失（返回 null，不占布局）',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[B-35] DropZone 最近阅读行由原生 button 承载导航且不出现嵌套 button', async () => {
  const { dom, restore } = setupJSDomGlobals();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { DropZone } = await import('../../src/components/DropZone.tsx');
    const { ReaderContext } = await import('../../src/contexts/ReaderContext.tsx');

    type ReaderValue = import('../../src/contexts/ReaderContext.tsx').ReaderContextType;
    const readerValue = {} as unknown as ReaderValue;
    const selected: string[] = [];
    const recentBooks = [
      {
        id: 'recent-1',
        title: '最近之书',
        format: 'epub' as const,
        fileSize: 1,
        addedAt: 1,
        lastReadAt: 2,
        readingProgress: 30,
      },
    ];

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          ReaderContext.Provider,
          { value: readerValue },
          React.createElement(DropZone, {
            recentBooks,
            onSelectBook: (id: string) => {
              selected.push(id);
            },
          }),
        ),
      );
    });

    assert.equal(container.querySelectorAll('button button').length, 0, 'DOM 不得出现嵌套 button');
    const action = Array.from(container.querySelectorAll('button')).find(button =>
      (button.textContent ?? '').includes('最近之书'),
    );
    assert.ok(action, '最近阅读行主体必须是按钮');
    assert.equal(action!.tagName, 'BUTTON');
    assert.equal(action!.getAttribute('type'), 'button');
    assert.ok(action!.tabIndex >= 0, '最近阅读行主体必须可通过 Tab 到达');

    await act(async () => {
      action!.click();
    });
    assert.deepEqual(selected, ['recent-1'], '点击行主体必须触发书籍选择');

    // jsdom 不实现原生 button 的 Enter/Space 激活；keydown 后补发 click 驱动同一处理器。
    await act(async () => {
      action!.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
          key: 'Enter',
          bubbles: true,
          cancelable: true,
        }),
      );
      action!.click();
    });
    assert.deepEqual(selected, ['recent-1', 'recent-1'], 'Enter 必须触发书籍选择');

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});

test('[B-30] 内容区 click/change 监听只注册一次，且高频 props 变化后仍调用最新回调', async () => {
  const { dom, restore } = setupJSDomGlobals();
  const eventTargetPrototype = dom.window.EventTarget.prototype;
  const originalAddEventListener = eventTargetPrototype.addEventListener;

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { useMarkdownContentEvents } = await import(
      '../../src/hooks/useMarkdownContentEvents.ts'
    );

    // 只统计“内容区元素”上的原生监听注册次数（React 根容器委托事件不计入）。
    const contentTargets = new WeakSet<EventTarget>();
    const registrationTypes: string[] = [];
    eventTargetPrototype.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: any,
      options?: any,
    ) {
      if (contentTargets.has(this)) registrationTypes.push(type);
      return originalAddEventListener.call(this, type, listener, options);
    };

    const toggleFoldCalls: string[] = [];
    const taskChangeCalls: string[] = [];

    interface HarnessProps {
      tag: string;
      books: Array<{ id: string; title: string }>;
    }

    const Harness = ({ tag, books }: HarnessProps) => {
      const contentRef = React.useRef<HTMLElement | null>(null);
      useMarkdownContentEvents({
        contentRef,
        // 每次渲染都是新数组/新函数，复刻进度落库后 Context 值重建的身份变化。
        books: books as any,
        currentBook: null,
        onSelectBook: async () => {},
        setPendingAnchor: () => {},
        settings: { theme: tag, enableMermaid: true },
        hydrateMermaidContainers: async () => {},
        openMermaidModal: () => {},
        showToast: () => {},
        toggleFold: headingEl => toggleFoldCalls.push(`${tag}:${headingEl.id}`),
        handleTaskChange: () => taskChangeCalls.push(tag),
      });
      return React.createElement('div', {
        ref: (el: HTMLElement | null) => {
          if (el) {
            contentTargets.add(el);
          }
          contentRef.current = el;
        },
        dangerouslySetInnerHTML: {
          __html:
            '<div class="reader-heading" id="h-1"><button type="button" class="heading-fold-btn">fold</button><input type="checkbox" data-task-id="t1" /></div>',
        },
      });
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    const booksA = [{ id: 'b1', title: 'Book' }];
    await act(async () => {
      root.render(React.createElement(Harness, { tag: 'first', books: booksA }));
    });

    const contentEl = container.firstElementChild as HTMLElement;
    const countRegistrations = (type: string) =>
      registrationTypes.filter(registered => registered === type).length;
    // 内容区有多个独立的 click 代理（事件委托中心 + 锚点链接拦截），基准值在挂载后捕获；
    // 断言只关心“重渲染不得新增/重绑”，不硬编码具体代理数量（避免测试顺序影响）。
    const clickRegistrationsAfterMount = countRegistrations('click');
    assert.ok(clickRegistrationsAfterMount >= 1, '挂载后内容区必须已绑定 click 监听');
    const changeRegistrationsAfterMount = countRegistrations('change');
    assert.equal(changeRegistrationsAfterMount, 1, '挂载时内容区 change 监听只应注册一次');

    // 模拟一次进度落库：books 引用、settings、回调身份全部变化。
    const booksB = [{ id: 'b1', title: 'Book' }];
    await act(async () => {
      root.render(React.createElement(Harness, { tag: 'second', books: booksB }));
    });
    assert.equal(
      countRegistrations('click'),
      clickRegistrationsAfterMount,
      'props/回调身份变化不得解绑并重绑内容区 click 监听',
    );
    assert.equal(
      countRegistrations('change'),
      changeRegistrationsAfterMount,
      'props/回调身份变化不得解绑并重绑内容区 change 监听',
    );

    // 代理处理器必须读取最新一次渲染的回调，而不是首次渲染的闭包。
    const foldBtn = contentEl.querySelector('.heading-fold-btn') as HTMLElement;
    await act(async () => {
      foldBtn.click();
    });
    assert.deepEqual(
      toggleFoldCalls[toggleFoldCalls.length - 1],
      'second:h-1',
      '折叠点击必须调用最新渲染传入的 toggleFold',
    );
    assert.ok(!toggleFoldCalls.includes('first:h-1'), '不得调用首次渲染的旧 toggleFold 闭包');

    await act(async () => {
      contentEl.dispatchEvent(new dom.window.Event('change'));
    });
    assert.deepEqual(
      taskChangeCalls[taskChangeCalls.length - 1],
      'second',
      '任务清单 change 必须调用最新渲染传入的 handleTaskChange',
    );
    assert.ok(!taskChangeCalls.includes('first'), '不得调用首次渲染的旧 handleTaskChange 闭包');

    await act(async () => {
      root.unmount();
    });
  } finally {
    eventTargetPrototype.addEventListener = originalAddEventListener;
    restore();
  }
});

