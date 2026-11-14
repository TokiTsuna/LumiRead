import { trackReactRoot } from '../helpers/jsdomHarness.ts';
import { createClockedTest } from '../helpers/async.ts';
const { test, clock } = createClockedTest();
import assert from 'node:assert/strict';
import { installDomGlobals } from '../helpers/jsdom.ts';

interface PresenceApi {
  shouldRender: boolean;
  isExiting: boolean;
}

async function renderPresenceHarness(initialOpen: boolean): Promise<{
  api: () => PresenceApi;
  render: (open: boolean) => Promise<void>;
  advanceTime: (ms: number) => Promise<void>;
  unmount: () => Promise<void>;
  cleanup: () => Promise<void>;
}> {
  const domHandle = await installDomGlobals();
  const dom = domHandle.dom;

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
  const root = trackReactRoot(createRoot(container));
  const render = (open: boolean) =>
    act(async () => {
      root.render(React.createElement(Harness, { open }));
    });
  // 退出计时器触发 setState 时也必须包在 act 内，避免 React act 告警
  const advanceTime = (ms: number) =>
    act(async () => {
      await clock.advance(ms);
    });

  await render(initialOpen);

  let unmounted = false;
  return {
    api: () => api as PresenceApi,
    render,
    advanceTime,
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

test('usePresence 打开时渲染且非退出态', async () => {
  const harness = await renderPresenceHarness(true);
  try {
    assert.equal(harness.api().shouldRender, true);
    assert.equal(harness.api().isExiting, false);
  } finally {
    await harness.cleanup();
  }
});

test('usePresence 初始关闭时不进入退出动画，首次打开立即渲染', async () => {
  const harness = await renderPresenceHarness(false);
  try {
    assert.deepEqual(harness.api(), { shouldRender: false, isExiting: false });
    await harness.render(true);
    assert.deepEqual(harness.api(), { shouldRender: true, isExiting: false });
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

    await harness.advanceTime(120);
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
    await harness.advanceTime(120);
    assert.equal(harness.api().shouldRender, true, '重新打开后不应被旧计时器卸载');
  } finally {
    await harness.cleanup();
  }
});
