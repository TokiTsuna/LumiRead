import 'fake-indexeddb/auto';
import test from 'node:test';
import assert from 'node:assert/strict';
import type { JSDOM } from 'jsdom';
import type { Root } from 'react-dom/client';
import type { UIContextType } from '../../src/contexts/UIContext';

interface HotkeysHarness {
  dom: JSDOM;
  React: typeof import('react');
  ui: () => UIContextType;
  errors: string[];
  press: (key: string, init?: KeyboardEventInit) => Promise<void>;
  cleanup: () => Promise<void>;
}

async function mountHotkeysHarness(): Promise<HotkeysHarness> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><div id="root"></div><textarea></textarea>');
  const globals = {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
  };
  const previous = new Map(
    Object.keys(globals).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]),
  );
  for (const [key, value] of Object.entries(globals))
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });

  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { AppProviders } = await import('../../src/contexts/AppProviders');
  const { useHotkeys } = await import('../../src/hooks/useHotkeys');
  const { useUI } = await import('../../src/hooks/useUI');
  let uiValue!: UIContextType;

  function Harness() {
    useHotkeys();
    uiValue = useUI();
    return null;
  }

  const errors: string[] = [];
  dom.window.addEventListener('error', event => {
    errors.push(event.message);
    event.preventDefault();
  });

  const root: Root = createRoot(dom.window.document.getElementById('root')!);
  await React.act(async () => {
    root.render(React.createElement(AppProviders, null, React.createElement(Harness)));
  });
  await React.act(async () => {
    await new Promise(resolve => setTimeout(resolve, 100));
  });

  return {
    dom,
    React,
    errors,
    ui: () => uiValue,
    async press(key, init) {
      await React.act(async () => {
        dom.window.document.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', {
            key,
            bubbles: true,
            cancelable: true,
            ...init,
          }),
        );
      });
    },
    async cleanup() {
      await React.act(async () => root.unmount());
      dom.window.close();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

test('阅读快捷键接受 document 目标并在输入框和注册模态打开时保持隔离', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const initialTheme = harness.ui().settings.theme;
    await harness.press('t');
    assert.deepEqual(harness.errors, []);
    assert.notEqual(harness.ui().settings.theme, initialTheme);

    const afterToggle = harness.ui().settings.theme;
    await harness.React.act(async () => {
      harness.dom.window.document
        .querySelector('textarea')!
        .dispatchEvent(new harness.dom.window.KeyboardEvent('keydown', { key: 't', bubbles: true }));
    });
    assert.equal(harness.ui().settings.theme, afterToggle, '输入框内的字符快捷键必须被忽略');

    // B-33：模态隔离改由 UIContext 的注册表驱动，不再依赖 [data-modal] DOM 查询。
    let unregister = () => {};
    await harness.React.act(async () => {
      unregister = harness.ui().registerModal('settings-test');
    });
    await harness.press('t');
    assert.equal(harness.ui().settings.theme, afterToggle, '模态注册期间普通快捷键必须被隔离');
    assert.equal(harness.ui().isAnyModalOpen, true);

    // Escape 仍然放行：模态打开时 Escape 可以关闭设置面板。
    await harness.React.act(async () => {
      harness.ui().setIsSettingsOpen(true);
    });
    await harness.press('Escape');
    assert.equal(harness.ui().isSettingsOpen, false, '模态打开时 Escape 仍必须放行');

    // 注销后恢复：普通快捷键重新生效。
    await harness.React.act(async () => {
      unregister();
    });
    assert.equal(harness.ui().isAnyModalOpen, false);
    const beforeRestore = harness.ui().settings.theme;
    await harness.press('t');
    assert.notEqual(harness.ui().settings.theme, beforeRestore, '注销模态后快捷键必须恢复');
  } finally {
    await harness.cleanup();
  }
});

test('Ctrl+F 每次只发出一次聚焦请求，模态注册期间不请求', async () => {
  const harness = await mountHotkeysHarness();
  try {
    const requestBefore = harness.ui().searchFocusRequest;
    await harness.press('f', { ctrlKey: true });
    assert.equal(
      harness.ui().searchFocusRequest,
      requestBefore + 1,
      'Ctrl+F 每次按键只应发出一次聚焦请求（不能因双监听器重复处理）',
    );
    assert.equal(harness.ui().sidebarTab, 'search');
    assert.equal(harness.ui().isSidebarOpen, true);

    await harness.press('f', { ctrlKey: true });
    assert.equal(harness.ui().searchFocusRequest, requestBefore + 2, '连续按键不应叠加请求');

    let unregister = () => {};
    await harness.React.act(async () => {
      unregister = harness.ui().registerModal('mermaid-test');
    });
    const whileModal = harness.ui().searchFocusRequest;
    await harness.press('f', { ctrlKey: true });
    assert.equal(harness.ui().searchFocusRequest, whileModal, '模态注册期间 Ctrl+F 必须被隔离');

    await harness.React.act(async () => {
      unregister();
    });
    await harness.press('f', { ctrlKey: true });
    assert.equal(harness.ui().searchFocusRequest, whileModal + 1, '注销后 Ctrl+F 恢复单次请求');
    assert.deepEqual(harness.errors, []);
  } finally {
    await harness.cleanup();
  }
});
