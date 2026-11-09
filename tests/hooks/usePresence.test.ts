import test from 'node:test';
import assert from 'node:assert/strict';

interface PresenceApi {
  shouldRender: boolean;
  isExiting: boolean;
}

async function renderPresenceHarness(initialOpen: boolean): Promise<{
  api: () => PresenceApi;
  render: (open: boolean) => Promise<void>;
  actSleep: (ms: number) => Promise<void>;
  unmount: () => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM(`<!doctype html><html><body></body></html>`);

  const previousGlobals = {
    window: (globalThis as { window?: unknown }).window,
    document: (globalThis as { document?: unknown }).document,
    HTMLElement: (globalThis as { HTMLElement?: unknown }).HTMLElement,
    Node: (globalThis as { Node?: unknown }).Node,
    MutationObserver: (globalThis as { MutationObserver?: unknown }).MutationObserver,
    IS_REACT_ACT_ENVIRONMENT: (globalThis as { IS_REACT_ACT_ENVIRONMENT?: unknown })
      .IS_REACT_ACT_ENVIRONMENT,
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = true;

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { usePresence } = await import('../../src/hooks/usePresence.ts');

  let api: PresenceApi | null = null;
  const Harness = ({ open }: { open: boolean }) => {
    const presence = usePresence(open, 40);
    api = presence;
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  const render = (open: boolean) =>
    act(async () => {
      root.render(React.createElement(Harness, { open }));
    });
  // 退出计时器触发 setState 时也必须包在 act 内，避免 React act 告警
  const actSleep = (ms: number) =>
    act(async () => {
      await new Promise(resolve => setTimeout(resolve, ms));
    });

  await render(initialOpen);

  let unmounted = false;
  return {
    api: () => api as PresenceApi,
    render,
    actSleep,
    unmount: async () => {
      if (unmounted) return;
      unmounted = true;
      await act(async () => {
        root.unmount();
      });
    },
    cleanup: async () => {
      if (!unmounted) {
        await act(async () => {
          root.unmount();
        });
        unmounted = true;
      }
      for (const [key, value] of Object.entries(previousGlobals)) {
        if (value === undefined) {
          delete (globalThis as Record<string, unknown>)[key];
        } else {
          (globalThis as Record<string, unknown>)[key] = value;
        }
      }
    },
  };
}

test('usePresence 打开时渲染且非退出态', async () => {
  const harness = await renderPresenceHarness(true);
  try {
    assert.equal(harness.api().shouldRender, true);
    assert.equal(harness.api().isExiting, false);
  } finally {
    await harness.cleanup();
  }
});

test('usePresence 关闭后保留挂载退出态，到期后卸载', async () => {
  const harness = await renderPresenceHarness(true);
  try {
    await harness.render(false);
    // 关闭瞬间仍应渲染（供播放退出动画），并标记退出态
    assert.equal(harness.api().shouldRender, true, '退出期应保持渲染');
    assert.equal(harness.api().isExiting, true, '应标记退出态');

    await harness.actSleep(120);
    assert.equal(harness.api().shouldRender, false, '退出期结束后应卸载');
    assert.equal(harness.api().isExiting, false);
  } finally {
    await harness.cleanup();
  }
});

test('usePresence 退出期内重新打开会取消卸载，保持渲染', async () => {
  const harness = await renderPresenceHarness(true);
  try {
    await harness.render(false);
    assert.equal(harness.api().isExiting, true);

    // 在退出计时器（40ms）到期前重新打开
    await harness.render(true);
    assert.equal(harness.api().shouldRender, true);
    assert.equal(harness.api().isExiting, false, '重新打开应清除退出态');

    // 等待超过原退出计时器，确认不会误卸载
    await harness.actSleep(120);
    assert.equal(harness.api().shouldRender, true, '重新打开后不应被旧计时器卸载');
  } finally {
    await harness.cleanup();
  }
});
