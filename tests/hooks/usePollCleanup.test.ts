import test from 'node:test';
import assert from 'node:assert/strict';

interface PollCleanupApi {
  cancel: () => void;
  setHandle: (cancelFn: (() => void) | null | undefined) => void;
}

async function renderPollCleanupHarness(): Promise<{
  api: PollCleanupApi;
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
  const { usePollCleanup } = await import('../../src/hooks/usePollCleanup.ts');

  let api: PollCleanupApi | null = null;
  const Harness = () => {
    api = usePollCleanup();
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
    api: api as unknown as PollCleanupApi,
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

test('usePollCleanup setHandle 注册新句柄时自动取消旧句柄', async () => {
  const harness = await renderPollCleanupHarness();
  try {
    const cancelled: string[] = [];
    const handle1 = () => cancelled.push('handle-1');
    const handle2 = () => cancelled.push('handle-2');

    harness.api.setHandle(handle1);
    assert.deepEqual(cancelled, [], '注册首个句柄时不应有任何取消动作');

    harness.api.setHandle(handle2);
    assert.deepEqual(cancelled, ['handle-1'], '注册新句柄时必须自动取消旧句柄（防泄漏）');
    assert.deepEqual(
      cancelled.filter(c => c === 'handle-2'),
      [],
      '新句柄不应在注册时被自我取消',
    );
  } finally {
    await harness.cleanup();
  }
});

test('usePollCleanup cancel 显式取消当前句柄并置空，重复调用不泄漏', async () => {
  const harness = await renderPollCleanupHarness();
  try {
    let cancelCount = 0;
    const handle = () => {
      cancelCount++;
    };

    harness.api.setHandle(handle);
    harness.api.cancel();
    assert.equal(cancelCount, 1, 'cancel 必须执行当前句柄');

    // cancel 后句柄已置空：重复 cancel 与后续 setHandle 都不应再次触发旧句柄
    harness.api.cancel();
    harness.api.setHandle(null);
    assert.equal(cancelCount, 1, '句柄置空后重复调用不得重复取消（不泄漏）');
  } finally {
    await harness.cleanup();
  }
});

test('usePollCleanup 组件卸载时自动取消当前句柄', async () => {
  const harness = await renderPollCleanupHarness();
  let cancelled = false;
  try {
    harness.api.setHandle(() => {
      cancelled = true;
    });
    assert.equal(cancelled, false, 'sanity：卸载前句柄存活');

    await harness.unmount();
    assert.equal(cancelled, true, '卸载时必须取消当前句柄，避免悬空轮询');
  } finally {
    await harness.cleanup();
  }
});

test('usePollCleanup setHandle 重复注册同一句柄引用不触发取消', async () => {
  const harness = await renderPollCleanupHarness();
  let cancelled = false;
  try {
    const handle = () => {
      cancelled = true;
    };
    harness.api.setHandle(handle);
    harness.api.setHandle(handle);
    assert.equal(cancelled, false, '同一引用重复注册不得取消自身');

    await harness.unmount();
    assert.equal(cancelled, true, '卸载时该句柄仍应被取消一次');
  } finally {
    await harness.cleanup();
  }
});

test('usePollCleanup setHandle(null) 取消旧句柄并清空，卸载时不再重复取消', async () => {
  const harness = await renderPollCleanupHarness();
  let cancelCount = 0;
  try {
    const handle = () => {
      cancelCount++;
    };
    harness.api.setHandle(handle);
    harness.api.setHandle(null);
    assert.equal(cancelCount, 1, 'setHandle(null) 必须取消旧句柄');

    await harness.unmount();
    assert.equal(cancelCount, 1, '句柄已清空后卸载不得再次取消');
  } finally {
    await harness.cleanup();
  }
});
