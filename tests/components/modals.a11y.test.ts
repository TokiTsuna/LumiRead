import test from 'node:test';
import assert from 'node:assert/strict';
import { createDomHarness } from '../helpers/jsdomHarness';
import { HelpModal } from '@/components/HelpModal';
import { SettingsModal } from '@/components/SettingsModal';
import { MermaidModal } from '@/components/MermaidModal';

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

function describeElement(el: Element | null): string {
  if (el === null) return 'null';
  const text = (el.textContent ?? '').trim().slice(0, 24);
  return `<${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}>${text ? ` "${text}"` : ''}`;
}

/**
 * 断言两个元素是同一个节点。
 *
 * 不要直接 `assert.equal(实际元素, 期望元素)`：node:assert 在失败时会对实参做
 * 深度序列化，DOM 节点会把整棵 DOM / 所属 window 递归展开（实测可膨胀到 GB 级
 * 内存并长时间占满 CPU，表现为整条测试套件“挂死”）。这里只比较布尔值，并在
 * 失败消息里给出可读的元素描述。
 */
function assertSameElement(
  actual: Element | null,
  expected: Element | null,
  message = '元素必须是同一个节点',
): void {
  assert.equal(
    actual === expected,
    true,
    `${message}（实际：${describeElement(actual)}，期望：${describeElement(expected)}）`,
  );
}

test('HelpModal 具备 dialog 语义、Tab 焦点陷阱、遮罩关闭与退出后焦点归还', async t => {
  const harness = await createDomHarness();
  try {
    const React = await import('react');
    const { UIContext } = await import('@/contexts/UIContext');
    const { DEFAULT_SETTINGS } = await import('@/services/storage');
    const trigger = harness.document.createElement('button');
    trigger.textContent = '打开帮助';
    harness.document.body.append(trigger);
    trigger.focus();
    let closeCalls = 0;
    const renderModal = (isHelpOpen: boolean) =>
      harness.render(
        React.createElement(
          UIContext.Provider,
          {
            value: {
              ...makeMockUi(DEFAULT_SETTINGS),
              isHelpOpen,
              setIsHelpOpen: (open: boolean) => {
                assert.equal(open, false);
                closeCalls += 1;
              },
            },
          },
          React.createElement(HelpModal),
        ),
      );

    await renderModal(true);
    const panel = harness.container.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(panel, '帮助面板必须声明 dialog 语义');
    assert.equal(panel.getAttribute('aria-modal'), 'true');
    assert.equal(panel.tabIndex, -1);
    const titleId = panel.getAttribute('aria-labelledby');
    assert.ok(titleId);
    const title = harness.document.getElementById(titleId);
    assert.equal(title?.textContent, '快捷键指南');
    assertSameElement(harness.document.activeElement, panel, '打开时聚焦帮助面板');
    const elements = focusables(panel);
    assert.equal(elements.length, 2);
    assert.equal(elements[0].getAttribute('aria-label'), '关闭帮助');
    const first = elements[0];
    const last = elements[elements.length - 1];
    await harness.run(() => dispatchTab(harness.dom, panel));
    assertSameElement(harness.document.activeElement, first, '面板上的 Tab 移入首个控件');
    await harness.run(() => dispatchTab(harness.dom, first, true));
    assertSameElement(harness.document.activeElement, last, 'Shift+Tab 环绕到末个控件');
    await harness.run(() => dispatchTab(harness.dom, last));
    assertSameElement(harness.document.activeElement, first, 'Tab 环绕到首个控件');
    panel.focus();
    await harness.run(() => dispatchTab(harness.dom, panel, true));
    assertSameElement(harness.document.activeElement, last, '面板上的 Shift+Tab 移入末个控件');

    await harness.run(() => title!.click());
    assert.equal(closeCalls, 0, '点击帮助内容不关闭');
    await harness.run(() => first.click());
    await harness.run(() => last.click());
    assert.equal(closeCalls, 2, '两个关闭按钮均可关闭');
    const backdrop = harness.container.querySelector<HTMLElement>('[data-modal="help"]')!;
    await harness.run(() => backdrop.click());
    assert.equal(closeCalls, 3, '点击遮罩暗区关闭帮助');

    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      await renderModal(false);
      assert.equal(backdrop.getAttribute('data-exiting'), 'true');
      assertSameElement(harness.document.activeElement, last, '退出动画期间焦点留在帮助面板');
      await harness.run(() => t.mock.timers.tick(1000));
    } finally {
      t.mock.timers.reset();
    }
    assert.equal(harness.container.querySelector('[role="dialog"]'), null);
    assertSameElement(harness.document.activeElement, trigger, '关闭后归还来源焦点');
    await renderModal(true);
    await harness.unmount();
    assertSameElement(harness.document.activeElement, trigger, '打开期间卸载也归还来源焦点');
  } finally {
    await harness.close();
  }
});

test('[B-36] SettingsModal 具备 dialog 语义、初始焦点、Tab 首尾循环与关闭焦点归还', async () => {
  const { dom, restore } = await setupJsdom();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { UIContext } = await import('../../src/contexts/UIContext.tsx');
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
    assertSameElement(dom.window.document.activeElement, panel, '打开后初始焦点必须移入对话框面板');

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
    assertSameElement(dom.window.document.activeElement, last);
    await act(async () => {
      dispatchTab(dom, last);
    });
    assertSameElement(
      dom.window.document.activeElement,
      first,
      'Tab 越过最后一个元素必须环绕到第一个元素',
    );

    // Shift+Tab 在首个元素上环绕到末个
    first.focus();
    await act(async () => {
      dispatchTab(dom, first, true);
    });
    assertSameElement(
      dom.window.document.activeElement,
      last,
      'Shift+Tab 越过第一个元素必须环绕到最后一个元素',
    );

    // 关闭（卸载）后焦点归还给打开按钮
    await act(async () => {
      root.unmount();
    });
    assertSameElement(
      dom.window.document.activeElement,
      trigger,
      '关闭对话框后焦点必须归还给打开它的元素',
    );
  } finally {
    restore();
  }
});

test('[B-36] MermaidModal 具备 dialog 语义、Tab 首尾循环、Escape 关闭与焦点归还', async t => {
  const { dom, restore } = await setupJsdom();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;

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

    await act(async () => {
      renderModal(true);
    });

    const panel = container.querySelector('[role="dialog"]');
    assert.ok(panel, 'MermaidModal 内层面板必须带 role="dialog"');
    assert.equal(panel.getAttribute('aria-modal'), 'true');
    const labelledby = panel.getAttribute('aria-labelledby');
    assert.ok(labelledby);
    const title = dom.window.document.getElementById(labelledby);
    assert.ok(title, 'aria-labelledby 必须指向真实标题');
    assert.equal(title.tagName, 'H2', 'Mermaid 标题必须升级为 h2');
    assert.match(title.textContent ?? '', /Mermaid 矢量图表查看器/);

    assertSameElement(dom.window.document.activeElement, panel, '打开后初始焦点必须移入对话框面板');

    // Tab 环绕
    const elements = focusables(panel);
    assert.ok(elements.length > 1);
    const first = elements[0];
    const last = elements[elements.length - 1];
    last.focus();
    await act(async () => {
      dispatchTab(dom, last);
    });
    assertSameElement(dom.window.document.activeElement, first, 'Tab 必须环绕回第一个元素');
    first.focus();
    await act(async () => {
      dispatchTab(dom, first, true);
    });
    assertSameElement(dom.window.document.activeElement, last, 'Shift+Tab 必须环绕到最后一个元素');

    await act(async () => {
      title.click();
      panel.querySelector<HTMLElement>('[data-lumi-diagram]')!.click();
      container.querySelector<HTMLButtonElement>('button[title="放大 (+)"]')!.click();
    });
    assert.equal(closeCalls, 0, '点击面板内容、图表及工具按钮不得关闭');
    await act(async () => {
      container.querySelector<HTMLElement>('[data-modal="mermaid"]')!.click();
    });
    assert.equal(closeCalls, 1, '点击遮罩暗区必须关闭 MermaidModal');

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
    assert.equal(closeCalls, 2, 'Escape 必须调用既有 onClose');

    // 保留 dialog 打开前的既有标记：data-modal 供 useHotkeys 隔离阅读器快捷键。
    const wrapper = container.firstElementChild;
    assert.equal(wrapper?.getAttribute('data-modal'), 'mermaid', 'data-modal 标记必须保留');

    // 真实关闭路径：isOpen=false 先提交退出态，退出计时器到期后才卸载并归还焦点。
    //
    // 关键：act 会把 render 推迟到回调结束才提交。若在同一次 act 里 sleep，退出
    // 计时器此时尚未被安排（usePresence 的 effect 还没跑），sleep 多久都不会触发，
    // 对话框永远不卸载——这正是此前“测试挂死”的根因。这里把提交与计时器推进拆成
    // 两次 act，并用假时钟推进退出计时器，不做任何真实等待。
    t.mock.timers.enable({ apis: ['setTimeout'] });
    try {
      await act(async () => {
        renderModal(false);
      });
      assert.equal(
        container.firstElementChild?.getAttribute('data-exiting'),
        'true',
        '关闭后应先进入退出态并保留挂载，供退出动画播放',
      );
      await act(async () => {
        // tick 足够长以覆盖 usePresence 的退出时长（默认 120ms），不依赖其精确值。
        t.mock.timers.tick(1000);
      });
    } finally {
      t.mock.timers.reset();
    }

    const dialogAfterClose = container.querySelector('[role="dialog"]');
    assert.equal(
      dialogAfterClose === null,
      true,
      `退出动画结束后对话框应被卸载（实际仍挂载：${describeElement(dialogAfterClose)}）`,
    );
    assertSameElement(
      dom.window.document.activeElement,
      trigger,
      '关闭对话框后焦点必须归还给打开它的元素',
    );

    await act(async () => {
      root.unmount();
    });
  } finally {
    restore();
  }
});
