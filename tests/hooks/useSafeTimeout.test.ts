import test from 'node:test';
import assert from 'node:assert/strict';

interface SafeTimeoutApi {
  safeSetTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
}

async function renderSafeTimeoutHarness(): Promise<{
  api: SafeTimeoutApi;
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
    requestAnimationFrame: (globalThis as { requestAnimationFrame?: unknown })
      .requestAnimationFrame,
    cancelAnimationFrame: (globalThis as { cancelAnimationFrame?: unknown }).cancelAnimationFrame,
  };
  (globalThis as { window: unknown }).window = dom.window;
  (globalThis as { document: unknown }).document = dom.window.document;
  (globalThis as { HTMLElement: unknown }).HTMLElement = dom.window.HTMLElement;
  (globalThis as { Node: unknown }).Node = dom.window.Node;
  (globalThis as { MutationObserver: unknown }).MutationObserver = dom.window.MutationObserver;
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: unknown }).IS_REACT_ACT_ENVIRONMENT = true;
  (globalThis as { requestAnimationFrame: unknown }).requestAnimationFrame = () => 1;
  (globalThis as { cancelAnimationFrame: unknown }).cancelAnimationFrame = () => {};

  const React = (await import('react')).default;
  const { createRoot } = await import('react-dom/client');
  const { act } = React;
  const { useSafeTimeout } = await import('../../src/hooks/useSafeTimeout.ts');

  let api: SafeTimeoutApi | null = null;
  const Harness = () => {
    api = useSafeTimeout();
    return React.createElement('div');
  };

  const container = dom.window.document.createElement('div');
  dom.window.document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(React.createElement(Harness));
  });

  let unmounted = false;
  return {
    api: api as unknown as SafeTimeoutApi,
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

function sleep(ms: number): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, ms));
}

test('useSafeTimeout safeSetTimeout 在到期时执行回调', async () => {
  const harness = await renderSafeTimeoutHarness();
  try {
    let fired = 0;
    harness.api.safeSetTimeout(() => {
      fired++;
    }, 20);

    await sleep(120);
    assert.equal(fired, 1, '回调必须在超时后恰好执行一次');
  } finally {
    await harness.cleanup();
  }
});

test('useSafeTimeout 卸载时清除 pending 计时器，回调不再触发', async () => {
  const harness = await renderSafeTimeoutHarness();
  let fired = 0;
  try {
    harness.api.safeSetTimeout(() => {
      fired++;
    }, 60);

    // 计时器尚未到期时卸载组件
    await sleep(20);
    await harness.unmount();

    await sleep(150);
    assert.equal(fired, 0, '卸载后的 pending 计时器必须被清除，不得触发回调');
  } finally {
    await harness.cleanup();
  }
});

test('useSafeTimeout 已正常触发的回调恰好执行一次，未触发的被卸载清理', async () => {
  const harness = await renderSafeTimeoutHarness();
  const fired: string[] = [];
  try {
    harness.api.safeSetTimeout(() => {
      fired.push('early');
    }, 10);
    harness.api.safeSetTimeout(() => {
      fired.push('late');
    }, 5000);

    // early 已触发并从跟踪集移除；late 仍在 pending
    await sleep(80);
    assert.deepEqual(fired, ['early'], 'sanity：仅 early 已触发');

    await harness.unmount();
    await sleep(80);
    assert.deepEqual(
      fired,
      ['early'],
      '卸载只清理 pending 计时器；已触发的回调不受影响且不重复执行',
    );
  } finally {
    await harness.cleanup();
  }
});
