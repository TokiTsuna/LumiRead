import test from 'node:test';
import assert from 'node:assert/strict';

interface JsdomHarness {
  dom: import('jsdom').JSDOM;
  restore: () => void;
}

async function setupJsdom(): Promise<JsdomHarness> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals: Record<string, unknown> = {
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

/** 只填 SettingsModal 用得到的字段；其余字段保持形状齐全以满足 context 类型。 */
function makeMockUi(settings: unknown): any {
  return {
    settings,
    updateSettings: async () => {},
    resetSettings: async () => {},
    cycleTheme: () => {},
    sidebarTab: 'toc',
    setSidebarTab: () => {},
    isSidebarOpen: true,
    setIsSidebarOpen: () => {},
    setSidebarOpen: () => {},
    isSettingsOpen: true,
    setIsSettingsOpen: () => {},
    setSettingsOpen: () => {},
    isHelpOpen: false,
    setIsHelpOpen: () => {},
    setHelpOpen: () => {},
    isFullscreen: false,
    setIsFullscreen: () => {},
    toggleFullscreen: () => {},
    textSelection: null,
    setTextSelection: () => {},
    searchFocusRequest: 0,
    requestSearchFocus: () => {},
    registerModal: () => () => {},
    isAnyModalOpen: true,
  };
}

/** 对话框内可聚焦元素（与生产实现的 selector 一致，独立抄写以验证行为而非实现）。 */
function focusables(panel: Element): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  );
}

function dispatchTab(dom: import('jsdom').JSDOM, target: Element, shiftKey = false): void {
  target.dispatchEvent(
    new dom.window.KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey,
      bubbles: true,
      cancelable: true,
    }),
  );
}

test('[B-36] SettingsModal 具备 dialog 语义、初始焦点、Tab 首尾循环与关闭焦点归还', async () => {
  const { dom, restore } = await setupJsdom();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { UIContext } = await import('../../src/contexts/UIContext.tsx');
    const { SettingsModal } = await import('../../src/components/SettingsModal.tsx');
    const { DEFAULT_SETTINGS } = await import('../../src/services/storage.ts');

    const trigger = dom.window.document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '打开设置';
    dom.window.document.body.appendChild(trigger);
    trigger.focus();

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        React.createElement(
          UIContext.Provider,
          { value: makeMockUi(DEFAULT_SETTINGS) },
          React.createElement(SettingsModal, { isOpen: true, onClose: () => {} }),
        ),
      );
    });

    const panel = container.querySelector('[role="dialog"]');
    assert.ok(panel, 'SettingsModal 内层面板必须带 role="dialog"');
    assert.equal(panel.getAttribute('aria-modal'), 'true', '必须声明 aria-modal="true"');
    assert.equal(panel.getAttribute('tabindex'), '-1', '面板需可编程聚焦（tabIndex=-1）');

    const labelledby = panel.getAttribute('aria-labelledby');
    assert.ok(labelledby, '必须通过 aria-labelledby 关联标题');
    const title = dom.window.document.getElementById(labelledby);
    assert.ok(title, 'aria-labelledby 必须指向真实存在的标题元素');
    assert.equal(title.tagName, 'H2');
    assert.match(title.textContent ?? '', /阅读器参数设置/);

    // 初始焦点移入对话框（面板本身），而不是留在打开按钮上
    assert.equal(
      dom.window.document.activeElement,
      panel,
      '打开后初始焦点必须移入对话框面板',
    );

    // B-38 Tab 语义：原生 button + aria-pressed，选中态与当前 tab 对应
    const tabButtons = Array.from(panel.querySelectorAll('button[aria-pressed]')).filter(b =>
      /排版与版式|外观与主题|语音与朗读|快捷键指南/.test(b.textContent ?? ''),
    );
    assert.equal(tabButtons.length, 4, '4 个设置 Tab 都必须暴露 aria-pressed');
    const activeTabButton = tabButtons.find(b => b.getAttribute('aria-pressed') === 'true');
    assert.ok(activeTabButton, '当前激活 tab 的 aria-pressed 必须为 true');
    assert.match(activeTabButton.textContent ?? '', /排版与版式/);

    // Tab 在末个可聚焦元素上环绕到首个
    const elements = focusables(panel);
    assert.ok(elements.length > 1, '对话框内应有多个可聚焦元素');
    const first = elements[0];
    const last = elements[elements.length - 1];
    last.focus();
    assert.equal(dom.window.document.activeElement, last);
    await act(async () => {
      dispatchTab(dom, last);
    });
    assert.equal(
      dom.window.document.activeElement,
      first,
      'Tab 越过最后一个元素必须环绕到第一个元素',
    );

    // Shift+Tab 在首个元素上环绕到末个
    first.focus();
    await act(async () => {
      dispatchTab(dom, first, true);
    });
    assert.equal(
      dom.window.document.activeElement,
      last,
      'Shift+Tab 越过第一个元素必须环绕到最后一个元素',
    );

    // 关闭（卸载）后焦点归还给打开按钮
    await act(async () => {
      root.unmount();
    });
    assert.equal(
      dom.window.document.activeElement,
      trigger,
      '关闭对话框后焦点必须归还给打开它的元素',
    );
  } finally {
    restore();
  }
});

test('[B-36] MermaidModal 具备 dialog 语义、Tab 首尾循环、Escape 关闭与焦点归还', async () => {
  console.log('[dbg] MermaidModal test start');
  const { dom, restore } = await setupJsdom();
  console.log('[dbg] jsdom ready');

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    console.log('[dbg] react imported');
    const { MermaidModal } = await import('../../src/components/MermaidModal.tsx');
    console.log('[dbg] MermaidModal imported');

    const trigger = dom.window.document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '放大图表';
    dom.window.document.body.appendChild(trigger);
    trigger.focus();

    let closeCalls = 0;
    const onClose = () => {
      closeCalls += 1;
    };

    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    const renderModal = (isOpen: boolean) => {
      root.render(
        React.createElement(MermaidModal, {
          isOpen,
          onClose,
          svgHtml: '<svg xmlns="http://www.w3.org/2000/svg"><text>图表</text></svg>',
          code: 'graph TD; A-->B',
        }),
      );
    };

    console.log('[dbg] before first act');
    await act(async () => {
      renderModal(true);
    });
    console.log('[dbg] after first act');

    const panel = container.querySelector('[role="dialog"]');
    console.log('[dbg] panel found:', !!panel);
    assert.ok(panel, 'MermaidModal 内层面板必须带 role="dialog"');
    assert.equal(panel.getAttribute('aria-modal'), 'true');
    const labelledby = panel.getAttribute('aria-labelledby');
    assert.ok(labelledby);
    const title = dom.window.document.getElementById(labelledby);
    assert.ok(title, 'aria-labelledby 必须指向真实标题');
    assert.equal(title.tagName, 'H2', 'Mermaid 标题必须升级为 h2');
    assert.match(title.textContent ?? '', /Mermaid 矢量图表查看器/);

    assert.equal(dom.window.document.activeElement, panel, '打开后初始焦点必须移入对话框面板');
    console.log('[dbg] initial focus ok');

    // Tab 环绕
    const elements = focusables(panel);
    console.log('[dbg] focusables:', elements.length);
    assert.ok(elements.length > 1);
    const first = elements[0];
    const last = elements[elements.length - 1];
    last.focus();
    console.log('[dbg] before tab act');
    await act(async () => {
      dispatchTab(dom, last);
    });
    console.log('[dbg] after tab act');
    assert.equal(dom.window.document.activeElement, first, 'Tab 必须环绕回第一个元素');
    first.focus();
    await act(async () => {
      dispatchTab(dom, first, true);
    });
    console.log('[dbg] after shift-tab act');
    assert.equal(dom.window.document.activeElement, last, 'Shift+Tab 必须环绕到最后一个元素');

    // 保留既有 Escape 关闭（window keydown）
    await act(async () => {
      panel.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    console.log('[dbg] after escape act, closeCalls =', closeCalls);
    assert.equal(closeCalls, 1, 'Escape 必须调用既有 onClose');

    // 真实关闭路径：isOpen=false → 退出动画结束后卸载并归还焦点
    console.log('[dbg] before close act');
    await act(async () => {
      renderModal(false);
      console.log('[dbg] rendered isOpen=false, sleeping 200ms');
      await new Promise(resolve => setTimeout(resolve, 200));
      console.log('[dbg] slept 200ms');
    });
    console.log('[dbg] after close act');
    const dialogAfterClose = container.querySelector('[role="dialog"]');
    console.log('[dbg] dialog after close:', dialogAfterClose === null ? 'null' : 'present');
    const activeAfterClose = dom.window.document.activeElement;
    console.log(
      '[dbg] activeElement after close:',
      activeAfterClose === null ? 'null' : activeAfterClose.tagName,
      activeAfterClose === trigger ? '(=== trigger)' : '(not trigger)',
      'body children:',
      dom.window.document.body.children.length,
    );
    assert.equal(container.querySelector('[role="dialog"]'), null, '关闭后对话框应被卸载');
    assert.equal(
      dom.window.document.activeElement,
      trigger,
      '关闭对话框后焦点必须归还给打开它的元素',
    );
    console.log('[dbg] focus restored ok');

    await act(async () => {
      root.unmount();
    });
    console.log('[dbg] unmounted');
  } finally {
    restore();
  }
});
