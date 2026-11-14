import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import { installDomGlobals } from '../helpers/jsdom.ts';
import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import type { JSDOM } from 'jsdom';
import type { Root } from 'react-dom/client';
import type { UIContextType } from '../../src/contexts/UIContext';
import type { TextSelectionData } from '../../src/types/reader';

type ListenerLog = {
  resizeAdds: number;
  resizeRemoves: number;
  scrollAdds: number;
  scrollRemoves: number;
};

interface MenuHarness {
  dom: JSDOM;
  React: typeof import('react');
  ui: () => UIContextType;
  listeners: () => ListenerLog;
  cleanup: () => Promise<void>;
}

function emptyListenerLog(): ListenerLog {
  return { resizeAdds: 0, resizeRemoves: 0, scrollAdds: 0, scrollRemoves: 0 };
}

/**
 * C-31 regression harness: renders the real TextSelectionMenu under the real
 * AppProviders stack and counts window scroll/resize listener churn.
 *
 * Theme cycling changes the UI context value but must NOT recreate the menu's
 * `defaultOnClose` callback — the menu's scroll/resize grace-period effect
 * depends on that callback, so an unstable identity resets the 250ms window on
 * every unrelated UI change (and re-registers listeners on each one).
 */
async function mountMenuHarness(): Promise<MenuHarness> {
  const dom = (
    await installDomGlobals({
      globals: false,
      html: '<!doctype html><html><body><div id="root"></div></body></html>',
    })
  ).dom;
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
  for (const [key, value] of Object.entries(globals)) {
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
  }

  // Instrument window listener registration before React mounts so provider
  // effects and menu effects are both observed.
  const log = emptyListenerLog();
  const originalAdd = dom.window.addEventListener;
  const originalRemove = dom.window.removeEventListener;
  dom.window.addEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (type === 'resize') log.resizeAdds++;
    if (type === 'scroll') log.scrollAdds++;
    return originalAdd.call(dom.window, type as never, listener as never, options as never);
  } as unknown as typeof dom.window.addEventListener;
  dom.window.removeEventListener = function (
    type: string,
    listener: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    if (type === 'resize') log.resizeRemoves++;
    if (type === 'scroll') log.scrollRemoves++;
    return originalRemove.call(dom.window, type as never, listener as never, options as never);
  } as unknown as typeof dom.window.removeEventListener;

  const React = await import('react');
  const { createRoot } = await import('react-dom/client');
  const { AppProviders } = await import('../../src/contexts/AppProviders');
  const { TextSelectionMenu } = await import('../../src/components/TextSelectionMenu');
  const { useUI } = await import('../../src/hooks/useUI');
  let uiValue!: UIContextType;

  function Harness() {
    uiValue = useUI();
    return React.createElement(TextSelectionMenu, null);
  }

  const root: Root = trackReactRoot(createRoot(dom.window.document.getElementById('root')!));
  await React.act(async () => {
    root.render(React.createElement(AppProviders, null, React.createElement(Harness)));
  });
  // Let the UIProvider initial settings read settle so later updates are
  // compared against a real persisted baseline.
  await React.act(async () => {
    await clock.advance(80);
  });

  return {
    dom,
    React,
    ui: () => uiValue,
    listeners: () => ({ ...log }),
    async cleanup() {
      await React.act(async () => root.unmount());
      dom.window.addEventListener = originalAdd;
      dom.window.removeEventListener = originalRemove;
      dom.window.close();
      for (const [key, descriptor] of previous) {
        if (descriptor) Object.defineProperty(globalThis, key, descriptor);
        else Reflect.deleteProperty(globalThis, key);
      }
    },
  };
}

function makeSelection(): TextSelectionData {
  return {
    text: 'C-31 regression selection',
    rect: {
      top: 40,
      bottom: 60,
      left: 80,
      width: 120,
      height: 20,
    } as unknown as DOMRect,
  };
}

test('TextSelectionMenu 保留当前选区草稿，新选区重置批注编辑状态', async () => {
  const harness = await mountMenuHarness();
  try {
    await harness.React.act(async () => harness.ui().setTextSelection(makeSelection()));
    const noteButton = () =>
      harness.dom.window.document.querySelector<HTMLButtonElement>('[aria-label="写批注"]');
    await harness.React.act(async () => noteButton()?.click());
    const textarea = harness.dom.window.document.querySelector('textarea');
    assert.ok(textarea);
    const setValue = Object.getOwnPropertyDescriptor(
      harness.dom.window.HTMLTextAreaElement.prototype,
      'value',
    )?.set;
    assert.ok(setValue);
    await harness.React.act(async () => {
      setValue.call(textarea, '未提交草稿');
      textarea.dispatchEvent(new harness.dom.window.Event('input', { bubbles: true }));
    });
    await harness.React.act(async () => harness.ui().updateSettings({ theme: 'sepia' }));
    assert.equal(harness.dom.window.document.querySelector('textarea')?.value, '未提交草稿');

    await harness.React.act(async () =>
      harness.ui().setTextSelection({
        ...makeSelection(),
        text: '另一段选区',
      }),
    );
    assert.equal(harness.dom.window.document.querySelector('textarea'), null);
    await harness.React.act(async () => noteButton()?.click());
    assert.equal(harness.dom.window.document.querySelector('textarea')?.value, '');
  } finally {
    await harness.cleanup();
  }
});

test('C-31：UI 主题变化不重建 TextSelectionMenu 的 scroll/resize 监听', async () => {
  const harness = await mountMenuHarness();
  try {
    assert.deepEqual(
      harness.listeners(),
      emptyListenerLog(),
      '未选中文字时不应注册 scroll/resize 监听',
    );

    await harness.React.act(async () => {
      harness.ui().setTextSelection(makeSelection());
    });
    const afterOpen = harness.listeners();
    assert.equal(afterOpen.resizeAdds, 1, '工具栏打开时应注册一次 resize 监听');
    assert.equal(afterOpen.scrollAdds, 1, '工具栏打开时应注册一次 scroll 监听');

    // 主题切换会更新 UI context value；若 defaultOnClose 仍依赖整个 ui 对象，
    // 其引用变化会触发 effect cleanup + 重新注册（宽限期被重置）。
    await harness.React.act(async () => {
      harness.ui().updateSettings({ theme: 'sepia' });
    });
    assert.equal(harness.ui().settings.theme, 'sepia', '主题更新必须真实生效');
    const afterThemeChange = harness.listeners();
    assert.deepEqual(
      afterThemeChange,
      afterOpen,
      '主题变化不得重建菜单的 scroll/resize 监听（onClose 引用必须稳定）',
    );

    // 监听仍然可用：过了 250ms 宽限期后，窗口 scroll 应关闭工具栏。
    await harness.React.act(async () => {
      await clock.advance(280);
    });
    await harness.React.act(async () => {
      harness.dom.window.dispatchEvent(new harness.dom.window.Event('scroll'));
    });
    assert.equal(harness.ui().textSelection, null, '主题变化后宽限期结束的 scroll 仍应关闭工具栏');
  } finally {
    await harness.cleanup();
  }
});

test('C-31：关闭工具栏会释放 scroll/resize 监听', async () => {
  const harness = await mountMenuHarness();
  try {
    await harness.React.act(async () => {
      harness.ui().setTextSelection(makeSelection());
    });
    await harness.React.act(async () => {
      harness.ui().setTextSelection(null);
    });
    const listeners = harness.listeners();
    assert.equal(listeners.resizeAdds, listeners.resizeRemoves, 'resize 监听必须成对注册/释放');
    assert.equal(listeners.scrollAdds, listeners.scrollRemoves, 'scroll 监听必须成对注册/释放');
  } finally {
    await harness.cleanup();
  }
});
