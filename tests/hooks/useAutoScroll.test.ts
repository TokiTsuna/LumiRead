import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { useAutoScroll, type UseAutoScrollOptions } from '@/hooks/useAutoScroll';
import { createReaderViewportHandle, type ReaderViewportHandle } from '@/types/viewport';
import { createAnimationFrames } from '../helpers/animationFrames';
import { renderHookWithAct } from '../helpers/renderHook';

async function setup(t: TestContext) {
  const frames = createAnimationFrames();
  const cancel = t.mock.fn(frames.overrides.cancelAnimationFrame);
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  let viewport: ReaderViewportHandle | null = null;
  const options: UseAutoScrollOptions = {
    getViewport: () => viewport,
    sessionKey: 'book1:chapter0',
    readingMode: 'scroll',
    suspended: false,
  };
  const hook = await renderHookWithAct(useAutoScroll, {
    initialProps: options,
    overrides: { ...frames.overrides, cancelAnimationFrame: cancel },
  });
  const { document, window } = hook.harness;
  const container = document.createElement('div');
  document.body.appendChild(container);
  Object.defineProperties(container, {
    clientHeight: { value: 600 },
    scrollHeight: { value: 3600 },
  });
  const scrollBy = t.mock.fn((delta: number, smooth?: boolean) => {
    assert.equal(smooth, false);
    container.scrollTop = Math.min(3000, container.scrollTop + delta);
  });
  const setMode = (readingMode: ReaderViewportHandle['readingMode']) => {
    viewport = {
      ...createReaderViewportHandle({
        format: 'epub',
        readingMode,
        containerRef: { current: container },
        contentRef: { current: null },
      }),
      scrollBy,
    };
  };
  setMode('scroll');
  const advance = (ms: number, fps = 60) =>
    hook.act(() => {
      const start = now;
      const count = Math.round((ms * fps) / 1000);
      for (let i = 1; i <= count; i++) {
        now = start + (ms * i) / count;
        frames.flush();
        container.dispatchEvent(new window.Event('scroll'));
      }
    });
  return { ...hook, options, cancel, container, scrollBy, advance, setMode, window };
}

test('自动滚屏在 60 Hz 和 144 Hz 累加亚像素，并实时调整物理速度', async t => {
  const app = await setup(t);
  try {
    for (const fps of [60, 144]) {
      app.container.scrollTop = 0;
      await app.act(() => {
        app.result.current.setSpeed(15);
        app.result.current.toggle();
      });
      await app.advance(1000, fps);
      assert.ok(Math.abs(app.container.scrollTop - 15) <= 1, `${fps} Hz 应滚动约 15 px`);
      await app.act(() => app.result.current.setSpeed(200));
      const previous = app.container.scrollTop;
      await app.advance(1000, fps);
      assert.ok(Math.abs(app.container.scrollTop - previous - 200) <= 1);
      await app.act(() => app.result.current.toggle());
    }
  } finally {
    await app.close();
  }
});

test('手动滚轮立即取消自动滚屏的下一帧，滚动条移动也会暂停', async t => {
  const app = await setup(t);
  try {
    await app.act(() => app.result.current.toggle());
    await app.advance(100);
    const calls = app.scrollBy.mock.callCount();
    await app.act(() => {
      const wheel = new app.window.WheelEvent('wheel', { deltaY: 60, cancelable: true });
      assert.equal(app.container.dispatchEvent(wheel), true);
      assert.equal(app.cancel.mock.callCount(), 1);
    });
    await app.advance(100);
    assert.equal(app.result.current.isRunning, false);
    assert.equal(app.scrollBy.mock.callCount(), calls);

    await app.act(() => app.result.current.toggle());
    await app.act(() => {
      app.container.scrollTop += 75;
      app.container.dispatchEvent(new app.window.Event('scroll'));
      assert.equal(app.cancel.mock.callCount(), 2);
    });
    assert.equal(app.result.current.isRunning, false);
  } finally {
    await app.close();
  }
});

test('自动滚屏在触底、打开模态框、切书或卸载时停止，分页模式不启动', async t => {
  const app = await setup(t);
  const toggle = () => app.act(() => app.result.current.toggle());
  try {
    app.container.scrollTop = 2995;
    await toggle();
    await app.advance(200);
    assert.equal(app.result.current.isRunning, false);
    assert.ok(app.container.scrollTop >= 2998);

    app.container.scrollTop = 0;
    await toggle();
    const calls = app.scrollBy.mock.callCount();
    await app.rerender({ ...app.options, suspended: true });
    await app.advance(100);
    assert.equal(app.result.current.isRunning, false);
    await app.rerender(app.options);
    assert.equal(app.result.current.isRunning, false);
    assert.equal(app.scrollBy.mock.callCount(), calls);

    await toggle();
    const newBook = { ...app.options, sessionKey: 'book2:chapter0' };
    await app.rerender(newBook);
    await app.advance(100);
    assert.equal(app.result.current.isRunning, false);
    assert.equal(app.scrollBy.mock.callCount(), calls);

    app.setMode('paginated');
    await app.rerender({ ...newBook, readingMode: 'paginated' });
    await toggle();
    assert.equal(app.result.current.isRunning, false);

    app.setMode('scroll');
    await app.rerender(newBook);
    await toggle();
    assert.equal(app.result.current.isRunning, true);
    const cancellations = app.cancel.mock.callCount();
    await app.harness.unmount();
    assert.equal(app.cancel.mock.callCount(), cancellations + 1);
    await app.advance(100);
    assert.equal(app.scrollBy.mock.callCount(), calls);
  } finally {
    await app.close();
  }
});
