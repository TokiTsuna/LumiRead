import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import type { UIContextType } from '../../src/contexts/UIContext.tsx';
import type { ReaderSettings } from '../../src/types/reader.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import { installDomGlobals } from '../helpers/jsdom.ts';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { createDomHarness, mockFocusableLayout } from '../helpers/jsdomHarness';
import { HelpModal } from '@/components/HelpModal';
import { SettingsModal } from '@/components/SettingsModal';
import { MermaidModal } from '@/components/MermaidModal';
import { DeleteConfirmDialog } from '@/components/sidebar/DeleteConfirmDialog';

interface JsdomHarness {
  dom: import('jsdom').JSDOM;
  restore: () => void;
}

async function setupJsdom(): Promise<JsdomHarness> {
  const harness = await installDomGlobals();
  mockFocusableLayout(harness.document);
  return harness;
}

/** 只填 SettingsModal 用得到的字段；其余字段保持形状齐全以满足 context 类型。 */
function makeMockUi(settings: ReaderSettings): UIContextType {
  return {
    settings,
    updateSettings: async () => {},
    resetSettings: async () => {},
    cycleTheme: () => {},
    sidebarTab: 'toc',
    setSidebarTab: () => {},
    sidebarWidth: 288,
    setSidebarWidth: () => {},
    isSidebarOpen: true,
    setIsSidebarOpen: () => {},
    isSettingsOpen: true,
    setIsSettingsOpen: () => {},
    isHelpOpen: false,
    setIsHelpOpen: () => {},
    isFullscreen: false,
    setIsFullscreen: () => {},
    toggleFullscreen: () => {},
    isZenMode: false,
    setIsZenMode: () => {},
    toggleZenMode: () => {},
    isBossVeilOpen: false,
    setIsBossVeilOpen: () => {},
    toggleBossVeil: () => {},
    isSkimMode: false,
    setIsSkimMode: () => {},
    toggleSkimMode: () => {},
    textSelection: null,
    setTextSelection: () => {},
    searchFocusRequest: 0,
    requestSearchFocus: () => {},
    registerModal: () => () => {},
    isTopModal: () => true,
    isAnyModalOpen: true,
    registerViewport: () => () => {},
    getViewport: () => null,
    navigatePage: () => {},
  };
}

/** 对话框内可聚焦元素（与生产实现的 selector 一致，独立抄写以验证行为而非实现）。 */
function focusables(panel: Element): HTMLElement[] {
  return Array.from(
    panel.querySelectorAll<HTMLElement>(
      'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
    ),
  ).filter(element => !element.closest('[hidden], [aria-hidden="true"], [inert]'));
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
  mockFocusableLayout(harness.document);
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
    const panel = harness.document.querySelector<HTMLElement>('[role="dialog"]');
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
    const backdrop = harness.document.querySelector<HTMLElement>('[data-modal="help"]')!;
    await harness.run(() => backdrop.click());
    assert.equal(closeCalls, 3, '点击遮罩暗区关闭帮助');
    try {
      await renderModal(false);
      assert.equal(backdrop.getAttribute('data-exiting'), 'true');
      assertSameElement(harness.document.activeElement, last, '退出动画期间焦点留在帮助面板');
      await harness.run(() => t.mock.timers.tick(1000));
    } finally {
      await clock.advance(0);
    }
    assert.equal(harness.document.querySelector('[role="dialog"]'), null);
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
    const root = trackReactRoot(createRoot(container));

    await act(async () => {
      root.render(
        React.createElement(
          UIContext.Provider,
          { value: makeMockUi(DEFAULT_SETTINGS) },
          React.createElement(SettingsModal, { isOpen: true, onClose: () => {} }),
        ),
      );
    });

    const panel = dom.window.document.querySelector('[role="dialog"]');
    assert.ok(panel, 'SettingsModal 内层面板必须带 role="dialog"');
    assert.equal(panel.getAttribute('aria-modal'), 'true', '必须声明 aria-modal="true"');
    assert.equal(panel.getAttribute('tabindex'), '-1', '面板需可编程聚焦（tabIndex=-1）');

    const labelledby = panel.getAttribute('aria-labelledby');
    assert.ok(labelledby, '必须通过 aria-labelledby 关联标题');
    const title = dom.window.document.getElementById(labelledby);
    assert.ok(title, 'aria-labelledby 必须指向真实存在的标题元素');
    assert.equal(title.tagName, 'H2');
    assert.match(title.textContent ?? '', /阅读器设置/);

    // 初始焦点移入对话框（面板本身），而不是留在打开按钮上
    assertSameElement(dom.window.document.activeElement, panel, '打开后初始焦点必须移入对话框面板');

    // Tab 选中态与当前设置面板对应
    const tabButtons = Array.from(panel.querySelectorAll('[role=tablist] [role=tab]'));
    assert.deepEqual(
      tabButtons.map(button => button.textContent?.trim()),
      [
        '排版与版式',
        '外观与主题',
        '语音与朗读',
        '专注阅读',
        '快捷键指南',
        '数据与备份',
        '扩展与联网',
      ],
    );
    const activeTabButton = tabButtons.find(b => b.getAttribute('aria-selected') === 'true');
    assert.ok(activeTabButton, '当前 tab 必须是唯一选中的 tab');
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
    const root = trackReactRoot(createRoot(container));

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

    const panel = dom.window.document.querySelector('[role="dialog"]');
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
      dom.window.document.querySelector<HTMLButtonElement>('button[title="放大 (+)"]')!.click();
    });
    assert.equal(closeCalls, 0, '点击面板内容、图表及工具按钮不得关闭');
    await act(async () => {
      dom.window.document.querySelector<HTMLElement>('[data-modal="mermaid"]')!.click();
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
    const wrapper = dom.window.document.querySelector('[data-modal="mermaid"]');
    assert.equal(wrapper?.getAttribute('data-modal'), 'mermaid', 'data-modal 标记必须保留');

    // 真实关闭路径：isOpen=false 先提交退出态，退出计时器到期后才卸载并归还焦点。
    //
    // 关键：act 会把 render 推迟到回调结束才提交。若在同一次 act 里 sleep，退出
    // 计时器此时尚未被安排（usePresence 的 effect 还没跑），sleep 多久都不会触发，
    // 对话框永远不卸载——这正是此前“测试挂死”的根因。这里把提交与计时器推进拆成
    // 两次 act，并用假时钟推进退出计时器，不做任何真实等待。
    try {
      await act(async () => {
        renderModal(false);
      });
      assert.equal(
        dom.window.document.querySelector('[data-modal="mermaid"]')?.getAttribute('data-exiting'),
        'true',
        '关闭后应先进入退出态并保留挂载，供退出动画播放',
      );
      await act(async () => {
        // tick 足够长以覆盖 usePresence 的退出时长（默认 120ms），不依赖其精确值。
        t.mock.timers.tick(1000);
      });
    } finally {
      await clock.advance(0);
    }

    const dialogAfterClose = dom.window.document.querySelector('[role="dialog"]');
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

/** 为需要 useHotkeys（依赖全局 Element）的集成测试补充 Element 全局并自动清理。 */
async function createProviderDomHarness() {
  const harness = await createDomHarness();
  mockFocusableLayout(harness.document);
  const previousElement = Object.getOwnPropertyDescriptor(globalThis, 'Element');
  Object.defineProperty(globalThis, 'Element', {
    value: harness.window.Element,
    configurable: true,
    writable: true,
  });

  return {
    ...harness,
    async close() {
      try {
        await harness.close();
      } finally {
        if (previousElement) {
          Object.defineProperty(globalThis, 'Element', previousElement);
        } else {
          Reflect.deleteProperty(globalThis, 'Element');
        }
      }
    },
  };
}

function makeMinimalTtsContext(): import('@/contexts/TTSContext').TTSContextType {
  return {
    ttsState: {
      isPlaying: false,
      isPaused: false,
      currentText: '',
      progress: 0,
      currentSentence: '',
      currentSentenceIndex: 0,
      totalSentences: 0,
    },
    isPreparingText: false,
    voices: [],
    startReading: () => {},
    startFromCurrentPosition: () => {},
    readingPosition: null,
    speakSample: () => {},
    toggleTts: () => {},
    togglePlayPause: () => {},
    pause: () => {},
    resume: () => {},
    stop: () => {},
    nextSentence: () => {},
    prevSentence: () => {},
    setRate: () => {},
    setPitch: () => {},
    setVoiceByName: () => {},
  };
}

function dispatchWindowKey(
  dom: import('jsdom').JSDOM,
  key: string,
  target?: EventTarget,
): KeyboardEvent {
  const event = new dom.window.KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
  });
  (target ?? dom.window.document).dispatchEvent(event);
  return event;
}

test('DeleteConfirmDialog 打开时注册模态隔离全局热键（t/m），关闭与卸载后恢复并支持 Escape 与焦点归还', async () => {
  const harness = await createProviderDomHarness();
  try {
    const React = await import('react');
    const { UIProvider } = await import('@/contexts/UIContext');
    const { TTSContext } = await import('@/contexts/TTSContext');
    const { useUI } = await import('@/hooks/useUI');
    const { useHotkeys } = await import('@/hooks/useHotkeys');

    const trigger = harness.document.createElement('button');
    trigger.type = 'button';
    trigger.textContent = '删除条目';
    harness.document.body.append(trigger);
    trigger.focus();

    let uiApi!: import('@/contexts/UIContext').UIContextType;
    let cancelCalls = 0;

    function HotkeyProbe({
      open,
      mounted,
      onCancel,
    }: {
      open: boolean;
      mounted: boolean;
      onCancel: () => void;
    }) {
      useHotkeys();
      uiApi = useUI();
      if (!mounted) return null;
      return React.createElement(DeleteConfirmDialog, {
        open,
        title: '删除书籍',
        message: '确定要删除《测试之书》吗？',
        onConfirm: () => {},
        onCancel,
      });
    }

    const renderState = async (open: boolean, mounted = true) => {
      await harness.render(
        React.createElement(
          UIProvider,
          null,
          React.createElement(
            TTSContext.Provider,
            { value: makeMinimalTtsContext() },
            React.createElement(HotkeyProbe, {
              open,
              mounted,
              onCancel: () => {
                cancelCalls += 1;
              },
            }),
          ),
        ),
      );
    };

    await renderState(false);
    // 等待 UIProvider 初始从 fake-indexeddb 读取设置完成，避免后续状态更新落出 act。
    await harness.run(() => clock.advance(40));

    assert.equal(uiApi.isAnyModalOpen, false, '未打开确认框时 isAnyModalOpen 应为 false');
    const themeBeforeOpen = uiApi.settings.theme;
    const sidebarBeforeOpen = uiApi.isSidebarOpen;
    await harness.run(() => dispatchWindowKey(harness.dom, 't'));
    await harness.run(() => dispatchWindowKey(harness.dom, 'm'));
    assert.notEqual(uiApi.settings.theme, themeBeforeOpen, '关闭态按 t 应切换主题');
    assert.equal(uiApi.isSidebarOpen, !sidebarBeforeOpen, '关闭态按 m 应切换侧栏');

    const themeWhileOpen = uiApi.settings.theme;
    const sidebarWhileOpen = uiApi.isSidebarOpen;

    await renderState(true);
    assert.equal(
      uiApi.isAnyModalOpen,
      true,
      '打开 DeleteConfirmDialog 必须置 isAnyModalOpen 为 true',
    );
    const panel = harness.document.querySelector<HTMLElement>('[role="dialog"]');
    assert.ok(panel, 'DeleteConfirmDialog 必须渲染 dialog');
    assert.equal(panel.parentElement?.parentElement === harness.document.body, true);
    assert.equal(panel.classList.contains('theme-surface'), true);
    assert.equal(panel.classList.contains('bg-theme-paper-bg'), false);
    assert.equal(panel.parentElement?.classList.contains('theme-overlay'), true);
    assert.equal(panel.tabIndex, -1, 'dialog 容器必须设置 tabIndex=-1');

    const cancelButton = Array.from(panel.querySelectorAll('button')).find(
      button => (button.textContent ?? '').trim() === '取消',
    );
    assert.ok(cancelButton);
    assertSameElement(
      harness.document.activeElement,
      cancelButton,
      '打开时初始焦点必须落在取消按钮',
    );

    await harness.run(() => dispatchWindowKey(harness.dom, 't', cancelButton));
    await harness.run(() => dispatchWindowKey(harness.dom, 'm', cancelButton));
    assert.equal(uiApi.settings.theme, themeWhileOpen, '确认框打开时按 t 不得穿透切换主题');
    assert.equal(uiApi.isSidebarOpen, sidebarWhileOpen, '确认框打开时按 m 不得穿透开关侧栏');

    const escapeEvent = await harness.run(() => dispatchWindowKey(harness.dom, 'Escape', panel));
    assert.equal(escapeEvent.defaultPrevented, true);
    assert.equal(cancelCalls, 1, 'Escape 仍须触发 onCancel');

    await renderState(false);
    assert.equal(uiApi.isAnyModalOpen, false, '关闭后必须注销模态注册');
    assertSameElement(harness.document.activeElement, trigger, '关闭后必须归还来源焦点');

    await harness.run(() => dispatchWindowKey(harness.dom, 't'));
    await harness.run(() => dispatchWindowKey(harness.dom, 'm'));
    assert.notEqual(uiApi.settings.theme, themeWhileOpen, '关闭确认框后 t 必须恢复生效');
    assert.equal(uiApi.isSidebarOpen, !sidebarWhileOpen, '关闭确认框后 m 必须恢复生效');

    // 打开期间组件直接卸载时，也必须自动注销模态并归还焦点。
    await renderState(true, true);
    assert.equal(uiApi.isAnyModalOpen, true);
    await renderState(true, false);
    assert.equal(uiApi.isAnyModalOpen, false, '打开期间卸载确认框也必须注销模态');
    assertSameElement(harness.document.activeElement, trigger, '卸载后必须归还来源焦点');
  } finally {
    await harness.close();
  }
});

test('叠加 SettingsModal 与 HelpModal 时 Escape 按打开顺序逆序关闭', async () => {
  const harness = await createProviderDomHarness();
  try {
    const React = await import('react');
    const { UIContext, UIProvider } = await import('@/contexts/UIContext');
    let ui!: UIContextType;
    function Dialogs() {
      ui = React.useContext(UIContext)!;
      return React.createElement(
        React.Fragment,
        null,
        React.createElement(HelpModal),
        React.createElement(SettingsModal),
      );
    }
    await harness.render(React.createElement(UIProvider, null, React.createElement(Dialogs)));
    await harness.run(() => ui.setIsSettingsOpen(true));
    const settingsPanel = harness.document.querySelector('[data-modal="settings"] [role="dialog"]');
    await harness.run(() => ui.setIsHelpOpen(true));
    assert.equal(ui.isTopModal('help'), true);
    const escape = () => dispatchWindowKey(harness.dom, 'Escape');
    assert.equal((await harness.run(escape)).defaultPrevented, true);
    assert.equal(ui.isHelpOpen, false);
    assert.equal(ui.isSettingsOpen, true);
    await harness.run(escape);
    assert.equal(ui.isSettingsOpen, true, '顶层退场期间 Escape 不得关闭下层');
    await harness.run(() => clock.advance(120));
    assertSameElement(harness.document.activeElement, settingsPanel, '焦点回到下一层弹窗');
    assert.equal(ui.isTopModal('settings'), true);
    assert.equal((await harness.run(escape)).defaultPrevented, true);
    assert.equal(ui.isSettingsOpen, false);
  } finally {
    await harness.close();
  }
});

test('DeleteConfirmDialog 内连续按 Tab / Shift+Tab 焦点仅在「取消」和「删除」按钮之间循环', async () => {
  const harness = await createDomHarness();
  mockFocusableLayout(harness.document);
  try {
    const React = await import('react');
    const outsideBefore = harness.document.createElement('button');
    outsideBefore.textContent = '外部前置按钮';
    const trigger = harness.document.createElement('button');
    trigger.textContent = '删除触发器';
    const outsideAfter = harness.document.createElement('button');
    outsideAfter.textContent = '外部后置按钮';
    harness.document.body.append(outsideBefore, trigger, outsideAfter);
    trigger.focus();

    await harness.render(
      React.createElement(DeleteConfirmDialog, {
        open: true,
        title: '删除批注',
        message: '确认删除该批注？',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );

    const panel = harness.document.querySelector<HTMLElement>('[role="dialog"]')!;
    assert.ok(panel);
    const buttons = focusables(panel);
    assert.equal(buttons.length, 2, 'DeleteConfirmDialog 内只有「取消」与「删除」两个可聚焦按钮');
    const [cancelButton, confirmButton] = buttons;
    assert.equal((cancelButton.textContent ?? '').trim(), '取消');
    assert.equal((confirmButton.textContent ?? '').trim(), '删除');
    assertSameElement(harness.document.activeElement, cancelButton, '初始焦点落在取消按钮');

    // jsdom 不模拟非拦截态 Tab 的浏览器默认移动；封装步进辅助验证：
    // 边界处由焦点陷阱 preventDefault 并首尾环绕，中间步进放行浏览器默认切焦且不逃逸出面板。
    const stepTab = async (shiftKey: boolean) => {
      const active = harness.document.activeElement as HTMLElement;
      let event!: KeyboardEvent;
      await harness.run(() => {
        event = new harness.window.KeyboardEvent('keydown', {
          key: 'Tab',
          shiftKey,
          bubbles: true,
          cancelable: true,
        });
        active.dispatchEvent(event);
      });
      if (!event.defaultPrevented) {
        const index = buttons.indexOf(active);
        const nextIndex = shiftKey
          ? (index - 1 + buttons.length) % buttons.length
          : (index + 1) % buttons.length;
        buttons[nextIndex].focus();
      }
    };

    const forwardVisited: HTMLElement[] = [];
    for (let i = 0; i < 6; i += 1) {
      await stepTab(false);
      const current = harness.document.activeElement as HTMLElement;
      assert.equal(panel.contains(current), true, '连续 Tab 焦点不得逃逸到外部元素');
      forwardVisited.push(current);
    }
    assert.deepEqual(
      forwardVisited.map(el => (el.textContent ?? '').trim()),
      ['删除', '取消', '删除', '取消', '删除', '取消'],
      '连续 Tab 必须在「取消」与「删除」之间严格循环',
    );

    const backwardVisited: HTMLElement[] = [];
    for (let i = 0; i < 6; i += 1) {
      await stepTab(true);
      const current = harness.document.activeElement as HTMLElement;
      assert.equal(panel.contains(current), true, '连续 Shift+Tab 焦点不得逃逸到外部元素');
      backwardVisited.push(current);
    }
    assert.deepEqual(
      backwardVisited.map(el => (el.textContent ?? '').trim()),
      ['删除', '取消', '删除', '取消', '删除', '取消'],
      '连续 Shift+Tab 必须在「取消」与「删除」之间逆向循环',
    );

    // 焦点直接停在 dialog 容器本身时，Tab / Shift+Tab 同样收拢在两个按钮内。
    panel.focus();
    await harness.run(() => dispatchTab(harness.dom, panel, false));
    assertSameElement(harness.document.activeElement, cancelButton, '面板上按 Tab 进入取消按钮');
    panel.focus();
    await harness.run(() => dispatchTab(harness.dom, panel, true));
    assertSameElement(
      harness.document.activeElement,
      confirmButton,
      '面板上按 Shift+Tab 进入删除按钮',
    );

    await harness.render(
      React.createElement(DeleteConfirmDialog, {
        open: false,
        title: '删除批注',
        message: '确认删除该批注？',
        onConfirm: () => {},
        onCancel: () => {},
      }),
    );
    assertSameElement(harness.document.activeElement, trigger, '关闭后归还焦点到删除触发器');
  } finally {
    await harness.close();
  }
});

test('4 个模态框在有无 UIProvider 包裹下均具备完整焦点陷阱、模态注册与退出时序', async t => {
  type ModalKind = 'help' | 'mermaid' | 'settings' | 'delete-confirm';
  const modalKinds: ModalKind[] = ['help', 'mermaid', 'settings', 'delete-confirm'];

  for (const withProvider of [true, false]) {
    for (const kind of modalKinds) {
      const harness = await createProviderDomHarness();
      try {
        const React = await import('react');
        const { UIContext, UIProvider } = await import('@/contexts/UIContext');

        const trigger = harness.document.createElement('button');
        trigger.type = 'button';
        trigger.textContent = `触发-${kind}`;
        harness.document.body.append(trigger);
        trigger.focus();

        let uiApi: import('@/contexts/UIContext').UIContextType | null = null;
        const closeCalls: string[] = [];

        function ModalHost({ isOpen }: { isOpen: boolean }) {
          uiApi = React.useContext(UIContext) ?? null;
          const onClose = () => closeCalls.push(kind);

          switch (kind) {
            case 'help':
              return React.createElement(HelpModal, withProvider ? undefined : { isOpen, onClose });
            case 'mermaid':
              return React.createElement(MermaidModal, {
                isOpen,
                onClose,
                svgHtml: '<svg xmlns="http://www.w3.org/2000/svg"><text>M</text></svg>',
                code: 'graph TD; A-->B;',
              });
            case 'settings':
              return React.createElement(
                SettingsModal,
                withProvider ? undefined : { isOpen, onClose },
              );
            case 'delete-confirm':
              return React.createElement(DeleteConfirmDialog, {
                open: isOpen,
                title: '确认删除',
                message: '此操作不可恢复',
                onConfirm: () => {},
                onCancel: onClose,
              });
          }
        }

        const renderHost = async (isOpen: boolean) => {
          const content = React.createElement(ModalHost, { isOpen });
          await harness.render(
            withProvider ? React.createElement(UIProvider, null, content) : content,
          );
        };

        await renderHost(false);
        if (withProvider) {
          await harness.run(() => clock.advance(40));
          assert.equal(uiApi!.isAnyModalOpen, false, `${kind} 打开前 isAnyModalOpen 应为 false`);
        }

        // 打开模态
        if (withProvider && (kind === 'help' || kind === 'settings')) {
          await harness.run(() => {
            if (kind === 'help') uiApi!.setIsHelpOpen(true);
            else uiApi!.setIsSettingsOpen(true);
          });
        } else {
          await renderHost(true);
        }

        if (withProvider) {
          assert.equal(uiApi!.isAnyModalOpen, true, `${kind} 在 UIProvider 下必须注册模态`);
        }

        const panel = harness.document.querySelector<HTMLElement>('[role="dialog"]');
        assert.ok(panel, `${kind}(provider=${withProvider}) 必须渲染 dialog`);
        const elements = focusables(panel);
        assert.ok(elements.length >= 2, `${kind} 应包含至少两个可聚焦按钮`);
        const first = elements[0];
        const last = elements[elements.length - 1];

        const expectedInitialFocus = kind === 'delete-confirm' ? first : panel;
        assertSameElement(
          harness.document.activeElement,
          expectedInitialFocus,
          `${kind}(provider=${withProvider}) 打开后初始焦点正确`,
        );

        last.focus();
        await harness.run(() => dispatchTab(harness.dom, last, false));
        assertSameElement(
          harness.document.activeElement,
          first,
          `${kind}(provider=${withProvider}) 末项按 Tab 环绕回首项`,
        );

        first.focus();
        await harness.run(() => dispatchTab(harness.dom, first, true));
        assertSameElement(
          harness.document.activeElement,
          last,
          `${kind}(provider=${withProvider}) 首项按 Shift+Tab 环绕回末项`,
        );

        // 关闭模态并验证退出动画时序 / 注销 / 焦点归还
        const hasPresenceExit = kind !== 'delete-confirm';
        try {
          if (withProvider && (kind === 'help' || kind === 'settings')) {
            await harness.run(() => {
              if (kind === 'help') uiApi!.setIsHelpOpen(false);
              else uiApi!.setIsSettingsOpen(false);
            });
          } else {
            await renderHost(false);
          }

          if (hasPresenceExit) {
            const wrapper = harness.document.querySelector<HTMLElement>(`[data-modal="${kind}"]`);
            assert.equal(
              wrapper?.getAttribute('data-exiting'),
              'true',
              `${kind}(provider=${withProvider}) 退出动画期间应保留挂载`,
            );
            if (withProvider) {
              assert.equal(
                uiApi!.isAnyModalOpen,
                true,
                `${kind} 退出动画期间尚未卸载，应维持模态注册`,
              );
            }
            await harness.run(() => t.mock.timers.tick(1000));
          }
        } finally {
          if (hasPresenceExit) {
            await clock.advance(0);
          }
        }

        assert.equal(
          harness.document.querySelector('[role="dialog"]'),
          null,
          `${kind}(provider=${withProvider}) 关闭后 dialog 必须卸载`,
        );
        if (withProvider) {
          assert.equal(uiApi!.isAnyModalOpen, false, `${kind} 卸载后必须注销模态`);
        }
        assertSameElement(
          harness.document.activeElement,
          trigger,
          `${kind}(provider=${withProvider}) 关闭后必须归还焦点`,
        );
      } finally {
        await harness.close();
      }
    }
  }
});
