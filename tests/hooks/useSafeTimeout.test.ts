import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom.ts';

interface SafeTimeoutApi {
  safeSetTimeout(fn: () => void, ms: number): ReturnType<typeof setTimeout>;
}

async function renderSafeTimeoutHarness(): Promise<{
  api: SafeTimeoutApi;
  unmount: () => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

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
  const root = trackReactRoot(createRoot(container));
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
      // root.unmount 后统一恢复全局并 close window（C-59）。
      domHandle.restore();
    },
  };
}

test('useSafeTimeout safeSetTimeout 在到期时执行回调', async () => {
  const harness = await renderSafeTimeoutHarness();
  try {
    let fired = 0;
    harness.api.safeSetTimeout(() => {
      fired++;
    }, 20);

    await clock.advance(120);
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
    await clock.advance(20);
    await harness.unmount();

    await clock.advance(150);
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
    await clock.advance(80);
    assert.deepEqual(fired, ['early'], 'sanity：仅 early 已触发');

    await harness.unmount();
    await clock.advance(80);
    assert.deepEqual(
      fired,
      ['early'],
      '卸载只清理 pending 计时器；已触发的回调不受影响且不重复执行',
    );
  } finally {
    await harness.cleanup();
  }
});
