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

test('[B-37] ToastHost 首帧即挂载 status/alert 两条常驻 live region，消息文本出现且卸载后订阅移除', async () => {
  const { dom, restore } = await setupJsdom();

  try {
    const React = (await import('react')).default;
    const { createRoot } = await import('react-dom/client');
    const { act } = React;
    const { ToastHost } = await import('../../src/components/ToastHost.tsx');
    const { showToast, getToastListenerCount } = await import('../../src/utils/toastBus.ts');

    const baselineListeners = getToastListenerCount();
    const container = dom.window.document.createElement('div');
    dom.window.document.body.appendChild(container);
    const root = createRoot(container);

    // 1. 首帧（无消息）也必须存在两条 live region，且不得隐藏空容器
    await act(async () => {
      root.render(React.createElement(ToastHost));
    });

    const statusRegion = container.querySelector<HTMLElement>('[role="status"]');
    const alertRegion = container.querySelector<HTMLElement>('[role="alert"]');
    assert.ok(statusRegion, '无消息时 role=status live region 必须常驻');
    assert.ok(alertRegion, '无消息时 role=alert live region 必须常驻');
    assert.equal(statusRegion.getAttribute('aria-live'), 'polite');
    assert.equal(alertRegion.getAttribute('aria-live'), 'assertive');
    assert.equal(statusRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(alertRegion.getAttribute('aria-atomic'), 'true');
    assert.equal(statusRegion.hasAttribute('hidden'), false, 'status region 不得 hidden');
    assert.equal(alertRegion.hasAttribute('hidden'), false, 'alert region 不得 hidden');
    assert.equal(statusRegion.getAttribute('aria-hidden'), null, 'status region 不得 aria-hidden');
    assert.equal(alertRegion.getAttribute('aria-hidden'), null, 'alert region 不得 aria-hidden');
    assert.notEqual(
      statusRegion.style.display,
      'none',
      'status region 不得 display:none（会禁用 live region）',
    );
    assert.equal(statusRegion.textContent, '');
    assert.equal(getToastListenerCount(), baselineListeners + 1, '挂载后应新增一个订阅');

    // 2. 默认 type=status 的消息进入 status region
    await act(async () => {
      showToast('已复制划线内容');
    });
    assert.match(statusRegion.textContent ?? '', /已复制划线内容/);
    assert.equal(alertRegion.textContent, '', 'status 消息不得进入 alert region');
    assert.ok(
      container.querySelector('.toast'),
      '视觉样式仍复用原 .toast fixed 定位节点',
    );

    // 3. type=alert 的消息进入 alert region，并从 status region 移除
    await act(async () => {
      showToast('保存划线失败，请稍后重试', 'alert');
    });
    assert.match(alertRegion.textContent ?? '', /保存划线失败/);
    assert.equal(statusRegion.textContent, '', 'alert 消息不得进入 status region');
    assert.ok(
      alertRegion.querySelector('.toast'),
      'alert 消息也必须渲染原 .toast 节点（样式/位置不变）',
    );

    // 4. 卸载后订阅必须移除，不能残留监听者
    await act(async () => {
      root.unmount();
    });
    assert.equal(
      getToastListenerCount(),
      baselineListeners,
      'ToastHost 卸载后必须退订 toastBus，否则会向已卸载 hooks 派发消息',
    );

    showToast('卸载后的消息不应抛错');
  } finally {
    restore();
  }
});
